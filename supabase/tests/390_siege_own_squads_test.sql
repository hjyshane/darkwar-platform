-- 0390: members' own siege squads, and the marches-out-at-once read.
--
-- Alpha and Bravo are on the roster of the alliance being viewed; Outsider is
-- not. Alpha's account (a member) is linked to Alpha AND to Outsider; Nobody
-- is a member with no character; Fan is a community account; Officer is an
-- officer. Alpha was seen with four marches out at once, Bravo with two, and
-- Alpha has a pass on record from before the game stopped sending it.
begin;
create extension if not exists pgtap with schema extensions;

select plan(25);

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count)
values
  ('00000000-0000-4000-8000-0000000fa501', 580, 'ext-own-squads', 'OwnSquadsTest', true, 2),
  ('00000000-0000-4000-8000-0000000fa502', 580, 'ext-own-other', 'OtherTest', false, 1);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_id": "00000000-0000-4000-8000-0000000fa501"}');
select public.resolve_own_alliance();

insert into public.players (player_id, server_id, game_uid, current_name, power, hq_level) values
  ('00000000-0000-4000-8000-0000000fa101', 580, 9390000000000101, 'Alpha', 90, 30),
  ('00000000-0000-4000-8000-0000000fa102', 580, 9390000000000102, 'Bravo', 80, 29),
  ('00000000-0000-4000-8000-0000000fa103', 580, 9390000000000103, 'Outsider', 70, 28);

-- One captured_at for the whole roster batch (CLAUDE.md).
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, member_rank, hq_level, power, presence_redacted, online_state)
select '00000000-0000-4000-8000-0000000fa0b1', 'al.rank', 'test',
       'test:390:roster:' || v.game_uid, now() - interval '1 day',
       '00000000-0000-4000-8000-000000000c01', 580,
       '00000000-0000-4000-8000-0000000fa501', 580, v.player_id,
       v.game_uid, v.name, 3, 30, 1, false, 'online'
from (values
    ('00000000-0000-4000-8000-0000000fa101'::uuid, 9390000000000101::bigint, 'Alpha'),
    ('00000000-0000-4000-8000-0000000fa102'::uuid, 9390000000000102::bigint, 'Bravo')
  ) as v(player_id, game_uid, name);

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000fa301', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'own-alpha@test.invalid'),
  ('00000000-0000-4000-8000-0000000fa302', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'own-nobody@test.invalid'),
  ('00000000-0000-4000-8000-0000000fa303', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'own-fan@test.invalid'),
  ('00000000-0000-4000-8000-0000000fa304', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'own-officer@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-0000000fa301', 'member', 'own alpha'),
  ('00000000-0000-4000-8000-0000000fa302', 'member', 'own nobody'),
  ('00000000-0000-4000-8000-0000000fa303', 'community', 'own fan'),
  ('00000000-0000-4000-8000-0000000fa304', 'officer', 'own officer');
insert into public.user_players (player_id, user_id) values
  ('00000000-0000-4000-8000-0000000fa101', '00000000-0000-4000-8000-0000000fa301'),
  ('00000000-0000-4000-8000-0000000fa103', '00000000-0000-4000-8000-0000000fa301');

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
$$;

-- Alpha: four marches set out an hour apart and were all last seen at -6 h,
-- so all four were out from -7 h. One more, earlier and alone. Bravo: two.
insert into public.alliance_march_snapshots
  (snapshot_id, observation_id, source_command, parser_version, idempotency_key,
   captured_at, collector_id, collected_from_server_id, server_id, player_id,
   game_uid, player_name, rally_uuid, march_uuid, is_leader, march_target,
   march_status, from_pos, to_pos, started_at, arrives_at, units, troop_factor,
   heroes, month_card_until)
select gen_random_uuid(), '00000000-0000-4000-8000-0000000fa0c1', 'push.alliance.march.refresh', 'test',
       'test:390:m' || v.n, now() - v.seen,
       '00000000-0000-4000-8000-000000000c01', 580, 580, v.player_id,
       v.game_uid, v.name, 'r' || v.n, 'm' || v.n, false, 6, 1, 441425, 438400,
       now() - v.out, now() - v.out + interval '20 seconds', 1000, 100.0, '[]'::jsonb, null
  from (values
      (1, '00000000-0000-4000-8000-0000000fa101'::uuid, 9390000000000101::bigint, 'Alpha',
       interval '10 hours', interval '6 hours'),
      (2, '00000000-0000-4000-8000-0000000fa101'::uuid, 9390000000000101::bigint, 'Alpha',
       interval '9 hours', interval '6 hours'),
      (3, '00000000-0000-4000-8000-0000000fa101'::uuid, 9390000000000101::bigint, 'Alpha',
       interval '8 hours', interval '6 hours'),
      (4, '00000000-0000-4000-8000-0000000fa101'::uuid, 9390000000000101::bigint, 'Alpha',
       interval '7 hours', interval '6 hours'),
      (5, '00000000-0000-4000-8000-0000000fa101'::uuid, 9390000000000101::bigint, 'Alpha',
       interval '3 days', interval '70 hours'),
      (6, '00000000-0000-4000-8000-0000000fa102'::uuid, 9390000000000102::bigint, 'Bravo',
       interval '5 hours', interval '2 hours'),
      (7, '00000000-0000-4000-8000-0000000fa102'::uuid, 9390000000000102::bigint, 'Bravo',
       interval '4 hours', interval '3 hours')
    ) as v(n, player_id, game_uid, name, out, seen);

insert into public.player_month_cards (player_id, expires_at, observed_at) values
  ('00000000-0000-4000-8000-0000000fa101', now() + interval '10 days', '2026-10-13T03:48:00Z');

-- ------------------------------------------------------------- anon

set local role anon;
select throws_ok($$select count(*) from public.siege_sim_own_squads$$, '42501', null,
  'anon cannot read own squads');
select throws_ok($$select count(*) from public.siege_member_lineups()$$, '42501', null,
  'the recreated member read is still closed to anon');
reset role;

-- ------------------------------------------------------------- writing your own

select pg_temp.act_as('00000000-0000-4000-8000-0000000fa301');
set local role authenticated;
select lives_ok(
  $$insert into public.siege_sim_own_squads (alliance_id, player_id, entry)
    values ('00000000-0000-4000-8000-0000000fa501', '00000000-0000-4000-8000-0000000fa101',
            '{"gFull": 1.2, "maxOut": 4, "squads": []}')$$,
  'a member writes their own character''s squads');
select lives_ok(
  $$update public.siege_sim_own_squads set entry = '{"gFull": 1.5, "maxOut": 4, "squads": []}'
     where player_id = '00000000-0000-4000-8000-0000000fa101'$$,
  'and changes them');
select is((select (entry ->> 'gFull')::numeric from public.siege_sim_own_squads
            where player_id = '00000000-0000-4000-8000-0000000fa101'), 1.5,
  'the change is kept');
select is((select updated_by from public.siege_sim_own_squads
            where player_id = '00000000-0000-4000-8000-0000000fa101'),
  '00000000-0000-4000-8000-0000000fa301'::uuid, 'and says who wrote it');
select throws_ok(
  $$insert into public.siege_sim_own_squads (alliance_id, player_id, entry)
    values ('00000000-0000-4000-8000-0000000fa501', '00000000-0000-4000-8000-0000000fa102', '{}')$$,
  '42501', null, 'but not another member''s');
select throws_ok(
  $$insert into public.siege_sim_own_squads (alliance_id, player_id, entry)
    values ('00000000-0000-4000-8000-0000000fa501', '00000000-0000-4000-8000-0000000fa103', '{}')$$,
  '42501', null, 'nor their own character that is not on this alliance''s roster');
select throws_ok(
  $$insert into public.siege_sim_own_squads (alliance_id, player_id, entry)
    values ('00000000-0000-4000-8000-0000000fa502', '00000000-0000-4000-8000-0000000fa101', '{}')$$,
  '42501', null, 'nor for an alliance other than the one being viewed');
select throws_ok(
  $$insert into public.siege_sim_own_squads (alliance_id, player_id, entry)
    values ('00000000-0000-4000-8000-0000000fa501', '00000000-0000-4000-8000-0000000fa101', '[]')$$,
  '23514', null, 'an entry is an object');
reset role;

-- ------------------------------------------------------------- everyone else

select pg_temp.act_as('00000000-0000-4000-8000-0000000fa302');
set local role authenticated;
select is((select count(*) from public.siege_sim_own_squads), 1::bigint,
  'another member reads it: the alliance plans with it');
update public.siege_sim_own_squads set entry = '{"gFull": 9}'
 where player_id = '00000000-0000-4000-8000-0000000fa101';
delete from public.siege_sim_own_squads
 where player_id = '00000000-0000-4000-8000-0000000fa101';
reset role;
select is((select (entry ->> 'gFull')::numeric from public.siege_sim_own_squads
            where player_id = '00000000-0000-4000-8000-0000000fa101'), 1.5,
  'but neither changes nor deletes it');

select pg_temp.act_as('00000000-0000-4000-8000-0000000fa303');
set local role authenticated;
select is((select count(*) from public.siege_sim_own_squads), 0::bigint,
  'a community account does not see it');
reset role;

select pg_temp.act_as('00000000-0000-4000-8000-0000000fa301');
set local role authenticated;
delete from public.siege_sim_own_squads
 where player_id = '00000000-0000-4000-8000-0000000fa101';
select is((select count(*) from public.siege_sim_own_squads), 0::bigint,
  'the owner deletes it: back to what officers saved');

-- ------------------------------------------------------------- the read

create temp table r on commit drop as select * from public.siege_member_lineups();

select is((select count(*) from r), 2::bigint,
  'still one row per member: the known pass does not add rows');
select is((select max_at_once from r where game_uid = 9390000000000101), 4,
  'four of Alpha''s marches were out at once');
select ok((select four_at_once_at between now() - interval '7 hours 1 minute'
                                      and now() - interval '6 hours 59 minutes'
             from r where game_uid = 9390000000000101),
  'from when the fourth set out');
select is((select max_at_once from r where game_uid = 9390000000000102), 2,
  'Bravo''s two overlapped');
select is((select four_at_once_at from r where game_uid = 9390000000000102), null,
  'so no moment with four');
select is((select count(*) from r where game_uid = 9390000000000102), 1::bigint,
  '(Bravo is a row)');
select is((select pass_until from r where game_uid = 9390000000000101), null,
  'a member does not see the pass on record (officer read, 0092)');
reset role;

select pg_temp.act_as('00000000-0000-4000-8000-0000000fa304');
set local role authenticated;
create temp table o on commit drop as select * from public.siege_member_lineups();
select ok((select pass_until > now() from o where game_uid = 9390000000000101),
  'an officer sees the pass on record');
select is((select pass_seen_at from o where game_uid = 9390000000000101),
  '2026-10-13T03:48:00Z'::timestamptz, 'and when it was seen');
select is((select count(*) from o), 2::bigint, 'one row per member for an officer too');
select is(
  (select max_at_once from public.siege_member_lineups(interval '1 hour')
    where game_uid = 9390000000000101),
  null, 'outside the window, nothing is counted');
reset role;

select * from finish();
rollback;
