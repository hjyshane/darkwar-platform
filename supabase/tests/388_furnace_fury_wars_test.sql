-- 0388: Furnace Fury battles and furnace_fury_war_history.
--
-- The alliance being viewed (ext-ffw, 580) fought two battles against
-- ext-ffw-opp (579): 12-01 13:00 UTC as attacker, nobody fought, lost on time;
-- 12-08 04:00 UTC as defender, 50 fighters, lost to a knockout at 04:34:12.
-- The 12-08 battle was read from both screens (two rows per side, decided_at
-- a few ms apart). Another pair of alliances fought on 12-08 too. Two members
-- are on a captured 12-08 board.
begin;
create extension if not exists pgtap with schema extensions;

select plan(16);

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, current_code, is_own)
values
  ('00000000-0000-4000-8000-0000000f8801', 580, 'ext-ffw', 'FuryTest', 'FT', true),
  ('00000000-0000-4000-8000-0000000f8802', 579, 'ext-ffw-opp', 'Opponent', 'OPP', false),
  ('00000000-0000-4000-8000-0000000f8803', 581, 'ext-ffw-x', 'Elsewhere', 'X', false),
  ('00000000-0000-4000-8000-0000000f8804', 582, 'ext-ffw-y', 'Faraway', 'Y', false);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_id": "00000000-0000-4000-8000-0000000f8801"}');
select public.resolve_own_alliance();

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000f8301', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'ffw-member@test.invalid'),
  ('00000000-0000-4000-8000-0000000f8302', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'ffw-nobody@test.invalid');
-- The second user signed in but was never given a role.
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-0000000f8301', 'member', 'ffw member');

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
$$;

create function pg_temp.war(
  id int, command text, captured timestamptz, server int, alliance uuid, ext text,
  opp text, opp_server int, started timestamptz, decided timestamptz, ko boolean,
  atk boolean, win boolean, fought int, points bigint
) returns void language sql as $$
  insert into public.furnace_fury_wars
    (snapshot_id, observation_id, source_command, parser_version, idempotency_key,
     captured_at, collector_id, collected_from_server_id, server_id, alliance_id,
     alliance_external_id, opponent_external_id, opponent_server_id, held_on,
     ready_at, started_at, ended_at, decided_at, knockout, attacker, won, fighters,
     war_score, centres_destroyed, season_points, season_score, rank_change)
  values
    (('00000000-0000-4000-8000-0000000f84' || lpad(id::text, 2, '0'))::uuid,
     '00000000-0000-4000-8000-0000000f8500', command, 'test', 'test:388:' || id,
     captured, '00000000-0000-4000-8000-000000000c01', 580, server, alliance,
     ext, opp, opp_server, ((started at time zone 'UTC') - interval '2 hours')::date,
     started, started, started + interval '1 hour', decided, ko, atk, win, fought,
     fought * 1000, case when win then 3 else 0 end, points, 1000, 0);
$$;

-- 12-01: ours attacked, nobody fought, the opponent won on time.
select pg_temp.war(1, 'domain.al.his', '2026-12-06T05:14:22Z', 580,
  '00000000-0000-4000-8000-0000000f8801', 'ext-ffw', 'ext-ffw-opp', 579,
  '2026-12-01T13:00:00Z', '2026-12-01T14:00:03.021Z', false, true, false, 0, 0);
select pg_temp.war(2, 'domain.al.his', '2026-12-06T05:14:22Z', 579,
  '00000000-0000-4000-8000-0000000f8802', 'ext-ffw-opp', 'ext-ffw', 580,
  '2026-12-01T13:00:00Z', '2026-12-01T14:00:03.021Z', false, false, true, 0, 1058728);
-- 12-08 from the history screen, then from the results list 12 s later.
select pg_temp.war(3, 'domain.al.his', '2026-12-11T01:45:28Z', 580,
  '00000000-0000-4000-8000-0000000f8801', 'ext-ffw', 'ext-ffw-opp', 579,
  '2026-12-08T04:00:00Z', '2026-12-08T04:34:12.624Z', true, false, false, 50, 0);
select pg_temp.war(4, 'domain.al.his', '2026-12-11T01:45:28Z', 579,
  '00000000-0000-4000-8000-0000000f8802', 'ext-ffw-opp', 'ext-ffw', 580,
  '2026-12-08T04:00:00Z', '2026-12-08T04:34:12.624Z', true, true, true, 46, 1334905);
select pg_temp.war(5, 'domain.al.war.result', '2026-12-11T01:45:40Z', 580,
  '00000000-0000-4000-8000-0000000f8801', 'ext-ffw', 'ext-ffw-opp', 579,
  '2026-12-08T04:00:00Z', '2026-12-08T04:34:12.619Z', true, false, false, 50, 0);
select pg_temp.war(6, 'domain.al.war.result', '2026-12-11T01:45:40Z', 579,
  '00000000-0000-4000-8000-0000000f8802', 'ext-ffw-opp', 'ext-ffw', 580,
  '2026-12-08T04:00:00Z', '2026-12-08T04:34:12.619Z', true, true, true, 46, 1334905);
-- Somebody else's battle the same morning.
select pg_temp.war(7, 'domain.al.war.result', '2026-12-11T01:45:40Z', 581,
  '00000000-0000-4000-8000-0000000f8803', 'ext-ffw-x', 'ext-ffw-y', 582,
  '2026-12-08T04:00:00Z', '2026-12-08T04:15:45Z', true, true, true, 13, 207608);

-- Two members on the 12-08 board (one read on the day, one from history, and
-- the first read again: three rows, two people), one on another alliance's.
insert into public.furnace_fury_scores
  (snapshot_id, observation_id, source_command, parser_version, idempotency_key,
   captured_at, collector_id, collected_from_server_id, server_id, game_uid,
   alliance_external_id, held_on, attacker, score)
values
  ('00000000-0000-4000-8000-0000000f8601', '00000000-0000-4000-8000-0000000f8501',
   'al.fight.act.member.score', 'test', 'test:388:s1', '2026-12-08T04:34:48Z',
   '00000000-0000-4000-8000-000000000c01', 580, 580, 9388000000000101,
   'ext-ffw', '2026-12-08', false, 100),
  ('00000000-0000-4000-8000-0000000f8602', '00000000-0000-4000-8000-0000000f8502',
   'domain.al.war.member.score.his', 'test', 'test:388:s2', '2026-12-11T01:45:32Z',
   '00000000-0000-4000-8000-000000000c01', 580, 580, 9388000000000101,
   'ext-ffw', '2026-12-08', false, 100),
  ('00000000-0000-4000-8000-0000000f8603', '00000000-0000-4000-8000-0000000f8502',
   'domain.al.war.member.score.his', 'test', 'test:388:s3', '2026-12-11T01:45:32Z',
   '00000000-0000-4000-8000-000000000c01', 580, 580, 9388000000000102,
   'ext-ffw', '2026-12-08', false, 50),
  ('00000000-0000-4000-8000-0000000f8604', '00000000-0000-4000-8000-0000000f8503',
   'al.fight.act.member.score', 'test', 'test:388:s4', '2026-12-08T04:20:00Z',
   '00000000-0000-4000-8000-000000000c01', 580, 581, 9388000000000103,
   'ext-ffw-x', '2026-12-08', true, 70);

-- ------------------------------------------------------------- the table

select throws_ok(
  $$insert into public.furnace_fury_wars
      (snapshot_id, observation_id, source_command, parser_version, idempotency_key,
       captured_at, collector_id, collected_from_server_id, server_id,
       alliance_external_id, opponent_external_id, held_on, ready_at, started_at,
       ended_at, knockout)
    values (gen_random_uuid(), gen_random_uuid(), 'domain.al.his', 'test', 'test:388:bad',
       now(), '00000000-0000-4000-8000-000000000c01', 580, 580, 'a', 'b', '2026-12-08',
       '2026-12-08T04:00:00Z', '2026-12-08T05:00:00Z', '2026-12-08T04:00:00Z', false)$$,
  '23514', null, 'a battle cannot end before it starts');

-- ------------------------------------------------------------- access

set local role anon;
select throws_ok($$select count(*) from public.furnace_fury_wars$$, '42501', null,
  'anon cannot read the battles');
select throws_ok($$select count(*) from public.furnace_fury_war_history()$$, '42501', null,
  'nor call the history read');
reset role;

select pg_temp.act_as('00000000-0000-4000-8000-0000000f8302');
set local role authenticated;
select is((select count(*) from public.furnace_fury_wars), 0::bigint,
  'a signed-in user with no role sees no battles');
select is((select count(*) from public.furnace_fury_war_history()), 0::bigint,
  'and gets nothing from the read');
reset role;

select pg_temp.act_as('00000000-0000-4000-8000-0000000f8301');
set local role authenticated;
select is((select count(*) from public.furnace_fury_wars where idempotency_key like 'test:388:%'),
  7::bigint, 'a member reads every side, other alliances'' battles included');
select throws_ok(
  $$insert into public.furnace_fury_wars (snapshot_id) values (gen_random_uuid())$$,
  '42501', null, 'and cannot write them');

-- ------------------------------------------------------------- the read

create temp table r on commit drop as select * from public.furnace_fury_war_history();

select is((select count(*) from r), 2::bigint,
  'one row per battle of the alliance being viewed: the second read of 12-08 and '
  'somebody else''s battle are not rows');
select is((select started_at from r limit 1), '2026-12-08T04:00:00Z'::timestamptz,
  'newest first');
select is((select decided_at from r where held_on = '2026-12-08'),
  '2026-12-08T04:34:12.619Z'::timestamptz, 'the latest read of a side wins');
select ok((select knockout and not won and not attacker from r where held_on = '2026-12-08'),
  '12-08: defended, lost to a knockout');
select is((select (opponent_name, opponent_code, opponent_server_id, opponent_fighters,
                   opponent_season_points)::text
             from r where held_on = '2026-12-08'),
  '(Opponent,OPP,579,46,1334905)', 'with the opponent beside it');
select is((select board_members from r where held_on = '2026-12-08'), 2,
  'two members on a captured board that day, however many times it was read');
select ok((select not knockout and attacker and not won from r where held_on = '2026-12-01'),
  '12-01: attacked, lost on time');
select is((select (fighters, board_members)::text from r where held_on = '2026-12-01'),
  '(0,0)', 'nobody fought and no board holds anybody');
select is((select ended_at from r where held_on = '2026-12-01'),
  '2026-12-01T14:00:00Z'::timestamptz, 'an hour long');
reset role;

select * from finish();
rollback;
