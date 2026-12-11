-- 0386: rally marches and siege_member_lineups.
--
-- Alpha and Bravo are members of the alliance being viewed; Outsider marched
-- with them but is not on the roster. Alpha joined three rallies (three
-- travelling legs), led one, and was last seen ARRIVED at a leader's city —
-- the newest row, and not their home. Bravo never marched but has an arena
-- defence deck.
begin;
create extension if not exists pgtap with schema extensions;

select plan(22);

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count)
values ('00000000-0000-4000-8000-0000000f8501', 580, 'ext-rally', 'RallyTest', true, 2);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_id": "00000000-0000-4000-8000-0000000f8501"}');
select public.resolve_own_alliance();

insert into public.players (player_id, server_id, game_uid, current_name, power, hq_level) values
  ('00000000-0000-4000-8000-0000000f8101', 580, 9385000000000101, 'Alpha', 90, 30),
  ('00000000-0000-4000-8000-0000000f8102', 580, 9385000000000102, 'Bravo', 80, 29),
  ('00000000-0000-4000-8000-0000000f8103', 580, 9385000000000103, 'Outsider', 70, 28);

-- One captured_at for the whole roster batch (CLAUDE.md).
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, member_rank, hq_level, power, presence_redacted, online_state)
select '00000000-0000-4000-8000-0000000f80b1', 'al.rank', 'test',
       'test:385:roster:' || v.game_uid, now() - interval '1 day',
       '00000000-0000-4000-8000-000000000c01', 580,
       '00000000-0000-4000-8000-0000000f8501', 580, v.player_id,
       v.game_uid, v.name, 3, 30, 1, false, 'online'
from (values
    ('00000000-0000-4000-8000-0000000f8101'::uuid, 9385000000000101::bigint, 'Alpha'),
    ('00000000-0000-4000-8000-0000000f8102'::uuid, 9385000000000102::bigint, 'Bravo')
  ) as v(player_id, game_uid, name);

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000f8301', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'rally-member@test.invalid'),
  ('00000000-0000-4000-8000-0000000f8302', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'rally-nobody@test.invalid'),
  ('00000000-0000-4000-8000-0000000f8303', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'rally-community@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-0000000f8301', 'member', 'rally member'),
  ('00000000-0000-4000-8000-0000000f8303', 'community', 'rally community');

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
$$;

create function pg_temp.heroes(variadic ids int[]) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('hero_id', id, 'star', 5, 'level', 100, 'power', 1000))
    from unnest(ids) id;
$$;

-- Positions: 441425 is (424, 441), 438400 is (399, 438): 25.18 tiles apart.
-- 430410 is (409, 430): 18.60 tiles from 441425.
insert into public.alliance_march_snapshots
  (snapshot_id, observation_id, source_command, parser_version, idempotency_key,
   captured_at, collector_id, collected_from_server_id, server_id, player_id,
   game_uid, player_name, rally_uuid, march_uuid, is_leader, march_target,
   march_status, from_pos, to_pos, started_at, arrives_at, units, troop_factor,
   heroes, month_card_until)
values
  -- Alpha joins: 21.0 s over 25.18 tiles (0.834 s/tile), lineup S1.
  ('00000000-0000-4000-8000-0000000f8401', '00000000-0000-4000-8000-0000000f80c1',
   'push.alliance.march.refresh', 'test', 'test:385:m1', now() - interval '5 days',
   '00000000-0000-4000-8000-000000000c01', 580, 580, '00000000-0000-4000-8000-0000000f8101',
   9385000000000101, 'Alpha', 'r1', 'm1', false, 6, 1, 441425, 438400,
   now() - interval '5 days', now() - interval '5 days' + interval '21 seconds',
   1000, 100.0, pg_temp.heroes(1, 2, 3, 4, 5), null),
  -- 15.5 s over 18.60 tiles (0.833), the same lineup stronger: S1 newest.
  ('00000000-0000-4000-8000-0000000f8402', '00000000-0000-4000-8000-0000000f80c2',
   'push.alliance.march.refresh', 'test', 'test:385:m2', now() - interval '3 days',
   '00000000-0000-4000-8000-000000000c01', 580, 580, '00000000-0000-4000-8000-0000000f8101',
   9385000000000101, 'Alpha', 'r2', 'm2', false, 6, 1, 441425, 430410,
   now() - interval '3 days', now() - interval '3 days' + interval '15.5 seconds',
   1200, 120.0, pg_temp.heroes(5, 4, 3, 2, 1), null),
  -- 22.66 s over 25.18 tiles (0.9), lineup S2.
  ('00000000-0000-4000-8000-0000000f8403', '00000000-0000-4000-8000-0000000f80c3',
   'push.alliance.march.refresh', 'test', 'test:385:m3', now() - interval '2 days',
   '00000000-0000-4000-8000-000000000c01', 580, 580, '00000000-0000-4000-8000-0000000f8101',
   9385000000000101, 'Alpha', 'r3', 'm3', false, 6, 1, 441425, 438400,
   now() - interval '2 days', now() - interval '2 days' + interval '22.66 seconds',
   900, 90.0, pg_temp.heroes(6, 7, 8, 9, 10), '2027-01-08T02:00:00Z'),
  -- The same march arrived: it now starts at the leader's city. Newest row.
  ('00000000-0000-4000-8000-0000000f8404', '00000000-0000-4000-8000-0000000f80c4',
   'push.alliance.march.refresh', 'test', 'test:385:m4', now() - interval '1 day',
   '00000000-0000-4000-8000-000000000c01', 580, 580, '00000000-0000-4000-8000-0000000f8101',
   9385000000000101, 'Alpha', 'r3', 'm3', false, 6, 7, 438400, 438400,
   now() - interval '1 day', null, 900, 90.0, pg_temp.heroes(6, 7, 8, 9, 10),
   '2027-01-08T02:00:00Z'),
  -- Alpha leading, two weeks ago, from an older city: not the newest home.
  ('00000000-0000-4000-8000-0000000f8405', '00000000-0000-4000-8000-0000000f80c5',
   'push.alliance.march.create', 'test', 'test:385:m5', now() - interval '14 days',
   '00000000-0000-4000-8000-000000000c01', 580, 580, '00000000-0000-4000-8000-0000000f8101',
   9385000000000101, 'Alpha', 'r0', 'm0', true, 7, 0, 500500, 501501,
   now() - interval '14 days', null, 800, 80.0, pg_temp.heroes(11, 12, 13, 14, 15), null),
  -- Not a lineup: three heroes.
  ('00000000-0000-4000-8000-0000000f8406', '00000000-0000-4000-8000-0000000f80c6',
   'push.alliance.march.refresh', 'test', 'test:385:m6', now() - interval '4 days',
   '00000000-0000-4000-8000-000000000c01', 580, 580, '00000000-0000-4000-8000-0000000f8101',
   9385000000000101, 'Alpha', 'r4', 'm6', false, 6, 7, 438400, 438400,
   now() - interval '4 days', null, 100, 10.0, pg_temp.heroes(21, 22, 23), null),
  -- Too old for the default window.
  ('00000000-0000-4000-8000-0000000f8407', '00000000-0000-4000-8000-0000000f80c7',
   'push.alliance.march.refresh', 'test', 'test:385:m7', now() - interval '120 days',
   '00000000-0000-4000-8000-000000000c01', 580, 580, '00000000-0000-4000-8000-0000000f8101',
   9385000000000101, 'Alpha', 'r5', 'm7', false, 6, 1, 441425, 438400,
   now() - interval '120 days', now() - interval '120 days' + interval '200 seconds',
   500, 50.0, pg_temp.heroes(31, 32, 33, 34, 35), null),
  -- Alpha's uid on another server's map: not this alliance's march.
  ('00000000-0000-4000-8000-0000000f8408', '00000000-0000-4000-8000-0000000f80c8',
   'push.alliance.march.refresh', 'test', 'test:385:m8', now() - interval '1 hour',
   '00000000-0000-4000-8000-000000000c01', 581, 581, null,
   9385000000000101, 'Alpha', 'r6', 'm8', false, 6, 1, 999999, 438400,
   now() - interval '1 hour', now() - interval '1 hour' + interval '900 seconds',
   700, 70.0, pg_temp.heroes(41, 42, 43, 44, 45), null),
  -- Outsider, in the same rally: marched with us, not one of us.
  ('00000000-0000-4000-8000-0000000f8409', '00000000-0000-4000-8000-0000000f80c9',
   'push.alliance.march.refresh', 'test', 'test:385:m9', now() - interval '2 days',
   '00000000-0000-4000-8000-000000000c01', 580, 580, '00000000-0000-4000-8000-0000000f8103',
   9385000000000103, 'Outsider', 'r3', 'm9', false, 6, 1, 445445, 438400,
   now() - interval '2 days', now() - interval '2 days' + interval '30 seconds',
   600, 60.0, pg_temp.heroes(1, 2, 3, 4, 5), null);

-- Bravo's arena defence deck: an older and a newer reading.
insert into public.arena_snapshots
  (snapshot_id, observation_id, source_command, parser_version, idempotency_key,
   captured_at, collector_id, collected_from_server_id, server_id, week_start)
values
  ('00000000-0000-4000-8000-0000000f8601', '00000000-0000-4000-8000-0000000f80d1',
   'user.get.arena.info', 'test', 'test:385:a1', now() - interval '20 days',
   '00000000-0000-4000-8000-000000000c01', 580, 580, now() - interval '21 days'),
  ('00000000-0000-4000-8000-0000000f8602', '00000000-0000-4000-8000-0000000f80d2',
   'user.get.arena.info', 'test', 'test:385:a2', now() - interval '6 days',
   '00000000-0000-4000-8000-000000000c01', 580, 580, now() - interval '7 days');
insert into public.arena_entries
  (snapshot_id, observation_id, source_command, parser_version, idempotency_key,
   captured_at, collector_id, collected_from_server_id, arena_snapshot_id,
   server_id, player_id, game_uid, name, rank, defense_power)
values
  ('00000000-0000-4000-8000-0000000f8701', '00000000-0000-4000-8000-0000000f80d1',
   'user.get.arena.info', 'test', 'test:385:e1', now() - interval '20 days',
   '00000000-0000-4000-8000-000000000c01', 580, '00000000-0000-4000-8000-0000000f8601',
   580, '00000000-0000-4000-8000-0000000f8102', 9385000000000102, 'Bravo', 40, 1500000000),
  ('00000000-0000-4000-8000-0000000f8702', '00000000-0000-4000-8000-0000000f80d2',
   'user.get.arena.info', 'test', 'test:385:e2', now() - interval '6 days',
   '00000000-0000-4000-8000-000000000c01', 580, '00000000-0000-4000-8000-0000000f8602',
   580, '00000000-0000-4000-8000-0000000f8102', 9385000000000102, 'Bravo', 30, 1800000000);
insert into public.arena_entry_heroes
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, arena_entry_id, server_id, player_id,
   game_uid, slot, hero_id, star)
select '00000000-0000-4000-8000-0000000f80d2', 'user.get.arena.info', 'test',
       'test:385:h' || v.slot, now() - interval '6 days',
       '00000000-0000-4000-8000-000000000c01', 580,
       '00000000-0000-4000-8000-0000000f8702', 580,
       '00000000-0000-4000-8000-0000000f8102', 9385000000000102, v.slot, v.hero, 5
  from (values (1, 501), (2, 502), (3, 503), (4, 504), (5, 505)) as v(slot, hero);

-- ------------------------------------------------------------- access

set local role anon;
select throws_ok($$select count(*) from public.alliance_march_snapshots$$, '42501', null,
  'anon cannot read rally marches');
select throws_ok($$select count(*) from public.siege_member_lineups()$$, '42501', null,
  'nor call the member read');
reset role;

select pg_temp.act_as('00000000-0000-4000-8000-0000000f8302');
set local role authenticated;
select is((select count(*) from public.alliance_march_snapshots), 0::bigint,
  'a signed-in user with no role sees no marches');
select is((select count(*) from public.siege_member_lineups()), 0::bigint,
  'and gets no member rows');
reset role;

select pg_temp.act_as('00000000-0000-4000-8000-0000000f8303');
set local role authenticated;
select is((select count(*) from public.alliance_march_snapshots), 0::bigint,
  'a community account sees no marches: this is the alliance''s own strength');
reset role;

select pg_temp.act_as('00000000-0000-4000-8000-0000000f8301');
set local role authenticated;
select is((select count(*) from public.alliance_march_snapshots
            where game_uid between 9385000000000101 and 9385000000000103),
  9::bigint, 'a member reads the marches');
select throws_ok(
  $$insert into public.alliance_march_snapshots (snapshot_id) values (gen_random_uuid())$$,
  '42501', null, 'and cannot write them');

-- ------------------------------------------------------------- the read

create temp table r on commit drop as select * from public.siege_member_lineups();

select is((select count(*) from r), 2::bigint,
  'one row per current member: the outsider is not reported');
select is((select city_pos from r where game_uid = 9385000000000101), 441425,
  'the city is where the newest TRAVELLING march left from, not where an arrived one sits');
select is((select join_legs from r where game_uid = 9385000000000101), 3,
  'three joining legs in the window: not the old one, not another server''s');
select ok((select abs(join_pace - 0.834) < 0.002 from r where game_uid = 9385000000000101),
  'the pace is the median of the legs, in seconds per tile');
select is((select month_card_until from r where game_uid = 9385000000000101),
  '2027-01-08T02:00:00Z'::timestamptz, 'the monthly pass end from the newest march');
select is((select jsonb_array_length(lineups) from r where game_uid = 9385000000000101), 3,
  'three distinct lineups: S1 once though seen twice, S2, the led one; not three heroes, not too old');
select is((select lineups -> 0 -> 'heroes' -> 0 ->> 'hero_id' from r where game_uid = 9385000000000101),
  '6', 'newest first');
select is(
  (select (l ->> 'units')::bigint
     from r, jsonb_array_elements(r.lineups) l
    where r.game_uid = 9385000000000101 and l -> 'heroes' -> 0 ->> 'hero_id' = '5'),
  1200::bigint, 'a lineup seen twice keeps its newest reading, whatever the hero order');
select is((select garrison from r where game_uid = 9385000000000101), null,
  'no arena deck, no garrison');

select is((select join_legs from r where game_uid = 9385000000000102), 0,
  'a member who never marched is still a row');
select is((select city_pos from r where game_uid = 9385000000000102), null, 'with no city');
select is((select lineups from r where game_uid = 9385000000000102), '[]'::jsonb,
  'and no lineups');
select is((select (garrison ->> 'power')::bigint from r where game_uid = 9385000000000102),
  1800000000::bigint, 'the garrison is the newest arena defence deck');
select is((select jsonb_array_length(garrison -> 'heroes') from r where game_uid = 9385000000000102),
  5, 'with its five heroes');

select is(
  (select count(*) from public.siege_member_lineups(interval '200 days')
    where game_uid = 9385000000000101 and join_legs = 4),
  1::bigint, 'a wider window takes the old leg too');
reset role;

select * from finish();
rollback;
