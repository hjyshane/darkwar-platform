-- 0454: one live Trade Shop war plan per alliance and level, also when the
-- insert spells the alliance out as null. A null alliance and the primary's own
-- uuid are one alliance, so the two must never both be live.
begin;
create extension if not exists pgtap with schema extensions;

select plan(11);

-- ---------------------------------------------------------------------------
-- Fixtures: a pinned alliance and an officer, who plans.

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own) values
  ('00000000-0000-4000-8000-0000004540a1', 580, 'ext-454', 'PlanOurs', true);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_ids": ["00000000-0000-4000-8000-0000004540a1"]}');
insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-0000004540c1', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'plan-officer@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-0000004540c1', 'officer', 'plan officer');

-- ---------------------------------------------------------------------------
-- As the planner, through the doors a browser has: the insert and the RPC.

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-0000004540c1"}', true);

insert into public.trade_war_plans (plan_id, level, name) values
  ('00000000-0000-4000-8000-0000004540d1', 1, 'Alliance left out'),
  ('00000000-0000-4000-8000-0000004540d3', 2, 'Another level');
select lives_ok(
  $$ insert into public.trade_war_plans (plan_id, level, name, alliance_id)
     values ('00000000-0000-4000-8000-0000004540d2', 1, 'Alliance null', null) $$,
  'a planner may insert a plan with the alliance spelled out as null');
select is((select alliance_id from public.trade_war_plans where plan_id = '00000000-0000-4000-8000-0000004540d1'),
  '00000000-0000-4000-8000-0000004540a1'::uuid, 'an omitted alliance is the one being viewed');
select is((select alliance_id from public.trade_war_plans where plan_id = '00000000-0000-4000-8000-0000004540d2'),
  '00000000-0000-4000-8000-0000004540a1'::uuid, 'and so is an explicit null');

select public.make_trade_war_plan_live('00000000-0000-4000-8000-0000004540d3');
select public.make_trade_war_plan_live('00000000-0000-4000-8000-0000004540d1');
select is((select is_live from public.trade_war_plans where plan_id = '00000000-0000-4000-8000-0000004540d1'),
  true, 'the first plan of the level is live');
select public.make_trade_war_plan_live('00000000-0000-4000-8000-0000004540d2');
select is((select is_live from public.trade_war_plans where plan_id = '00000000-0000-4000-8000-0000004540d2'),
  true, 'the plan inserted with a null alliance goes live');
select is((select is_live from public.trade_war_plans where plan_id = '00000000-0000-4000-8000-0000004540d1'),
  false, 'which retires the other plan of the level');
select is((select count(*)::int from public.trade_war_plans where level = 1 and is_live),
  1, 'one live plan for the level');
select is((select is_live from public.trade_war_plans where plan_id = '00000000-0000-4000-8000-0000004540d3'),
  true, 'and the other level keeps its own');

select public.make_trade_war_plan_live('00000000-0000-4000-8000-0000004540d1');
select is((select array_agg(plan_id) from public.trade_war_plans where level = 1 and is_live),
  array['00000000-0000-4000-8000-0000004540d1'::uuid], 'it works in the other direction too');
reset role;

-- The index holds even for a writer that goes round the function.
select throws_ok(
  $$ update public.trade_war_plans set is_live = true
      where plan_id = '00000000-0000-4000-8000-0000004540d2' $$,
  '23505', null, 'the index refuses a second live plan');

select is(has_function_privilege('authenticated', 'public.trade_war_plans_set_actor()', 'execute'),
  false, 'the trigger function is still nobody''s to call');

select * from finish();
rollback;
