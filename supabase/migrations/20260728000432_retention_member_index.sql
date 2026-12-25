-- 0432: retention_member_index - the index a retention step needs, and a timeout
-- that no longer takes the whole tick with it
--
-- 0431's first tick on production ran into the 120 s statement timeout and left
-- nothing behind. Two mistakes in 0431, both here:
--
-- 1. It forbids hash and merge joins inside a step, on the ground that every
--    table has an index for "is there a newer row?". alliance_member_snapshots
--    has none on (alliance, member, time): (alliance_id, captured_at) alone
--    reads every newer row of the ALLIANCE for each row of the step, and one
--    alliance holds over a third of the table. This adds the index.
--
-- 2. It let a statement timeout through, as "steps are far too short to meet
--    one". When one does, everything the tick did rolls back, the note of who
--    was served included, so the next tick starts with the same table and fails
--    the same way for ever. Now the timeout is caught: the tables already done
--    stay done, the error is written down, that table goes to the back of the
--    queue with steps a quarter the size, and the tick ends at once. The limit
--    itself still holds - a tick never outlives the timeout by more than that
--    one update.
--
-- The rules, the schedule and the budget are 0431's.

-- About 300,000 rows: seconds to build, and inserts wait for that long.
create index alliance_member_snapshots_member_captured_idx
  on public.alliance_member_snapshots (alliance_id, game_uid, captured_at desc);

alter table internal.retention_state add column step_pages int;
comment on column internal.retention_state.step_pages is
  'Pages per step after a timeout; null = the tick''s own p_pages. Cleared when a pass finishes.';

-- 0431's body with step_pages.
create or replace function internal.retention_slice(
  p_relation text, p_predicate text, p_windows tstzrange[], p_until timestamptz, p_pages int
)
returns bigint
language plpgsql
security definer
set search_path = ''
set enable_hashjoin = off
set enable_mergejoin = off
as $$
declare
  s internal.retention_state;
  v_ours timestamptz := now() - interval '3 months';
  v_others timestamptz := now() - interval '7 days';
  v_total bigint := pg_relation_size(format('public.%I', p_relation)::regclass)
                    / current_setting('block_size')::bigint;
  v_page bigint;
  v_pages int;
  v_count bigint;
  v_deleted bigint := 0;
  v_steps int := 0;
begin
  select * into s from internal.retention_state where relation = p_relation for update;
  v_page := s.next_page;
  v_pages := least(p_pages, coalesce(s.step_pages, p_pages));
  if s.pass_started_at is null or s.pass_finished_at >= s.pass_started_at then
    v_page := 0;
    update internal.retention_state set pass_started_at = clock_timestamp()
     where relation = p_relation;
  end if;

  while v_page < v_total and clock_timestamp() < p_until loop
    execute format(
      'with removed as (delete from public.%I where ctid >= $4 and ctid < $5 and (%s) '
      || 'returning 1) select count(*) from removed',
      p_relation, p_predicate
    ) into v_count
    using v_ours, v_others, p_windows,
          format('(%s,0)', v_page)::tid, format('(%s,0)', v_page + v_pages)::tid;
    v_deleted := v_deleted + v_count;
    v_steps := v_steps + 1;
    v_page := v_page + v_pages;
  end loop;

  update internal.retention_state
     set next_page = v_page,
         pass_finished_at = case when v_page >= v_total then clock_timestamp()
                                 else pass_finished_at end,
         -- A finished pass earns the next one its full step again.
         step_pages = case when v_page >= v_total then null else step_pages end,
         served_at = clock_timestamp(),
         deleted = deleted + v_deleted,
         steps = steps + v_steps,
         last_error = null,
         last_error_at = null
   where relation = p_relation;
  return v_deleted;
end;
$$;

-- 0431's body with the timeout caught.
create or replace function internal.retention_tick(
  p_budget interval default interval '45 seconds',
  p_slice interval default interval '15 seconds',
  p_pages int default 1000
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_until timestamptz := clock_timestamp() + p_budget;
  v_windows tstzrange[];
  v_deleted bigint := 0;
  r record;
begin
  if p_pages is null or p_pages < 1 then
    raise exception 'p_pages must be a positive integer';
  end if;
  -- A second tick started by hand would only wait on the first one's rows.
  if not pg_try_advisory_xact_lock(hashtext('internal.retention_tick')) then
    return 0;
  end if;

  insert into internal.retention_state (relation)
  select x.relation from internal.retention_rules() x
  on conflict (relation) do nothing;

  v_windows := coalesce(
    array(select tstzrange(w.starts_at, w.ends_at, '[]')
            from public.capital_clash_windows w
           where w.starts_at is not null and w.ends_at is not null),
    '{}'::tstzrange[]);

  -- Unfinished passes, and tables whose last one ended 20 hours ago. Longest
  -- unserved first, so a big table and a small one both keep moving.
  for r in
    select x.relation, x.predicate
      from internal.retention_rules() x
      join internal.retention_state s on s.relation = x.relation
     where s.pass_finished_at is null
        or s.pass_started_at > s.pass_finished_at
        or s.pass_finished_at < now() - interval '20 hours'
     order by s.served_at nulls first, x.ord
  loop
    exit when clock_timestamp() >= v_until;
    begin
      v_deleted := v_deleted + internal.retention_slice(
        r.relation, r.predicate, v_windows,
        least(v_until, clock_timestamp() + p_slice), p_pages);
    exception
    when query_canceled then
      -- The statement timeout (or somebody's cancel). It fires once per
      -- statement, so nothing limits this one any more: write down what
      -- happened, take smaller steps on this table next time, and stop.
      update internal.retention_state
         set step_pages = greatest(1, least(p_pages, coalesce(step_pages, p_pages)) / 4),
             last_error = sqlstate || ' ' || sqlerrm,
             last_error_at = clock_timestamp(),
             served_at = clock_timestamp()
       where relation = r.relation;
      return v_deleted;
    when others then
      update internal.retention_state
         set last_error = sqlstate || ' ' || sqlerrm,
             last_error_at = clock_timestamp(),
             served_at = clock_timestamp()
       where relation = r.relation;
    end;
  end loop;
  return v_deleted;
end;
$$;
