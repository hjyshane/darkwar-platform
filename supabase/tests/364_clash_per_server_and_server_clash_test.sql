-- 0364: Capital Clash facts belong to a server, and Server Clash is read from
-- the teleports into a capital.
--
-- The facts are the ones the collector stored from 11-08 to 11-29, with the
-- server each was really about:
--   11-14  start 14:00 (our king, untagged) · our finish 15:30:02 · 582's
--          finish 15:20:01 (it used to end OUR window), stored twice: the
--          old untagged row and the replayed one naming 582 · 579's 15:23:31
--          (untagged, read by the 579 account)
--   11-28  our stale start (read 11-14) · 629's start and 629's finish 15:25:47
--   11-29  582's start (read 11-21: the group's) · our finish 15:20:04 · 579's
--          finish 15:23:21
--   12-12  our start; 629 names 12-11, read before 12-12 (another group)
--
-- The members, all of our alliance on 580:
--   11-14  Alpha, Bravo, Charlie teleport in while the clash runs; Delta is
--          seen outside at 15:25 (inside our real last 15 minutes)
--   11-21  (Sat) only Alpha moves in
--   11-25  (Wed) declared Server Clash; Bravo moves in
--   11-28  (Sat) Alpha, Bravo, Charlie move in; an officer ticks Charlie absent;
--          629's score board for that day is read
--   11-29  (Sun) Alpha moves in during the clash
--   12-05  (Sat) Alpha, Bravo, Delta move in; nobody declared anything
--   12-19  (Sat) an officer declared a Capital Clash none of whose board or
--          finish reached us; Alpha, Bravo, Charlie move in
begin;
create extension if not exists pgtap with schema extensions;

select plan(23);

insert into public.servers (server_id, server_group, is_tracked)
values (629, 'unknown', false)
on conflict (server_id) do nothing;

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count)
values ('00000000-0000-4000-8000-000000364a01', 580, 'ext-364', 'C364', true, 4);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_id": "00000000-0000-4000-8000-000000364a01"}');
select public.resolve_own_alliance();

insert into public.players (player_id, server_id, game_uid, current_name, power, hq_level)
select ('00000000-0000-4000-8000-0000003641' || lpad(v.n::text, 2, '0'))::uuid, 580,
       9364000000000000 + v.n, v.name, 50, 20
from (values (1, 'Alpha'), (2, 'Bravo'), (3, 'Charlie'), (4, 'Delta')) as v(n, name);

-- One batch, one captured_at (CLAUDE.md).
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, member_rank, hq_level, power, presence_redacted, online_state)
select '00000000-0000-4000-8000-0000003640b1', 'al.rank', 'test',
       'test:364:roster:' || p.game_uid, now() - interval '1 day',
       '00000000-0000-4000-8000-000000000c01', 580,
       '00000000-0000-4000-8000-000000364a01', 580, p.player_id,
       p.game_uid, p.current_name, 3, 30, 1, false, 'online'
from public.players p where p.game_uid between 9364000000000001 and 9364000000000004;

-- ------------------------------------------------------------ fixtures

create function pg_temp.fact(key text, k text, at timestamptz, seen timestamptz,
                             server int, label int)
returns void language sql as $$
  insert into public.capital_clash_times
    (snapshot_id, observation_id, source_command, parser_version, idempotency_key,
     captured_at, collector_id, collected_from_server_id, kind, at, held_on, server_id)
  values (gen_random_uuid(), '00000000-0000-4000-8000-0000003640b2', 'get.king.info',
          'test', 'test:364:' || key, seen,
          '00000000-0000-4000-8000-000000000c01', label, k, at,
          ((at at time zone 'UTC') - interval '2 hours')::date, server);
$$;

select pg_temp.fact('a-start', 'start', '2026-11-14 14:00Z', '2026-11-08 16:34Z', null, 580);
select pg_temp.fact('a-ours', 'finish', '2026-11-14 15:30:02Z', '2026-11-14 15:30Z', 580, 580);
select pg_temp.fact('a-582', 'finish', '2026-11-14 15:20:01Z', '2026-11-21 03:17Z', 582, 580);
-- The same reading as stored before 1.1.0: no server, the reader's label. Sync
-- never updates it, so it is still there after the journal is read again.
select pg_temp.fact('a-582-old', 'finish', '2026-11-14 15:20:01Z', '2026-11-21 03:17Z', null, 580);
select pg_temp.fact('a-579', 'finish', '2026-11-14 15:23:31Z', '2026-11-25 01:10Z', null, 579);
select pg_temp.fact('b-ours', 'start', '2026-11-28 14:00Z', '2026-11-14 15:31Z', 580, 580);
select pg_temp.fact('b-629', 'start', '2026-11-28 14:00Z', '2026-11-24 05:41Z', 629, 629);
select pg_temp.fact('b-629f', 'finish', '2026-11-28 15:25:47Z', '2026-11-28 15:25:48Z', 629, 580);
select pg_temp.fact('c-582', 'start', '2026-11-29 14:00Z', '2026-11-21 03:17Z', 582, 580);
select pg_temp.fact('c-ours', 'finish', '2026-11-29 15:20:04Z', '2026-11-29 23:36Z', 580, 580);
select pg_temp.fact('c-579', 'finish', '2026-11-29 15:23:21Z', '2026-11-29 23:36Z', 579, 579);
select pg_temp.fact('d-ours', 'start', '2026-12-12 14:00Z', '2026-11-29 23:36Z', 580, 580);
select pg_temp.fact('d-629', 'start', '2026-12-11 14:00Z', '2026-12-01 10:00Z', 629, 629);
select pg_temp.fact('d-oursf', 'finish', '2026-12-12 15:20Z', '2026-12-12 15:21Z', 580, 580);

create function pg_temp.moved(key text, n int, at timestamptz, point bigint)
returns void language sql as $$
  insert into public.player_relocations
    (snapshot_id, observation_id, source_command, parser_version, idempotency_key,
     captured_at, collector_id, collected_from_server_id, server_id, game_uid, point_id)
  values (gen_random_uuid(), '00000000-0000-4000-8000-0000003640b3',
          'push.world.point.update', 'test', 'test:364:m:' || key, at,
          '00000000-0000-4000-8000-000000000c01', 580, 580, 9364000000000000 + n, point);
$$;

-- In the capital block: y 495, x 495. Home: y 390, x 440.
select pg_temp.moved('14a', 1, '2026-11-14 14:30Z', 495496);
select pg_temp.moved('14b', 2, '2026-11-14 14:40Z', 495496);
select pg_temp.moved('14c', 3, '2026-11-14 14:50Z', 495496);
select pg_temp.moved('21a', 1, '2026-11-21 14:10Z', 495496);
select pg_temp.moved('25b', 2, '2026-11-25 14:10Z', 495496);
select pg_temp.moved('28a', 1, '2026-11-28 13:30Z', 495496);
select pg_temp.moved('28b', 2, '2026-11-28 14:10Z', 495496);
select pg_temp.moved('28c', 3, '2026-11-28 14:20Z', 495496);
select pg_temp.moved('29a', 1, '2026-11-29 14:30Z', 495496);
select pg_temp.moved('05a', 1, '2026-12-05 14:05Z', 495496);
select pg_temp.moved('05b', 2, '2026-12-05 14:15Z', 495496);
select pg_temp.moved('05d', 4, '2026-12-05 14:25Z', 495496);
select pg_temp.moved('19a', 1, '2026-12-19 14:10Z', 495496);
select pg_temp.moved('19b', 2, '2026-12-19 14:20Z', 495496);
select pg_temp.moved('19c', 3, '2026-12-19 14:30Z', 495496);
-- Going HOME on a Saturday is not taking part.
select pg_temp.moved('05c', 3, '2026-12-05 16:30Z', 390441);

insert into public.world_city_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, server_id, player_id, game_uid,
   point_id, x, y)
values ('00000000-0000-4000-8000-0000003640b4', 'world.get.new', 'test',
        'test:364:seen:delta', '2026-11-14 15:25Z',
        '00000000-0000-4000-8000-000000000c01', 580, 580,
        '00000000-0000-4000-8000-000000364104', 9364000000000004, 390441, 440, 390);

-- 629's own clash board on 11-28: another group's, not a Capital Clash of ours.
insert into public.capital_clash_scores
  (snapshot_id, observation_id, source_command, parser_version, idempotency_key,
   captured_at, collector_id, collected_from_server_id, server_id, game_uid,
   held_on, alliance_code, rank, score)
values (gen_random_uuid(), '00000000-0000-4000-8000-0000003640b5',
        'get.kingdom.act.score.rank', 'test', 'test:364:board629', '2026-11-28 15:00Z',
        '00000000-0000-4000-8000-000000000c01', 580, 629, 1187000000000629,
        '2026-11-28', 'SEN', 1, 900000);

insert into public.attendance_event_days (kind, held_on) values
  ('server_clash', '2026-11-25'), ('capital_clash', '2026-12-19');
insert into public.event_attendance (kind, held_on, player_id, attended)
values ('server_clash', '2026-11-28', '00000000-0000-4000-8000-000000364103', false);

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-000000364301', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'c364-member@test.invalid'),
  ('00000000-0000-4000-8000-000000364302', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'c364-viewer@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-000000364301', 'member', 'c364 member'),
  ('00000000-0000-4000-8000-000000364302', 'viewer', 'c364 viewer');

create function pg_temp.win(server int, day date) returns text language sql as $$
  select string_agg(to_char(w.starts_at at time zone 'UTC', 'HH24:MI:SS') || ' - '
                    || to_char(w.ends_at at time zone 'UTC', 'HH24:MI:SS'), ' | ')
    from public.capital_clash_windows w
   where w.held_on = day and w.server_id is not distinct from server;
$$;
create function pg_temp.v(who text, k text, day date) returns text language sql as $$
  select coalesce(
    (select coalesce(v.attended::text, 'unknown')
       from public.event_verdicts('2026-11-09 02:00Z', '2026-12-21 02:00Z') v
       join public.players p on p.player_id = v.player_id
      where p.current_name = who and v.kind = k and v.held_on = day and v.round = 0),
    'no row');
$$;

select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-4000-8000-000000364301')::text, true);
set local role authenticated;

-- ------------------------------------------------------------ 1-8 windows

select is(pg_temp.win(580, '2026-11-14'), '14:00:00 - 15:30:02',
  'our capital ends with our finish, not 582''s ten minutes earlier, though its old row is still stored');
select is(pg_temp.win(579, '2026-11-14'), '14:00:00 - 15:23:31',
  'an untagged fact belongs to the server it was read from');
select is(pg_temp.win(580, '2026-11-28'), null,
  'the start the group later moved makes no window, and 629''s finish is not ours');
select is(pg_temp.win(629, '2026-11-28'), '14:00:00 - 15:25:47',
  'a server outside any known group keeps its own clash');
select is(pg_temp.win(580, '2026-11-29'), '14:00:00 - 15:20:04',
  'a start told to the group serves us, ended by our own finish');
select is(pg_temp.win(579, '2026-11-29'), '14:00:00 - 15:23:21',
  'and the same start serves 579, ended by 579''s');
select is(pg_temp.win(580, '2026-12-12'), '14:00:00 - 15:20:00',
  'another group naming another day cannot move our start');
select ok(exists (select 1 from public.capital_clash_windows
                   where held_on = '2026-10-17' and server_id is null),
  'a typed window has no server and stands for every one');

-- ------------------------------------------------------------ 9-12 Capital Clash

select is(pg_temp.v('Alpha', 'capital_clash', '2026-11-14'), 'true',
  'a teleport while our clash ran is present');
select is(pg_temp.v('Delta', 'capital_clash', '2026-11-14'), 'false',
  'seen outside at 15:25 is inside OUR last 15 minutes: absent');
select is(pg_temp.v('Alpha', 'capital_clash', '2026-11-28'), 'no row',
  'another group''s score board does not make 11-28 a Capital Clash of ours');
select is(pg_temp.v('Alpha', 'capital_clash', '2026-11-29'), 'true',
  'the 11-29 clash is ours, and its move counts');

-- ------------------------------------------------------------ 13-19 Server Clash

select is(pg_temp.v('Bravo', 'server_clash', '2026-11-28')
          || ' ' || pg_temp.v('Delta', 'server_clash', '2026-11-28'), 'true unknown',
  'a Saturday teleport into a capital is Server Clash; no move is not known, never absent');
select is(pg_temp.v('Charlie', 'server_clash', '2026-11-28'), 'false',
  'an officer''s tick still wins over a move');
select is(pg_temp.v('Alpha', 'server_clash', '2026-12-05')
          || ' ' || pg_temp.v('Charlie', 'server_clash', '2026-12-05'), 'true unknown',
  'three members moving in on a Saturday is a Server Clash nobody had to declare');
select is(pg_temp.v('Alpha', 'server_clash', '2026-11-21'), 'no row',
  'one member moving in is not a Server Clash');
select is(pg_temp.v('Bravo', 'server_clash', '2026-11-25')
          || ' ' || pg_temp.v('Alpha', 'server_clash', '2026-11-25'), 'true unknown',
  'a declared Server Clash on a weekday counts its movers');
select is(pg_temp.v('Alpha', 'server_clash', '2026-12-19')
          || ' ' || pg_temp.v('Alpha', 'capital_clash', '2026-12-19'), 'no row true',
  'a Saturday declared as Capital Clash is not a Server Clash, even with no board or finish');
select is(pg_temp.v('Alpha', 'server_clash', '2026-11-14')
          || ' ' || pg_temp.v('Alpha', 'server_clash', '2026-11-29'), 'no row no row',
  'moves on a Capital Clash day are Capital Clash, not Server Clash');
select is((select r.typed_events -> 'server_clash'
             from public.member_participation('2026-11-09 02:00Z', '2026-12-21 02:00Z') r
            where r.current_name = 'Bravo'),
  '{"held": 3, "attended": 3, "missed": 0, "score": null}'::jsonb,
  'the participation report counts the same three Server Clashes');

reset role;

-- The view keeps its 0291 doors: closed to a viewer and to anon.
select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-4000-8000-000000364302')::text, true);
set local role authenticated;
select is((select count(*)::int from public.capital_clash_windows), 0, 'a viewer reads no window');
reset role;
select ok(not has_table_privilege('anon', 'public.capital_clash_windows', 'select'),
  'anon has no read on the view');

select ok((select captured from public.attendance_event_kinds where kind = 'server_clash'),
  'Server Clash is marked captured');

select * from finish();
rollback;
