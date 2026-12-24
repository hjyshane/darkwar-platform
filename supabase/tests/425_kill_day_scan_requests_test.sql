-- 0425: a member asks for a scan of the opponent's map. Only while a collector is
-- listening, one at a time, and answered by a whole scan that began after it, with a
-- push to whoever asked.
begin;
create extension if not exists pgtap with schema extensions;
select plan(34);

insert into auth.users (id, instance_id, aud, role, email)
select ('00000000-0000-4000-8000-000000425d0' || n)::uuid,
       '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       'kill425-' || n || '@test.invalid'
from generate_series(1, 3) n;
insert into public.app_users (user_id, role, display_name)
values ('00000000-0000-4000-8000-000000425d01', 'member', 'M'),
       ('00000000-0000-4000-8000-000000425d02', 'viewer', 'V'),
       ('00000000-0000-4000-8000-000000425d03', 'member', 'N');
insert into internal.push_subscriptions (user_id, endpoint, p256dh, auth)
select ('00000000-0000-4000-8000-000000425d0' || n)::uuid,
       'https://web.push.apple.com/425-' || n, 'k', 'a'
from generate_series(1, 3) n;
insert into public.collectors (collector_id, name)
values ('00000000-0000-4000-8000-000000425c01', 'kill-425');
insert into public.alliances (alliance_id, server_id, external_id, current_name, current_code)
values ('00000000-0000-4000-8000-000000425a02', 566, 'ext-425-theirs', 'Theirs', 'THR');

delete from public.duel_matchups;
insert into public.duel_matchups
  (snapshot_id, observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, server_id, alliance_external_id, alliance_code,
   opponent_server_id, opponent_external_id, opponent_code, fight_starts_at, fight_ends_at)
values (gen_random_uuid(), gen_random_uuid(), 'hero.event.info.get', 't', 'kill425:580',
        now() - interval '2 days', '00000000-0000-4000-8000-000000425c01', 580, 580, 'us580',
        'OUR', 566, 'them566', 'THR', now() - interval '2 hours', now() + interval '22 hours');

create function pg_temp.look(p_at interval, p_x int, p_y int, p_map int default 566, p_lvl int default 1)
returns void language sql as $$
  insert into public.world_viewport_snapshots
    (observation_id, source_command, parser_version, idempotency_key, captured_at,
     collector_id, collected_from_server_id, server_id, center_x, center_y, view_lvl, object_count)
  values (gen_random_uuid(), 'world.get.new', 't', 'kill425:' || gen_random_uuid(), now() + p_at,
          '00000000-0000-4000-8000-000000425c01', 580, p_map, p_x, p_y, p_lvl, 200);
$$;
-- The collector's 70 stops, a second apart; the first p_stops of them.
create function pg_temp.scan(p_from interval, p_stops int default 70, p_map int default 566)
returns void language sql as $$
  select pg_temp.look(p_from + i * interval '1 second', 50 + (i % 10) * 100, 73 + (i / 10) * 146, p_map)
    from generate_series(0, p_stops - 1) i;
$$;
create function pg_temp.act_as(n int) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '00000000-0000-4000-8000-000000425d0' || n)::text, true);
$$;
create function pg_temp.ask_state() returns text language sql as $$
  select concat_ws(' ', t ->> 'scan_state', public.kill_day_status() ->> 'scan_on_request')
    from jsonb_array_elements(public.kill_day_status() -> 'targets') t
$$;
create function pg_temp.taken() returns text language sql as $$
  select coalesce(string_agg(r.server_id::text, ' '), '') from public.take_kill_day_scan_requests() r
$$;

-- ------------------------------------------------------- nobody is listening

select pg_temp.act_as(1);
set local role authenticated;
select is(public.request_kill_day_scan(566), 'off', 'no collector has called: refused');
select is(pg_temp.ask_state(), 'false', 'and the page is told so');
reset role;
set local role service_role;
select is(pg_temp.taken(), '', 'the collector calls: nothing to do');
reset role;

-- ------------------------------------------------------------------ asked

set local role authenticated;
select is(pg_temp.ask_state(), 'true', 'now one may be asked for');
select is(public.request_kill_day_scan(999), 'not_there', 'only of a map we face');
select is(public.request_kill_day_scan(580), 'not_there', 'not even our own');
select is(public.request_kill_day_scan(566), 'asked', 'asked');
select is(public.request_kill_day_scan(566), 'waiting', 'a second tap is the same request');
select is(pg_temp.ask_state(), 'open true', 'the page shows it open');
reset role;
select is((select count(*)::int from internal.kill_day_scan_requests), 1, 'one row');
select is(internal.detect_kill_day_scans(), 0, 'no push before the scan');
set local role service_role;
select is(pg_temp.taken(), '566', 'the collector is given the map');
select is(pg_temp.taken(), '566', 'and again until the scan is in');
reset role;

-- --------------------------------------------------------------- answered

update internal.kill_day_scan_requests set requested_at = now() - interval '6 minutes';
select pg_temp.scan(interval '-7 minutes');
set local role service_role;
select is(pg_temp.taken(), '566', 'a scan that began before the request does not answer it');
reset role;
update internal.kill_day_scan_requests set requested_at = now() - interval '8 minutes';
set local role service_role;
select is(pg_temp.taken(), '', 'one that began after it does');
reset role;
set local role authenticated;
select is(pg_temp.ask_state(), 'true', 'the page is quiet again');
reset role;
select pg_temp.scan(interval '-4 minutes');
set local role authenticated;
select is(public.request_kill_day_scan(566), 'fresh', 'scanned four minutes ago: not again yet');
reset role;

-- --------------------------------------------------------------- the push

create function pg_temp.city(n int, p_at interval, p_x int, p_y int)
returns void language sql as $$
  insert into public.world_city_snapshots
    (observation_id, source_command, parser_version, idempotency_key, captured_at,
     collector_id, collected_from_server_id, server_id, map_server_id, game_uid,
     point_id, x, y, name, hq_level, in_alliance, alliance_code, alliance_id)
  values (gen_random_uuid(), 'world.get.new', 't', 'kill425:' || gen_random_uuid(), now() + p_at,
          '00000000-0000-4000-8000-000000425c01', 580, 566, 566, 9425000000000566 + n * 1000,
          9001, p_x, p_y, 'Base' || n, 25, true, 'THR', '00000000-0000-4000-8000-000000425a02');
$$;
delete from public.world_viewport_snapshots where server_id = 566;
delete from internal.kill_day_scan_requests;
select pg_temp.city(n, interval '-2 hours', 100 + n, 100) from generate_series(1, 4) n;
insert into public.kill_day_watches (user_id, game_uid)
select '00000000-0000-4000-8000-000000425d01', 9425000000000566 + n * 1000
from generate_series(1, 3) n;
set local role authenticated;
select is(public.request_kill_day_scan(566), 'asked', 'one member asks');
select is(public.kill_day_status() #>> '{targets,0,scan_mine}', 'true', 'it is theirs');
select pg_temp.act_as(3);
select is(public.kill_day_status() #>> '{targets,0,scan_mine}', 'false', 'and not another''s');
select is(public.request_kill_day_scan(566), 'waiting', 'who joins it');
select is(public.request_kill_day_scan(566), 'waiting', 'once');
reset role;
select is((select count(distinct requested_at) || ' ' || count(*)
             from internal.kill_day_scan_requests), '1 2', 'two members, one request');

-- The scan sees the first where it was, the second elsewhere, the third not at all.
update internal.kill_day_scan_requests set requested_at = now() - interval '8 minutes';
select pg_temp.scan(interval '-7 minutes');
select pg_temp.city(1, interval '-7 minutes', 101, 100);
select pg_temp.city(2, interval '-6 minutes', 700, 800);
select is(internal.detect_kill_day_scans(), 2, 'both are told');
select is(
  (select string_agg((m.data ->> 'name') || ' ' || (m.data ->> 'count') || E'\n' || (m.data ->> 'by'),
                     ' | ' order by m.user_id)
     from internal.push_messages m where m.kind = 'enemy_scan'),
  E'#566 2\n→ [THR] Base2 #566 X:700 Y:800\n[THR] Base1 #566 X:101 Y:100\n? [THR] Base3 | #566 0\n',
  'where the marked bases stand: moved, still there, not seen');
select is(internal.detect_kill_day_scans(), 0, 'once');
select pg_temp.act_as(1);

-- ----------------------------------------------------------------- missed

delete from public.world_viewport_snapshots where server_id = 566;
update internal.kill_day_scan_requests set requested_at = now() - interval '21 minutes';
set local role service_role;
select is(pg_temp.taken(), '', 'one of 21 minutes ago has lapsed');
reset role;
set local role authenticated;
select is(pg_temp.ask_state(), 'missed true', 'the page says it was missed');
select is(public.request_kill_day_scan(566), 'asked', 'and it may be asked for again');
reset role;
update internal.kill_day_scan_listener set heard_at = now() - interval '16 minutes';
set local role authenticated;
select is(pg_temp.ask_state(), 'open false', 'the collector went quiet');

-- ----------------------------------------------------------------- who may

select throws_ok('select * from public.take_kill_day_scan_requests()', '42501', null,
  'a member cannot pose as the collector');
select pg_temp.act_as(2);
select throws_ok('select public.request_kill_day_scan(566)', '42501', null,
  'a viewer asks for nothing');
reset role;
set local role anon;
select throws_ok('select public.request_kill_day_scan(566)', '42501', null, 'nor does anon');
select throws_ok('select * from internal.kill_day_scan_requests', '42501', null,
  'nobody reads who asked');
reset role;

select * from finish();
rollback;
