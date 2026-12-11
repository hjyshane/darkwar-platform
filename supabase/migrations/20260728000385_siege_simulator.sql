-- 0385: siege_sim_data - what the Zombie Siege simulator plans with.
--
-- Asked for on 2026-12-10: the siege simulator, built in a session against the
-- iPhone journal, as a screen under Tools. It predicts each member's siege
-- score from where their squads go (reinforce whom, in waves 1-20 and 21-25)
-- and finds the plan that scores most without a member's own city burning.
--
-- What it plans WITH is not in any table: each member's garrison CP, their
-- other squads' CP and heroes, and how many squads they may send at once
-- (3, or 4 with the monthly pass). Those came from the siege's battle stream,
-- rally marches and arena decks in the local journal — none promoted — so the
-- first copy is imported from that analysis as JSON, and officers keep it
-- right by hand. One row per alliance: the members, the model's parameters
-- when an officer changed them (absent = the page's defaults), and the plan
-- the alliance saved.
--
-- Members read it; writing is `data.enter`, the capability officers already
-- hold for typing event data. The page's model is code, not data: the
-- calibration (wave table, hold chance, points per damage) ships with it.

create table public.siege_sim_data (
  alliance_id uuid primary key references public.alliances (alliance_id) on delete cascade,
  -- [{id, name, gameUid, gFull, gOut, maxOut, garrisonHeroes, squads: [...]}]
  members jsonb not null default '[]'::jsonb check (jsonb_typeof(members) = 'array'),
  -- Overrides of the page's model parameters; {} = the defaults.
  params jsonb not null default '{}'::jsonb check (jsonb_typeof(params) = 'object'),
  -- {squadId: {A: memberId|null, B: memberId|null}}; null = none saved.
  plan jsonb check (plan is null or jsonb_typeof(plan) = 'object'),
  -- Where the members came from, as the importer said (free text).
  source text,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) default auth.uid()
);

comment on table public.siege_sim_data is
  'Zombie Siege simulator inputs per alliance (0385): members'' garrison and '
  'squads, parameter overrides, the saved plan. Member read, data.enter write.';

create trigger siege_sim_data_set_updated_at
  before update on public.siege_sim_data
  for each row execute function public.set_updated_at();

alter table public.siege_sim_data enable row level security;
-- revoke-then-grant: hosted default privileges give authenticated all (0207).
revoke all on public.siege_sim_data from anon, authenticated;
grant select, insert, update on public.siege_sim_data to authenticated;
grant all on public.siege_sim_data to service_role;

create policy member_read on public.siege_sim_data
  for select to authenticated
  using ((select public.current_app_role()) in ('member', 'officer', 'admin'));
create policy enterer_insert on public.siege_sim_data
  for insert to authenticated
  with check ((select public.has_permission('data.enter')));
create policy enterer_update on public.siege_sim_data
  for update to authenticated
  using ((select public.has_permission('data.enter')))
  with check ((select public.has_permission('data.enter')));
-- Only the alliance being viewed, for every command.
create policy alliance_scope on public.siege_sim_data as restrictive
  for all to authenticated
  using (alliance_id = (select public.active_alliance()))
  with check (alliance_id = (select public.active_alliance()));
