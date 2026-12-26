-- 0455: one live Black Gold plan per alliance and team, and one live hive plan
-- per alliance and server, also when the insert spells the alliance out as
-- null. A null alliance and the primary's own uuid are one alliance, so the
-- two must never both be live (0454 is the same for the Trade Shop).
begin;
create extension if not exists pgtap with schema extensions;

select plan(19);

-- ---------------------------------------------------------------------------
-- Fixtures: a pinned alliance and an officer, who plans.

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own) values
  ('00000000-0000-4000-8000-0000004550a1', 580, 'ext-455', 'PlanOurs', true);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_ids": ["00000000-0000-4000-8000-0000004550a1"]}');
insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-0000004550c1', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'plan-officer@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-0000004550c1', 'officer', 'plan officer');

-- As the planner, through the doors a browser has: the insert and the RPC.
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-0000004550c1"}', true);

-- ---------------------------------------------------------------------------
-- Black Gold.

insert into public.bgb_plans (plan_id, team_index, name) values
  ('00000000-0000-4000-8000-0000004550d1', 1, 'Alliance left out'),
  ('00000000-0000-4000-8000-0000004550d3', 2, 'The other team');
select lives_ok(
  $$ insert into public.bgb_plans (plan_id, team_index, name, alliance_id)
     values ('00000000-0000-4000-8000-0000004550d2', 1, 'Alliance null', null) $$,
  'bgb: a planner may insert a plan with the alliance spelled out as null');
select is((select alliance_id from public.bgb_plans where plan_id = '00000000-0000-4000-8000-0000004550d1'),
  '00000000-0000-4000-8000-0000004550a1'::uuid, 'bgb: an omitted alliance is the one being viewed');
select is((select alliance_id from public.bgb_plans where plan_id = '00000000-0000-4000-8000-0000004550d2'),
  '00000000-0000-4000-8000-0000004550a1'::uuid, 'bgb: and so is an explicit null');

select public.make_bgb_plan_live('00000000-0000-4000-8000-0000004550d3');
select public.make_bgb_plan_live('00000000-0000-4000-8000-0000004550d1');
select public.make_bgb_plan_live('00000000-0000-4000-8000-0000004550d2');
select is((select array_agg(plan_id) from public.bgb_plans where team_index = 1 and is_live),
  array['00000000-0000-4000-8000-0000004550d2'::uuid],
  'bgb: making the null-alliance plan live retires the other plan of the team');
select public.make_bgb_plan_live('00000000-0000-4000-8000-0000004550d1');
select is((select array_agg(plan_id) from public.bgb_plans where team_index = 1 and is_live),
  array['00000000-0000-4000-8000-0000004550d1'::uuid], 'bgb: and the other way round');
select is((select is_live from public.bgb_plans where plan_id = '00000000-0000-4000-8000-0000004550d3'),
  true, 'bgb: the other team keeps its own live plan');

-- What the insert trigger wrote before 0455, it still writes.
insert into public.bgb_plans (plan_id, team_index, name, alliance_id, version, is_live, deleted_at)
values ('00000000-0000-4000-8000-0000004550d4', 1, 'Forged', null, 9, true, now());
select results_eq(
  $$ select version, is_live, deleted_at, created_by, edited_by_name from public.bgb_plans
      where plan_id = '00000000-0000-4000-8000-0000004550d4' $$,
  $$ values (1, false, null::timestamptz,
             '00000000-0000-4000-8000-0000004550c1'::uuid, 'plan officer') $$,
  'bgb: a forged version, live flag and deletion are still overwritten');

-- ---------------------------------------------------------------------------
-- The hive.

insert into public.hive_formations (formation_id, name, server_id, anchor_x, anchor_y) values
  ('00000000-0000-4000-8000-0000004550e1', 'Alliance left out', 580, 500, 500),
  ('00000000-0000-4000-8000-0000004550e3', 'Another server', 579, 500, 500);
select lives_ok(
  $$ insert into public.hive_formations (formation_id, name, server_id, anchor_x, anchor_y, alliance_id)
     values ('00000000-0000-4000-8000-0000004550e2', 'Alliance null', 580, 500, 500, null) $$,
  'hive: a planner may insert a plan with the alliance spelled out as null');
select is((select alliance_id from public.hive_formations where formation_id = '00000000-0000-4000-8000-0000004550e1'),
  '00000000-0000-4000-8000-0000004550a1'::uuid, 'hive: an omitted alliance is the one being viewed');
select is((select alliance_id from public.hive_formations where formation_id = '00000000-0000-4000-8000-0000004550e2'),
  '00000000-0000-4000-8000-0000004550a1'::uuid, 'hive: and so is an explicit null');

select public.make_hive_formation_live('00000000-0000-4000-8000-0000004550e3');
select public.make_hive_formation_live('00000000-0000-4000-8000-0000004550e1');

-- The hive's insert may carry is_active, so one insert was enough by itself.
select throws_ok(
  $$ insert into public.hive_formations (name, server_id, anchor_x, anchor_y, alliance_id, is_active)
     values ('Born live', 580, 500, 500, null, true) $$,
  '23505', null, 'hive: a plan inserted live with a null alliance is refused beside the live one');

select public.make_hive_formation_live('00000000-0000-4000-8000-0000004550e2');
select is((select array_agg(formation_id) from public.hive_formations where server_id = 580 and is_active),
  array['00000000-0000-4000-8000-0000004550e2'::uuid],
  'hive: making the null-alliance plan live retires the other plan of the server');
select public.make_hive_formation_live('00000000-0000-4000-8000-0000004550e1');
select is((select array_agg(formation_id) from public.hive_formations where server_id = 580 and is_active),
  array['00000000-0000-4000-8000-0000004550e1'::uuid], 'hive: and the other way round');
select is((select is_active from public.hive_formations where formation_id = '00000000-0000-4000-8000-0000004550e3'),
  true, 'hive: the other server keeps its own live plan');

insert into public.hive_formations (formation_id, name, server_id, anchor_x, anchor_y, alliance_id, version, deleted_at)
values ('00000000-0000-4000-8000-0000004550e4', 'Forged', 580, 500, 500, null, 9, now());
select results_eq(
  $$ select version, deleted_at, created_by, edited_by_name from public.hive_formations
      where formation_id = '00000000-0000-4000-8000-0000004550e4' $$,
  $$ values (1, null::timestamptz,
             '00000000-0000-4000-8000-0000004550c1'::uuid, 'plan officer') $$,
  'hive: a forged version and deletion are still overwritten');
reset role;

-- An update still cannot change who made the plan (0165).
update public.hive_formations set created_by = null
 where formation_id = '00000000-0000-4000-8000-0000004550e1';
select is((select created_by from public.hive_formations where formation_id = '00000000-0000-4000-8000-0000004550e1'),
  '00000000-0000-4000-8000-0000004550c1'::uuid, 'hive: an update keeps who created the plan');

-- ---------------------------------------------------------------------------
-- The indexes hold even for a writer that goes round the functions.

select throws_ok(
  $$ update public.bgb_plans set is_live = true
      where plan_id = '00000000-0000-4000-8000-0000004550d2' $$,
  '23505', null, 'bgb: the index refuses a second live plan');
select throws_ok(
  $$ update public.hive_formations set is_active = true
      where formation_id = '00000000-0000-4000-8000-0000004550e2' $$,
  '23505', null, 'hive: the index refuses a second live plan');

select is(has_function_privilege('authenticated', 'public.bgb_plans_set_actor()', 'execute'),
  false, 'bgb: the trigger function is still nobody''s to call');

select * from finish();
rollback;
