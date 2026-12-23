-- 0422: a base is found by name or whole uid on any map, at its newest sighting;
-- and what was scanned lately is known per server.
begin;
create extension if not exists pgtap with schema extensions;
select plan(25);

select ok(not has_function_privilege('anon', 'public.find_bases(text, integer)', 'execute'),
  'signed out cannot search bases');
select ok(not has_function_privilege('anon', 'public.recent_map_scans(integer, integer)', 'execute'),
  'nor see what was scanned');

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000422f1', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'find-member@test.invalid'),
  ('00000000-0000-4000-8000-0000000422f2', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'find-nobody@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-0000000422f1', 'member', 'find member');
insert into public.collectors (collector_id, name)
values ('00000000-0000-4000-8000-0000000422c1', 'find-test');

create function pg_temp.city(p_uid bigint, p_map int, p_at timestamptz, p_x int, p_name text, p_key text)
returns void language sql as $$
  insert into public.world_city_snapshots
    (observation_id, source_command, parser_version, idempotency_key, captured_at,
     collector_id, collected_from_server_id, server_id, map_server_id, game_uid,
     point_id, x, y, name, hq_level, in_alliance, alliance_code)
  values (gen_random_uuid(), 'world.get.new', 't', 'find:' || p_key, p_at,
          '00000000-0000-4000-8000-0000000422c1', 580, (p_uid % 1000000)::int, p_map, p_uid,
          9001, p_x, 7, p_name, 25, p_key <> 'alone', case when p_key <> 'alone' then 'ZQX' end);
$$;

-- Moved from 578 to 580.
select pg_temp.city(9742201000000578, 578, '2027-06-07T12:00Z', 11, 'Zqxrunner', 'a1');
select pg_temp.city(9742201000000578, 580, '2027-06-10T12:00Z', 22, 'Zqxrunner', 'a2');
-- Renamed: the old name is only on the older map's row.
select pg_temp.city(9742202000000578, 578, '2027-06-07T12:00Z', 33, 'Zqxoldname', 'b1');
select pg_temp.city(9742202000000578, 579, '2027-06-10T12:00Z', 44, 'Wvknewname', 'b2');
select pg_temp.city(9742203000000579, 579, '2027-06-11T12:00Z', 55, 'The Zqxrunner', 'c1');
select pg_temp.city(9742204000000579, 579, '2027-06-11T12:00Z', 66, '쿼자', 'alone');
select pg_temp.city(9742205000000579, 579, '2027-06-11T12:00Z', 77, 'Zq%_x', 'e1');

-- Rows from before 0318, which name no map: one player is now known on 581, one
-- is not; and a named sighting outranks the players table.
insert into public.players (player_id, server_id, game_uid, current_name) values
  ('00000000-0000-4000-8000-0000000422b1', 581, 9742206000000580, 'Movqjout'),
  ('00000000-0000-4000-8000-0000000422b2', 580, 9742207000000580, 'Stayqjed'),
  ('00000000-0000-4000-8000-0000000422b3', 577, 9742208000000577, 'Movqjin');
insert into public.world_city_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, server_id, map_server_id, player_id, game_uid,
   point_id, x, y, name, hq_level)
select gen_random_uuid(), 'world.get.new', 't', 'find:p' || u, '2027-06-10T12:00Z',
       '00000000-0000-4000-8000-0000000422c1', 580, s, m, p::uuid, u, 9001, 5, 7, n, 25
  from (values
    (9742206000000580, 580, null::int, '00000000-0000-4000-8000-0000000422b1', 'Movqjout'),
    (9742207000000580, 580, null, '00000000-0000-4000-8000-0000000422b2', 'Stayqjed'),
    (9742208000000577, 577, 580, '00000000-0000-4000-8000-0000000422b3', 'Movqjin')
  ) as v (u, s, m, p, n);

create function pg_temp.pan(p_server int, p_x int, p_y int, p_lvl int, p_objects int, p_ago interval, p_key text)
returns void language sql as $$
  insert into public.world_viewport_snapshots
    (observation_id, source_command, parser_version, idempotency_key, captured_at,
     collector_id, collected_from_server_id, server_id, center_x, center_y, view_lvl, object_count)
  values (gen_random_uuid(), 'world.get.new', 't', 'find:' || p_key, now() - p_ago,
          '00000000-0000-4000-8000-0000000422c1', 580, p_server, p_x, p_y, p_lvl, p_objects);
$$;
select pg_temp.pan(587, 500, 500, 1, 90, interval '1 hour', 'v1');
select pg_temp.pan(587, 500, 500, 1, 90, interval '2 hours', 'v2');
select pg_temp.pan(588, 512, 512, 0, 30, interval '1 hour', 'v3');
select pg_temp.pan(586, 500, 500, 2, 0, interval '1 hour', 'v4');
select pg_temp.pan(585, 500, 500, 1, 90, interval '30 hours', 'v5');
select pg_temp.pan(584, 0, 0, 1, 90, interval '1 hour', 'v6');

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-8000-0000000422f1","role":"authenticated"}', true);

select results_eq(
  $$select game_uid, map_server_id, x from public.find_bases('9742201000000578')$$,
  $$values (9742201000000578::bigint, 580, 22)$$,
  'a uid finds one row, on the map it was last seen on');
select is_empty($$select 1 from public.find_bases('000578')$$, 'part of a uid finds nobody');
select results_eq(
  $$select game_uid from public.find_bases('zqxRUNNER')$$,
  $$values (9742201000000578::bigint), (9742203000000579::bigint)$$,
  'a name is found on every map, the exact one first, in any case');
select is_empty($$select 1 from public.find_bases('Zqxoldname')$$,
  'a base is not found by a name it no longer has');
select is((select map_server_id from public.find_bases('Wvknew')), 579, 'but by its present one');
select is((select count(*)::int from public.find_bases('쿼자')), 1, 'two Korean characters are enough');
select is((select alliance_code from public.find_bases('쿼자')), null, 'drawn in no alliance: no tag');
select is((select alliance_code from public.find_bases('Wvknew')), 'ZQX', 'otherwise the tag on the map');
select is_empty($$select 1 from public.find_bases('zq')$$, 'two plain letters are not');
select is_empty($$select 1 from public.find_bases(null)$$, 'nothing typed finds nothing');
select results_eq($$select game_uid from public.find_bases('q%_')$$,
  $$values (9742205000000579::bigint)$$, 'wildcards are plain characters');
select is_empty($$select 1 from public.find_bases('9999999999999999999')$$,
  'a number past bigint finds nobody');
select is((select count(*)::int from public.find_bases('zqx', 1)), 1, 'the limit is kept');

select is((select array_agg(name order by name) from public.find_bases('vqj')), array['Movqjin'],
  'a base known to have left is not offered where it stood; one seen on the map is');
select is((select map_server_id from public.find_bases('9742207000000580')), 580,
  'an old row nothing contradicts still answers');

select results_eq(
  $$select cells_seen, cells_total from public.recent_map_scans() where server_id = 587$$,
  $$values (12, 1600)$$, 'one zoom-1 window covers 2 x 6 cell centres, and twice is once');
select is((select cells_seen from public.recent_map_scans() where server_id = 588), 1,
  'a zoom-0 window counts for the little it shows');
select is_empty($$select 1 from public.recent_map_scans() where server_id in (585, 586)$$,
  'an old scan and one that returned nothing are not scans');
select is((select cells_seen from public.recent_map_scans(null, 72) where server_id = 585), 12,
  'unless a longer window is asked for');
select is((select cells from public.recent_map_scans(587) where server_id = 584), null,
  'the ground is given only for the server asked about');
select is((select cells from public.recent_map_scans(584) where server_id = 584),
  array[0, 40, 80]::smallint[], 'a window over the corner stops at the edge of the map');

select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-8000-0000000422f2","role":"authenticated"}', true);
select is_empty($$select 1 from public.find_bases('Zqxrunner')$$,
  'an account with no role finds nobody');
select is_empty($$select 1 from public.recent_map_scans(587, 72)$$,
  'and sees no scans');

select * from finish();
rollback;
