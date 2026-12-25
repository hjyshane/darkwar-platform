-- 0431: retention works in small committed steps, and the disk alert stands alone.
--
-- WHY. 0395 let the daily job run up to 50 rounds. One call is one transaction
-- and one statement, so the hosted database's 120-second statement timeout
-- cancels the whole pass, and everything it had deleted comes back. The log row
-- and the `disk_high` alert were written in that same transaction, so a pass
-- that failed was also a pass that said nothing. The last row in
-- internal.retention_runs is from 2026-11-10; world_city_snapshots alone has
-- grown to 18 million rows since.
--
-- WHAT RUNS NOW. Three jobs, each its own transaction:
--   retention-tick   every 10 minutes: works for at most 45 seconds, then commits.
--   retention-daily  once a day: writes the log row (size, rows removed, behind).
--   disk-high        once a day: the size alert, whatever the other two did.
--
-- HOW A TICK STAYS SHORT. A batch of "the next 20,000 rows that match" takes as
-- long as finding them takes: a table with little left to remove is read end to
-- end, and that alone can pass two minutes. A tick reads a fixed run of PAGES
-- instead (a TID range), removes what the rule matches there, and remembers the
-- page it reached. The cost of a step does not depend on how much is expired,
-- and nothing is read twice. When the last page is reached the table's pass is
-- finished, and the next one starts 20 hours later; between passes a tick finds
-- nothing due and returns.
--
-- One table's failure is recorded in internal.retention_state and does not stop
-- the others. (A statement timeout is not caught, on purpose: steps are far too
-- short to meet one, and swallowing it would leave the tick with no limit.)
--
-- THE RULES ARE UNCHANGED, only moved: 0395's list is now
-- internal.retention_rules(), read by both the tick and retention_purge(), so
-- the count in the runbook still describes the rows the job removes.
--
-- Deleting does not return disk. After the backlog is gone, the runbook's
-- VACUUM FULL does (docs/runbooks/retention.md).

create function internal.retention_rules()
returns table (ord int, relation text, predicate text)
language sql
immutable
set search_path = ''
as $$
  -- $1 = cutoff for our own people, $2 = for everybody else, $3 = the Capital
  -- Clash windows. Every name and predicate is a literal here; nothing a caller
  -- supplies is ever interpolated (0070's argument).
  select r.ord::int, r.rule ->> 0, r.rule ->> 1
  from jsonb_array_elements(jsonb_build_array(
    -- THE NEWEST ROW OF EVERY FIGURE STAYS (0299). A row is purged only when the same
    -- thing was read again later: the history of a figure is what ages out, never its
    -- latest value. Without this, a stranger last seen 8 days ago, or a figure the game
    -- stopped sending, vanished from every screen that shows "the latest" - the
    -- migration power of a candidate went blank a week after it was read.
    jsonb_build_array('player_snapshots',
     'captured_at < case when player_id in (select player_id from public.own_player_ids)'
     || ' then $1 else $2 end'
     || ' and exists (select 1 from public.player_snapshots n where n.player_id = player_snapshots.player_id and n.source_command = player_snapshots.source_command'
     || ' and n.captured_at > player_snapshots.captured_at)'),
    jsonb_build_array('player_component_power_snapshots',
     'captured_at < case when player_id in (select player_id from public.own_player_ids)'
     || ' then $1 else $2 end'
     || ' and exists (select 1 from public.player_component_power_snapshots n where n.player_id = player_component_power_snapshots.player_id and n.metric = player_component_power_snapshots.metric'
     || ' and n.captured_at > player_component_power_snapshots.captured_at)'),
    jsonb_build_array('player_detail_snapshots',
     'captured_at < case when player_id in (select player_id from public.own_player_ids)'
     || ' then $1 else $2 end'
     || ' and exists (select 1 from public.player_detail_snapshots n where n.player_id = player_detail_snapshots.player_id'
     || ' and n.captured_at > player_detail_snapshots.captured_at)'),
    jsonb_build_array('alliance_member_snapshots',
     'captured_at < case when (select a.is_own from public.alliances a'
     || ' where a.alliance_id = alliance_member_snapshots.alliance_id)'
     || ' then $1 else $2 end'
     || ' and exists (select 1 from public.alliance_member_snapshots n'
     || ' where n.game_uid = alliance_member_snapshots.game_uid'
     || ' and n.alliance_id = alliance_member_snapshots.alliance_id'
     || ' and n.captured_at > alliance_member_snapshots.captured_at)'),
    jsonb_build_array('alliance_snapshots',
     'captured_at < $1 and $2 is not null'
     || ' and exists (select 1 from public.alliance_snapshots n'
     || ' where n.alliance_id = alliance_snapshots.alliance_id'
     || ' and n.captured_at > alliance_snapshots.captured_at)'),
    -- THE ARENA (0395): two weeks of boards, and every player's newest entry
    -- whatever its age. The siege simulator fills a member's garrison from
    -- their newest arena entry WITH a defense power (0387/0390 skip entries
    -- whose power is null, which the collector allows), so that entry stays
    -- too: an older entry goes only once a newer one exists and, if it has a
    -- power, a newer one with a power. A member who has not been on a board
    -- for a fortnight keeps the last deck seen. Entries go first (their
    -- heroes cascade); a board goes once it is older than the window and has
    -- no entry left. Our own players are not special any more: the owner asked
    -- for two weeks of arena data on 2026-12-11, theirs included.
    jsonb_build_array('arena_entries',
     'captured_at < now() - interval ''14 days'' and exists ('
     || ' select 1 from public.arena_entries n'
     || ' where n.game_uid = arena_entries.game_uid'
     || ' and n.captured_at > arena_entries.captured_at)'
     || ' and (arena_entries.defense_power is null or exists ('
     || ' select 1 from public.arena_entries p'
     || ' where p.game_uid = arena_entries.game_uid'
     || ' and p.defense_power is not null'
     || ' and p.captured_at > arena_entries.captured_at))'),
    jsonb_build_array('arena_snapshots',
     'captured_at < now() - interval ''14 days'' and not exists ('
     || ' select 1 from public.arena_entries e'
     || ' where e.arena_snapshot_id = arena_snapshots.snapshot_id)'),
    -- THE MAP (0302). Bases keep a day of sightings and the newest of each. Trucks and
    -- swept areas keep ONLY the newest of each: what a scan showed last. The screens read
    -- the latest of each (`latest_world_cities`, the truck views read the last day, the
    -- sweep coverage reads the last time an area was swept); every sighting before it is
    -- history of where somebody WAS. Every server, ours included.
    --
    -- Except while a Capital Clash ran (0395): the clash verdicts (0289/0290,
    -- event_verdicts and event_board's 180 days) read where each member's city
    -- was seen DURING the battle. Those sightings are kept, for every window in
    -- capital_clash_windows; outside them a base keeps a day and its newest.
    jsonb_build_array('world_city_snapshots',
     'captured_at < now() - interval ''24 hours'' and exists ('
     || ' select 1 from public.world_city_snapshots n'
     || ' where n.server_id = world_city_snapshots.server_id'
     || ' and n.game_uid = world_city_snapshots.game_uid'
     || ' and n.captured_at > world_city_snapshots.captured_at)'
     || ' and not (world_city_snapshots.captured_at <@ any ($3))'),
    jsonb_build_array('world_truck_snapshots',
     'exists ('
     || ' select 1 from public.world_truck_snapshots n'
     || ' where n.server_id = world_truck_snapshots.server_id'
     || ' and n.truck_uuid = world_truck_snapshots.truck_uuid'
     || ' and n.captured_at > world_truck_snapshots.captured_at)'),
    jsonb_build_array('world_viewport_snapshots',
     'exists ('
     || ' select 1 from public.world_viewport_snapshots n'
     || ' where n.server_id = world_viewport_snapshots.server_id'
     || ' and n.center_x = world_viewport_snapshots.center_x'
     || ' and n.center_y = world_viewport_snapshots.center_y'
     || ' and n.captured_at > world_viewport_snapshots.captured_at)'),
    -- SEASON BUILDINGS (0395): thirty days, and for every building of every
    -- player the newest reading from BEFORE them. What reads the history needs
    -- a building's level when a period STARTED - the participation report's
    -- levels gained (0290) takes the last reading before the period, and the
    -- rank's lab level the last one before a period's end (0378). A building
    -- read 40 days ago at 3 and 5 days ago at 4 keeps the 40-day reading, so a
    -- week's report still sees the level gained. Only readings older than the
    -- window with a newer one ALSO older than the window go; that also keeps the
    -- newest reading of each building whatever its age. The longest period is
    -- a hand-set one of three or four weeks (0316). Scores already built are
    -- stored and do not change; rebuilding a period that started more than
    -- thirty days ago would find only that one older reading as its start.
    jsonb_build_array('season_building_snapshots',
     'captured_at < now() - interval ''30 days'' and exists ('
     || ' select 1 from public.season_building_snapshots n'
     || ' where n.game_uid = season_building_snapshots.game_uid'
     || ' and n.building_type_id is not distinct from season_building_snapshots.building_type_id'
     || ' and n.captured_at > season_building_snapshots.captured_at'
     || ' and n.captured_at < now() - interval ''30 days'')'),
    -- THE SHOP, other servers (0302): what packs and listings were on sale is read for our
    -- own server and 579; rankings are group-wide, the market is not. For any other server
    -- the newest reading of each stays and the rest goes after the window.
    jsonb_build_array('shop_listing_snapshots',
     'server_id not in (579, 580) and captured_at < $2 and exists ('
     || ' select 1 from public.shop_listing_snapshots n'
     || ' where n.server_id = shop_listing_snapshots.server_id'
     || ' and n.shop_type = shop_listing_snapshots.shop_type'
     || ' and n.listing_id = shop_listing_snapshots.listing_id'
     || ' and n.captured_at > shop_listing_snapshots.captured_at)'),
    jsonb_build_array('shop_pack_snapshots',
     'server_id not in (579, 580) and captured_at < $2 and exists ('
     || ' select 1 from public.shop_pack_snapshots n'
     || ' where n.server_id = shop_pack_snapshots.server_id'
     || ' and n.pack_id = shop_pack_snapshots.pack_id'
     || ' and n.captured_at > shop_pack_snapshots.captured_at)'),
    jsonb_build_array('shop_pack_catalogs',
     'server_id not in (579, 580) and captured_at < $2 and exists ('
     || ' select 1 from public.shop_pack_catalogs n'
     || ' where n.server_id = shop_pack_catalogs.server_id'
     || ' and n.captured_at > shop_pack_catalogs.captured_at)')
  )) with ordinality as r(rule, ord)
$$;

comment on function internal.retention_rules() is
  'What retention removes: one row per table with the predicate of an expired row. '
  'The one copy, read by internal.retention_tick and public.retention_purge.';

revoke all on function internal.retention_rules() from public, anon, authenticated;
grant execute on function internal.retention_rules() to service_role;

-- 0395's function over the shared rules. Signature, grants and behaviour are
-- the same: count without p_confirm, at most p_batch rows a table with it.
create or replace function public.retention_purge(
  p_confirm boolean default false,
  p_keep_ours interval default interval '3 months',
  p_keep_others interval default interval '7 days',
  p_batch int default 20000
)
returns table (relation text, rows bigint)
language plpgsql
set search_path = ''
as $$
declare
  v_ours timestamptz := now() - p_keep_ours;
  v_others timestamptz := now() - p_keep_others;
  -- Every Capital Clash window, read once per call rather than once per row.
  v_windows tstzrange[] := coalesce(
    array(select tstzrange(w.starts_at, w.ends_at, '[]')
            from public.capital_clash_windows w
           where w.starts_at is not null and w.ends_at is not null),
    '{}'::tstzrange[]);
  v_count bigint;
  r record;
begin
  if p_batch is null or p_batch < 1 then
    raise exception 'p_batch must be a positive integer';
  end if;

  for r in select x.relation, x.predicate from internal.retention_rules() x order by x.ord loop
    if p_confirm then
      -- ctid batching: the inner select is the same predicate, capped, so a
      -- call never removes more than p_batch rows from one table.
      execute format(
        'with removed as (delete from public.%I where ctid = any(array('
        || 'select ctid from public.%I where %s limit %s)) returning 1) '
        || 'select count(*) from removed',
        r.relation, r.relation, r.predicate, p_batch
      ) into v_count using v_ours, v_others, v_windows;
    else
      execute format('select count(*) from public.%I where %s', r.relation, r.predicate)
        into v_count using v_ours, v_others, v_windows;
    end if;
    if v_count > 0 then
      relation := r.relation;
      rows := v_count;
      return next;
    end if;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Where each table's pass has got to.

create table internal.retention_state (
  relation text primary key,
  next_page bigint not null default 0,
  pass_started_at timestamptz,
  pass_finished_at timestamptz,
  served_at timestamptz,
  -- Since the last daily log row, which takes them and starts them again.
  deleted bigint not null default 0,
  steps int not null default 0,
  last_error text,
  last_error_at timestamptz
);

alter table internal.retention_state enable row level security;
revoke all on internal.retention_state from public, anon, authenticated;
grant select on internal.retention_state to service_role;

comment on table internal.retention_state is
  'One row per table retention covers: the page its pass has reached, when the '
  'last pass finished, and the last error. A pass is running while '
  'pass_started_at is later than pass_finished_at.';

-- One table, until p_until or the end of the table.
--
-- The settings on the function: the rule asks "is there a newer row?" once per
-- row of a short page range, and every table has the index for it. Left to
-- itself the planner may answer by hashing the whole table instead, once per
-- step.
create function internal.retention_slice(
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
  v_count bigint;
  v_deleted bigint := 0;
  v_steps int := 0;
begin
  select * into s from internal.retention_state where relation = p_relation for update;
  v_page := s.next_page;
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
          format('(%s,0)', v_page)::tid, format('(%s,0)', v_page + p_pages)::tid;
    v_deleted := v_deleted + v_count;
    v_steps := v_steps + 1;
    v_page := v_page + p_pages;
  end loop;

  update internal.retention_state
     set next_page = v_page,
         pass_finished_at = case when v_page >= v_total then clock_timestamp()
                                 else pass_finished_at end,
         served_at = clock_timestamp(),
         deleted = deleted + v_deleted,
         steps = steps + v_steps,
         last_error = null,
         last_error_at = null
   where relation = p_relation;
  return v_deleted;
end;
$$;

create function internal.retention_tick(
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
    exception when others then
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

comment on function internal.retention_tick(interval, interval, int) is
  'Works through the retention rules for at most p_budget, p_pages pages at a '
  'time, and remembers where it stopped. Scheduled every 10 minutes.';

-- ---------------------------------------------------------------------------
-- The daily log row, now a summary of what the ticks did.

drop function internal.retention_daily(int);

create function internal.retention_daily()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run bigint;
begin
  insert into internal.retention_runs (db_bytes, batches, deleted, behind)
  select pg_database_size(current_database()),
         coalesce(sum(s.steps), 0),
         coalesce(jsonb_object_agg(s.relation, s.deleted) filter (where s.deleted > 0),
                  '{}'::jsonb),
         -- A pass is due daily. Three days without one is not a slow day.
         coalesce(bool_or(s.pass_finished_at is null
                          or s.pass_finished_at < now() - interval '3 days'), true)
    from internal.retention_rules() x
    left join internal.retention_state s on s.relation = x.relation
  returning run_id into v_run;

  update internal.retention_state set deleted = 0, steps = 0
   where deleted > 0 or steps > 0;

  -- The log is for looking at, not for keeping.
  delete from internal.retention_runs where ran_at < now() - interval '180 days';
  return v_run;
end;
$$;

comment on table internal.retention_runs is
  'One row a day: database size, rows removed per table since the row before, '
  'the number of page steps (batches), and behind = some table has not had a '
  'finished pass in three days. over_limit = size above 7.5 GB.';

-- 0412's body; what it says about the last pass follows the new meaning of
-- `behind`, and a log that stopped being written is now something it can say.
create or replace function internal.detect_disk_high(
  p_limit_bytes bigint default (7.5 * 1024 ^ 3)::bigint
)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_channel text := internal.alert_channel('disk_high');
  v_bytes bigint;
  v_last record;
  v_written int := 0;
begin
  if v_channel is null then
    return 0;
  end if;

  v_bytes := pg_database_size(current_database());
  if v_bytes <= p_limit_bytes then
    return 0;
  end if;

  select r.ran_at, r.behind, r.deleted
    into v_last
  from internal.retention_runs r
  order by r.run_id desc
  limit 1;

  insert into public.notification_outbox (channel, event, idempotency_key, title, body, vars)
  values (
    v_channel,
    'disk_high',
    'disk_high:' || to_char(now() at time zone 'UTC', 'YYYY-MM-DD'),
    'Database is nearly full',
    'The database is **' || pg_size_pretty(v_bytes) || '** against an 8 GB disk'
      || ' (alert line ' || pg_size_pretty(p_limit_bytes) || ').'
      || chr(10) || chr(10)
      || case
           when v_last.ran_at is null then 'Retention has not logged a day yet.'
           when v_last.ran_at < now() - interval '2 days' then
             'Retention last logged a day on ' || to_char(v_last.ran_at at time zone 'UTC', 'YYYY-MM-DD')
             || ' - the job is not running.'
           when v_last.behind then 'Retention has not finished with every table '
             || 'in the last three days - it is behind.'
           else 'Retention is keeping up, so what is left is data it does not '
             || 'cover, or space only a VACUUM FULL gives back.'
         end
      || chr(10) || chr(10)
      || 'Look: `select * from internal.retention_runs order by ran_at desc limit 5` '
      || 'and `select * from internal.retention_state`. '
      || 'Deleted rows only free disk after a VACUUM FULL '
      || '(docs/runbooks/retention.md).',
    jsonb_build_object('size', pg_size_pretty(v_bytes), 'limit', pg_size_pretty(p_limit_bytes))
  )
  on conflict (idempotency_key) do nothing;

  get diagnostics v_written = row_count;
  return v_written;
end;
$$;

comment on function internal.detect_disk_high(bigint) is
  'Writes one outbox row per UTC day while pg_database_size exceeds the limit '
  '(default 7.5 GB) and the disk_high event is routed. Its own daily job since '
  '0431; silent when switched off.';

revoke all on function internal.retention_slice(text, text, tstzrange[], timestamptz, int)
  from public, anon, authenticated;
revoke all on function internal.retention_tick(interval, interval, int)
  from public, anon, authenticated;
revoke all on function internal.retention_daily() from public, anon, authenticated;
revoke all on function internal.detect_disk_high(bigint) from public, anon, authenticated;

select cron.schedule('retention-tick', '*/10 * * * *', $$ select internal.retention_tick(); $$);
select cron.schedule('retention-daily', '23 4 * * *', $$ select internal.retention_daily(); $$);
select cron.schedule('disk-high', '33 4 * * *', $$ select internal.detect_disk_high(); $$);
