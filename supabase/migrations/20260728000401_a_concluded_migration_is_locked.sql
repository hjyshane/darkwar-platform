-- 0401: a concluded migration can be locked.
--
-- Once a migration has happened, its two instants and the list it was worked with are
-- the record of it: the before/after boards read those instants, and the candidate
-- list says who we lined up and what came of it. Officers asked for that record to be
-- frozen, so that nobody edits or deletes it by mistake while working the next one.
--
-- A lock is `locked_at` on the migration (who in `locked_by`). While it is set:
--   - the name, baseline and settled time cannot change, and the migration cannot be
--     deleted (deleting would take its list with it, 0384);
--   - its candidates and columns cannot be added, changed or removed.
-- Whoever may manage migrations (migration.manage, 0186) may lock and unlock: the lock
-- is against accidents, not against the officers. Unlocking is an update that clears
-- locked_at and changes nothing else: any update of a locked row that changes a field is
-- refused, unlocking or not, so an edit to the record is always a second, deliberate step.
--
-- Enforced by triggers, not by narrowing the RLS policies: a policy would turn a
-- refused update or delete into a silent "0 rows", and the form would look saved.
-- Reads are untouched.
--
-- Writes made by other triggers and by foreign-key actions are let through
-- (pg_trigger_depth() > 1): an alliance that goes away still clears the "580 alliance"
-- cell that pointed at it (0293's `on delete set null`), and a locked migration's rows
-- are never reached by the cascade from deleting a migration, because a locked one
-- cannot be deleted.
--
-- Nothing is locked by this migration: which ones are concluded is the officers' call.

alter table public.migration_events
  add column locked_at timestamptz,
  add column locked_by uuid;

comment on column public.migration_events.locked_at is
  'When the migration was locked (0401): while set, its name, times, candidates and '
  'columns cannot change and it cannot be deleted. Null = open.';
comment on column public.migration_events.locked_by is
  'Who locked it (0401), from auth.uid(). Null while open.';

create function public.migration_events_lock()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if old.locked_at is not null then
      raise exception 'migration "%" is locked: unlock it before deleting it', old.name;
    end if;
    return old;
  end if;

  if old.locked_at is not null
     and (new.name, new.baseline_at, new.settled_at)
         is distinct from (old.name, old.baseline_at, old.settled_at) then
    raise exception 'migration "%" is locked: unlock it before changing it', old.name;
  end if;

  if old.locked_at is not null and new.locked_at is not null then
    -- Staying locked keeps the original stamp, whatever the request sent.
    new.locked_at := old.locked_at;
    new.locked_by := old.locked_by;
  elsif old.locked_at is null and new.locked_at is not null then
    -- The server's clock and the caller, not what the client claims.
    new.locked_at := now();
    new.locked_by := auth.uid();
  else
    new.locked_by := null;
  end if;
  return new;
end;
$$;

revoke all on function public.migration_events_lock() from public, anon, authenticated;

create trigger migration_events_lock
  before update or delete on public.migration_events
  for each row execute function public.migration_events_lock();

-- Definer's rights for the one lookup: whether the row's migration is locked must not
-- depend on what the caller may read of migration_events.
--
-- The lookup is serialized with the lock itself. A plain read could see the committed
-- `locked_at = null` while an officer's lock is still in flight, and the list write would
-- then commit after the lock, changing a record that says it is frozen. FOR SHARE on the
-- parent row conflicts with the lock's update: whichever comes second waits for the first
-- to commit, and the check that follows is a new statement, so under read committed it
-- sees that commit.
create function public.migration_list_lock()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids uuid[];
  v_name text;
begin
  if pg_trigger_depth() > 1 then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  v_ids := case tg_op
             when 'INSERT' then array[new.event_id]
             when 'DELETE' then array[old.event_id]
             else array[old.event_id, new.event_id]
           end;

  perform 1
    from public.migration_events e
   where e.event_id = any (v_ids)
   order by e.event_id
     for share;

  select e.name into v_name
    from public.migration_events e
   where e.locked_at is not null
     and e.event_id = any (v_ids)
   limit 1;
  if v_name is not null then
    raise exception 'migration "%" is locked: its candidate list cannot be changed', v_name;
  end if;

  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

revoke all on function public.migration_list_lock() from public, anon, authenticated;

create trigger migration_candidates_lock
  before insert or update or delete on public.migration_candidates
  for each row execute function public.migration_list_lock();

create trigger migration_candidate_columns_lock
  before insert or update or delete on public.migration_candidate_columns
  for each row execute function public.migration_list_lock();
