-- 0423: the Kill day radar. The bases of whom 579 and 580 face, and of nobody else;
-- a move, a shield that ran out and one that broke are told apart from a tile the
-- decoder dropped; a member is pushed the bases they marked, once, and reads only
-- their own marks. Viewers and the signed-out see none of it, and community (0463, its own test)
-- not whom we face.
begin;
create extension if not exists pgtap with schema extensions;
select plan(65);

insert into auth.users (id, instance_id, aud, role, email)
select ('00000000-0000-4000-8000-000000423d0' || n)::uuid,
       '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       'kill423-' || n || '@test.invalid'
from generate_series(1, 5) n;
-- 1 and 2 members with a device (2 has muted the topic), 3 a member without one,
-- 4 a viewer who once was a member and has a device, 5 community.
insert into public.app_users (user_id, role, display_name)
select ('00000000-0000-4000-8000-000000423d0' || n)::uuid,
       (case n when 4 then 'viewer' when 5 then 'community' else 'member' end)::public.app_role,
       'K' || n
from generate_series(1, 5) n;
insert into internal.push_subscriptions (user_id, endpoint, p256dh, auth)
select ('00000000-0000-4000-8000-000000423d0' || n)::uuid,
       'https://web.push.apple.com/423-' || n, 'k', 'a'
from unnest(array[1, 2, 4]) n;
insert into internal.push_mutes (user_id, topic)
values ('00000000-0000-4000-8000-000000423d02', 'enemy');

insert into public.collectors (collector_id, name)
values ('00000000-0000-4000-8000-000000423c01', 'kill-423');
delete from public.duel_matchups;

create function pg_temp.pairing(p_server int, p_opponent int, p_from interval, p_to interval)
returns void language sql as $$
  insert into public.duel_matchups
    (snapshot_id, observation_id, source_command, parser_version, idempotency_key, captured_at,
     collector_id, collected_from_server_id, server_id, alliance_external_id, alliance_code,
     opponent_server_id, opponent_external_id, opponent_code, fight_starts_at, fight_ends_at)
  values (gen_random_uuid(), gen_random_uuid(), 'hero.event.info.get', 't',
          'kill423:' || p_server || p_from, now() - interval '2 days',
          '00000000-0000-4000-8000-000000423c01', p_server, p_server, 'us' || p_server,
          'U' || p_server, p_opponent, 'them' || p_opponent, 'T' || p_opponent,
          now() + p_from, now() + p_to);
$$;
select pg_temp.pairing(580, 566, interval '-2 hours', interval '22 hours');
select pg_temp.pairing(579, 583, interval '-2 hours', interval '22 hours');
-- Last week's, and somebody else's duel.
select pg_temp.pairing(580, 575, interval '-170 hours', interval '-146 hours');
select pg_temp.pairing(581, 574, interval '-2 hours', interval '22 hours');

insert into public.alliances (alliance_id, server_id, external_id, current_name, current_code) values
  ('00000000-0000-4000-8000-000000423a01', 580, 'ext-423-ours', 'Ours', 'OUR'),
  ('00000000-0000-4000-8000-000000423a02', 566, 'ext-423-theirs', 'Theirs', 'THR');

create function pg_temp.uid(n int) returns bigint language sql immutable as $$
  select 9423000000000000 + n * 1000 + 566 $$;
create function pg_temp.city(
  n int, p_map int, p_at interval, p_x int, p_shield interval default null, p_ours boolean default false)
returns void language sql as $$
  insert into public.world_city_snapshots
    (observation_id, source_command, parser_version, idempotency_key, captured_at,
     collector_id, collected_from_server_id, server_id, map_server_id, game_uid,
     point_id, x, y, name, hq_level, in_alliance, alliance_code, alliance_id, shield_end_at)
  values (gen_random_uuid(), 'world.get.new', 't', 'kill423:' || gen_random_uuid(), now() + p_at,
          '00000000-0000-4000-8000-000000423c01', 580, 566, p_map, pg_temp.uid(n),
          9001, p_x, 7, 'Base' || n, 25, true, case when p_ours then 'OUR' else 'THR' end,
          ('00000000-0000-4000-8000-000000423a0' || case when p_ours then 1 else 2 end)::uuid,
          now() + p_shield);
$$;
create function pg_temp.act_as(n int) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '00000000-0000-4000-8000-000000423d0' || n)::text, true);
$$;
-- One base of the radar, as an object.
create function pg_temp.base(n int, p_server int default 566) returns jsonb language sql as $$
  select jsonb_build_object('map', b -> 1, 'x', b -> 2, 'tag', b -> 6,
           'shield', b -> 9 <> 'null'::jsonb and (b ->> 9)::bigint > extract(epoch from now()),
           'open', b -> 10 <> 'null'::jsonb, 'moved', b -> 11 <> 'null'::jsonb,
           'from_map', b -> 12, 'from_x', b -> 13, 'mine', b -> 15)
    from jsonb_array_elements(public.kill_day_radar(p_server)) b
   where (b ->> 0)::bigint = pg_temp.uid(n)
$$;
-- What was pushed to a member, in the order of kind and base.
create function pg_temp.told(n int) returns text language sql security definer as $$
  select coalesce(string_agg(m.kind || ' ' || (m.data ->> 'name') || ' ' || (m.data ->> 'by'),
                             ', ' order by m.kind, m.data ->> 'name', m.message_id), '')
    from internal.push_messages m
   where m.user_id = ('00000000-0000-4000-8000-000000423d0' || n)::uuid
$$;

-- Tomorrow, whatever day this runs on: a community account sees no opponent before it (0463).
create or replace function internal.kill_day_hours(p_now timestamptz default now())
returns table (starts_at timestamptz, ends_at timestamptz) language sql stable
as $$ select now() + interval '1 day', now() + interval '2 days' $$;

-- ------------------------------------------------------------ first sighting

select pg_temp.city(1, 566, interval '-12 min', 100, interval '8 min');
select pg_temp.city(2, 566, interval '-12 min', 200, interval '5 hours');
select pg_temp.city(3, 566, interval '-12 min', 300, interval '5 hours');
select pg_temp.city(4, 566, interval '-12 min', 400);
select pg_temp.city(5, 566, interval '-12 min', 500, interval '-6 min');
select pg_temp.city(6, 566, interval '-12 min', 600, null, true);
select pg_temp.city(7, 566, interval '-12 min', 700, interval '5 hours');
-- Lives on 580 now: long gone from 566.
select pg_temp.city(8, 566, interval '-20 days', 800);
select pg_temp.city(8, 580, interval '-12 min', 801);
select pg_temp.city(9, 575, interval '-12 min', 900);

-- -------------------------------------------------------------------- who may

select ok(not has_function_privilege('anon', f, 'execute'), 'signed out: no ' || f)
from unnest(array['public.kill_day_status()', 'public.kill_day_radar(integer)',
                  'public.set_kill_day_watch(text, boolean)']) f;
select ok(not has_function_privilege('authenticated', f, 'execute'), 'a browser cannot run ' || f)
from unnest(array['internal.kill_day_track(timestamptz)', 'internal.kill_day_tick()',
                  'internal.detect_kill_day_pushes(timestamptz)']) f;
select ok(not has_table_privilege('authenticated', t, 'insert')
          and not has_table_privilege('authenticated', t, 'update')
          and not has_table_privilege('authenticated', t, 'delete'), 'nor write ' || t)
from unnest(array['public.duel_matchups', 'public.kill_day_watches']) t;

set local role anon;
select throws_ok('select * from public.duel_matchups', '42501', null, 'signed out: no matchups');
select throws_ok('select * from public.kill_day_watches', '42501', null, 'signed out: no marks');
reset role;

set local role authenticated;
select pg_temp.act_as(4);
select is_empty('select 1 from public.duel_matchups', 'a viewer reads no matchup');
select is(public.kill_day_status(), null, 'nor whom we face');
select is(public.kill_day_radar(566), '[]'::jsonb, 'nor a base');
select throws_ok('select public.set_kill_day_watch(pg_temp.uid(1)::text, true)', '42501', null,
  'nor marks one');
select pg_temp.act_as(5);
select is_empty('select 1 from public.duel_matchups', 'community reads no matchup');
select is(public.kill_day_status() - 'servers' - 'starts_at' - 'ends_at' - 'scan_on_request',
  '{"targets": [], "home_servers": []}'::jsonb, 'community: not whom we face');
select is(public.kill_day_radar(566), '[]'::jsonb, 'community: not a base');
select is(public.set_kill_day_watch(pg_temp.uid(1)::text, true), 'not_there',
  'community: no mark');

-- ------------------------------------------------------------- whom, and what

select pg_temp.act_as(1);
select is((select count(*) from public.duel_matchups), 4::bigint, 'a member reads the matchups');
select is(
  (select string_agg((t ->> 'home_server_id') || '>' || (t ->> 'server_id') || ' '
                     || (t ->> 'opponent_code'), ', ')
     from jsonb_array_elements(public.kill_day_status() -> 'targets') t),
  '580>566 T566, 579>583 T583',
  'the running day''s opponents of 580 and 579: not last week''s, not another server''s');
select is(
  (select (t ->> 'seen_at')::timestamptz from jsonb_array_elements(
     public.kill_day_status() -> 'targets') t where t ->> 'server_id' = '566'),
  now() - interval '12 min', 'and how fresh that map is');
select is(public.kill_day_radar(575), '[]'::jsonb, 'a server we do not face is empty');
select is(public.kill_day_radar(583), '[]'::jsonb, 'so is an opponent nobody has scanned');
select is(
  (select array_agg((b ->> 0)::bigint order by (b ->> 0)::bigint)
     from jsonb_array_elements(public.kill_day_radar(566)) b),
  array(select pg_temp.uid(n) from unnest(array[1, 2, 3, 4, 5, 7]) n),
  'their bases: not our own over there, nor one that moved house to us long ago');
select is(pg_temp.base(1),
  '{"map": 566, "x": 100, "tag": "THR", "shield": true, "open": false, "moved": false,
    "from_map": null, "from_x": null, "mine": false}'::jsonb, 'a base as it was scanned');

select is(
  (select string_agg(distinct jsonb_typeof(b -> 0), ',')
     from jsonb_array_elements(public.kill_day_radar(566)) b),
  'string', 'the uid is text: as a number a browser would round it');

-- -------------------------------------------------------------------- marking

select is(public.set_kill_day_watch(pg_temp.uid(n)::text, true), 'on', 'marked ' || n)
from unnest(array[1, 2, 3, 4, 5, 7]) n;
select is(public.set_kill_day_watch(pg_temp.uid(9)::text, true), 'not_there',
  'a base on a server we do not face cannot be marked');
select is(pg_temp.base(1) -> 'mine', 'true'::jsonb, 'the mark is on the radar');
select is(public.set_kill_day_watch(pg_temp.uid(4)::text, false), 'off', 'and comes off');
select pg_temp.act_as(2);
select is_empty('select 1 from public.kill_day_watches', 'another member''s marks are not read');
select is(pg_temp.base(1) -> 'mine', 'false'::jsonb, 'nor shown as theirs');
select is(public.set_kill_day_watch(pg_temp.uid(2)::text, true), 'on', 'they mark their own');
select is((select count(*) from public.kill_day_watches), 1::bigint, 'and read that one');
reset role;

insert into public.kill_day_watches (user_id, game_uid)
values ('00000000-0000-4000-8000-000000423d04', pg_temp.uid(2));
insert into public.kill_day_watches (user_id, game_uid)
select '00000000-0000-4000-8000-000000423d03', n from generate_series(1, 49) n;
set local role authenticated;
select pg_temp.act_as(3);
select is(public.set_kill_day_watch(pg_temp.uid(1)::text, true), 'on', 'the fiftieth fits');
select is(public.set_kill_day_watch(pg_temp.uid(2)::text, true), 'full', 'the next does not');
select is(public.set_kill_day_watch(pg_temp.uid(1)::text, true), 'on', 'one marked already is still on');
reset role;

-- ------------------------------------------------------------- second sighting

select is(internal.kill_day_track(now() - interval '12 min'), 6, 'the first look records each base');
select is(internal.detect_kill_day_pushes(now() - interval '12 min'), 0,
  'and tells nothing: an end six minutes off on the map is no time to go by (0444)');

select pg_temp.city(1, 566, interval '-5 min', 100, interval '8 min');
select pg_temp.city(2, 566, interval '-5 min', 200, interval '-7 min');   -- broken
select pg_temp.city(3, 566, interval '-5 min', 300);                      -- the field is missing
select pg_temp.city(4, 566, interval '-5 min', 401);                      -- moved, unmarked
select pg_temp.city(5, 566, interval '-5 min', 500);                      -- ran out
select pg_temp.city(7, 580, interval '-5 min', 777, interval '5 hours');  -- jumped to us

set local role authenticated;
select pg_temp.act_as(1);
select is(pg_temp.base(4) - 'tag' - 'mine',
  '{"map": 566, "x": 401, "shield": false, "open": false, "moved": true,
    "from_map": 566, "from_x": 400}'::jsonb,
  'a move is on the radar before the minute''s tick has looked');
select is(pg_temp.base(3) -> 'shield', 'true'::jsonb, 'one tile without the field keeps its shield');
reset role;

select is(internal.kill_day_track(now() - interval '5 min'), 6, 'the second look');
select is(internal.kill_day_track(now() - interval '5 min'), 0, 'the same sightings again: nothing');
select is(internal.detect_kill_day_pushes(now() - interval '5 min'), 3,
  'a broken shield, one that ran out, and a base that jumped');
select is(pg_temp.told(1),
  'enemy_down [THR] Base2 #566 X:200 Y:7, enemy_down [THR] Base5 #566 X:500 Y:7, '
  || 'enemy_moved [THR] Base7 #580 X:777 Y:7',
  'to the member who marked them; not the unmarked, not the doubtful');

set local role authenticated;
select pg_temp.act_as(1);
select is(pg_temp.base(7) - 'tag' - 'mine',
  '{"map": 580, "x": 777, "shield": true, "open": false, "moved": true,
    "from_map": 566, "from_x": 700}'::jsonb, 'a base that jumped to 580 is followed there');
select is(pg_temp.base(2) - 'tag' - 'mine' - 'from_map' - 'from_x',
  '{"map": 566, "x": 200, "shield": false, "open": true, "moved": false}'::jsonb,
  'and a broken shield reads as open');
reset role;

-- -------------------------------------------------------------- third sighting

select pg_temp.city(3, 566, interval '-1 min', 300);
select internal.kill_day_track(now());
select is(internal.detect_kill_day_pushes(now()), 1,
  'a shield missing twice; not one whose end on the map is ten minutes off');
select is(internal.detect_kill_day_pushes(now()), 0, 'each once');
select is(pg_temp.told(1) like 'enemy_down [THR] Base2 %, enemy_down [THR] Base3 %, '
  || 'enemy_down [THR] Base5 %, enemy_moved %', true,
  'that one');
select is(pg_temp.told(2), '', 'one who muted the topic is told nothing');
select is(pg_temp.told(3), '', 'nor one without a device');
select is(pg_temp.told(4), '', 'nor one who has left the alliance');

-- A new shield, and it breaks too.
select pg_temp.city(2, 566, interval '1 min', 200, interval '3 hours');
select internal.kill_day_track(now() + interval '1 min');
select is((select open_since from internal.kill_day_bases where game_uid = pg_temp.uid(2)), null,
  'a new shield closes the base');
select pg_temp.city(2, 566, interval '2 min', 200, interval '1 min');
select internal.kill_day_track(now() + interval '2 min');
select is(internal.detect_kill_day_pushes(now() + interval '2 min'), 1, 'and losing it is told anew');

-- Two sightings without the field, further apart than an alert stays fresh.
select pg_temp.city(2, 566, interval '3 min', 200, interval '5 hours');
select internal.kill_day_track(now() + interval '3 min');
select pg_temp.city(2, 566, interval '4 min', 200);
select internal.kill_day_track(now() + interval '4 min');
select pg_temp.city(2, 566, interval '30 min', 200);
select internal.kill_day_track(now() + interval '30 min');
select is(internal.detect_kill_day_pushes(now() + interval '30 min'), 1,
  'a loss settled by a late second sighting is still told');
select is((select open_since from internal.kill_day_bases where game_uid = pg_temp.uid(2)),
  now() + interval '4 min', 'and dated from the first');

-- --------------------------------------------------------------------- after

update public.kill_day_watches set created_at = now() - interval '9 days'
 where user_id = '00000000-0000-4000-8000-000000423d02';
select lives_ok('select internal.kill_day_tick()', 'the minute''s job runs');
select is((select count(*) from public.kill_day_watches
            where user_id = '00000000-0000-4000-8000-000000423d02'), 0::bigint,
  'and clears last week''s marks');
select internal.kill_day_track(now() + interval '23 hours');
select is((select count(*) from internal.kill_day_bases), 0::bigint,
  'when the day is over nothing is kept');

select * from finish();
rollback;
