-- 0394: player_march_speeds and siege_member_walks.
--
-- Alpha and Bravo are members of the alliance being viewed; Outsider is not
-- on the roster. Alpha walked two reinforcement legs (one redrawn: two rows
-- of one march) and one leg too old for the window, and joined a rally with
-- another squad slot, which the rally list shows with five heroes. Bravo only
-- joined a rally with no lineup on record. Alpha also has a leg on another
-- server's map.
begin;
create extension if not exists pgtap with schema extensions;

select plan(18);

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count)
values ('00000000-0000-4000-8000-0000000f9501', 580, 'ext-speed', 'SpeedTest', true, 2);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_id": "00000000-0000-4000-8000-0000000f9501"}');
select public.resolve_own_alliance();

insert into public.players (player_id, server_id, game_uid, current_name, power, hq_level) values
  ('00000000-0000-4000-8000-0000000f9101', 580, 9394000000000101, 'Alpha', 90, 30),
  ('00000000-0000-4000-8000-0000000f9102', 580, 9394000000000102, 'Bravo', 80, 29),
  ('00000000-0000-4000-8000-0000000f9103', 580, 9394000000000103, 'Outsider', 70, 28);

-- One captured_at for the whole roster batch (CLAUDE.md).
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, member_rank, hq_level, power, presence_redacted, online_state)
select '00000000-0000-4000-8000-0000000f90b1', 'al.rank', 'test',
       'test:394:roster:' || v.game_uid, now() - interval '1 day',
       '00000000-0000-4000-8000-000000000c01', 580,
       '00000000-0000-4000-8000-0000000f9501', 580, v.player_id,
       v.game_uid, v.name, 3, 30, 1, false, 'online'
from (values
    ('00000000-0000-4000-8000-0000000f9101'::uuid, 9394000000000101::bigint, 'Alpha'),
    ('00000000-0000-4000-8000-0000000f9102'::uuid, 9394000000000102::bigint, 'Bravo')
  ) as v(player_id, game_uid, name);

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000f9301', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'speed-member@test.invalid'),
  ('00000000-0000-4000-8000-0000000f9302', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'speed-nobody@test.invalid'),
  ('00000000-0000-4000-8000-0000000f9303', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'speed-community@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-0000000f9301', 'member', 'speed member'),
  ('00000000-0000-4000-8000-0000000f9303', 'community', 'speed community');

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
$$;

create function pg_temp.leg(
  n int, uid bigint, server int, march text, formation text, kind int, speed real,
  from_pos int, to_pos int, age interval, started interval default null
) returns void language sql as $$
  insert into public.player_march_speeds
    (snapshot_id, observation_id, source_command, parser_version, idempotency_key,
     captured_at, collector_id, collected_from_server_id, server_id, game_uid,
     march_uuid, formation_uuid, march_type, march_status, speed, from_pos, to_pos,
     started_at)
  values
    (('00000000-0000-4000-8000-0000000f94' || lpad(n::text, 2, '0'))::uuid,
     ('00000000-0000-4000-8000-0000000f95' || lpad(n::text, 2, '0'))::uuid,
     'push.world.march.world.get.new', 'test', 'test:394:leg' || n, now() - age,
     '00000000-0000-4000-8000-000000000c01', 580, server, uid, march, formation, kind, 1,
     speed, from_pos, to_pos, now() - coalesce(started, age));
$$;

-- Alpha's home is 438405. F1 reinforces 441400; the march is redrawn a minute
-- later (two rows, one leg: same start), and the same march later walks back
-- (a leg of its own). F1 again, older. F2 joins a rally. F1 walks home
-- beaten (0.9, toward home: the reader returns it, the simulator drops it).
select pg_temp.leg(1, 9394000000000101, 580, 'w1', 'F1', 0, 0.636, 438405, 441400, interval '2 days');
select pg_temp.leg(2, 9394000000000101, 580, 'w1', 'F1', 0, 0.636, 438405, 441400, interval '2 days' - interval '1 minute', interval '2 days');
select pg_temp.leg(10, 9394000000000101, 580, 'w1', 'F1', 0, 0.468, 441400, 438405, interval '36 hours');
select pg_temp.leg(3, 9394000000000101, 580, 'w2', 'F1', 0, 0.640, 438405, 440410, interval '5 days');
select pg_temp.leg(4, 9394000000000101, 580, 'w3', 'F1', 0, 0.900, 441400, 438405, interval '1 day');
select pg_temp.leg(5, 9394000000000101, 580, 'w4', 'F2', 1, 1.709, 438405, 440410, interval '3 days');
-- Too old for the default window.
select pg_temp.leg(6, 9394000000000101, 580, 'w5', 'F1', 0, 0.500, 438405, 441400, interval '120 days');
-- On another server's map.
select pg_temp.leg(7, 9394000000000101, 581, 'w6', 'F1', 0, 0.510, 438405, 441400, interval '1 hour');
-- Bravo joins a rally; Outsider reinforces.
select pg_temp.leg(8, 9394000000000102, 580, 'w7', 'F9', 1, 1.650, 439402, 440410, interval '1 day');
select pg_temp.leg(9, 9394000000000103, 580, 'w8', 'F5', 0, 0.700, 450450, 441400, interval '1 day');

-- Alpha's city on the map: moved from 437400 to 438405 (newest wins); a
-- sighting on another server's map is not theirs here. Bravo was never seen.
insert into public.world_city_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, server_id, game_uid, point_id, x, y)
values
  ('00000000-0000-4000-8000-0000000f9801', 'world.get.new', 'test', 'test:394:c1',
   now() - interval '9 days', '00000000-0000-4000-8000-000000000c01', 580, 580,
   9394000000000101, 437400, 399, 437),
  ('00000000-0000-4000-8000-0000000f9802', 'world.get.new', 'test', 'test:394:c2',
   now() - interval '2 hours', '00000000-0000-4000-8000-000000000c01', 580, 580,
   9394000000000101, 438405, 404, 438),
  ('00000000-0000-4000-8000-0000000f9803', 'world.get.new', 'test', 'test:394:c3',
   now() - interval '1 hour', '00000000-0000-4000-8000-000000000c01', 580, 581,
   9394000000000101, 500500, 499, 500);

-- The rally list names Alpha's join w4 with five heroes.
insert into public.alliance_march_snapshots
  (snapshot_id, observation_id, source_command, parser_version, idempotency_key,
   captured_at, collector_id, collected_from_server_id, server_id, player_id,
   game_uid, player_name, rally_uuid, march_uuid, is_leader, march_target,
   march_status, from_pos, to_pos, started_at, arrives_at, units, troop_factor, heroes)
values
  ('00000000-0000-4000-8000-0000000f9601', '00000000-0000-4000-8000-0000000f9701',
   'push.alliance.march.refresh', 'test', 'test:394:r1', now() - interval '3 days',
   '00000000-0000-4000-8000-000000000c01', 580, 580, '00000000-0000-4000-8000-0000000f9101',
   9394000000000101, 'Alpha', 'r1', 'w4', false, 6, 1, 438405, 440410,
   now() - interval '3 days', now() - interval '3 days' + interval '9 seconds', 1000, 972.0,
   (select jsonb_agg(jsonb_build_object('hero_id', id, 'star', 5)) from unnest(array[1, 2, 3, 4, 5]) id));

select has_table('public', 'player_march_speeds', 'player_march_speeds exists');
select is(
  (select relrowsecurity from pg_class where oid = 'public.player_march_speeds'::regclass),
  true, 'RLS is on');
select throws_ok(
  $$ insert into public.player_march_speeds
       (snapshot_id, observation_id, source_command, parser_version, idempotency_key,
        captured_at, collector_id, collected_from_server_id, server_id, game_uid,
        march_uuid, march_type, march_status, speed)
     values ('00000000-0000-4000-8000-0000000f94ff', '00000000-0000-4000-8000-0000000f95ff',
       'x', 'test', 'test:394:gather', now(), '00000000-0000-4000-8000-000000000c01', 580, 580,
       9394000000000101, 'w99', 0, 3, 0.5) $$,
  '23514', null, 'a march that is not walking is refused');

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000000f9301');

create temp view alpha as
  select * from public.siege_member_walks() where game_uid = 9394000000000101;
create temp view bravo as
  select * from public.siege_member_walks() where game_uid = 9394000000000102;
grant select on alpha, bravo to authenticated;

select is((select count(*)::int from public.siege_member_walks()), 2,
  'one row per member, Outsider is not one');
select is((select city ->> 'pos' from alpha), '438405', 'the newest map sighting on this server');
select is(
  (select (bravo.city is null) and jsonb_array_length(bravo.legs) = 0
          and jsonb_array_length(bravo.formations) = 0 from bravo),
  true, 'a member with no city, no legs and a join with no lineup still has a row');
select is(
  (select jsonb_array_length(legs) from alpha), 4,
  'Alpha''s own legs once each, in the window, on this server: w3, w1 back, w1 out, w2');
select is(
  (select legs -> 0 ->> 'to_pos' from alpha), '438405',
  'newest first: the walk home is returned, with its ends');
select is(
  (select (legs -> 2 ->> 'speed')::real from alpha), 0.636::real,
  'a redrawn leg is one leg');
select is(
  (select legs -> 1 ->> 'from_pos' || '>' || (legs -> 1 ->> 'to_pos') from alpha), '441400>438405',
  'the same march walking back is a leg of its own, and does not hide the way out');
select is(
  (select legs -> 2 ->> 'formation' from alpha), 'F1',
  'a leg names its squad slot');
select is(
  (select legs @> '[{"speed": 1.709}]' from alpha), false,
  'a rally join is not a leg');
select is(
  (select jsonb_array_length(formations) from alpha), 1,
  'one squad slot with a lineup');
select is(
  (select formations -> 0 ->> 'formation' from alpha), 'F2',
  'the slot that joined the rally');
select is(
  (select jsonb_array_length(formations -> 0 -> 'heroes') from alpha), 5,
  'with the five heroes the rally list showed');

-- Negative: someone with no role, the community role, and anon read nothing.
select pg_temp.act_as('00000000-0000-4000-8000-0000000f9302');
select is((select count(*)::int from public.player_march_speeds), 0,
  'a signed-in user with no role reads no legs');
select pg_temp.act_as('00000000-0000-4000-8000-0000000f9303');
select is((select count(*)::int from public.player_march_speeds), 0,
  'the community role reads no legs');
reset role;
set local role anon;
select throws_ok('select * from public.siege_member_walks()', '42501', null,
  'anon cannot call the reader');

select * from finish();
rollback;
