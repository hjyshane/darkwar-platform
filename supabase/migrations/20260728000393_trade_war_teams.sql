-- 0393: trade_war_plans - Trade Shop war teams planned ahead, who said they
-- cannot come, and who is usually online at the war's hour.
--
-- Design: docs/superpowers/specs/2026-12-11-trade-shop-teams-design.md.
--
-- Asked for on 2026-12-11, after a one-off list built from production the
-- same day: the Trade Shop war runs Mon/Wed/Fri at 12:00 server time (14:00
-- UTC) for about an hour, level 1 shops Monday, 2 Wednesday, 3 Friday, on our
-- server and on an expedition server. The owner wants the teams built ahead,
-- each led by an i5 (headquarters 55), the strongest on the expedition, each
-- member given a coordinate round the shop, members able to say they cannot
-- come, and the plan readable by the members it places.
--
-- WHAT IS HERE.
--  * trade_war_plans / _teams / _assignments: a plan per level (several
--    drafts, one live), its teams (a server and the shop's coordinate), and one
--    row per placed person: team, leader or not, and the base's offset from
--    the shop's centre (null = standing by). Offsets, not slot names: the
--    sealing ring and the outer ring are generated in the dashboard
--    (features/tradeShop/geometry.ts), as Black Gold keeps its battlefield
--    there, and a hand-placed base later needs no migration.
--  * trade_war_absences: (alliance, player, war date), written only through
--    set_trade_war_absence by the player's own account or a planner.
--  * trade_war_candidates(): officers' read of each member's HQ level, arena
--    power and the dates they were seen in the war's window.
--
-- BLACK GOLD'S RULES, COPIED (0331, itself copied from the hive): `hive.plan`
-- is the right to plan; a save names the version it was made from and is
-- refused (PT409) when the plan has moved on, under a row lock; delete is a
-- flag, restorable for 30 days; one live plan per level, never a deleted
-- one; alliance scope as a restrictive policy plus the guard trigger, judged
-- before anything else can answer.
--
-- WHAT A MEMBER READS. Live plans and their teams and people, so a member
-- finds their own coordinate and who is with them. Not drafts, not deleted
-- plans, not the candidates read (online habits are officers', as 0389's), and
-- of the absences only their own characters'.
--
-- DELIBERATELY NOT HERE. Whether two bases overlap (the dashboard refuses
-- that with the Merchant tester's rules; the database only refuses two people
-- on the same centre). Attendance afterwards: the war itself is not captured.

-- ---------------------------------------------------------------------------
-- Plans.

create table public.trade_war_plans (
  plan_id uuid primary key default gen_random_uuid(),
  -- Null means primary, as everywhere since 0192.
  alliance_id uuid references public.alliances (alliance_id) on delete cascade
    default public.active_alliance(),
  -- The shop level, which is also the day: 1 Monday, 2 Wednesday, 3 Friday.
  level int not null check (level in (1, 2, 3)),
  name text not null check (length(btrim(name)) > 0),
  note text not null default '',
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

comment on table public.trade_war_plans is
  'A Trade Shop war plan for one shop level: its teams and who goes where. '
  'Several drafts per level, at most one live (0393).';
comment on column public.trade_war_plans.version is
  'Moves with every saved change to the name, note, teams or people. A save '
  'names the version it was made from and is refused (PT409) if it moved on.';

create unique index trade_war_plans_one_live_per_level
  on public.trade_war_plans (alliance_id, level) nulls not distinct
  where is_live and deleted_at is null;
create index trade_war_plans_alliance_level_idx
  on public.trade_war_plans (alliance_id, level, updated_at desc);

create table public.trade_war_teams (
  team_id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.trade_war_plans (plan_id) on delete cascade,
  ordinal int not null check (ordinal >= 0),
  -- The server the shop stands on: ours, or the expedition's.
  server_id int not null references public.servers (server_id),
  label text not null default '' check (length(label) <= 40),
  -- The shop's centre as typed into the game's coordinate box; both or neither.
  shop_x int check (shop_x between 0 and 2000),
  shop_y int check (shop_y between 0 and 2000),
  check ((shop_x is null) = (shop_y is null)),
  unique (plan_id, ordinal),
  -- For the assignments' composite key: a person's team is in their plan.
  unique (team_id, plan_id)
);

create table public.trade_war_assignments (
  assignment_id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.trade_war_plans (plan_id) on delete cascade,
  team_id uuid not null,
  player_id uuid not null references public.players (player_id) on delete cascade,
  is_leader boolean not null default false,
  -- The base's centre relative to the shop's; both null = standing by.
  dx int check (dx between -40 and 40),
  dy int check (dy between -40 and 40),
  ordinal int not null default 0,
  created_at timestamptz not null default now(),
  check ((dx is null) = (dy is null)),
  foreign key (team_id, plan_id)
    references public.trade_war_teams (team_id, plan_id) on delete cascade,
  -- A person holds one place in a plan.
  unique (plan_id, player_id)
);

create unique index trade_war_assignments_one_leader
  on public.trade_war_assignments (team_id) where is_leader;
create unique index trade_war_assignments_one_per_spot
  on public.trade_war_assignments (team_id, dx, dy) where dx is not null;
create index trade_war_assignments_player_idx on public.trade_war_assignments (player_id);

comment on table public.trade_war_assignments is
  'One person''s place in a Trade Shop war plan (0393): team, leader, and the '
  'base''s offset from the shop. Written only by save_trade_war_plan.';

-- ---------------------------------------------------------------------------
-- The actor trigger: what a forged insert says about version, live, deletion
-- and who made it is overwritten (as 0331).

create function public.trade_war_plans_set_actor()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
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

revoke all on function public.trade_war_plans_set_actor() from public, anon, authenticated;

create trigger trade_war_plans_set_actor
  before insert on public.trade_war_plans
  for each row execute function public.trade_war_plans_set_actor();
create trigger trade_war_plans_set_updated_at
  before update on public.trade_war_plans
  for each row execute function public.set_updated_at();
create trigger guard_alliance
  before insert or update or delete on public.trade_war_plans
  for each row execute function public.guard_alliance_row();
create trigger trade_war_plans_notify
  after insert or update or delete on public.trade_war_plans
  for each statement execute function public.notify_topic_change('trade_war_plans');
create trigger trade_war_teams_notify
  after insert or update or delete on public.trade_war_teams
  for each statement execute function public.notify_topic_change('trade_war_plans');
create trigger trade_war_assignments_notify
  after insert or update or delete on public.trade_war_assignments
  for each statement execute function public.notify_topic_change('trade_war_plans');

-- ---------------------------------------------------------------------------
-- RLS. Members read live plans; planners read everything they may restore.

alter table public.trade_war_plans enable row level security;
alter table public.trade_war_teams enable row level security;
alter table public.trade_war_assignments enable row level security;

-- revoke-then-grant: hosted default privileges give authenticated all (0207).
revoke all on public.trade_war_plans from anon, authenticated;
revoke all on public.trade_war_teams from anon, authenticated;
revoke all on public.trade_war_assignments from anon, authenticated;
grant select, insert on public.trade_war_plans to authenticated;
grant select on public.trade_war_teams to authenticated;
grant select on public.trade_war_assignments to authenticated;
grant all on public.trade_war_plans to service_role;
grant all on public.trade_war_teams to service_role;
grant all on public.trade_war_assignments to service_role;

create policy member_read on public.trade_war_plans
  for select to authenticated
  using ((select public.current_app_role()) in ('member', 'officer', 'admin')
         and ((is_live and deleted_at is null)
              or (select public.has_permission('hive.plan'))));
create policy planner_insert on public.trade_war_plans
  for insert to authenticated
  with check ((select public.has_permission('hive.plan')));
create policy alliance_scope on public.trade_war_plans as restrictive
  for all to authenticated
  using (coalesce(alliance_id, (select public.primary_own_alliance()))
         is not distinct from (select public.active_alliance()))
  with check (coalesce(alliance_id, (select public.primary_own_alliance()))
              is not distinct from (select public.active_alliance()));

-- A team or a person is visible exactly when its plan is: the exists runs
-- under the plan's own policies.
create policy member_read on public.trade_war_teams
  for select to authenticated
  using ((select public.current_app_role()) in ('member', 'officer', 'admin'));
create policy plan_scope on public.trade_war_teams as restrictive
  for select to authenticated
  using (exists (select 1 from public.trade_war_plans p
                  where p.plan_id = trade_war_teams.plan_id));
create policy member_read on public.trade_war_assignments
  for select to authenticated
  using ((select public.current_app_role()) in ('member', 'officer', 'admin'));
create policy plan_scope on public.trade_war_assignments as restrictive
  for select to authenticated
  using (exists (select 1 from public.trade_war_plans p
                  where p.plan_id = trade_war_assignments.plan_id));

-- ---------------------------------------------------------------------------
-- The lock every write starts with; the alliance is judged before anything
-- can answer (0330).

create function internal.trade_war_plan_lock(p_plan_id uuid)
returns public.trade_war_plans
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan public.trade_war_plans;
begin
  if not public.has_permission('hive.plan') then
    raise exception 'changing a Trade Shop plan requires the hive.plan permission'
      using errcode = '42501';
  end if;
  select * into v_plan from public.trade_war_plans where plan_id = p_plan_id for update;
  if not found then
    raise exception 'no such plan' using errcode = 'P0002';
  end if;
  perform public.refuse_other_alliance(v_plan.alliance_id);
  return v_plan;
end;
$$;

create function internal.trade_war_plan_stamp(p_plan_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.trade_war_plans
     set edited_at = now(),
         edited_by = (select auth.uid()),
         edited_by_name = internal.hive_actor_name()
   where plan_id = p_plan_id;
$$;

revoke all on function internal.trade_war_plan_lock(uuid) from public, anon, authenticated;
revoke all on function internal.trade_war_plan_stamp(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Save the whole plan in one checked write.
--
-- p_teams: [{server_id, label, shop_x, shop_y}], in order (the index is the
-- team's ordinal). p_assignments: [{team, player_id, is_leader, dx, dy}],
-- `team` being an index into p_teams. Both replace what was there. A null
-- name or note leaves it unchanged.
--
-- ON THE ROSTER NOW, judged at write time: a player who left is refused, and
-- the editor drops them from its draft before saving (as Black Gold does with
-- a starter who became a substitute).

create function public.save_trade_war_plan(
  p_plan_id uuid,
  p_version int,
  p_name text,
  p_note text,
  p_teams jsonb,
  p_assignments jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan public.trade_war_plans;
  v_alliance uuid;
  v_team_count int;
  v_stranger uuid;
begin
  v_plan := internal.trade_war_plan_lock(p_plan_id);
  if v_plan.deleted_at is not null then
    raise exception 'this plan was deleted' using errcode = 'P0002';
  end if;
  if p_version is distinct from v_plan.version then
    raise exception 'somebody else saved this plan after you opened it'
      using errcode = 'PT409';
  end if;
  if p_teams is null or jsonb_typeof(p_teams) <> 'array' then
    raise exception 'the teams must be a json array of {server_id, label, shop_x, shop_y}'
      using errcode = '22023';
  end if;
  if p_assignments is null or jsonb_typeof(p_assignments) <> 'array' then
    raise exception 'the people must be a json array of {team, player_id, is_leader, dx, dy}'
      using errcode = '22023';
  end if;
  if p_name is not null and length(btrim(p_name)) = 0 then
    raise exception 'a plan needs a name' using errcode = '22023';
  end if;
  v_team_count := jsonb_array_length(p_teams);
  if v_team_count > 20 then
    raise exception 'a plan holds at most 20 teams' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_assignments) as a(team int)
     where a.team is null or a.team < 0 or a.team >= v_team_count
  ) then
    raise exception 'every person needs a team that is in this save' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_assignments) as a(player_id uuid)
     group by a.player_id having count(*) > 1 or a.player_id is null
  ) then
    raise exception 'a player appears twice, or without an id, in one save'
      using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_assignments) as a(team int, is_leader boolean)
     where a.is_leader
     group by a.team having count(*) > 1
  ) then
    raise exception 'a team has one leader' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_assignments) as a(team int, dx int, dy int)
     where a.dx is not null or a.dy is not null
     group by a.team, a.dx, a.dy having count(*) > 1
  ) then
    raise exception 'two people on the same spot of one team' using errcode = '22023';
  end if;

  v_alliance := coalesce(v_plan.alliance_id, public.primary_own_alliance());
  select a.player_id into v_stranger
    from jsonb_to_recordset(p_assignments) as a(player_id uuid)
   where not exists (
     select 1 from public.alliance_roster_latest r
      where r.alliance_id = v_alliance and r.player_id = a.player_id)
   limit 1;
  if v_stranger is not null then
    raise exception 'only a member on the roster now can be placed (player %)', v_stranger
      using errcode = '22023';
  end if;

  delete from public.trade_war_teams where plan_id = p_plan_id;
  insert into public.trade_war_teams (plan_id, ordinal, server_id, label, shop_x, shop_y)
  select p_plan_id, (t.ordinality - 1)::int, (t.value ->> 'server_id')::int,
         left(btrim(coalesce(t.value ->> 'label', '')), 40),
         (t.value ->> 'shop_x')::int, (t.value ->> 'shop_y')::int
    from jsonb_array_elements(p_teams) with ordinality as t(value, ordinality);

  insert into public.trade_war_assignments
    (plan_id, team_id, player_id, is_leader, dx, dy, ordinal)
  select p_plan_id, tm.team_id, a.player_id, coalesce(a.is_leader, false), a.dx, a.dy,
         (e.ordinality - 1)::int
    from jsonb_array_elements(p_assignments) with ordinality as e(value, ordinality)
    cross join lateral jsonb_to_record(e.value)
           as a(team int, player_id uuid, is_leader boolean, dx int, dy int)
    join public.trade_war_teams tm
      on tm.plan_id = p_plan_id and tm.ordinal = a.team;

  update public.trade_war_plans
     set name = coalesce(btrim(p_name), name),
         note = coalesce(p_note, note),
         version = version + 1
   where plan_id = p_plan_id;
  perform internal.trade_war_plan_stamp(p_plan_id);

  return (
    select jsonb_build_object(
             'version', p.version,
             'edited_at', p.edited_at,
             'edited_by_name', p.edited_by_name)
      from public.trade_war_plans p
     where p.plan_id = p_plan_id);
end;
$$;

-- Make a plan the live one for its level. Not an edit: no version check.
create function public.make_trade_war_plan_live(p_plan_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan public.trade_war_plans;
begin
  v_plan := internal.trade_war_plan_lock(p_plan_id);
  if v_plan.deleted_at is not null then
    raise exception 'this plan was deleted' using errcode = 'P0002';
  end if;
  if v_plan.is_live then
    return;
  end if;
  update public.trade_war_plans
     set is_live = false
   where alliance_id is not distinct from v_plan.alliance_id
     and level = v_plan.level
     and is_live
     and plan_id <> p_plan_id;
  update public.trade_war_plans set is_live = true where plan_id = p_plan_id;
end;
$$;

create function public.delete_trade_war_plan(p_plan_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan public.trade_war_plans;
begin
  v_plan := internal.trade_war_plan_lock(p_plan_id);
  if v_plan.deleted_at is not null then
    return;
  end if;
  update public.trade_war_plans
     set deleted_at = now(),
         deleted_by = (select auth.uid()),
         deleted_by_name = internal.hive_actor_name(),
         is_live = false
   where plan_id = p_plan_id;
end;
$$;

-- Restore comes back NOT live: another plan may have gone live meanwhile.
create function public.restore_trade_war_plan(p_plan_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan public.trade_war_plans;
begin
  v_plan := internal.trade_war_plan_lock(p_plan_id);
  if v_plan.deleted_at is not null then
    update public.trade_war_plans
       set deleted_at = null, deleted_by = null, deleted_by_name = null
     where plan_id = p_plan_id;
    perform internal.trade_war_plan_stamp(p_plan_id);
  end if;
  return (
    select jsonb_build_object(
             'version', p.version,
             'edited_at', p.edited_at,
             'edited_by_name', p.edited_by_name)
      from public.trade_war_plans p
     where p.plan_id = p_plan_id);
end;
$$;

revoke all on function public.save_trade_war_plan(uuid, int, text, text, jsonb, jsonb) from public, anon;
revoke all on function public.make_trade_war_plan_live(uuid) from public, anon;
revoke all on function public.delete_trade_war_plan(uuid) from public, anon;
revoke all on function public.restore_trade_war_plan(uuid) from public, anon;
grant execute on function public.save_trade_war_plan(uuid, int, text, text, jsonb, jsonb) to authenticated;
grant execute on function public.make_trade_war_plan_live(uuid) to authenticated;
grant execute on function public.delete_trade_war_plan(uuid) to authenticated;
grant execute on function public.restore_trade_war_plan(uuid) to authenticated;

create function internal.purge_deleted_trade_war_plans()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_removed int;
begin
  delete from public.trade_war_plans where deleted_at < now() - interval '30 days';
  get diagnostics v_removed = row_count;
  return v_removed;
end;
$$;

revoke all on function internal.purge_deleted_trade_war_plans() from public, anon, authenticated;

select cron.schedule(
  'trade-war-plan-purge-deleted',
  '47 3 * * *',
  $$ select internal.purge_deleted_trade_war_plans(); $$);

-- ---------------------------------------------------------------------------
-- "I can't come": one row per player per war date.

create table public.trade_war_absences (
  alliance_id uuid not null references public.alliances (alliance_id) on delete cascade,
  player_id uuid not null references public.players (player_id) on delete cascade,
  -- The game date (server time, UTC-2) of the war.
  war_date date not null,
  set_by uuid references auth.users (id) on delete set null,
  set_by_name text,
  created_at timestamptz not null default now(),
  primary key (alliance_id, player_id, war_date)
);

create index trade_war_absences_date_idx on public.trade_war_absences (alliance_id, war_date);

comment on table public.trade_war_absences is
  'Who said they cannot come to a Trade Shop war, by game date (0393). Written '
  'only by set_trade_war_absence: the player''s own account or a planner.';

alter table public.trade_war_absences enable row level security;
revoke all on public.trade_war_absences from anon, authenticated;
grant select on public.trade_war_absences to authenticated;
grant all on public.trade_war_absences to service_role;

-- A planner reads the alliance's; anybody else only their own characters'.
create policy own_or_planner_read on public.trade_war_absences
  for select to authenticated
  using ((select public.current_app_role()) in ('member', 'officer', 'admin')
         and ((select public.has_permission('hive.plan'))
              or exists (select 1 from public.user_players up
                          where up.player_id = trade_war_absences.player_id
                            and up.user_id = (select auth.uid()))));
create policy alliance_scope on public.trade_war_absences as restrictive
  for all to authenticated
  using (alliance_id = (select public.active_alliance()))
  with check (alliance_id = (select public.active_alliance()));

create trigger trade_war_absences_notify
  after insert or update or delete on public.trade_war_absences
  for each statement execute function public.notify_topic_change('trade_war_plans');

-- Mark or clear one absence for the alliance being viewed. The player's own
-- account (user_players) or a planner; the player on the roster now; a war
-- date from today (game time) up to two months ahead.
create function public.set_trade_war_absence(p_player_id uuid, p_war_date date, p_absent boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_alliance uuid := public.active_alliance();
  v_today date := ((now() at time zone 'UTC') - interval '2 hours')::date;
begin
  if public.current_app_role() not in ('member', 'officer', 'admin')
     or not (public.has_permission('hive.plan')
             or exists (select 1 from public.user_players up
                         where up.player_id = p_player_id
                           and up.user_id = (select auth.uid()))) then
    raise exception 'only the player or a planner can say they cannot come'
      using errcode = '42501';
  end if;
  if v_alliance is null or not exists (
    select 1 from public.alliance_roster_latest r
     where r.alliance_id = v_alliance and r.player_id = p_player_id) then
    raise exception 'that player is not on this alliance''s roster' using errcode = '22023';
  end if;
  if p_war_date is null or p_war_date < v_today or p_war_date > v_today + 62 then
    raise exception 'a war date from today up to two months ahead' using errcode = '22023';
  end if;
  if coalesce(p_absent, false) then
    insert into public.trade_war_absences (alliance_id, player_id, war_date, set_by, set_by_name)
    values (v_alliance, p_player_id, p_war_date, auth.uid(), internal.hive_actor_name())
    on conflict (alliance_id, player_id, war_date) do nothing;
  else
    delete from public.trade_war_absences
     where alliance_id = v_alliance and player_id = p_player_id and war_date = p_war_date;
  end if;
end;
$$;

revoke all on function public.set_trade_war_absence(uuid, date, boolean) from public, anon;
grant execute on function public.set_trade_war_absence(uuid, date, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- Who is usually online at the war's hour, and how strong.
--
-- One row per current member of the alliance being viewed. A MARK is an
-- instant the member was certainly in the game: a roster sweep that found
-- them online, the logout a sweep reported, joining or leading a rally
-- (the first time that march was seen), or a teleport. `window_dates` are the
-- UTC dates with a mark between p_from_minute and p_to_minute of the UTC day
-- (default 13:40-15:00, server 11:40-13:00: from twenty minutes before the
-- 14:00 start to its end). A floor, as 0389's: a session between sweeps
-- leaves nothing.
--
-- Checked against the one-off list of 2026-12-11 (log/2026-12.md), which
-- read the same four sources over 11-09..12-11 for CBFW.
--
-- Arena power is the newest arena defence deck with a power
-- (arena_entries_player_captured_idx, as 0387): the owner's "squad 1 power".
--
-- OFFICERS ONLY, SECURITY DEFINER, for 0389's reasons: `offline_since` is
-- outside 0016's column grant, a member reads only their own roster history
-- (0066), and the hours a member keeps are what an officer planning a battle
-- asked for and nobody else needs.

create function public.trade_war_candidates(
  p_days int default 28,
  p_from_minute int default 820,
  p_to_minute int default 900
)
returns table (
  player_id uuid,
  game_uid bigint,
  name text,
  member_rank int,
  hq_level int,
  power bigint,
  arena_power bigint,
  arena_seen_at timestamptz,
  -- The first time this alliance's roster held them in the range (null when
  -- not at all, e.g. a roster read before the range only).
  joined_at timestamptz,
  -- How many UTC dates had any mark at all, at any hour.
  days_seen int,
  window_dates date[]
)
language sql
stable
security definer
set search_path = ''
as $$
  with
  bounds as (
    select now() - make_interval(days => p_days) as f, now() as t
    where p_days between 1 and 92
      and p_from_minute between 0 and 1439
      and p_to_minute between 1 and 1440
      and p_to_minute > p_from_minute
      and (select public.current_app_role()) in ('officer', 'admin')
  ),
  alliance as (
    select public.active_alliance() as alliance_id
     where exists (select 1 from bounds)
  ),
  members as (
    select r.player_id, r.game_uid, r.server_id, r.name, r.member_rank, r.hq_level, r.power
      from public.alliance_roster_latest r
     where r.alliance_id = (select alliance_id from alliance)
  ),
  sweeps as (
    select s.player_id, s.alliance_id, s.captured_at, s.online_state, s.offline_since
      from members m
      join public.alliance_member_snapshots s on s.player_id = m.player_id
      cross join bounds b
     where s.captured_at >= b.f and s.captured_at < b.t
       and not s.presence_redacted
  ),
  rallies as (
    select m.player_id, min(s.captured_at) as at
      from members m
      join public.alliance_march_snapshots s
        on s.server_id = m.server_id and s.game_uid = m.game_uid
      cross join bounds b
     where s.captured_at >= b.f and s.captured_at < b.t
     group by m.player_id, s.rally_uuid, s.is_leader
  ),
  marks as (
    select x.player_id, case when x.online_state = 'online' then x.captured_at end as at
      from sweeps x
    union all
    select x.player_id, x.offline_since from sweeps x
    union all
    select r.player_id, r.at from rallies r
    union all
    select p.player_id, p.captured_at
      from members m
      join public.player_relocations p on p.player_id = m.player_id
      cross join bounds b
     where p.captured_at >= b.f and p.captured_at < b.t
  ),
  dated as (
    select k.player_id,
           (k.at at time zone 'UTC')::date as day,
           extract(hour from k.at at time zone 'UTC')::int * 60
             + extract(minute from k.at at time zone 'UTC')::int as minute
      from marks k
      cross join bounds b
     where k.at >= b.f and k.at < b.t
  ),
  folded as (
    select d.player_id,
           count(distinct d.day)::int as days_seen,
           array_agg(distinct d.day order by d.day)
             filter (where d.minute >= p_from_minute and d.minute < p_to_minute) as window_dates
      from dated d
     group by d.player_id
  ),
  joined as (
    select x.player_id, min(x.captured_at) as joined_at
      from sweeps x
     where x.alliance_id = (select alliance_id from alliance)
     group by x.player_id
  ),
  arena as (
    select m.player_id, e.defense_power, e.captured_at
      from members m
      cross join lateral (
        select x.defense_power, x.captured_at
          from public.arena_entries x
         where x.player_id = m.player_id
           and x.defense_power is not null
         order by x.captured_at desc
         limit 1
      ) e
  )
  select m.player_id, m.game_uid, m.name, m.member_rank, m.hq_level, m.power,
         a.defense_power, a.captured_at, j.joined_at,
         coalesce(f.days_seen, 0), coalesce(f.window_dates, '{}'::date[])
    from members m
    left join folded f on f.player_id = m.player_id
    left join joined j on j.player_id = m.player_id
    left join arena a on a.player_id = m.player_id
   order by m.player_id;
$$;

comment on function public.trade_war_candidates(int, int, int) is
  'One row per current member (0393): HQ level, newest arena defence power, and '
  'the UTC dates they were seen in the war''s window of the UTC day (sweep '
  'online, logout, rally, teleport). Officers and admins only; anybody else, a '
  'range outside 1-92 days or a bad window gets nothing.';

revoke all on function public.trade_war_candidates(int, int, int) from public, anon;
grant execute on function public.trade_war_candidates(int, int, int) to authenticated;
