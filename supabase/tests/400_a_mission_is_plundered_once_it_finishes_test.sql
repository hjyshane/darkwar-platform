-- 0400: a dispatch mission stays in dispatch_missions_live after its finish
-- instant, carries how many players its tile lists in f101.f7, and says when it
-- was last seen. A viewer still reads nothing.
begin;
create extension if not exists pgtap with schema extensions;

select plan(19);

-- ---------------------------------------------------------------------------
-- dispatch_mission_plunderers, on tiles from the committed viewport fixture
-- (protocol-fixtures/decoded/world.get.new/season3_viewport_v1.json, uids
-- already masked there) and on hand-built ones.

select is(public.dispatch_mission_plunderers(jsonb_build_object('101', jsonb_build_array(
  '088089899ca8c4cbc01310f4c95b1a10393832323134363834313030303538302220636464343763613531353465343866646262623334346434313063633938376428d5dc8cff813430d596c48282343a10393336383838313035383030303538303a10393238313432333235343030303538303a1039323732313730363335303030353830'))),
  3, 'the fixture''s mission 1500404 at 438:430, finished, lists three players');
select is(public.dispatch_mission_plunderers(jsonb_build_object('101', jsonb_build_array(
  '08ff88899ca8c4cbc01310d2bc551a10393832323134363834313030303538302220636464343763613531353465343866646262623334346434313063633938376428c7f08cff813430c7cde88082343a1039323831343233323534303030353830'))),
  1, 'mission 1400402 at 440:434 lists one');
select is(public.dispatch_mission_plunderers(jsonb_build_object('101', jsonb_build_array(
  '08e88889e2a7c4cbc01310b8bd551a1039313335393231353031303030353830222063646434376361353135346534386664626262333434643431306363393837642885ecb1fe81343085c98d808234'))),
  0, 'a started mission with no f7 has nobody: zero, not unknown');
select is(public.dispatch_mission_plunderers(jsonb_build_object('101', jsonb_build_array(
  '088089899ca8c4cbc01310a1d8de041a10393930303030303030313030303538302220636464343763613531353465343866646262623334346434313063633938376428d5dc8cff813430d596c48282343805'))),
  0, 'an f7 that is a number is not a player');
select is(public.dispatch_mission_plunderers(jsonb_build_object('101', jsonb_build_array(
  '088089899ca8c4cbc01310a1d8de041a10393930303030303030313030303538302220636464343763613531353465343866646262623334346434313063633938376428d5dc8cff813430d596c48282343a10393930303030303030323030303538303a10393930303030303030333030303538303a10393930303030303030343030303538'))),
  null, 'a tile cut short is unknown, not two');
select is(public.dispatch_mission_plunderers('{"101": ["zz"]}'), null, 'bad hex is unknown');
select is(public.dispatch_mission_plunderers('{"101": ["0"]}'), null, 'half a byte is unknown');
select is(public.dispatch_mission_plunderers('{"103": [580]}'), null, 'no tile is unknown');
select is(public.dispatch_mission_plunderers('{}'), null, 'an empty raw is unknown');

-- ---------------------------------------------------------------------------
-- The view.

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000400f1', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'mission-400-member@test.invalid'),
  ('00000000-0000-4000-8000-0000000400f2', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'mission-400-viewer@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-0000000400f1', 'member', 'mission 400 member'),
  ('00000000-0000-4000-8000-0000000400f2', 'viewer', 'mission 400 viewer');
insert into public.collectors (collector_id, name)
values ('00000000-0000-4000-8000-0000000400c1', 'mission-400-test');

insert into public.game_dispatch_missions
  (mission_id, color, star, duration_seconds, steal_max, orange_books)
values (9940001, 4, 2, 7200, 3, 6);

-- Four missions on 566, each a tile far from the others so one viewport speaks
-- about one mission. The ONE-uid tile is the hand-built `started` + one f7.
insert into public.dispatch_mission_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, server_id, point_id, x, y, mission_id, mission_uuid,
   owner_game_uid, alliance_external_id, started_at, ends_at, raw)
select gen_random_uuid(), 'world.get.new', '1.8.0', 'm400:' || m.id, now() - interval '1 hour',
       '00000000-0000-4000-8000-0000000400c1', 580, 566, m.y * 1000 + m.x + 1, m.x, m.y,
       9940001, m.id, null, null, m.ends - interval '2 hours', m.ends,
       jsonb_build_object('103', jsonb_build_array(566), '101', jsonb_build_array(m.tile))
  from (values
    -- finished half an hour ago, one plunderer, a later pan names it
    ('m-400-done', 100, 100, now() - interval '30 minutes',
     '088089899ca8c4cbc01310a1d8de041a10393930303030303030313030303538302220636464343763613531353465343866646262623334346434313063633938376428d5dc8cff813430d596c48282343a1039393030303030303032303030353830'),
    -- still running, nobody yet
    ('m-400-running', 300, 300, now() + interval '1 hour',
     '088089899ca8c4cbc01310a1d8de041a10393930303030303030313030303538302220636464343763613531353465343866646262623334346434313063633938376428d5dc8cff813430d596c4828234'),
    -- finished, and a later pan over its tile does not name it: collected
    ('m-400-taken', 500, 500, now() - interval '30 minutes',
     '088089899ca8c4cbc01310a1d8de041a10393930303030303030313030303538302220636464343763613531353465343866646262623334346434313063633938376428d5dc8cff813430d596c4828234'),
    -- finished, a tile that does not decode
    ('m-400-garbled', 700, 700, now() - interval '30 minutes', 'zz')
  ) as m(id, x, y, ends, tile);

insert into public.world_viewport_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, server_id, center_x, center_y, view_lvl,
   object_count, raw)
select gen_random_uuid(), 'world.get.new', '1.8.0', 'm400:vp:' || v.id, now() - v.age,
       '00000000-0000-4000-8000-0000000400c1', 580, 566, v.cx, v.cy, 1, 1, v.raw::jsonb
  from (values
    ('named', interval '10 minutes', 100, 100, '{"missions": ["m-400-done"]}'),
    ('empty', interval '10 minutes', 500, 500, '{"missions": []}')
  ) as v(id, age, cx, cy, raw);

select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-4000-8000-0000000400f1')::text, true);
set local role authenticated;

select is((select count(*)::int from public.dispatch_missions_live
            where mission_uuid in ('m-400-done', 'm-400-running', 'm-400-garbled')), 3,
  'a finished mission still standing is listed, and so is a running one');
select is((select count(*)::int from public.dispatch_missions_live
            where mission_uuid = 'm-400-taken'), 0,
  'a finished mission a later pan does not name is gone, as in 0340');
select ok((select ends_at < now() from public.dispatch_missions_live
            where mission_uuid = 'm-400-done'),
  'the listed one has finished');
select is((select plunderers from public.dispatch_missions_live
            where mission_uuid = 'm-400-done'), 1,
  'it counts the one player its tile lists');
select is((select plunderers from public.dispatch_missions_live
            where mission_uuid = 'm-400-running'), 0,
  'a running mission has nobody');
select is((select count(*)::int from public.dispatch_missions_live
            where mission_uuid = 'm-400-garbled' and plunderers is null), 1,
  'a tile that does not decode is listed, its count unknown');
select ok((select last_seen_at > seen_at + interval '45 minutes'
             from public.dispatch_missions_live where mission_uuid = 'm-400-done'),
  'last_seen_at is the later pan that named it, not the hour-old row');
select ok((select last_seen_at = seen_at
             from public.dispatch_missions_live where mission_uuid = 'm-400-running'),
  'with no later pan naming it, last_seen_at is its own sighting');
select is((select steal_max from public.dispatch_missions_live
            where mission_uuid = 'm-400-done'), 3,
  'steal_max still comes from the catalogue, to count the plunderers against');

-- The view is security_invoker over member-read tables: a viewer reads nothing.
-- The rows are there (the member counted them above), so 0 is the refusal.
reset role;
select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-4000-8000-0000000400f2')::text, true);
set local role authenticated;
select is((select count(*)::int from public.dispatch_missions_live
            where mission_uuid like 'm-400-%'), 0,
  'a viewer sees no mission');

select * from finish();
rollback;
