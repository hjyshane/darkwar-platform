-- 0424: the radar lists what the latest whole scan saw, in an alliance; a glance
-- at a corner of the map is no scan, a scan under way hides only what it has
-- looked for and missed, and a marked base always comes back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(18);

insert into auth.users (id, instance_id, aud, role, email)
select ('00000000-0000-4000-8000-000000424d0' || n)::uuid,
       '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       'kill424-' || n || '@test.invalid'
from generate_series(1, 2) n;
insert into public.app_users (user_id, role, display_name)
values ('00000000-0000-4000-8000-000000424d01', 'member', 'M'),
       ('00000000-0000-4000-8000-000000424d02', 'viewer', 'V');
insert into public.collectors (collector_id, name)
values ('00000000-0000-4000-8000-000000424c01', 'kill-424');
insert into public.alliances (alliance_id, server_id, external_id, current_name, current_code)
values ('00000000-0000-4000-8000-000000424a02', 566, 'ext-424-theirs', 'Theirs', 'THR');

delete from public.duel_matchups;
insert into public.duel_matchups
  (snapshot_id, observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, server_id, alliance_external_id, alliance_code,
   opponent_server_id, opponent_external_id, opponent_code, fight_starts_at, fight_ends_at)
values (gen_random_uuid(), gen_random_uuid(), 'hero.event.info.get', 't', 'kill424:580',
        now() - interval '2 days', '00000000-0000-4000-8000-000000424c01', 580, 580, 'us580',
        'OUR', 566, 'them566', 'THR', now() - interval '2 hours', now() + interval '22 hours');

create function pg_temp.uid(n int) returns bigint language sql immutable as $$
  select 9424000000000000 + n * 1000 + 566 $$;
create function pg_temp.city(n int, p_at interval, p_x int, p_y int, p_code text default 'THR', p_map int default 566)
returns void language sql as $$
  insert into public.world_city_snapshots
    (observation_id, source_command, parser_version, idempotency_key, captured_at,
     collector_id, collected_from_server_id, server_id, map_server_id, game_uid,
     point_id, x, y, name, hq_level, in_alliance, alliance_code, alliance_id)
  values (gen_random_uuid(), 'world.get.new', 't', 'kill424:' || gen_random_uuid(), now() + p_at,
          '00000000-0000-4000-8000-000000424c01', 580, 566, p_map, pg_temp.uid(n),
          9001, p_x, p_y, 'Base' || n, 25, p_code is not null, p_code,
          case when p_code is not null then '00000000-0000-4000-8000-000000424a02'::uuid end);
$$;
create function pg_temp.look(p_at interval, p_x int, p_y int, p_map int default 566, p_lvl int default 1)
returns void language sql as $$
  insert into public.world_viewport_snapshots
    (observation_id, source_command, parser_version, idempotency_key, captured_at,
     collector_id, collected_from_server_id, server_id, center_x, center_y, view_lvl, object_count)
  values (gen_random_uuid(), 'world.get.new', 't', 'kill424:' || gen_random_uuid(), now() + p_at,
          '00000000-0000-4000-8000-000000424c01', 580, p_map, p_x, p_y, p_lvl, 200);
$$;
-- The collector's 70 stops, a second apart; the first p_stops of them.
create function pg_temp.scan(p_from interval, p_stops int default 70, p_map int default 566)
returns void language sql as $$
  select pg_temp.look(p_from + i * interval '1 second', 50 + (i % 10) * 100, 73 + (i / 10) * 146, p_map)
    from generate_series(0, p_stops - 1) i;
$$;
create function pg_temp.act_as(n int) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '00000000-0000-4000-8000-000000424d0' || n)::text, true);
$$;
create function pg_temp.listed() returns text language sql as $$
  select coalesce(string_agg((b ->> 4) || case when b -> 17 = 'true' then '' else '?' end, ' '
                             order by b ->> 4), '')
    from jsonb_array_elements(public.kill_day_radar(566)) b
$$;

-- -------------------------------------------------------- nobody has scanned it

select pg_temp.city(1, interval '-3 days', 50, 80);
select pg_temp.city(2, interval '-3 days', 150, 80);
select pg_temp.city(3, interval '-3 days', 250, 80, null);
select pg_temp.look(interval '-3 days', 50, 73);
select is(internal.kill_day_scan_from(566), null, 'one look at a corner is no scan');
select pg_temp.act_as(1);
set local role authenticated;
select is(pg_temp.listed(), 'Base1 Base2',
  'never scanned: every known base in an alliance, however old');
reset role;

-- ------------------------------------------------------------- a whole scan

select pg_temp.scan(interval '-60 min');
select pg_temp.city(1, interval '-60 min', 50, 80);
select pg_temp.city(4, interval '-59 min', 350, 80);
select pg_temp.city(5, interval '-59 min', 450, 80, null);
select is(internal.kill_day_scan_from(566), now() - interval '60 min', 'the scan began at its first view');
set local role authenticated;
select is(pg_temp.listed(), 'Base1 Base4',
  'seen by the scan and in an alliance; Base2 it missed, Base5 is in none');
select is(
  (select b -> 16 from jsonb_array_elements(public.kill_day_radar(566)) b where b ->> 4 = 'Base1'),
  'null'::jsonb, 'no player on file, no link');
reset role;

insert into public.players (player_id, game_uid, server_id, current_name)
values ('00000000-0000-4000-8000-000000424e01', pg_temp.uid(4), 566, 'Base4')
on conflict (game_uid) do nothing;
update public.world_city_newest n set player_id = p.player_id
  from public.players p where p.game_uid = pg_temp.uid(4) and n.game_uid = p.game_uid;
set local role authenticated;
select is(
  (select b ->> 16 from jsonb_array_elements(public.kill_day_radar(566)) b where b ->> 4 = 'Base4'),
  (select player_id::text from public.players where game_uid = pg_temp.uid(4)),
  'a base of a known player carries the player''s id');
reset role;

-- A member looks at one corner since: that is no newer scan.
select pg_temp.look(interval '-30 min', 850, 900);
select is(internal.kill_day_scan_from(566), now() - interval '60 min', 'a glance leaves the scan as it is');
set local role authenticated;
select is(pg_temp.listed(), 'Base1 Base4', 'and empties nothing');
reset role;

-- ------------------------------------------------------------- one under way

-- Twenty stops so far, all on the two lowest rows, and Base4 was not there.
select pg_temp.scan(interval '-40 seconds', 20);
select pg_temp.city(1, interval '-40 seconds', 50, 80);
select is(internal.kill_day_scan_from(566), now() - interval '60 min', 'a scan under way does not count yet');
-- Its stop is the scan's 67th second.
select pg_temp.city(6, interval '-60 min' + interval '66 seconds', 650, 900);
set local role authenticated;
select is(pg_temp.listed(), 'Base1 Base6',
  'what it looked for and missed is gone; what it has yet to reach is not');
reset role;

-- At the rim of a view: 34 tiles off centre, beyond what is believed.
select pg_temp.city(7, interval '-59 min', 84, 80);
set local role authenticated;
select is(pg_temp.listed(), 'Base1 Base6 Base7', 'a base at the rim of a later view is not called gone');
reset role;

-- ------------------------------------------------------------- marked bases

insert into public.kill_day_watches (user_id, game_uid)
values ('00000000-0000-4000-8000-000000424d01', pg_temp.uid(2)),
       ('00000000-0000-4000-8000-000000424d01', pg_temp.uid(5)),
       ('00000000-0000-4000-8000-000000424d02', pg_temp.uid(3));
set local role authenticated;
select is(pg_temp.listed(), 'Base1 Base2? Base5? Base6 Base7',
  'a marked base comes back, saying the scan missed it');
reset role;

-- ------------------------------------------------------------- jumped to us

-- 580 is judged by its own scans, not by 566's.
select pg_temp.city(6, interval '-50 min', 640, 300, 'THR', 580);
select is(internal.kill_day_scan_from(580), null, 'nobody has scanned our own map');
set local role authenticated;
select is(pg_temp.listed(), 'Base1 Base2? Base5? Base6 Base7', 'a base that jumped to us is listed there');
reset role;
select pg_temp.scan(interval '-10 min', 70, 580);
set local role authenticated;
select is(pg_temp.listed(), 'Base1 Base2? Base5? Base7', 'until a scan of our map misses it');
reset role;

-- ------------------------------------------------------------------ who may

select is(has_function_privilege(r, 'internal.kill_day_scan_from(int)', 'execute'), false,
  r || ' does not call the helper')
from unnest(array['anon', 'authenticated']) r;
select pg_temp.act_as(2);
set local role authenticated;
select is(pg_temp.listed(), '', 'a viewer is told of no base, their old mark included');
reset role;

select * from finish();
rollback;
