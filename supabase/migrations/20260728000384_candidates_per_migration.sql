-- 0384: the candidate list and its columns belong to one migration.
--
-- 0293 kept a single list for every migration there would ever be. Adding the next
-- one (0186's migration_events) left last time's names, wishes and notes on the new
-- one's page, mixed in with the people being lined up now. Officers asked for each
-- migration to keep its own: the list starts empty, and the columns are its own to
-- change without touching the ones an earlier migration was worked with.
--
-- A candidate and a column now carry `event_id`. The cells in `extra` still key on
-- column_id, so a column has to belong to the same migration as the candidates whose
-- cells it holds; copying a column gives it a new id.
--
-- A new migration starts with the previous one's columns (definitions, never the
-- cells): officers built them up for a reason, and the next window asks the same
-- questions. The very first one starts with Notes, as 0293's table did.
--
-- Deleting a migration deletes what was kept for it.
--
-- What is already written: each candidate goes to the first migration whose baseline
-- is at or after the moment it was added (people are lined up for the move ahead),
-- and anyone added after every baseline to the newest. Every migration gets a copy of
-- the columns as they stand, and each candidate's cells are re-keyed to its own
-- migration's copies. Candidates with no migration to hang on get one made for them.

-- The old indexes said "one per name" and "one per label" across everything; the
-- copies below would collide with them.
drop index public.migration_candidates_query_idx;
drop index public.migration_candidate_columns_label_idx;

alter table public.migration_candidates
  add column event_id uuid references public.migration_events (event_id) on delete cascade;
alter table public.migration_candidate_columns
  add column event_id uuid references public.migration_events (event_id) on delete cascade;

-- The backfill rewrites rows it does not mean to judge: an alliance that has since
-- moved off 580 would fail the wish check, and updated_at would say everyone was
-- edited today.
alter table public.migration_candidates disable trigger migration_candidates_check;

do $$
begin
  if exists (select 1 from public.migration_candidates)
     and not exists (select 1 from public.migration_events) then
    insert into public.migration_events (name, baseline_at)
    values ('Candidates kept before migrations were separate', now());
  end if;
end;
$$;

update public.migration_candidates c
   set event_id = coalesce(
     (select e.event_id from public.migration_events e
       where e.baseline_at >= c.created_at
       order by e.baseline_at asc, e.created_at asc
       limit 1),
     (select e.event_id from public.migration_events e
       order by e.baseline_at desc, e.created_at desc
       limit 1))
 where c.event_id is null;

create temporary table candidate_column_copy as
select c.column_id as old_id, e.event_id, gen_random_uuid() as new_id
  from public.migration_candidate_columns c
  cross join public.migration_events e;

insert into public.migration_candidate_columns
  (column_id, event_id, label, sort_order, kind, options, created_at, created_by)
select m.new_id, m.event_id, c.label, c.sort_order, c.kind, c.options, c.created_at, c.created_by
  from candidate_column_copy m
  join public.migration_candidate_columns c on c.column_id = m.old_id;

-- Keys that name no column (a column deleted before today) are kept as they are:
-- nothing reads them, as before.
update public.migration_candidates c
   set extra = (
     select coalesce(jsonb_object_agg(coalesce(m.new_id::text, x.key), x.value), '{}'::jsonb)
       from jsonb_each(c.extra) x
       left join candidate_column_copy m
         on m.old_id::text = x.key and m.event_id = c.event_id)
 where c.extra <> '{}'::jsonb;

delete from public.migration_candidate_columns where event_id is null;

drop table candidate_column_copy;

alter table public.migration_candidates enable trigger migration_candidates_check;

alter table public.migration_candidates alter column event_id set not null;
alter table public.migration_candidate_columns alter column event_id set not null;

-- Lead with the migration: every read filters on it, and the same name may be lined up
-- again next time.
create unique index migration_candidates_query_idx
  on public.migration_candidates (event_id, lower(btrim(query)));
create unique index migration_candidate_columns_label_idx
  on public.migration_candidate_columns (event_id, lower(btrim(label)));

-- Invoker's rights: whoever may add a migration (migration.manage) may also read and
-- write its columns, under the same policy.
create function public.migration_event_columns()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  previous uuid;
begin
  select e.event_id into previous
    from public.migration_events e
   where e.event_id <> new.event_id
   order by e.baseline_at desc, e.created_at desc
   limit 1;
  if previous is null then
    insert into public.migration_candidate_columns (event_id, label, sort_order, kind)
    values (new.event_id, 'Notes', 10, 'note');
  else
    insert into public.migration_candidate_columns (event_id, label, sort_order, kind, options)
    select new.event_id, c.label, c.sort_order, c.kind, c.options
      from public.migration_candidate_columns c
     where c.event_id = previous;
  end if;
  return null;
end;
$$;

revoke all on function public.migration_event_columns() from public, anon, authenticated;

create trigger migration_event_columns
  after insert on public.migration_events
  for each row execute function public.migration_event_columns();

comment on column public.migration_candidates.event_id is
  'The migration this candidate is lined up for (0384); each migration keeps its own list.';
comment on column public.migration_candidate_columns.event_id is
  'The migration whose candidate table has this column (0384). A new migration starts '
  'with a copy of the previous one''s columns.';
