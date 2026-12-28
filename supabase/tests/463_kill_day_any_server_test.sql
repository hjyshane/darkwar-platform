-- 0463: the Kill day radar for a server somebody names. Which servers and when, every
-- limit with the time to come back, our own opponents first, a map that could not be
-- read, and that none of it shows a base of ours, another's marks, or anything at all to
-- a viewer or the signed-out.
begin;
create extension if not exists pgtap with schema extensions;
select plan(115);

-- 1 member, 2 viewer, 3 member, 4 officer, 5 to 9 and 10 to 12 community.
create function pg_temp.id(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-000000463d' || lpad(n::text, 2, '0'))::uuid $$;
insert into auth.users (id, instance_id, aud, role, email)
select pg_temp.id(n), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       'kill463-' || n || '@test.invalid'
from generate_series(1, 12) n;
insert into public.app_users (user_id, role, display_name)
select pg_temp.id(n), (case n when 1 then 'member' when 2 then 'viewer' when 3 then 'member'
                       when 4 then 'officer' else 'community' end)::public.app_role, 'K' || n
from generate_series(1, 12) n;
insert into internal.push_subscriptions (user_id, endpoint, p256dh, auth)
select pg_temp.id(n), 'https://web.push.apple.com/463-' || n, 'k', 'a'
from unnest(array[1, 2, 5, 6]) n;
insert into public.collectors (collector_id, name)
values ('00000000-0000-4000-8000-000000463c01', 'kill-463');
insert into public.alliances (alliance_id, server_id, external_id, current_name, current_code) values
  ('00000000-0000-4000-8000-000000463a01', 580, 'ext-463-ours', 'Ours', 'OUR'),
  ('00000000-0000-4000-8000-000000463a02', 570, 'ext-463-theirs', 'Theirs', 'THR');
-- Merged away, and not tracked: neither may be named.
insert into public.servers (server_id, server_group, is_tracked) values (620, 'unknown', false)
on conflict (server_id) do update set is_tracked = false;
update public.servers set merged_into_server_id = 587 where server_id = 588;

delete from public.duel_matchups;
delete from internal.kill_day_scan_requests where true;
delete from public.world_viewport_snapshots where server_id between 565 and 588;
insert into public.duel_matchups
  (snapshot_id, observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, server_id, alliance_external_id, alliance_code,
   opponent_server_id, opponent_external_id, opponent_code, fight_starts_at, fight_ends_at)
values (gen_random_uuid(), gen_random_uuid(), 'hero.event.info.get', 't', 'kill463:580',
        now() - interval '2 days', '00000000-0000-4000-8000-000000463c01', 580, 580, 'us580',
        'OUR', 566, 'them566', 'OPP', now() - interval '5 hours', now() + interval '19 hours');

create function pg_temp.act_as(n int) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(n))::text, true);
$$;
-- "asked", or "too_soon 29": the answer and in how many minutes to come back.
create function pg_temp.ask(n int, p_server int) returns text language plpgsql as $$
declare v jsonb;
begin
  perform pg_temp.act_as(n);
  v := public.ask_kill_day_scan(p_server);
  return concat_ws(' ', v ->> 'answer',
    round(extract(epoch from (v ->> 'retry_at')::timestamptz - now()) / 60));
end $$;
create function pg_temp.taken() returns text language sql as $$
  select coalesce(string_agg(r.server_id || case when r.ours then ' ours' else '' end, ', '), '')
    from public.take_kill_day_scan_requests() r
$$;
-- The collector's 70 stops, a second apart.
create function pg_temp.scan(p_map int, p_from interval) returns void language sql as $$
  insert into public.world_viewport_snapshots
    (observation_id, source_command, parser_version, idempotency_key, captured_at,
     collector_id, collected_from_server_id, server_id, center_x, center_y, view_lvl, object_count)
  select gen_random_uuid(), 'world.get.new', 't', 'kill463:' || gen_random_uuid(),
         now() + p_from + i * interval '1 second', '00000000-0000-4000-8000-000000463c01', 580,
         p_map, 50 + (i % 10) * 100, 73 + (i / 10) * 146, 1, 200
    from generate_series(0, 69) i;
$$;
create function pg_temp.uid(n int) returns bigint language sql immutable as $$
  select 9463000000000000 + n * 1000 + 570 $$;
create function pg_temp.city(n int, p_map int, p_at interval, p_x int, p_shield interval default null,
                             p_ours boolean default false)
returns void language sql as $$
  insert into public.world_city_snapshots
    (observation_id, source_command, parser_version, idempotency_key, captured_at,
     collector_id, collected_from_server_id, server_id, map_server_id, game_uid,
     point_id, x, y, name, hq_level, in_alliance, alliance_code, alliance_id, shield_end_at)
  values (gen_random_uuid(), 'world.get.new', 't', 'kill463:' || gen_random_uuid(), now() + p_at,
          '00000000-0000-4000-8000-000000463c01', 580, 570, p_map, pg_temp.uid(n),
          9001, p_x, 7, 'Base' || n, 25, true, case when p_ours then 'OUR' else 'THR' end,
          ('00000000-0000-4000-8000-000000463a0' || case when p_ours then 1 else 2 end)::uuid,
          now() + p_shield);
$$;
create function pg_temp.bases(p_server int) returns text language sql as $$
  select coalesce(string_agg((((b ->> 0)::bigint - 9463000000000570) / 1000)::text, ' '
                             order by (b ->> 0)::bigint), '')
    from jsonb_array_elements(public.kill_day_radar(p_server)) b
$$;

-- ------------------------------------------------------------------ the hours

select is(
  (select to_char(h.starts_at at time zone 'UTC', 'MM-DD HH24:MI') || ' '
          || to_char(h.ends_at at time zone 'UTC', 'MM-DD HH24:MI')
     from internal.kill_day_hours(p_at::timestamptz) h), p_hours, p_at)
from (values
  ('2026-12-28 12:00+00', '01-02 02:00 01-03 02:00'),
  ('2027-01-02 01:59+00', '01-02 02:00 01-03 02:00'),
  ('2027-01-02 02:00+00', '01-02 02:00 01-03 02:00'),
  ('2027-01-03 01:59+00', '01-02 02:00 01-03 02:00'),
  ('2027-01-03 02:00+00', '01-09 02:00 01-10 02:00'),
  ('2027-01-04 01:00+00', '01-09 02:00 01-10 02:00')) v(p_at, p_hours);
select is_empty($$
  select t from generate_series('2027-01-01 00:30+00'::timestamptz, '2027-01-15', '1 hour') t
    cross join lateral internal.kill_day_hours(t) h
   where internal.is_kill_day(t) is distinct from (h.starts_at <= t)$$,
  'the same day as is_kill_day''s (0397)');

-- From here on the day is what the test says.
select set_config('test.begins', '1 day', true);
create or replace function internal.kill_day_hours(p_now timestamptz default now())
returns table (starts_at timestamptz, ends_at timestamptz) language sql stable
as $$ select now() + current_setting('test.begins')::interval,
             now() + current_setting('test.begins')::interval + interval '24 hours' $$;

-- ---------------------------------------------------------------- which servers

select is(array(select internal.kill_day_servers() order by 1),
  array(select s from generate_series(565, 587) s where s not in (579, 580)),
  'the tracked group, not merged away, and not ours');

-- -------------------------------------------------------------------- who may

select ok(not has_function_privilege('anon', f, 'execute'), 'signed out: no ' || f)
from unnest(array['public.ask_kill_day_scan(integer)', 'public.kill_day_server(integer)',
                  'public.request_kill_day_scan(integer)', 'public.kill_day_status()',
                  'public.kill_day_radar(integer)', 'public.kill_day_alarms()',
                  'public.set_kill_day_watch(text, boolean)',
                  'public.set_kill_day_alarm(text, boolean, boolean)']) f;
select ok(not has_function_privilege('authenticated', f, 'execute')
          and not has_function_privilege('anon', f, 'execute'), 'a browser cannot run ' || f)
from unnest(array['public.take_kill_day_scan_requests()',
                  'public.fail_kill_day_scan(integer, timestamptz)',
                  'internal.kill_day_sightings(integer, timestamptz, bigint[])',
                  'internal.kill_day_opponents(timestamptz)', 'internal.kill_day_servers()',
                  'internal.kill_day_scan_ask(integer)', 'internal.kill_day_find(bigint)']) f;
select ok(has_function_privilege('service_role', f, 'execute'), 'the collector can run ' || f)
from unnest(array['public.take_kill_day_scan_requests()',
                  'public.fail_kill_day_scan(integer, timestamptz)']) f;

select pg_temp.act_as(2);
set local role authenticated;
select throws_ok('select public.ask_kill_day_scan(570)', '42501', null, 'a viewer asks for nothing');
select throws_ok('select public.request_kill_day_scan(570)', '42501', null, 'by either name');
select throws_ok('select public.set_kill_day_watch(pg_temp.uid(1)::text, true)', '42501', null,
  'marks nothing');
select throws_ok('select public.set_kill_day_alarm(pg_temp.uid(1)::text, true)', '42501', null,
  'sets no alarm');
select is(public.kill_day_status(), null, 'reads no status');
select is(public.kill_day_server(570), null, 'and no server');
select throws_ok('select public.fail_kill_day_scan(570, now())', '42501', null,
  'nor ends a request');
reset role;

-- ------------------------------------------------------------ before the day

select pg_temp.city(1, 570, interval '-6 hours', 100, interval '5 hours');
select pg_temp.city(2, 570, interval '-6 hours', 200);
select pg_temp.city(3, 570, interval '-6 hours', 300, null, true);   -- ours, over there
select pg_temp.city(4, 580, interval '-6 hours', 400, interval '5 hours', true);   -- ours, at home
select pg_temp.city(5, 566, interval '-6 hours', 500, interval '5 hours');
select pg_temp.city(6, 571, interval '-6 hours', 600, interval '5 hours');

set local role authenticated;
select is(pg_temp.ask(5, 570), 'closed 1440', 'community: not before the kill day, and when it is');
select is(pg_temp.ask(5, 566), 'closed 1440', 'the same for a server that is our opponent');
select is(pg_temp.ask(5, 580), 'not_there', 'our own server cannot be named');
select is(pg_temp.ask(5, 579), 'not_there', 'nor the other');
select is(pg_temp.ask(5, 620), 'not_there', 'nor one outside the group');
select is(pg_temp.ask(5, 588), 'not_there', 'nor one merged away');
select is(pg_temp.ask(5, 99999), 'not_there', 'nor one that does not exist');
select is(pg_temp.ask(1, 570), 'closed 1440', 'a member: another server not before the day');
select is(pg_temp.ask(1, 566), 'off', 'our own opponent any day: only the collector is missing');
select pg_temp.act_as(5);
select is(public.kill_day_status() -> 'targets', '[]'::jsonb, 'community is not told whom we face');
select is(jsonb_array_length(public.kill_day_status() -> 'servers'), 21,
  'and has every server to pick from, ours among them unmarked');
select is(pg_temp.bases(566), '', 'nor shown it');
select is(public.kill_day_server(566) ->> 'asked', 'false', 'nor by asking after it');
select is(public.set_kill_day_alarm(pg_temp.uid(5)::text, true), 'not_there', 'nor by an alarm');
select pg_temp.act_as(1);
select is(pg_temp.bases(566), '5', 'a member sees our opponent''s as before');
select is((public.kill_day_status() -> 'servers') @> '566', false,
  'and does not pick from a list what has a tab');
reset role;

-- ------------------------------------------------------------- the day begins

select set_config('test.begins', '-5 hours', true);
set local role authenticated;
select is(pg_temp.ask(5, 570), 'off', 'no collector is listening');
reset role;
set local role service_role;
select is(pg_temp.taken(), '', 'one calls: nothing to do');
reset role;
set local role authenticated;
select pg_temp.act_as(5);
select is(pg_temp.bases(570), '', 'a server nobody asked for shows nothing');
select is(public.set_kill_day_watch(pg_temp.uid(1)::text, true), 'not_there', 'nor can be marked');

select is(pg_temp.ask(5, 570), 'asked', 'community asks');
select is(pg_temp.ask(5, 570), 'waiting', 'a second tap is the same request');
select is(pg_temp.ask(6, 570), 'waiting', 'another joins it');
select is(pg_temp.ask(6, 571), 'asked', 'and that cost them nothing: they still have theirs');
select is(pg_temp.ask(6, 572), 'too_soon 30', 'one in half an hour each');
select is(pg_temp.ask(6, 571), 'waiting', 'the open one can be asked after');
select is(public.kill_day_server(570) - 'seen_at' - 'scan_asked_at',
  '{"server_id": 570, "asked": true, "scan_state": "open", "scan_mine": true,
    "scan_retry_at": null}'::jsonb, 'the page shows it open');
select is(pg_temp.ask(7, 572), 'asked', 'a third');
select is(pg_temp.ask(8, 573), 'asked', 'a fourth');
select is(pg_temp.ask(9, 574), 'busy 60', 'four an hour for all of them');
select is(pg_temp.ask(9, 573), 'waiting', 'an open one may still be joined');
select is(pg_temp.ask(1, 574), 'asked', 'a member has another allowance');
select is(pg_temp.ask(1, 575), 'too_soon 15', 'one in a quarter of an hour');
select is(pg_temp.ask(3, 575), 'asked', 'the members'' second');
select is(pg_temp.ask(4, 576), 'busy 60', 'two an hour for all of them, officers too');
select is(pg_temp.ask(4, 566), 'asked', 'our own opponent is under none of it');
select is(public.request_kill_day_scan(566), 'waiting', 'the old name answers the same');
reset role;
select is((select count(*)::int from internal.kill_day_scan_requests r where r.opened), 7,
  'seven scans, whoever joined');

-- The three oldest community scans leave the hour one by one.
update internal.kill_day_scan_requests set requested_at = now() - interval '50 minutes'
 where server_id = 570;
set local role authenticated;
select is(pg_temp.ask(9, 577), 'busy 10', 'the hour''s first place is free in ten minutes');
reset role;
update internal.kill_day_scan_requests set requested_at = now() - interval '61 minutes'
 where server_id = 570;
set local role authenticated;
select is(pg_temp.ask(9, 577), 'asked', 'and then it is');
reset role;

-- ------------------------------------------------------------------ the order

update internal.kill_day_scan_requests r
   set requested_at = now() - v.m * interval '1 minute'
  from (values (571, 9), (572, 8), (573, 7), (574, 6), (575, 5), (577, 4), (566, 1)) v(s, m)
 where r.server_id = v.s;
set local role service_role;
select is(pg_temp.taken(), '566 ours, 571, 572, 573, 574, 575, 577',
  'our own opponent first though asked last, then the oldest');
reset role;
update internal.kill_day_scan_requests set requested_at = now() - interval '21 minutes'
 where server_id in (566, 571);
set local role service_role;
select is(pg_temp.taken(), '571, 572, 573, 574, 575, 577',
  'after twenty minutes ours has lapsed, one that waits its turn has not');
reset role;
update internal.kill_day_scan_requests set requested_at = now() - interval '61 minutes'
 where server_id = 571;
set local role service_role;
select is(pg_temp.taken(), '572, 573, 574, 575, 577', 'after an hour it has');
reset role;

-- ------------------------------------------------------------------ given up

set local role service_role;
select is(public.fail_kill_day_scan(572, now() - interval '9 minutes'), false,
  'a request made since is not ended');
select is(public.fail_kill_day_scan(572, now() - interval '8 minutes'), true, 'its own is');
select is(public.fail_kill_day_scan(572, now()), false, 'once');
select is(pg_temp.taken(), '573, 574, 575, 577', 'and not handed out again');
reset role;
update internal.kill_day_scan_requests set requested_at = now() - interval '2 minutes'
 where server_id = 566;
set local role service_role;
select is(public.fail_kill_day_scan(566, now()), false, 'our own opponent''s is never ended so');
reset role;
set local role authenticated;
select is(pg_temp.ask(10, 572), 'failed 60', 'nor asked for again within the hour');
select is(public.kill_day_server(572) ->> 'scan_state', 'failed', 'the page says so');
select is((public.kill_day_server(572) ->> 'scan_retry_at')::timestamptz, now() + interval '1 hour',
  'and when it may be tried');
reset role;

-- ------------------------------------------------------------------- answered

delete from internal.kill_day_scan_requests where true;
set local role authenticated;
select is(pg_temp.ask(5, 570), 'asked', 'asked again');
select is(pg_temp.bases(570), '1 2',
  'its bases, one with a shield and one without; not ours over there');
select is(public.set_kill_day_watch(pg_temp.uid(1)::text, true), 'on', 'one is marked');
select is(public.set_kill_day_alarm(pg_temp.uid(1)::text, true), 'on', 'and has an alarm');
select is(public.set_kill_day_watch(pg_temp.uid(3)::text, true), 'not_there',
  'a base of ours over there cannot be marked');
select is(public.set_kill_day_watch(pg_temp.uid(4)::text, true), 'not_there', 'nor one at home');
select is(public.set_kill_day_alarm(pg_temp.uid(4)::text, true), 'not_there', 'nor get an alarm');
select is(public.set_kill_day_watch(pg_temp.uid(6)::text, true), 'not_there',
  'nor one on a server not asked for');
select is(public.kill_day_alarms(), jsonb_build_array(pg_temp.uid(1)::text), 'they read their alarm');
select pg_temp.act_as(6);
select is(public.kill_day_alarms(), '[]'::jsonb, 'nobody else does');
select is((select count(*) from public.kill_day_watches), 0::bigint, 'nor their mark');
select is((select bool_or((b ->> 15)::boolean)
             from jsonb_array_elements(public.kill_day_radar(570)) b), false, 'nor on the radar');
reset role;
-- One whose access was taken away since, with the same mark and a device.
insert into public.kill_day_watches (user_id, game_uid) values (pg_temp.id(2), pg_temp.uid(1));

select is(internal.kill_day_track(now()), 3, 'the minute''s job follows both servers, and none of ours');
update internal.kill_day_scan_requests set requested_at = now() - interval '9 minutes';
select pg_temp.scan(570, interval '-7 minutes');
select pg_temp.city(1, 570, interval '-7 minutes', 900, interval '-8 minutes');
select pg_temp.city(2, 580, interval '-6 minutes', 210);
select is(internal.kill_day_track(now()), 2, 'one moved and lost its shield, one jumped to 580');
select is(internal.detect_kill_day_pushes(now()), 2, 'the mark tells its owner');
select is(internal.detect_kill_day_scans(now()), 1, 'so does the scan');
select is(internal.detect_kill_day_alarms(now()), 0, 'the alarm adds nothing to the mark''s');
select is(
  (select string_agg(m.kind, ' ' order by m.kind) from internal.push_messages m
    where m.user_id = pg_temp.id(5)), 'enemy_down enemy_moved enemy_scan', 'three pushes in all');
select is((select count(*) from internal.push_messages m where m.user_id <> pg_temp.id(5)),
  0::bigint, 'and nobody else any');
set local role service_role;
select is(pg_temp.taken(), '', 'the request is answered');
reset role;

set local role authenticated;
select is(pg_temp.ask(11, 570), 'fresh 8', 'no scan within a quarter of an hour of the last');
reset role;
select pg_temp.scan(578, interval '-10 minutes');
set local role authenticated;
select is(pg_temp.ask(12, 578), 'fresh 5', 'nor of one that nobody here asked for');
select is(public.kill_day_server(578) ->> 'asked', 'true', 'which puts the server on the radar');
select is(pg_temp.ask(12, 577), 'asked', 'and costs nothing');
reset role;
set local role service_role;
select is(pg_temp.taken(), '577', 'a fresh map is not handed out');
reset role;

-- ------------------------------------------------------------------ the end

select set_config('test.begins', '-25 hours', true);
set local role authenticated;
select pg_temp.act_as(5);
select is(pg_temp.bases(570), '', 'the day is over: the server is off the radar');
reset role;
select internal.kill_day_track(now());
select is((select count(*) from internal.kill_day_bases where server_id = 570), 0::bigint,
  'and nothing of it is kept');

-- Later, 570 is whom we face next, and the base of two old alarms is seen open.
select set_config('test.begins', '2 days', true);
update public.duel_matchups
   set opponent_server_id = 570, fight_starts_at = now() + interval '2 days',
       fight_ends_at = now() + interval '3 days'
 where idempotency_key = 'kill463:580';
delete from internal.kill_day_shield_alarms where true;
insert into internal.kill_day_shield_alarms (user_id, game_uid, seen_at, shield_end_at)
select pg_temp.id(n), pg_temp.uid(1), now() - interval '1 hour', now() + interval '1 hour'
  from unnest(array[1, 5]) n;
select is(internal.detect_kill_day_alarms(now()), 1, 'before the day an alarm rings');
select is((select count(*) from internal.push_messages m where m.user_id = pg_temp.id(1)), 1::bigint,
  'for a member');
select is((select count(*) from internal.kill_day_shield_alarms), 0::bigint,
  'a community account''s went with its day: it would tell whom we face');

-- Should 579 ever face 580.
select set_config('test.begins', '-1 hours', true);
update public.duel_matchups
   set server_id = 579, opponent_server_id = 580, fight_starts_at = now() - interval '1 hour',
       fight_ends_at = now() + interval '23 hours'
 where idempotency_key = 'kill463:580';
set local role authenticated;
select pg_temp.act_as(1);
select isnt(pg_temp.bases(580), '', 'a member has the radar of 580 then');
select pg_temp.act_as(5);
select is(pg_temp.bases(580), '', 'a community account does not');
reset role;

select * from finish();
rollback;
