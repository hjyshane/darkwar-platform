-- 0393: Trade Shop war plans, absences and candidates. Who may write a plan,
-- what a save refuses, that a member reads the live plan and nothing else,
-- that "I can't come" is the player's or a planner's to say, and that the
-- candidates read is officers' and finds the war-hour marks.
begin;
create extension if not exists pgtap with schema extensions;

select plan(56);

-- ---------------------------------------------------------------------------
-- Fixtures: an own alliance and a stranger; five players, four on our roster
-- (Dan is not); a member account linked to Eve; an officer.

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own) values
  ('00000000-0000-4000-8000-0000003930a1', 580, 'ext-393', 'TradeOurs', true),
  ('00000000-0000-4000-8000-0000003930a2', 580, 'ext-393-other', 'TradeElsewhere', false);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_ids": ["00000000-0000-4000-8000-0000003930a1"]}');
insert into public.players (player_id, server_id, game_uid, current_name, power) values
  ('00000000-0000-4000-8000-0000003930b1', 580, 9393000000000001, 'Ann', 900),
  ('00000000-0000-4000-8000-0000003930b2', 580, 9393000000000002, 'Ben', 800),
  ('00000000-0000-4000-8000-0000003930b3', 580, 9393000000000003, 'Cara', 700),
  ('00000000-0000-4000-8000-0000003930b4', 580, 9393000000000004, 'Dan', 600),
  ('00000000-0000-4000-8000-0000003930b5', 580, 9393000000000005, 'Eve', 500);

-- Yesterday, midnight UTC: every mark below is placed from it, so the window
-- dates do not depend on the day the suite runs.
create temp table d on commit drop as
select (date_trunc('day', now() at time zone 'UTC') at time zone 'UTC') - interval '1 day' as y;
grant select on d to authenticated;

-- The roster: one batch yesterday 14:10 (one captured_at: the latest roster
-- is the rows sharing the newest instant), and an older one three days ago.
-- Ann online at 14:10 (a window mark); Ben logged off at 13:50 (a window
-- mark); Cara at 09:00 (not); Eve at 16:30 (not).
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, member_rank, hq_level, power, online_state, offline_since)
select '00000000-0000-4000-8000-00000000f391', 'al.rank', 'test', 'test:393:' || v.key,
       (select y from d) + v.at::interval, '00000000-0000-4000-8000-000000000c01', 580,
       '00000000-0000-4000-8000-0000003930a1', 580, v.player_id, v.game_uid, v.name, 3,
       v.hq, v.power, v.state, (select y from d) + v.off::interval
from (values
    ('a1', '14:10', '00000000-0000-4000-8000-0000003930b1'::uuid, 9393000000000001::bigint, 'Ann', 55, 900::bigint, 'online', null::text),
    ('b1', '14:10', '00000000-0000-4000-8000-0000003930b2', 9393000000000002, 'Ben', 50, 800, 'offline', '13:50'),
    ('c1', '14:10', '00000000-0000-4000-8000-0000003930b3', 9393000000000003, 'Cara', 45, 700, 'offline', '09:00'),
    ('e1', '14:10', '00000000-0000-4000-8000-0000003930b5', 9393000000000005, 'Eve', 40, 500, 'offline', '-1 day 16:30'),
    ('a0', '-2 days 03:00', '00000000-0000-4000-8000-0000003930b1', 9393000000000001, 'Ann', 55, 900, 'offline', '-3 days 01:00'),
    ('e0', '-2 days 03:00', '00000000-0000-4000-8000-0000003930b5', 9393000000000005, 'Eve', 40, 500, 'offline', '-3 days 02:00')
  ) as v(key, at, player_id, game_uid, name, hq, power, state, off);
-- Dan is somebody else's.
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, online_state)
select '00000000-0000-4000-8000-00000000f392', 'al.rank', 'test', 'test:393:d1',
       (select y from d) + interval '14 hours 10 minutes', '00000000-0000-4000-8000-000000000c01', 580,
       '00000000-0000-4000-8000-0000003930a2', 580, '00000000-0000-4000-8000-0000003930b4',
       9393000000000004, 'Dan', 'online';

-- Ann joins a rally at 14:20 (its later refresh at 15:30 is the same march).
insert into public.alliance_march_snapshots
  (snapshot_id, observation_id, source_command, parser_version, idempotency_key,
   captured_at, collector_id, collected_from_server_id, server_id, player_id,
   game_uid, player_name, rally_uuid, march_uuid, is_leader)
select v.id, '00000000-0000-4000-8000-00000000f393', 'push.alliance.march.create', 'test',
       'test:393:' || v.key, (select y from d) + v.at::interval,
       '00000000-0000-4000-8000-000000000c01', 580, 580,
       '00000000-0000-4000-8000-0000003930b1', 9393000000000001, 'Ann', 'r1', 'm1', false
from (values
    ('00000000-0000-4000-8000-0000003930e1'::uuid, 'm1', '14:20'),
    ('00000000-0000-4000-8000-0000003930e2'::uuid, 'm2', '15:30')
  ) as v(id, key, at);

-- Cara teleports two days ago at 14:05.
insert into public.player_relocations
  (snapshot_id, observation_id, source_command, parser_version, idempotency_key,
   captured_at, collector_id, collected_from_server_id, server_id, player_id,
   game_uid, point_id)
values ('00000000-0000-4000-8000-0000003930f1', '00000000-0000-4000-8000-00000000f394',
        'push.world.point.update', 'test', 'test:393:t1',
        (select y from d) - interval '1 day' + interval '14 hours 5 minutes',
        '00000000-0000-4000-8000-000000000c01', 580, 580,
        '00000000-0000-4000-8000-0000003930b3', 9393000000000003, 431420);

-- Ann's arena deck: an old one and a newer one.
insert into public.arena_snapshots
  (snapshot_id, observation_id, source_command, parser_version, idempotency_key,
   captured_at, collector_id, collected_from_server_id, server_id, week_start, entry_count)
values ('00000000-0000-4000-8000-0000003930f2', '00000000-0000-4000-8000-00000000f395',
        'arena.rank', 'test', 'test:393:arena', now() - interval '3 days',
        '00000000-0000-4000-8000-000000000c01', 580, 580, now() - interval '5 days', 2);
insert into public.arena_entries
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, arena_snapshot_id, server_id, player_id,
   game_uid, name, rank, defense_power)
values
  ('00000000-0000-4000-8000-00000000f395', 'arena.rank', 'test', 'test:393:ae1',
   now() - interval '10 days', '00000000-0000-4000-8000-000000000c01', 580,
   '00000000-0000-4000-8000-0000003930f2', 580, '00000000-0000-4000-8000-0000003930b1',
   9393000000000001, 'Ann', 1, 1000),
  ('00000000-0000-4000-8000-00000000f395', 'arena.rank', 'test', 'test:393:ae2',
   now() - interval '3 days', '00000000-0000-4000-8000-000000000c01', 580,
   '00000000-0000-4000-8000-0000003930f2', 580, '00000000-0000-4000-8000-0000003930b1',
   9393000000000001, 'Ann', 1, 3200000000);

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-0000003930c2', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'trade-member@test.invalid'),
  ('00000000-0000-4000-8000-0000003930c3', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'trade-officer@test.invalid');
insert into public.app_users (user_id, role, display_name, player_id) values
  ('00000000-0000-4000-8000-0000003930c2', 'member', 'trade member',
   '00000000-0000-4000-8000-0000003930b5'),
  ('00000000-0000-4000-8000-0000003930c3', 'officer', 'trade officer', null);

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
$$;

-- ---------------------------------------------------------------------------
-- Shape.

select has_table('public', 'trade_war_plans', 'trade_war_plans exists');
select has_table('public', 'trade_war_teams', 'trade_war_teams exists');
select has_table('public', 'trade_war_assignments', 'trade_war_assignments exists');
select has_table('public', 'trade_war_absences', 'trade_war_absences exists');

-- ---------------------------------------------------------------------------
-- Creating: planners only, and the trigger writes what a forger wants.

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000003930c2');
select throws_ok(
  $$ insert into public.trade_war_plans (level, name) values (1, 'Member plan') $$,
  '42501', null, 'a member cannot create a plan');

select pg_temp.act_as('00000000-0000-4000-8000-0000003930c3');
insert into public.trade_war_plans (plan_id, level, name, version, is_live)
values ('00000000-0000-4000-8000-0000003930d1', 1, 'Monday', 7, true);
insert into public.trade_war_plans (plan_id, level, name)
values ('00000000-0000-4000-8000-0000003930d2', 1, 'Monday B');
reset role;

select is((select version from public.trade_war_plans where plan_id = '00000000-0000-4000-8000-0000003930d1'),
  1, 'an insert cannot start a plan at a later version');
select is((select is_live from public.trade_war_plans where plan_id = '00000000-0000-4000-8000-0000003930d1'),
  false, 'nor create it live');
select is((select alliance_id from public.trade_war_plans where plan_id = '00000000-0000-4000-8000-0000003930d1'),
  '00000000-0000-4000-8000-0000003930a1'::uuid, 'a new plan belongs to the alliance being viewed');

-- ---------------------------------------------------------------------------
-- Saving.

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000003930c3');
select lives_ok(
  $$ select public.save_trade_war_plan('00000000-0000-4000-8000-0000003930d1', 1, 'Monday L1', 'note',
       '[{"server_id":570,"label":"exp","shop_x":377,"shop_y":436},{"server_id":580,"label":"","shop_x":null,"shop_y":null}]'::jsonb,
       '[{"team":0,"player_id":"00000000-0000-4000-8000-0000003930b1","is_leader":true,"dx":-5,"dy":-5},
         {"team":0,"player_id":"00000000-0000-4000-8000-0000003930b2","is_leader":false,"dx":0,"dy":-6},
         {"team":1,"player_id":"00000000-0000-4000-8000-0000003930b3","is_leader":true,"dx":null,"dy":null}]'::jsonb) $$,
  'a planner saves two teams and three people');
reset role;
select is((select version from public.trade_war_plans where plan_id = '00000000-0000-4000-8000-0000003930d1'),
  2, 'a save moves the version');
select is((select count(*)::int from public.trade_war_teams where plan_id = '00000000-0000-4000-8000-0000003930d1'),
  2, 'the teams are stored');
select is((select count(*)::int from public.trade_war_assignments where plan_id = '00000000-0000-4000-8000-0000003930d1'),
  3, 'and the people, one row per person');
select is((select t.server_id from public.trade_war_assignments a
             join public.trade_war_teams t on t.team_id = a.team_id
            where a.player_id = '00000000-0000-4000-8000-0000003930b1'),
  570, 'each person lands in the team their index named');
select is((select dx from public.trade_war_assignments where player_id = '00000000-0000-4000-8000-0000003930b3'),
  null::int, 'standing by keeps no spot');

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000003930c3');
select throws_ok(
  $$ select public.save_trade_war_plan('00000000-0000-4000-8000-0000003930d1', 1, null, null, '[]'::jsonb, '[]'::jsonb) $$,
  'PT409', null, 'a stale save is refused');
select throws_ok(
  $$ select public.save_trade_war_plan('00000000-0000-4000-8000-0000003930d1', 2, null, null,
       '[{"server_id":580}]'::jsonb,
       '[{"team":0,"player_id":"00000000-0000-4000-8000-0000003930b4","is_leader":false}]'::jsonb) $$,
  '22023', null, 'somebody not on our roster cannot be placed');
select throws_ok(
  $$ select public.save_trade_war_plan('00000000-0000-4000-8000-0000003930d1', 2, null, null,
       '[{"server_id":580}]'::jsonb,
       '[{"team":0,"player_id":"00000000-0000-4000-8000-0000003930b1","is_leader":true},
         {"team":0,"player_id":"00000000-0000-4000-8000-0000003930b2","is_leader":true}]'::jsonb) $$,
  '22023', null, 'a team has one leader');
select throws_ok(
  $$ select public.save_trade_war_plan('00000000-0000-4000-8000-0000003930d1', 2, null, null,
       '[{"server_id":580}]'::jsonb,
       '[{"team":0,"player_id":"00000000-0000-4000-8000-0000003930b1","dx":5,"dy":5},
         {"team":0,"player_id":"00000000-0000-4000-8000-0000003930b2","dx":5,"dy":5}]'::jsonb) $$,
  '22023', null, 'two people on one spot are refused');
select throws_ok(
  $$ select public.save_trade_war_plan('00000000-0000-4000-8000-0000003930d1', 2, null, null,
       '[{"server_id":580}]'::jsonb,
       '[{"team":1,"player_id":"00000000-0000-4000-8000-0000003930b1"}]'::jsonb) $$,
  '22023', null, 'a person in a team that is not in the save is refused');
select throws_ok(
  $$ select public.save_trade_war_plan('00000000-0000-4000-8000-0000003930d1', 2, null, null,
       '[{"server_id":580}]'::jsonb,
       '[{"team":0,"player_id":"00000000-0000-4000-8000-0000003930b1","dx":5,"dy":null}]'::jsonb) $$,
  '23514', null, 'half a spot is refused');
reset role;
select is((select count(*)::int from public.trade_war_assignments where plan_id = '00000000-0000-4000-8000-0000003930d1'),
  3, 'every refusal left the saved people untouched');

-- ---------------------------------------------------------------------------
-- A member: no writes by any door, and only the live plan to read.

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000003930c2');
select throws_ok(
  $$ select public.save_trade_war_plan('00000000-0000-4000-8000-0000003930d1', 2, null, null, '[]'::jsonb, '[]'::jsonb) $$,
  '42501', null, 'a member cannot save a plan');
select throws_ok(
  $$ select public.make_trade_war_plan_live('00000000-0000-4000-8000-0000003930d1') $$,
  '42501', null, 'nor make one live');
select throws_ok(
  $$ update public.trade_war_plans set name = 'mine' $$,
  '42501', null, 'nor update the table directly');
select throws_ok(
  $$ insert into public.trade_war_teams (plan_id, ordinal, server_id)
     values ('00000000-0000-4000-8000-0000003930d1', 9, 580) $$,
  '42501', null, 'nor write teams directly');
select is((select count(*)::int from public.trade_war_plans where plan_id = '00000000-0000-4000-8000-0000003930d1'),
  0, 'a member does not read a draft');
select is((select count(*)::int from public.trade_war_assignments where plan_id = '00000000-0000-4000-8000-0000003930d1'),
  0, 'nor its people');

select pg_temp.act_as('00000000-0000-4000-8000-0000003930c3');
select public.make_trade_war_plan_live('00000000-0000-4000-8000-0000003930d1');
select pg_temp.act_as('00000000-0000-4000-8000-0000003930c2');
select is((select count(*)::int from public.trade_war_plans where plan_id = '00000000-0000-4000-8000-0000003930d1'),
  1, 'a member reads the live plan');
select is((select count(*)::int from public.trade_war_teams where plan_id = '00000000-0000-4000-8000-0000003930d1'),
  2, 'its teams');
select is((select count(*)::int from public.trade_war_assignments where plan_id = '00000000-0000-4000-8000-0000003930d1'),
  3, 'and its people');
select is((select count(*)::int from public.trade_war_plans where plan_id = '00000000-0000-4000-8000-0000003930d2'),
  0, 'but still not the other draft');

-- One live plan per level.
select pg_temp.act_as('00000000-0000-4000-8000-0000003930c3');
select public.make_trade_war_plan_live('00000000-0000-4000-8000-0000003930d2');
reset role;
select is((select is_live from public.trade_war_plans where plan_id = '00000000-0000-4000-8000-0000003930d1'),
  false, 'making another plan of the level live retires the previous one');

-- Delete, restore.
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000003930c3');
select public.delete_trade_war_plan('00000000-0000-4000-8000-0000003930d2');
select pg_temp.act_as('00000000-0000-4000-8000-0000003930c2');
select is((select count(*)::int from public.trade_war_plans where plan_id = '00000000-0000-4000-8000-0000003930d2'),
  0, 'a member does not see a deleted plan');
select pg_temp.act_as('00000000-0000-4000-8000-0000003930c3');
select is((select count(*)::int from public.trade_war_plans where plan_id = '00000000-0000-4000-8000-0000003930d2'),
  1, 'a planner does, to restore it');
select public.restore_trade_war_plan('00000000-0000-4000-8000-0000003930d2');
reset role;
select is((select is_live from public.trade_war_plans where plan_id = '00000000-0000-4000-8000-0000003930d2'),
  false, 'a restored plan is not live');

-- Another alliance's plan.
insert into public.trade_war_plans (plan_id, level, name, alliance_id)
values ('00000000-0000-4000-8000-0000003930d9', 2, 'Theirs', '00000000-0000-4000-8000-0000003930a2');
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000003930c3');
select throws_ok(
  $$ select public.save_trade_war_plan('00000000-0000-4000-8000-0000003930d9', 1, null, null, '[]'::jsonb, '[]'::jsonb) $$,
  '42501', null, 'another alliance''s plan is refused even with its right version');
select is((select count(*)::int from public.trade_war_plans where plan_id = '00000000-0000-4000-8000-0000003930d9'),
  0, 'and it is not visible');
reset role;

select is(has_function_privilege('anon', 'public.save_trade_war_plan(uuid, integer, text, text, jsonb, jsonb)', 'execute'),
  false, 'anon cannot save a plan');

-- ---------------------------------------------------------------------------
-- Absences.

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000003930c2');
select lives_ok(
  $$ select public.set_trade_war_absence('00000000-0000-4000-8000-0000003930b5',
       (((now() at time zone 'UTC') - interval '2 hours')::date + 2), true) $$,
  'a member says their own character cannot come');
select throws_ok(
  $$ select public.set_trade_war_absence('00000000-0000-4000-8000-0000003930b2',
       (((now() at time zone 'UTC') - interval '2 hours')::date + 2), true) $$,
  '42501', null, 'but cannot say it for somebody else');
select throws_ok(
  $$ select public.set_trade_war_absence('00000000-0000-4000-8000-0000003930b5',
       (((now() at time zone 'UTC') - interval '2 hours')::date - 1), true) $$,
  '22023', null, 'nor for a war that is over');
select throws_ok(
  $$ insert into public.trade_war_absences (alliance_id, player_id, war_date)
     values ('00000000-0000-4000-8000-0000003930a1', '00000000-0000-4000-8000-0000003930b2', current_date + 2) $$,
  '42501', null, 'nor write the table directly');

select pg_temp.act_as('00000000-0000-4000-8000-0000003930c3');
select lives_ok(
  $$ select public.set_trade_war_absence('00000000-0000-4000-8000-0000003930b2',
       (((now() at time zone 'UTC') - interval '2 hours')::date + 2), true) $$,
  'a planner says it for a member');
select throws_ok(
  $$ select public.set_trade_war_absence('00000000-0000-4000-8000-0000003930b4',
       (((now() at time zone 'UTC') - interval '2 hours')::date + 2), true) $$,
  '22023', null, 'not for somebody off the roster');
select is((select count(*)::int from public.trade_war_absences), 2,
  'a planner reads every absence of the alliance');
select pg_temp.act_as('00000000-0000-4000-8000-0000003930c2');
select is((select count(*)::int from public.trade_war_absences), 1,
  'a member reads only their own characters''');
select lives_ok(
  $$ select public.set_trade_war_absence('00000000-0000-4000-8000-0000003930b5',
       (((now() at time zone 'UTC') - interval '2 hours')::date + 2), false) $$,
  'and can take it back');
select is((select count(*)::int from public.trade_war_absences), 0,
  'which removes it');
reset role;

-- ---------------------------------------------------------------------------
-- Candidates: officers only, one row per current member.

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000003930c2');
select is((select count(*)::int from public.trade_war_candidates()), 0,
  'a member gets nothing from the candidates read');
select pg_temp.act_as('00000000-0000-4000-8000-0000003930c3');
select is((select count(*)::int from public.trade_war_candidates(28, 900, 820)), 0,
  'a window that ends before it starts gets nothing');
reset role;
-- Read as the owner with the officer's claims still set: the role check is
-- current_app_role(), which reads the claims, not the database role.
create temp table c on commit drop as select * from public.trade_war_candidates();
select is((select count(*)::int from c), 4,
  'an officer gets one row per member on the roster now, nobody else''s');
select is((select window_dates from c where name = 'Ann'), array[((select y from d) at time zone 'UTC')::date],
  'online at a sweep and a rally in the window: one date');
select is((select arena_power from c where name = 'Ann'), 3200000000::bigint,
  'the newest arena power, not the old one');
select is((select window_dates from c where name = 'Ben'), array[((select y from d) at time zone 'UTC')::date],
  'a logout inside the window is a mark');
select is((select window_dates from c where name = 'Cara'),
  array[(((select y from d) - interval '1 day') at time zone 'UTC')::date],
  'a teleport in the window is a mark; a morning logout is not');
select is((select window_dates from c where name = 'Eve'), '{}'::date[],
  'nothing in the window, an empty list');

select * from finish();
rollback;
