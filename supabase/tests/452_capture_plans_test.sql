-- 0452: capture plans. Who may write one, what a save refuses and in what
-- order, that a member reads the live plan and nothing else, and that one plan
-- per alliance is live whatever its season.
begin;
create extension if not exists pgtap with schema extensions;

select plan(93);

-- ---------------------------------------------------------------------------
-- Fixtures: two alliances of ours (the second for the "viewing the other
-- alliance" cases); five players, four on our roster (Dan is on the other's);
-- a member, an officer and a community account; two seasons of the test's own.

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own) values
  ('00000000-0000-4000-8000-0000004480a1', 580, 'ext-448', 'CaptureOurs', true),
  ('00000000-0000-4000-8000-0000004480a2', 580, 'ext-448-other', 'CaptureElsewhere', true);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_ids": ["00000000-0000-4000-8000-0000004480a1",
                                           "00000000-0000-4000-8000-0000004480a2"]}');
insert into public.players (player_id, server_id, game_uid, current_name, power) values
  ('00000000-0000-4000-8000-0000004480b1', 580, 9448000000000001, 'Ann', 900),
  ('00000000-0000-4000-8000-0000004480b2', 580, 9448000000000002, 'Ben', 800),
  ('00000000-0000-4000-8000-0000004480b3', 580, 9448000000000003, 'Cara', 700),
  ('00000000-0000-4000-8000-0000004480b4', 580, 9448000000000004, 'Dan', 600),
  ('00000000-0000-4000-8000-0000004480b5', 580, 9448000000000005, 'Eve', 500);

-- One captured_at for the whole batch: the latest roster is the rows sharing
-- the newest instant.
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, online_state)
select '00000000-0000-4000-8000-00000000f448', 'al.rank', 'test', 'test:448:' || v.name,
       date_trunc('day', now()) - interval '1 day',
       '00000000-0000-4000-8000-000000000c01', 580, v.alliance_id, 580, v.player_id,
       v.game_uid, v.name, 'online'
from (values
    ('00000000-0000-4000-8000-0000004480a1'::uuid, '00000000-0000-4000-8000-0000004480b1'::uuid,
     9448000000000001::bigint, 'Ann'),
    ('00000000-0000-4000-8000-0000004480a1', '00000000-0000-4000-8000-0000004480b2', 9448000000000002, 'Ben'),
    ('00000000-0000-4000-8000-0000004480a1', '00000000-0000-4000-8000-0000004480b3', 9448000000000003, 'Cara'),
    ('00000000-0000-4000-8000-0000004480a1', '00000000-0000-4000-8000-0000004480b5', 9448000000000005, 'Eve'),
    ('00000000-0000-4000-8000-0000004480a2', '00000000-0000-4000-8000-0000004480b4', 9448000000000004, 'Dan')
  ) as v(alliance_id, player_id, game_uid, name);

insert into public.seasons (season_id, name, starts_at) values
  (448, 'Test season 448', null),
  (449, 'Test season 449', null);

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-0000004480c1', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'capture-community@test.invalid'),
  ('00000000-0000-4000-8000-0000004480c2', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'capture-member@test.invalid'),
  ('00000000-0000-4000-8000-0000004480c3', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'capture-officer@test.invalid');
insert into public.app_users (user_id, role, display_name, player_id) values
  ('00000000-0000-4000-8000-0000004480c1', 'community', 'capture community', null),
  ('00000000-0000-4000-8000-0000004480c2', 'member', 'capture member',
   '00000000-0000-4000-8000-0000004480b5'),
  ('00000000-0000-4000-8000-0000004480c3', 'officer', 'capture officer', null);
-- The officer is an officer of the second alliance too.
insert into public.alliance_memberships (user_id, alliance_id, role)
values ('00000000-0000-4000-8000-0000004480c3', '00000000-0000-4000-8000-0000004480a2', 'officer')
on conflict do nothing;

create function pg_temp.act_as(who uuid, alliance uuid default null) returns void
language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true),
         set_config('request.headers',
           case when alliance is null then '{}'
                else json_build_object('x-alliance-id', alliance)::text end, true);
$$;

-- Saves plan d1 with the given steps and people, at the version it is at now.
create function pg_temp.try_save(p_steps jsonb, p_members jsonb default '[]'::jsonb)
returns jsonb language sql as $$
  select public.save_capture_plan('00000000-0000-4000-8000-0000004480d1',
    (select version from public.capture_plans
      where plan_id = '00000000-0000-4000-8000-0000004480d1'),
    'Plan A', 448, 1, p_steps, p_members);
$$;

-- Rows of plan d1 the current role can see, per table.
create function pg_temp.seen(plan uuid default '00000000-0000-4000-8000-0000004480d1')
returns int[] language sql as $$
  select array[
    (select count(*)::int from public.capture_plans where plan_id = plan),
    (select count(*)::int from public.capture_plan_steps where plan_id = plan),
    (select count(*)::int from public.capture_plan_step_people p
      where p.step_id in (select s.step_id from public.capture_plan_steps s where s.plan_id = plan)),
    (select count(*)::int from public.capture_plan_members where plan_id = plan)];
$$;
-- The same for the step people, without going through the steps' own policy.
create function pg_temp.all_people_seen() returns int language sql as $$
  select count(*)::int from public.capture_plan_step_people;
$$;

-- ---------------------------------------------------------------------------
-- Shape.

select has_table('public', 'capture_plans', 'capture_plans exists');
select has_table('public', 'capture_plan_steps', 'capture_plan_steps exists');
select has_table('public', 'capture_plan_step_people', 'capture_plan_step_people exists');
select has_table('public', 'capture_plan_members', 'capture_plan_members exists');

-- ---------------------------------------------------------------------------
-- Creating: planners only, and the trigger writes what a forger wants.

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004480c2');
select throws_ok(
  $$ insert into public.capture_plans (season_id, camp, name) values (448, 1, 'Member plan') $$,
  '42501', null, 'a member cannot create a plan');

select pg_temp.act_as('00000000-0000-4000-8000-0000004480c3');
insert into public.capture_plans (plan_id, season_id, camp, name, version, is_live)
values ('00000000-0000-4000-8000-0000004480d1', 448, 1, 'Plan A', 7, true);
insert into public.capture_plans (plan_id, season_id, camp, name)
values ('00000000-0000-4000-8000-0000004480d2', 449, 2, 'Plan B');
select results_eq(
  $$ select version, is_live, alliance_id from public.capture_plans
      where plan_id = '00000000-0000-4000-8000-0000004480d1' $$,
  $$ values (1, false, '00000000-0000-4000-8000-0000004480a1'::uuid) $$,
  'a new plan starts at version 1, not live, in the alliance being viewed');

-- ---------------------------------------------------------------------------
-- Saving. Site 999999 is on no list the database knows.

select lives_ok(
  $$ select public.save_capture_plan('00000000-0000-4000-8000-0000004480d1', 1, 'Plan A', 448, 1,
       '[{"day":1,"site_id":999999,"taken_by":"us","groups":["A","B"],
          "people":["00000000-0000-4000-8000-0000004480b1","00000000-0000-4000-8000-0000004480b2"]},
         {"day":63,"site_id":12,"taken_by":"ally","groups":[],"people":[]}]'::jsonb,
       '[{"player_id":"00000000-0000-4000-8000-0000004480b1","group":"A"},
         {"player_id":"00000000-0000-4000-8000-0000004480b3","group":"D"}]'::jsonb) $$,
  'an officer saves two steps with groups and people, one on an unknown site');
select results_eq(
  $$ select ordinal, day, site_id, taken_by, groups from public.capture_plan_steps
      where plan_id = '00000000-0000-4000-8000-0000004480d1' order by ordinal $$,
  $$ values (0, 1, 999999, 'us'::text, array['A','B']::text[]),
            (1, 63, 12, 'ally'::text, array[]::text[]) $$,
  'the steps come back in list order');
select results_eq(
  $$ select s.ordinal, p.player_id from public.capture_plan_step_people p
       join public.capture_plan_steps s using (step_id)
      where s.plan_id = '00000000-0000-4000-8000-0000004480d1' order by 1, 2 $$,
  $$ values (0, '00000000-0000-4000-8000-0000004480b1'::uuid),
            (0, '00000000-0000-4000-8000-0000004480b2'::uuid) $$,
  'with their people');
select results_eq(
  $$ select player_id, group_code from public.capture_plan_members
      where plan_id = '00000000-0000-4000-8000-0000004480d1' order by 1 $$,
  $$ values ('00000000-0000-4000-8000-0000004480b1'::uuid, 'A'::text),
            ('00000000-0000-4000-8000-0000004480b3'::uuid, 'D'::text) $$,
  'and the groups');
select results_eq(
  $$ select version, edited_by_name from public.capture_plans
      where plan_id = '00000000-0000-4000-8000-0000004480d1' $$,
  $$ values (2, 'capture officer'::text) $$,
  'the version moved to 2 and the save is signed');

select throws_ok(
  $$ select public.save_capture_plan('00000000-0000-4000-8000-0000004480d1', 1, 'Plan A', 448, 1,
       '[]'::jsonb, '[]'::jsonb) $$,
  'PT409', null, 'a stale save is refused');
select throws_ok(
  $$ select public.save_capture_plan('00000000-0000-4000-8000-0000004480d1', 1, ' ', 448, 9,
       '{}'::jsonb, '[]'::jsonb) $$,
  'PT409', null, 'and is judged before the shape');
select throws_ok(
  $$ select pg_temp.try_save('[{"day":1,"site_id":5,"taken_by":"us",
       "people":["00000000-0000-4000-8000-0000004480b4"]}]') $$,
  '22023', null, 'somebody not on our roster cannot take a site');
select throws_ok(
  $$ select pg_temp.try_save('[]', '[{"player_id":"00000000-0000-4000-8000-0000004480b4","group":"A"}]') $$,
  '22023', null, 'nor join a group');
select throws_ok(
  $$ select pg_temp.try_save('[{"day":1,"site_id":5,"taken_by":"us"},{"day":2,"site_id":5,"taken_by":"us"}]') $$,
  '22023', null, 'a site is taken once');
select throws_ok(
  $$ select pg_temp.try_save('[{"day":64,"site_id":5,"taken_by":"us"}]') $$,
  '22023', null, 'there is no Day 64');
select throws_ok(
  $$ select pg_temp.try_save('[{"day":0,"site_id":5,"taken_by":"us"}]') $$,
  '22023', null, 'nor a Day 0');
select throws_ok(
  $$ select public.save_capture_plan('00000000-0000-4000-8000-0000004480d1', 2, 'Plan A', 448, 9,
       '[]'::jsonb, '[]'::jsonb) $$,
  '22023', null, 'there is no camp 9');
select throws_ok(
  $$ select pg_temp.try_save('[{"day":1,"site_id":5,"taken_by":"ally",
       "people":["00000000-0000-4000-8000-0000004480b1"]}]') $$,
  '22023', null, 'an ally step has no people');
select throws_ok(
  $$ select pg_temp.try_save('[{"day":1,"site_id":5,"taken_by":"ally","groups":["A"]}]') $$,
  '22023', null, 'nor groups');
select throws_ok(
  $$ select public.save_capture_plan('00000000-0000-4000-8000-0000004480d1', 2, '  ', 448, 1,
       '[]'::jsonb, '[]'::jsonb) $$,
  '22023', null, 'a plan needs a name');
select throws_ok(
  $$ select public.save_capture_plan('00000000-0000-4000-8000-0000004480d1', 2, 'Plan A', 9999, 1,
       '[]'::jsonb, '[]'::jsonb) $$,
  '22023', null, 'the season must exist');
select throws_ok(
  $$ select pg_temp.try_save('[{"day":1,"site_id":5,"taken_by":"them"}]') $$,
  '22023', null, 'taken_by is us or ally');
select throws_ok(
  $$ select pg_temp.try_save('[{"day":1,"site_id":5,"taken_by":"us","groups":["E"]}]') $$,
  '22023', null, 'there is no group E');
select throws_ok(
  $$ select pg_temp.try_save('[{"day":1,"site_id":5,"taken_by":"us",
       "people":["00000000-0000-4000-8000-0000004480b1","00000000-0000-4000-8000-0000004480B1"]}]') $$,
  '22023', null, 'a player once per step');
select throws_ok(
  $$ select pg_temp.try_save('[]', '[{"player_id":"00000000-0000-4000-8000-0000004480b1","group":"A"},
       {"player_id":"00000000-0000-4000-8000-0000004480b1","group":"B"}]') $$,
  '22023', null, 'and once among the groups');

-- Malformed input refuses the save, and never as a cast error.
select throws_ok(
  $$ select pg_temp.try_save(null) $$, '22023', null, 'no steps at all');
select throws_ok(
  $$ select pg_temp.try_save('[]', null) $$, '22023', null, 'no members at all');
select throws_ok(
  $$ select pg_temp.try_save('{}') $$, '22023', null, 'steps that are not an array');
select throws_ok(
  $$ select pg_temp.try_save('[]', '"x"') $$, '22023', null, 'members that are not an array');
select throws_ok(
  $$ select pg_temp.try_save((select jsonb_agg(jsonb_build_object('day', 1, 'site_id', n, 'taken_by', 'us'))
       from generate_series(1, 501) n)) $$,
  '22023', null, 'more than 500 steps');
select throws_ok(
  $$ select pg_temp.try_save('[5]') $$, '22023', null, 'a step that is not an object');
select throws_ok(
  $$ select pg_temp.try_save('[]', '[null]') $$, '22023', null, 'a member that is not an object');
select throws_ok(
  $$ select pg_temp.try_save('[{"day":"monday","site_id":5,"taken_by":"us"}]') $$,
  '22023', null, 'a day that is not a number');
select throws_ok(
  $$ select pg_temp.try_save('[{"day":1.5,"site_id":5,"taken_by":"us"}]') $$,
  '22023', null, 'a day that is not a whole number');
select throws_ok(
  $$ select pg_temp.try_save('[{"site_id":5,"taken_by":"us"}]') $$,
  '22023', null, 'a step without a day');
select throws_ok(
  $$ select pg_temp.try_save('[{"day":1,"site_id":0,"taken_by":"us"}]') $$,
  '22023', null, 'a site id that is not positive');
select throws_ok(
  $$ select pg_temp.try_save('[{"day":1,"site_id":3000000000,"taken_by":"us"}]') $$,
  '22023', null, 'a site id beyond an integer');
select throws_ok(
  $$ select pg_temp.try_save('[{"day":1,"site_id":5}]') $$,
  '22023', null, 'a step without taken_by');
select throws_ok(
  $$ select pg_temp.try_save('[{"day":1,"site_id":5,"taken_by":"us","groups":"A"}]') $$,
  '22023', null, 'groups that are not an array');
select throws_ok(
  $$ select pg_temp.try_save('[{"day":1,"site_id":5,"taken_by":"us","groups":[null]}]') $$,
  '22023', null, 'a null group');
select throws_ok(
  $$ select pg_temp.try_save('[{"day":1,"site_id":5,"taken_by":"us","people":{}}]') $$,
  '22023', null, 'people that are not an array');
select throws_ok(
  $$ select pg_temp.try_save('[{"day":1,"site_id":5,"taken_by":"us","people":["Ann"]}]') $$,
  '22023', null, 'a person who is not an id');
select throws_ok(
  $$ select pg_temp.try_save('[]', '[{"player_id":"nobody","group":"A"}]') $$,
  '22023', null, 'a member who is not an id');
select throws_ok(
  $$ select pg_temp.try_save('[]', '[{"player_id":"00000000-0000-4000-8000-0000004480b1"}]') $$,
  '22023', null, 'a member without a group');

select results_eq(
  $$ select pg_temp.seen() $$, $$ values (array[1, 2, 2, 2]) $$,
  'every refusal left the saved plan as it was');
select is((select version from public.capture_plans where plan_id = '00000000-0000-4000-8000-0000004480d1'),
  2, 'at the same version');

-- Missing or null lists count as empty.
select lives_ok(
  $$ select public.save_capture_plan('00000000-0000-4000-8000-0000004480d2', 1, 'Plan B', 449, 2,
       '[{"day":2,"site_id":5,"taken_by":"ally"},{"day":3,"site_id":6,"taken_by":"us","groups":null,"people":null}]'::jsonb,
       '[]'::jsonb) $$,
  'a step needs neither groups nor people');

-- ---------------------------------------------------------------------------
-- A member: no writes by any door, and only the live plan to read.

select results_eq(
  $$ select pg_temp.seen() $$, $$ values (array[1, 2, 2, 2]) $$,
  'the draft exists in all four tables');
select pg_temp.act_as('00000000-0000-4000-8000-0000004480c2');
select throws_ok(
  $$ select public.save_capture_plan('00000000-0000-4000-8000-0000004480d1', 2, 'mine', 448, 1,
       '[]'::jsonb, '[]'::jsonb) $$,
  '42501', null, 'a member cannot save a plan');
select throws_ok(
  $$ select public.make_capture_plan_live('00000000-0000-4000-8000-0000004480d1') $$,
  '42501', null, 'nor make one live');
select throws_ok(
  $$ select public.delete_capture_plan('00000000-0000-4000-8000-0000004480d1') $$,
  '42501', null, 'nor delete one');
select throws_ok(
  $$ select public.restore_capture_plan('00000000-0000-4000-8000-0000004480d1') $$,
  '42501', null, 'nor restore one');
select throws_ok(
  $$ update public.capture_plans set name = 'mine' $$,
  '42501', null, 'nor update the table directly');
select throws_ok(
  $$ insert into public.capture_plan_members (plan_id, player_id, group_code)
     values ('00000000-0000-4000-8000-0000004480d1', '00000000-0000-4000-8000-0000004480b2', 'A') $$,
  '42501', null, 'nor write a child table directly');
select results_eq(
  $$ select pg_temp.seen() $$, $$ values (array[0, 0, 0, 0]) $$,
  'a member reads no row of a draft');
select is(pg_temp.all_people_seen(), 0, 'not even a step person on its own');

select pg_temp.act_as('00000000-0000-4000-8000-0000004480c3');
select public.make_capture_plan_live('00000000-0000-4000-8000-0000004480d1');
select pg_temp.act_as('00000000-0000-4000-8000-0000004480c2');
select results_eq(
  $$ select pg_temp.seen() $$, $$ values (array[1, 2, 2, 2]) $$,
  'a member reads the live plan in all four tables');
select results_eq(
  $$ select pg_temp.seen('00000000-0000-4000-8000-0000004480d2') $$,
  $$ values (array[0, 0, 0, 0]) $$,
  'but still not the other draft');

-- ---------------------------------------------------------------------------
-- Nobody else reads anything of the live plan.

select pg_temp.act_as('00000000-0000-4000-8000-0000004480c1');
select results_eq(
  $$ select pg_temp.seen() $$, $$ values (array[0, 0, 0, 0]) $$,
  'a community account reads nothing');
select is(pg_temp.all_people_seen(), 0, 'not even a step person');

select pg_temp.act_as('00000000-0000-4000-8000-0000004480c3', '00000000-0000-4000-8000-0000004480a2');
select results_eq(
  $$ select pg_temp.seen() $$, $$ values (array[0, 0, 0, 0]) $$,
  'an officer viewing the other alliance reads nothing');
select is(pg_temp.all_people_seen(), 0, 'not even a step person');
select throws_ok(
  $$ select public.save_capture_plan('00000000-0000-4000-8000-0000004480d1', 99, ' ', 448, 9,
       '{}'::jsonb, '[]'::jsonb) $$,
  '42501', null, 'and is refused as another alliance before version or shape');

set local role anon;
select throws_ok($$ select 1 from public.capture_plans $$, '42501', null, 'anon cannot read plans');
select throws_ok($$ select 1 from public.capture_plan_steps $$, '42501', null, 'nor steps');
select throws_ok($$ select 1 from public.capture_plan_step_people $$, '42501', null, 'nor step people');
select throws_ok($$ select 1 from public.capture_plan_members $$, '42501', null, 'nor groups');
select throws_ok(
  $$ select public.save_capture_plan('00000000-0000-4000-8000-0000004480d1', 2, 'x', 448, 1,
       '[]'::jsonb, '[]'::jsonb) $$,
  '42501', null, 'anon cannot save');
select throws_ok(
  $$ select public.make_capture_plan_live('00000000-0000-4000-8000-0000004480d1') $$,
  '42501', null, 'nor make live');
select throws_ok(
  $$ select public.delete_capture_plan('00000000-0000-4000-8000-0000004480d1') $$,
  '42501', null, 'nor delete');
select throws_ok(
  $$ select public.restore_capture_plan('00000000-0000-4000-8000-0000004480d1') $$,
  '42501', null, 'nor restore');

-- ---------------------------------------------------------------------------
-- One live plan per alliance, whatever its season.

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004480c3');
select public.make_capture_plan_live('00000000-0000-4000-8000-0000004480d2');
select results_eq(
  $$ select plan_id from public.capture_plans
      where alliance_id = '00000000-0000-4000-8000-0000004480a1' and is_live $$,
  $$ values ('00000000-0000-4000-8000-0000004480d2'::uuid) $$,
  'making a plan of another season live takes the first down: exactly one live');

-- ---------------------------------------------------------------------------
-- Delete, restore.

select public.delete_capture_plan('00000000-0000-4000-8000-0000004480d2');
select throws_ok(
  $$ select public.save_capture_plan('00000000-0000-4000-8000-0000004480d2', 99, 'Plan B', 449, 2,
       '[]'::jsonb, '[]'::jsonb) $$,
  'P0002', null, 'a deleted plan refuses a save, before the version is looked at');
select throws_ok(
  $$ select public.make_capture_plan_live('00000000-0000-4000-8000-0000004480d2') $$,
  'P0002', null, 'and cannot go live');
select results_eq(
  $$ select pg_temp.seen('00000000-0000-4000-8000-0000004480d2') $$,
  $$ values (array[1, 2, 0, 0]) $$,
  'a planner still reads it, to restore it');
select pg_temp.act_as('00000000-0000-4000-8000-0000004480c2');
select results_eq(
  $$ select pg_temp.seen('00000000-0000-4000-8000-0000004480d2') $$,
  $$ values (array[0, 0, 0, 0]) $$,
  'a member does not see a deleted plan');
select pg_temp.act_as('00000000-0000-4000-8000-0000004480c3');
select is(public.restore_capture_plan('00000000-0000-4000-8000-0000004480d2') ->> 'version',
  '2', 'restore answers with the version');
select results_eq(
  $$ select is_live, deleted_at is null from public.capture_plans
      where plan_id = '00000000-0000-4000-8000-0000004480d2' $$,
  $$ values (false, true) $$,
  'a restored plan is a draft');
select results_eq(
  $$ select pg_temp.seen('00000000-0000-4000-8000-0000004480d2') $$,
  $$ values (array[1, 2, 0, 0]) $$,
  'with its steps');

-- ---------------------------------------------------------------------------
-- An explicit null alliance is the alliance being viewed, as if omitted.

select public.make_capture_plan_live('00000000-0000-4000-8000-0000004480d1');
insert into public.capture_plans (plan_id, season_id, camp, name, alliance_id)
values ('00000000-0000-4000-8000-0000004480d3', 448, 1, 'Plan C', null);
select is((select count(*)::int from public.capture_plans
            where plan_id in ('00000000-0000-4000-8000-0000004480d1',
                              '00000000-0000-4000-8000-0000004480d3')),
  2, 'both plans exist');
select is((select alliance_id from public.capture_plans
            where plan_id = '00000000-0000-4000-8000-0000004480d3'),
  '00000000-0000-4000-8000-0000004480a1'::uuid,
  'a plan inserted with a null alliance stores the alliance being viewed');
select public.make_capture_plan_live('00000000-0000-4000-8000-0000004480d3');
select results_eq(
  $$ select plan_id from public.capture_plans
      where coalesce(alliance_id, '00000000-0000-4000-8000-0000004480a1')
            = '00000000-0000-4000-8000-0000004480a1' and is_live $$,
  $$ values ('00000000-0000-4000-8000-0000004480d3'::uuid) $$,
  'and going live leaves exactly one live plan, this one');

-- ---------------------------------------------------------------------------
-- A second save replaces the plan whole. A null name, season or camp is kept.

insert into public.capture_plans (plan_id, season_id, camp, name)
values ('00000000-0000-4000-8000-0000004480d4', 448, 1, 'Plan D');
select lives_ok(
  $$ select public.save_capture_plan('00000000-0000-4000-8000-0000004480d4', 1, 'Plan D', 448, 1,
       '[{"day":1,"site_id":101,"taken_by":"us","groups":["A"],
          "people":["00000000-0000-4000-8000-0000004480b1","00000000-0000-4000-8000-0000004480b2"]},
         {"day":2,"site_id":102,"taken_by":"us","groups":["B"],
          "people":["00000000-0000-4000-8000-0000004480b3"]},
         {"day":3,"site_id":103,"taken_by":"ally"}]'::jsonb,
       '[{"player_id":"00000000-0000-4000-8000-0000004480b1","group":"A"},
         {"player_id":"00000000-0000-4000-8000-0000004480b2","group":"B"}]'::jsonb) $$,
  'a first save');
select lives_ok(
  $$ select public.save_capture_plan('00000000-0000-4000-8000-0000004480d4', 2, 'Plan D2', 449, 3,
       '[{"day":4,"site_id":103,"taken_by":"us","groups":["C"],
          "people":["00000000-0000-4000-8000-0000004480b5"]},
         {"day":4,"site_id":101,"taken_by":"ally"}]'::jsonb,
       '[{"player_id":"00000000-0000-4000-8000-0000004480b3","group":"D"}]'::jsonb) $$,
  'a second save of the same plan');
select results_eq(
  $$ select ordinal, day, site_id, taken_by, groups from public.capture_plan_steps
      where plan_id = '00000000-0000-4000-8000-0000004480d4' order by ordinal $$,
  $$ values (0, 4, 103, 'us'::text, array['C']::text[]),
            (1, 4, 101, 'ally'::text, array[]::text[]) $$,
  'its steps and their order replace the first ones');
select results_eq(
  $$ select s.ordinal, p.player_id from public.capture_plan_step_people p
       join public.capture_plan_steps s using (step_id)
      where s.plan_id = '00000000-0000-4000-8000-0000004480d4' order by 1, 2 $$,
  $$ values (0, '00000000-0000-4000-8000-0000004480b5'::uuid) $$,
  'and so do its people');
select results_eq(
  $$ select player_id, group_code from public.capture_plan_members
      where plan_id = '00000000-0000-4000-8000-0000004480d4' order by 1 $$,
  $$ values ('00000000-0000-4000-8000-0000004480b3'::uuid, 'D'::text) $$,
  'and its groups');
select results_eq(
  $$ select name, season_id, camp from public.capture_plans
      where plan_id = '00000000-0000-4000-8000-0000004480d4' $$,
  $$ values ('Plan D2'::text, 449, 3) $$,
  'a save stores a changed name, season and camp');
select lives_ok(
  $$ select public.save_capture_plan('00000000-0000-4000-8000-0000004480d4', 3, null, null, null,
       '[]'::jsonb, '[]'::jsonb) $$,
  'a save may send no name, season or camp');
select results_eq(
  $$ select name, season_id, camp, version from public.capture_plans
      where plan_id = '00000000-0000-4000-8000-0000004480d4' $$,
  $$ values ('Plan D2'::text, 449, 3, 4) $$,
  'and they stay as they were');
reset role;

-- The purge drops what was deleted more than thirty days ago, and only that.
update public.capture_plans set deleted_at = now() - interval '31 days'
 where plan_id = '00000000-0000-4000-8000-0000004480d2';
select internal.purge_deleted_capture_plans();
select results_eq(
  $$ select plan_id from public.capture_plans
      where plan_id in ('00000000-0000-4000-8000-0000004480d1', '00000000-0000-4000-8000-0000004480d2') $$,
  $$ values ('00000000-0000-4000-8000-0000004480d1'::uuid) $$,
  'the purge removes a plan deleted over 30 days ago');

select * from finish();
rollback;
