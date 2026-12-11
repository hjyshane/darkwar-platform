-- 0383: the Zombie Siege personal board and siege_member_scores.
--
-- Two sieges on server 580: 2026-11-05 and 2026-12-10. Alpha and Bravo are
-- members; Outsider is on the board but not on the roster; Faraway scored on
-- another server's board.
begin;
create extension if not exists pgtap with schema extensions;

select plan(16);

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count)
values ('00000000-0000-4000-8000-0000000f3901', 580, 'ext-siege', 'SiegeTest', true, 2);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_id": "00000000-0000-4000-8000-0000000f3901"}');
select public.resolve_own_alliance();

insert into public.players (player_id, server_id, game_uid, current_name, power, hq_level) values
  ('00000000-0000-4000-8000-0000000f3101', 580, 9383000000000101, 'Alpha', 90, 30),
  ('00000000-0000-4000-8000-0000000f3102', 580, 9383000000000102, 'Bravo', 80, 29),
  ('00000000-0000-4000-8000-0000000f3103', 580, 9383000000000103, 'Outsider', 70, 28),
  ('00000000-0000-4000-8000-0000000f3104', 581, 9383000000000104, 'Faraway', 60, 27);

-- One captured_at for the whole roster batch (CLAUDE.md).
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, member_rank, hq_level, power, presence_redacted, online_state)
select '00000000-0000-4000-8000-0000000f30b1', 'al.rank', 'test',
       'test:383:roster:' || v.game_uid, now() - interval '1 day',
       '00000000-0000-4000-8000-000000000c01', 580,
       '00000000-0000-4000-8000-0000000f3901', 580, v.player_id,
       v.game_uid, v.name, 3, 30, 1, false, 'online'
from (values
    ('00000000-0000-4000-8000-0000000f3101'::uuid, 9383000000000101::bigint, 'Alpha'),
    ('00000000-0000-4000-8000-0000000f3102'::uuid, 9383000000000102::bigint, 'Bravo')
  ) as v(player_id, game_uid, name);

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000f3301', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'siege-member@test.invalid'),
  ('00000000-0000-4000-8000-0000000f3302', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'siege-nobody@test.invalid');
-- The second user signed in but was never given a role.
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-0000000f3301', 'member', 'siege member');

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
$$;

-- Board reads. 11-05: Alpha 70. 12-10: Alpha 100 then 300, Bravo 50, the
-- outsider 900, and somebody on 581's board. player_id is left null on one
-- row, as a row the sync could not resolve would be: the read joins on uid.
insert into public.siege_scores
  (snapshot_id, observation_id, source_command, parser_version, idempotency_key,
   captured_at, collector_id, collected_from_server_id, server_id, player_id,
   game_uid, held_on, rank, score)
values
  ('00000000-0000-4000-8000-0000000f3401', '00000000-0000-4000-8000-0000000f30c1',
   'rank.get', 'test', 'test:383:s1', '2026-11-05T14:35:02Z',
   '00000000-0000-4000-8000-000000000c01', 580, 580, '00000000-0000-4000-8000-0000000f3101',
   9383000000000101, '2026-11-05', 4, 70),
  ('00000000-0000-4000-8000-0000000f3402', '00000000-0000-4000-8000-0000000f30c2',
   'rank.get', 'test', 'test:383:s2', '2026-12-10T16:11:11Z',
   '00000000-0000-4000-8000-000000000c01', 580, 580, '00000000-0000-4000-8000-0000000f3101',
   9383000000000101, '2026-12-10', 9, 100),
  ('00000000-0000-4000-8000-0000000f3403', '00000000-0000-4000-8000-0000000f30c3',
   'rank.get', 'test', 'test:383:s3', '2026-12-10T16:37:52Z',
   '00000000-0000-4000-8000-000000000c01', 580, 580, null,
   9383000000000101, '2026-12-10', 2, 300),
  ('00000000-0000-4000-8000-0000000f3404', '00000000-0000-4000-8000-0000000f30c3',
   'rank.get', 'test', 'test:383:s4', '2026-12-10T16:37:52Z',
   '00000000-0000-4000-8000-000000000c01', 580, 580, '00000000-0000-4000-8000-0000000f3102',
   9383000000000102, '2026-12-10', 7, 50),
  ('00000000-0000-4000-8000-0000000f3405', '00000000-0000-4000-8000-0000000f30c3',
   'rank.get', 'test', 'test:383:s5', '2026-12-10T16:37:52Z',
   '00000000-0000-4000-8000-000000000c01', 580, 580, '00000000-0000-4000-8000-0000000f3103',
   9383000000000103, '2026-12-10', 1, 900),
  ('00000000-0000-4000-8000-0000000f3406', '00000000-0000-4000-8000-0000000f30c4',
   'rank.get', 'test', 'test:383:s6', '2026-12-11T16:00:00Z',
   '00000000-0000-4000-8000-000000000c01', 581, 581, '00000000-0000-4000-8000-0000000f3104',
   9383000000000104, '2026-12-11', 1, 999);

insert into public.siege_score_reads
  (snapshot_id, observation_id, source_command, parser_version, idempotency_key,
   captured_at, collector_id, collected_from_server_id, held_on, entries, top_score)
values
  ('00000000-0000-4000-8000-0000000f3501', '00000000-0000-4000-8000-0000000f30c1',
   'rank.get', 'test', 'test:383:r1', '2026-11-05T14:35:02Z',
   '00000000-0000-4000-8000-000000000c01', 580, '2026-11-05', 350, 72),
  ('00000000-0000-4000-8000-0000000f3502', '00000000-0000-4000-8000-0000000f30c2',
   'rank.get', 'test', 'test:383:r2', '2026-12-10T16:11:11Z',
   '00000000-0000-4000-8000-000000000c01', 580, '2026-12-10', 402, 600),
  ('00000000-0000-4000-8000-0000000f3503', '00000000-0000-4000-8000-0000000f30c3',
   'rank.get', 'test', 'test:383:r3', '2026-12-10T16:41:00Z',
   '00000000-0000-4000-8000-000000000c01', 580, '2026-12-10', 402, 900),
  ('00000000-0000-4000-8000-0000000f3504', '00000000-0000-4000-8000-0000000f30c4',
   'rank.get', 'test', 'test:383:r4', '2026-12-11T16:00:00Z',
   '00000000-0000-4000-8000-000000000c01', 581, '2026-12-11', 10, 999);

-- ------------------------------------------------------------- access

set local role anon;
select throws_ok($$select count(*) from public.siege_scores$$, '42501', null,
  'anon cannot read the siege board');
select throws_ok($$select count(*) from public.siege_score_reads$$, '42501', null,
  'nor when it was read');
select throws_ok($$select count(*) from public.siege_member_scores()$$, '42501', null,
  'nor call the member read');
reset role;

select pg_temp.act_as('00000000-0000-4000-8000-0000000f3302');
set local role authenticated;
select is((select count(*) from public.siege_scores), 0::bigint,
  'a signed-in user with no role sees no siege scores');
select is((select count(*) from public.siege_member_scores()), 0::bigint,
  'and gets no member rows from the read');
reset role;

select pg_temp.act_as('00000000-0000-4000-8000-0000000f3301');
set local role authenticated;
select is((select count(*) from public.siege_scores where game_uid between 9383000000000101 and 9383000000000104),
  6::bigint, 'a member reads the whole board, other alliances included');
select throws_ok(
  $$insert into public.siege_scores (snapshot_id) values (gen_random_uuid())$$,
  '42501', null, 'and cannot write it');

-- ------------------------------------------------------------- the read

create temp table r on commit drop as select * from public.siege_member_scores();

select is((select count(*) from r), 2::bigint,
  'one row per current member: the outsider and the other server are not reported');
select is((select distinct held_on from r), '2026-12-10'::date,
  'with no day given, the latest siege a member scored in on this server');
select is((select score from r where game_uid = 9383000000000101), 300::bigint,
  'the latest read of the day is the score, even where the sync left player_id null');
select is((select rank from r where game_uid = 9383000000000101), 2,
  'with the place on that read');
select is((select distinct last_read_at from r), '2026-12-10T16:41:00Z'::timestamptz,
  'and when this server''s board was last read that day');
select is((select game_uid from r order by score desc nulls last limit 1), 9383000000000101::bigint,
  'best first');

create temp table r2 on commit drop as select * from public.siege_member_scores('2026-11-05');
select is((select count(*) from r2), 2::bigint, 'an earlier siege still lists every member');
select is((select score from r2 where game_uid = 9383000000000101), 70::bigint,
  'with that siege''s score');
select ok((select score is null from r2 where game_uid = 9383000000000102),
  'and a member who was not on that board is a null score, not a missing row');

select * from finish();
rollback;
