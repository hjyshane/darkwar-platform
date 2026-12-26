-- 0448: capture_plans - which sites of the Season 4 map the alliance takes, on
-- which day, who goes, and which group each member is in.
--
-- Design: docs/superpowers/specs/2026-12-26-ragnarok-capture-plan-design.md
-- section 6.
--
-- THE PATTERN IS 0393 (Trade Shop war plans): `hive.plan` is the right to
-- plan; a save replaces the plan's contents whole, names the version it was
-- made from and is refused (PT409) when the plan has moved on, under a row
-- lock; delete is a flag, restorable for 30 days; a restored plan comes back a
-- draft; alliance scope as a restrictive policy plus the guard trigger.
--
-- WHAT DIFFERS. A plan belongs to a season and a camp. One plan per ALLIANCE
-- is live, whatever its season. A step is one site on one day, taken by us or
-- by an ally; an ally step has no groups and no people.
--
-- IT NEVER JUDGES A PLAN. Whether a site is open that day, adjacent, or within
-- the day's limit is the dashboard's to warn about; the database checks the
-- shape and the roster and nothing else. It does not know which site ids
-- exist, so a map change never needs a migration.

-- ---------------------------------------------------------------------------
-- Tables.

create table public.capture_plans (
  plan_id uuid primary key default gen_random_uuid(),
  -- Null means primary, as everywhere since 0192.
  alliance_id uuid references public.alliances (alliance_id) on delete cascade
    default public.active_alliance(),
  -- Day 1 is this season's start; no date is stored here.
  season_id int not null references public.seasons (season_id),
  camp int not null check (camp between 1 and 8),
  name text not null check (length(btrim(name)) > 0),
  is_live boolean not null default false,
  version int not null default 1,
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz not null default now(),
  edited_by uuid references auth.users (id) on delete set null,
  edited_by_name text,
  deleted_at timestamptz,
  deleted_by uuid references auth.users (id) on delete set null,
  deleted_by_name text
);

comment on table public.capture_plans is
  'A capture plan for one season and camp: its steps and groups. Several '
  'drafts, at most one live per alliance (0448).';
comment on column public.capture_plans.version is
  'Moves with every save. A save names the version it was made from and is '
  'refused (PT409) if it moved on.';

create unique index capture_plans_one_live
  on public.capture_plans (alliance_id) nulls not distinct
  where is_live and deleted_at is null;
create index capture_plans_alliance_idx
  on public.capture_plans (alliance_id, updated_at desc);

create table public.capture_plan_steps (
  step_id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.capture_plans (plan_id) on delete cascade,
  ordinal int not null check (ordinal >= 0),
  day int not null check (day between 1 and 63),
  site_id int not null check (site_id > 0),
  taken_by text not null check (taken_by in ('us', 'ally')),
  groups text[] not null default '{}' check (groups <@ array['A', 'B', 'C', 'D']),
  check (taken_by = 'us' or cardinality(groups) = 0),
  unique (plan_id, site_id),
  unique (plan_id, ordinal)
);

create table public.capture_plan_step_people (
  step_id uuid not null references public.capture_plan_steps (step_id) on delete cascade,
  player_id uuid not null references public.players (player_id) on delete cascade,
  primary key (step_id, player_id)
);

create index capture_plan_step_people_player_idx
  on public.capture_plan_step_people (player_id);

create table public.capture_plan_members (
  plan_id uuid not null references public.capture_plans (plan_id) on delete cascade,
  player_id uuid not null references public.players (player_id) on delete cascade,
  group_code text not null check (group_code in ('A', 'B', 'C', 'D')),
  primary key (plan_id, player_id)
);

comment on table public.capture_plan_members is
  'Which group each member is in, per capture plan (0448). Written only by '
  'save_capture_plan.';

-- ---------------------------------------------------------------------------
-- The actor trigger: what a forged insert says about version, live, deletion
-- and who made it is overwritten (as 0393). An explicit null alliance gets the
-- same value as an omitted one, the column's default, so the one-live index and
-- the take-down see one id per alliance.

create function public.capture_plans_set_actor()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.alliance_id := coalesce(new.alliance_id, public.active_alliance());
  new.created_by := auth.uid();
  new.version := 1;
  new.is_live := false;
  new.edited_at := now();
  new.edited_by := auth.uid();
  new.edited_by_name := internal.hive_actor_name();
  new.deleted_at := null;
  new.deleted_by := null;
  new.deleted_by_name := null;
  return new;
end;
$$;

revoke all on function public.capture_plans_set_actor() from public, anon, authenticated;

create trigger capture_plans_set_actor
  before insert on public.capture_plans
  for each row execute function public.capture_plans_set_actor();
create trigger capture_plans_set_updated_at
  before update on public.capture_plans
  for each row execute function public.set_updated_at();
create trigger guard_alliance
  before insert or update or delete on public.capture_plans
  for each row execute function public.guard_alliance_row();
create trigger capture_plans_notify
  after insert or update or delete on public.capture_plans
  for each statement execute function public.notify_topic_change('capture_plans');
create trigger capture_plan_steps_notify
  after insert or update or delete on public.capture_plan_steps
  for each statement execute function public.notify_topic_change('capture_plans');
create trigger capture_plan_step_people_notify
  after insert or update or delete on public.capture_plan_step_people
  for each statement execute function public.notify_topic_change('capture_plans');
create trigger capture_plan_members_notify
  after insert or update or delete on public.capture_plan_members
  for each statement execute function public.notify_topic_change('capture_plans');

-- ---------------------------------------------------------------------------
-- RLS. Members read the live plan; planners read everything they may restore.

alter table public.capture_plans enable row level security;
alter table public.capture_plan_steps enable row level security;
alter table public.capture_plan_step_people enable row level security;
alter table public.capture_plan_members enable row level security;

revoke all on public.capture_plans from anon, authenticated;
revoke all on public.capture_plan_steps from anon, authenticated;
revoke all on public.capture_plan_step_people from anon, authenticated;
revoke all on public.capture_plan_members from anon, authenticated;
grant select, insert on public.capture_plans to authenticated;
grant select on public.capture_plan_steps to authenticated;
grant select on public.capture_plan_step_people to authenticated;
grant select on public.capture_plan_members to authenticated;
grant all on public.capture_plans to service_role;
grant all on public.capture_plan_steps to service_role;
grant all on public.capture_plan_step_people to service_role;
grant all on public.capture_plan_members to service_role;

create policy member_read on public.capture_plans
  for select to authenticated
  using ((select public.current_app_role()) in ('member', 'officer', 'admin')
         and ((is_live and deleted_at is null)
              or (select public.has_permission('hive.plan'))));
create policy planner_insert on public.capture_plans
  for insert to authenticated
  with check ((select public.has_permission('hive.plan')));
create policy alliance_scope on public.capture_plans as restrictive
  for all to authenticated
  using (coalesce(alliance_id, (select public.primary_own_alliance()))
         is not distinct from (select public.active_alliance()))
  with check (coalesce(alliance_id, (select public.primary_own_alliance()))
              is not distinct from (select public.active_alliance()));

-- A child row is visible exactly when its parent is: the exists runs under the
-- parent's own policies.
create policy member_read on public.capture_plan_steps
  for select to authenticated
  using ((select public.current_app_role()) in ('member', 'officer', 'admin'));
create policy plan_scope on public.capture_plan_steps as restrictive
  for select to authenticated
  using (exists (select 1 from public.capture_plans p
                  where p.plan_id = capture_plan_steps.plan_id));
create policy member_read on public.capture_plan_members
  for select to authenticated
  using ((select public.current_app_role()) in ('member', 'officer', 'admin'));
create policy plan_scope on public.capture_plan_members as restrictive
  for select to authenticated
  using (exists (select 1 from public.capture_plans p
                  where p.plan_id = capture_plan_members.plan_id));
create policy member_read on public.capture_plan_step_people
  for select to authenticated
  using ((select public.current_app_role()) in ('member', 'officer', 'admin'));
create policy step_scope on public.capture_plan_step_people as restrictive
  for select to authenticated
  using (exists (select 1 from public.capture_plan_steps s
                  where s.step_id = capture_plan_step_people.step_id));

-- ---------------------------------------------------------------------------
-- The lock every write starts with; the alliance is judged before anything
-- can answer (0330).

create function internal.capture_plan_lock(p_plan_id uuid)
returns public.capture_plans
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan public.capture_plans;
begin
  if not public.has_permission('hive.plan') then
    raise exception 'changing a capture plan requires the hive.plan permission'
      using errcode = '42501';
  end if;
  select * into v_plan from public.capture_plans where plan_id = p_plan_id for update;
  if not found then
    raise exception 'no such plan' using errcode = 'P0002';
  end if;
  perform public.refuse_other_alliance(v_plan.alliance_id);
  return v_plan;
end;
$$;

create function internal.capture_plan_stamp(p_plan_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.capture_plans
     set edited_at = now(),
         edited_by = (select auth.uid()),
         edited_by_name = internal.hive_actor_name()
   where plan_id = p_plan_id;
$$;

-- Refuse (22023) anything in a save's two lists that is not what it should be,
-- so that the insert below never meets a cast error and never drops or coerces
-- a value. A step's `groups` and `people` may be missing or null: empty. Each
-- check is its own statement, because a later one relies on the earlier ones
-- having established the types.
create function internal.capture_plan_check(p_steps jsonb, p_members jsonb)
returns void
language plpgsql
immutable
set search_path = ''
as $$
declare
  c_uuid constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
  if p_steps is null or jsonb_typeof(p_steps) <> 'array' then
    raise exception 'the steps must be a json array of {day, site_id, taken_by, groups, people}'
      using errcode = '22023';
  end if;
  if p_members is null or jsonb_typeof(p_members) <> 'array' then
    raise exception 'the groups must be a json array of {player_id, group}'
      using errcode = '22023';
  end if;
  if jsonb_array_length(p_steps) > 500 then
    raise exception 'a plan holds at most 500 steps' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(p_steps || p_members) as e(v)
              where jsonb_typeof(e.v) <> 'object') then
    raise exception 'every step and every group member must be an object'
      using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_steps) as s(v)
     where case when jsonb_typeof(s.v -> 'day') is distinct from 'number' then true
                else (s.v ->> 'day')::numeric not between 1 and 63
                     or (s.v ->> 'day')::numeric % 1 <> 0 end
  ) then
    raise exception 'every step needs a day from 1 to 63' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_steps) as s(v)
     where case when jsonb_typeof(s.v -> 'site_id') is distinct from 'number' then true
                else (s.v ->> 'site_id')::numeric not between 1 and 2147483647
                     or (s.v ->> 'site_id')::numeric % 1 <> 0 end
  ) then
    raise exception 'every step needs a site' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_steps) as s(v)
     where jsonb_typeof(s.v -> 'taken_by') is distinct from 'string'
        or s.v ->> 'taken_by' not in ('us', 'ally')
  ) then
    raise exception 'a step is taken by us or by an ally' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_steps) as s(v)
     where coalesce(jsonb_typeof(s.v -> 'groups'), 'null') not in ('array', 'null')
        or coalesce(jsonb_typeof(s.v -> 'people'), 'null') not in ('array', 'null')
  ) then
    raise exception 'a step''s groups and people must be arrays' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_steps) as s(v)
     cross join lateral jsonb_array_elements(
       case jsonb_typeof(s.v -> 'groups') when 'array' then s.v -> 'groups' else '[]' end) as g(x)
     where jsonb_typeof(g.x) <> 'string' or g.x #>> '{}' not in ('A', 'B', 'C', 'D')
  ) then
    raise exception 'the groups are A, B, C and D' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_steps) as s(v)
     cross join lateral jsonb_array_elements(
       case jsonb_typeof(s.v -> 'people') when 'array' then s.v -> 'people' else '[]' end) as h(x)
     where jsonb_typeof(h.x) <> 'string' or h.x #>> '{}' !~* c_uuid
  ) then
    raise exception 'a step''s people must be player ids' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_members) as m(v)
     where jsonb_typeof(m.v -> 'player_id') is distinct from 'string'
        or m.v ->> 'player_id' !~* c_uuid
        or jsonb_typeof(m.v -> 'group') is distinct from 'string'
        or m.v ->> 'group' not in ('A', 'B', 'C', 'D')
  ) then
    raise exception 'every group member needs a player id and a group of A, B, C or D'
      using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_steps) as s(v)
     where s.v ->> 'taken_by' = 'ally'
       and (jsonb_array_length(case jsonb_typeof(s.v -> 'groups')
              when 'array' then s.v -> 'groups' else '[]' end) > 0
            or jsonb_array_length(case jsonb_typeof(s.v -> 'people')
              when 'array' then s.v -> 'people' else '[]' end) > 0)
  ) then
    raise exception 'an ally''s step has no groups and no people' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_steps) as s(v)
     group by (s.v ->> 'site_id')::numeric having count(*) > 1
  ) then
    raise exception 'a site is taken once in a plan' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_steps) with ordinality as s(v, n)
     cross join lateral jsonb_array_elements_text(
       case jsonb_typeof(s.v -> 'people') when 'array' then s.v -> 'people' else '[]' end) as h(x)
     group by s.n, h.x::uuid having count(*) > 1
  ) then
    raise exception 'a player appears twice in one step' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_members) as m(v)
     group by (m.v ->> 'player_id')::uuid having count(*) > 1
  ) then
    raise exception 'a player is in one group' using errcode = '22023';
  end if;
end;
$$;

revoke all on function internal.capture_plan_lock(uuid) from public, anon, authenticated;
revoke all on function internal.capture_plan_stamp(uuid) from public, anon, authenticated;
revoke all on function internal.capture_plan_check(jsonb, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Save the whole plan in one checked write.
--
-- p_steps: [{day, site_id, taken_by, groups, people}], in list order (the index
-- is the step's ordinal). p_members: [{player_id, group}]. Both replace what
-- was there. A null name, season or camp leaves it unchanged, as 0393's name.
--
-- ON THE ROSTER NOW, judged at write time, for step people and group members
-- alike: a player who left is refused, and the editor drops them from its draft
-- before saving.

create function public.save_capture_plan(
  p_plan_id uuid,
  p_version int,
  p_name text,
  p_season_id int,
  p_camp int,
  p_steps jsonb,
  p_members jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan public.capture_plans;
  v_alliance uuid;
  v_stranger uuid;
begin
  v_plan := internal.capture_plan_lock(p_plan_id);
  if v_plan.deleted_at is not null then
    raise exception 'this plan was deleted' using errcode = 'P0002';
  end if;
  if p_version is distinct from v_plan.version then
    raise exception 'somebody else saved this plan after you opened it'
      using errcode = 'PT409';
  end if;
  if p_name is not null and length(btrim(p_name)) = 0 then
    raise exception 'a plan needs a name' using errcode = '22023';
  end if;
  if p_season_id is not null
     and not exists (select 1 from public.seasons where season_id = p_season_id) then
    raise exception 'no such season' using errcode = '22023';
  end if;
  if p_camp is not null and p_camp not between 1 and 8 then
    raise exception 'the camps are 1 to 8' using errcode = '22023';
  end if;
  perform internal.capture_plan_check(p_steps, p_members);

  v_alliance := coalesce(v_plan.alliance_id, public.primary_own_alliance());
  select x.player_id into v_stranger
    from (
      select h.x::uuid as player_id
        from jsonb_array_elements(p_steps) as s(v)
       cross join lateral jsonb_array_elements_text(
         case jsonb_typeof(s.v -> 'people') when 'array' then s.v -> 'people' else '[]' end) as h(x)
      union all
      select (m.v ->> 'player_id')::uuid from jsonb_array_elements(p_members) as m(v)
    ) x
   where not exists (
     select 1 from public.alliance_roster_latest r
      where r.alliance_id = v_alliance and r.player_id = x.player_id)
   limit 1;
  if v_stranger is not null then
    raise exception 'only a member on the roster now can be placed (player %)', v_stranger
      using errcode = '22023';
  end if;

  -- The steps' people go with the steps.
  delete from public.capture_plan_steps where plan_id = p_plan_id;
  delete from public.capture_plan_members where plan_id = p_plan_id;

  insert into public.capture_plan_steps (plan_id, ordinal, day, site_id, taken_by, groups)
  select p_plan_id, (s.n - 1)::int, (s.v ->> 'day')::numeric::int,
         (s.v ->> 'site_id')::numeric::int, s.v ->> 'taken_by',
         array(select jsonb_array_elements_text(
           case jsonb_typeof(s.v -> 'groups') when 'array' then s.v -> 'groups' else '[]' end))
    from jsonb_array_elements(p_steps) with ordinality as s(v, n);

  insert into public.capture_plan_step_people (step_id, player_id)
  select st.step_id, h.x::uuid
    from jsonb_array_elements(p_steps) with ordinality as s(v, n)
   cross join lateral jsonb_array_elements_text(
     case jsonb_typeof(s.v -> 'people') when 'array' then s.v -> 'people' else '[]' end) as h(x)
    join public.capture_plan_steps st
      on st.plan_id = p_plan_id and st.ordinal = s.n - 1;

  insert into public.capture_plan_members (plan_id, player_id, group_code)
  select p_plan_id, (m.v ->> 'player_id')::uuid, m.v ->> 'group'
    from jsonb_array_elements(p_members) as m(v);

  update public.capture_plans
     set name = coalesce(btrim(p_name), name),
         season_id = coalesce(p_season_id, season_id),
         camp = coalesce(p_camp, camp),
         version = version + 1
   where plan_id = p_plan_id;
  perform internal.capture_plan_stamp(p_plan_id);

  return (
    select jsonb_build_object(
             'version', p.version,
             'edited_at', p.edited_at,
             'edited_by_name', p.edited_by_name)
      from public.capture_plans p
     where p.plan_id = p_plan_id);
end;
$$;

-- Make a plan the live one, taking down whichever plan of the alliance was, of
-- any season. Not an edit: no version check.
create function public.make_capture_plan_live(p_plan_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan public.capture_plans;
begin
  v_plan := internal.capture_plan_lock(p_plan_id);
  if v_plan.deleted_at is not null then
    raise exception 'this plan was deleted' using errcode = 'P0002';
  end if;
  if v_plan.is_live then
    return;
  end if;
  update public.capture_plans
     set is_live = false
   where alliance_id is not distinct from v_plan.alliance_id
     and is_live
     and plan_id <> p_plan_id;
  update public.capture_plans set is_live = true where plan_id = p_plan_id;
end;
$$;

create function public.delete_capture_plan(p_plan_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan public.capture_plans;
begin
  v_plan := internal.capture_plan_lock(p_plan_id);
  if v_plan.deleted_at is not null then
    return;
  end if;
  update public.capture_plans
     set deleted_at = now(),
         deleted_by = (select auth.uid()),
         deleted_by_name = internal.hive_actor_name(),
         is_live = false
   where plan_id = p_plan_id;
end;
$$;

-- Restore comes back NOT live: another plan may have gone live meanwhile.
create function public.restore_capture_plan(p_plan_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan public.capture_plans;
begin
  v_plan := internal.capture_plan_lock(p_plan_id);
  if v_plan.deleted_at is not null then
    update public.capture_plans
       set deleted_at = null, deleted_by = null, deleted_by_name = null
     where plan_id = p_plan_id;
    perform internal.capture_plan_stamp(p_plan_id);
  end if;
  return (
    select jsonb_build_object(
             'version', p.version,
             'edited_at', p.edited_at,
             'edited_by_name', p.edited_by_name)
      from public.capture_plans p
     where p.plan_id = p_plan_id);
end;
$$;

revoke all on function public.save_capture_plan(uuid, int, text, int, int, jsonb, jsonb) from public, anon;
revoke all on function public.make_capture_plan_live(uuid) from public, anon;
revoke all on function public.delete_capture_plan(uuid) from public, anon;
revoke all on function public.restore_capture_plan(uuid) from public, anon;
grant execute on function public.save_capture_plan(uuid, int, text, int, int, jsonb, jsonb) to authenticated;
grant execute on function public.make_capture_plan_live(uuid) to authenticated;
grant execute on function public.delete_capture_plan(uuid) to authenticated;
grant execute on function public.restore_capture_plan(uuid) to authenticated;

create function internal.purge_deleted_capture_plans()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_removed int;
begin
  delete from public.capture_plans where deleted_at < now() - interval '30 days';
  get diagnostics v_removed = row_count;
  return v_removed;
end;
$$;

revoke all on function internal.purge_deleted_capture_plans() from public, anon, authenticated;

select cron.schedule(
  'capture-plan-purge-deleted',
  '53 3 * * *',
  $$ select internal.purge_deleted_capture_plans(); $$);
