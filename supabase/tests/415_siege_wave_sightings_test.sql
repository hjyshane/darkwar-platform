-- 0415: the siege's battle stream and the four columns siege_member_scores
-- reads from it.
--
-- One siege on 580, 2026-12-10, started 16:00 UTC; a round is 90.2 s, so a
-- wave first seen at 16:00:30 is wave 1. wave_seq 1000 is wave 1.
--   Alpha's city  held 1 and 2, FELL at 3 (garrison under 5%), then held 4:
--                 a wave held after the first fall does not count.
--   Bravo's city  held 1 and 2; wave 3 was seen mid-fight (garrison at 60%),
--                 so no fall: 2 is a floor.
--   Charlie       has no city in the stream; reinforced Alpha at waves 2 and 3.
--   Bravo         reinforced Alpha at wave 3, and somebody on 581 (ignored).
--   Alpha         is listed at their own city once: not a reinforcement.
-- Wave 4 was first seen late (16:06:10, inside wave 5's window); the other
-- waves outvote it.
-- Another alliance's siege on the same server and day (city …777, waves
-- 5000-5004 on their own clock, five votes against our four) must neither
-- renumber ours nor count Bravo's march there as a reinforcement.
begin;
create extension if not exists pgtap with schema extensions;

select plan(19);

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count)
values ('00000000-0000-4000-8000-0000000f4901', 580, 'ext-siege-415', 'WaveTest', true, 3);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_id": "00000000-0000-4000-8000-0000000f4901"}');
select public.resolve_own_alliance();

insert into public.players (player_id, server_id, game_uid, current_name, power, hq_level) values
  ('00000000-0000-4000-8000-0000000f4101', 580, 9415000000000101, 'Alpha', 90, 30),
  ('00000000-0000-4000-8000-0000000f4102', 580, 9415000000000102, 'Bravo', 80, 29),
  ('00000000-0000-4000-8000-0000000f4103', 580, 9415000000000103, 'Charlie', 70, 28);

-- One captured_at for the whole roster batch (CLAUDE.md).
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, member_rank, hq_level, power, presence_redacted, online_state)
select '00000000-0000-4000-8000-0000000f40b1', 'al.rank', 'test',
       'test:415:roster:' || v.game_uid, now() - interval '1 day',
       '00000000-0000-4000-8000-000000000c01', 580,
       '00000000-0000-4000-8000-0000000f4901', 580, v.player_id,
       v.game_uid, v.name, 3, 30, 1, false, 'online'
from (values
    ('00000000-0000-4000-8000-0000000f4101'::uuid, 9415000000000101::bigint, 'Alpha'),
    ('00000000-0000-4000-8000-0000000f4102'::uuid, 9415000000000102::bigint, 'Bravo'),
    ('00000000-0000-4000-8000-0000000f4103'::uuid, 9415000000000103::bigint, 'Charlie')
  ) as v(player_id, game_uid, name);

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000f4301', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'wave-member@test.invalid'),
  ('00000000-0000-4000-8000-0000000f4302', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'wave-nobody@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-0000000f4301', 'member', 'wave member');

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
$$;

-- Two siege days on the board: 11-05 (no battle stream) and 12-10.
insert into public.siege_scores
  (snapshot_id, observation_id, source_command, parser_version, idempotency_key,
   captured_at, collector_id, collected_from_server_id, server_id, player_id,
   game_uid, held_on, rank, score)
values
  ('00000000-0000-4000-8000-0000000f4401', '00000000-0000-4000-8000-0000000f40c1',
   'rank.get', 'test', 'test:415:s1', '2026-11-05T14:35:02Z',
   '00000000-0000-4000-8000-000000000c01', 580, 580, '00000000-0000-4000-8000-0000000f4101',
   9415000000000101, '2026-11-05', 4, 70),
  ('00000000-0000-4000-8000-0000000f4402', '00000000-0000-4000-8000-0000000f40c2',
   'rank.get', 'test', 'test:415:s2', '2026-12-10T16:20:00Z',
   '00000000-0000-4000-8000-000000000c01', 580, 580, '00000000-0000-4000-8000-0000000f4101',
   9415000000000101, '2026-12-10', 2, 300);

insert into public.alliance_event_times
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, event_key, slot, alliance_id, starts_at, ends_at)
values
  ('00000000-0000-4000-8000-0000000f40d1', 'monster.siege.activity.info', 'test',
   'test:415:start', '2026-12-10T15:00:00Z', '00000000-0000-4000-8000-000000000c01', 580,
   'zombie_siege', 1, '00000000-0000-4000-8000-0000000f4901',
   '2026-12-10T16:00:00Z', '2026-12-10T17:45:00Z');

create function pg_temp.sight(
  n int, srv int, seq bigint, city bigint, at timestamptz, wave_left bigint,
  g_start bigint, g_left bigint, helpers jsonb default '[]'
) returns void language sql as $$
  insert into public.siege_wave_sightings
    (snapshot_id, observation_id, source_command, parser_version, idempotency_key,
     captured_at, collector_id, collected_from_server_id, server_id, held_on,
     wave_uuid, wave_seq, wave_start, wave_left, city_game_uid,
     garrison_start, garrison_left, reinforcements)
  values
    (gen_random_uuid(), gen_random_uuid(), 'push.battle.round.batch', 'test',
     'test:415:w' || n, at, '00000000-0000-4000-8000-000000000c01', srv, srv, '2026-12-10',
     seq * 16777216 + (city % 1000), seq, 1000, wave_left, city,
     g_start, g_left, helpers);
$$;

-- Alpha (…101).
select pg_temp.sight(1, 580, 1000, 9415000000000101, '2026-12-10T16:00:30Z', 0, 1000, 990);
select pg_temp.sight(2, 580, 1001, 9415000000000101, '2026-12-10T16:02:00Z', 500, 1000, 900,
  '[{"march": "9001", "uid": "9415000000000103", "start": 50, "left": 40},
    {"march": "9002", "uid": "9415000000000101", "start": 50, "left": 50}]');
select pg_temp.sight(3, 580, 1001, 9415000000000101, '2026-12-10T16:02:30Z', 0, 1000, 850);
select pg_temp.sight(4, 580, 1002, 9415000000000101, '2026-12-10T16:03:40Z', 300, 1000, 20,
  '[{"march": "9003", "uid": "9415000000000103", "start": 50, "left": 0},
    {"march": "9004", "uid": "9415000000000102", "start": 60, "left": 10}]');
select pg_temp.sight(5, 580, 1003, 9415000000000101, '2026-12-10T16:06:10Z', 0, 1000, 700);
-- Bravo (…102). Wave 3 seen mid-fight.
select pg_temp.sight(6, 580, 1000, 9415000000000102, '2026-12-10T16:00:40Z', 0, 800, 790);
select pg_temp.sight(7, 580, 1001, 9415000000000102, '2026-12-10T16:02:10Z', 0, 800, 700);
select pg_temp.sight(8, 580, 1002, 9415000000000102, '2026-12-10T16:03:50Z', 400, 800, 480);
-- Another alliance's city on 580, the same day, on its own clock.
select pg_temp.sight(10, 580, 5000, 9415000000000777, '2026-12-10T16:00:30Z', 0, 900, 890);
select pg_temp.sight(11, 580, 5001, 9415000000000777, '2026-12-10T16:02:00Z', 0, 900, 880,
  '[{"march": "9006", "uid": "9415000000000102", "start": 60, "left": 50}]');
select pg_temp.sight(12, 580, 5002, 9415000000000777, '2026-12-10T16:03:40Z', 0, 900, 870);
select pg_temp.sight(13, 580, 5003, 9415000000000777, '2026-12-10T16:05:10Z', 0, 900, 860);
select pg_temp.sight(14, 580, 5004, 9415000000000777, '2026-12-10T16:06:40Z', 0, 900, 850);
-- On another server the same day: not this alliance's siege.
select pg_temp.sight(9, 581, 1002, 9415000000000999, '2026-12-10T16:03:50Z', 0, 800, 700,
  '[{"march": "9005", "uid": "9415000000000102", "start": 60, "left": 60}]');

-- ------------------------------------------------------------- access

set local role anon;
select throws_ok($$select count(*) from public.siege_wave_sightings$$, '42501', null,
  'anon cannot read the battle stream');
reset role;

select pg_temp.act_as('00000000-0000-4000-8000-0000000f4302');
set local role authenticated;
select is((select count(*) from public.siege_wave_sightings), 0::bigint,
  'a signed-in user with no role sees none of it');
reset role;

select pg_temp.act_as('00000000-0000-4000-8000-0000000f4301');
set local role authenticated;
select is((select count(*) from public.siege_wave_sightings where wave_seq between 1000 and 1003),
  9::bigint, 'a member reads it, as they read the board');
select throws_ok(
  $$insert into public.siege_wave_sightings (snapshot_id) values (gen_random_uuid())$$,
  '42501', null, 'and cannot write it');

-- ------------------------------------------------------------- the read

create temp table r on commit drop as select * from public.siege_member_scores();

select is((select count(*) from r), 3::bigint, 'still one row per current member');
select is((select waves_held from r where game_uid = 9415000000000101), 2,
  'Alpha held to wave 2: the wave held after the fall does not count, and the other alliance''s waves do not renumber ours');
select is((select fell_at_wave from r where game_uid = 9415000000000101), 3,
  'and fell at 3, the garrison under 5% with the wave standing');
select is((select waves_held from r where game_uid = 9415000000000102), 2,
  'Bravo held to 2');
select is((select fell_at_wave is null from r where game_uid = 9415000000000102), true,
  'with no fall: wave 3 was seen mid-fight, and 60% is not a fall');
select is((select waves_held is null and fell_at_wave is null from r
            where game_uid = 9415000000000103), true,
  'Charlie''s city was never seen: no waves, not zero');
select is((select (reinforced_members, reinforced_waves)::text from r
            where game_uid = 9415000000000103), '(1,2)',
  'Charlie reinforced one member at two waves');
select is((select (reinforced_members, reinforced_waves)::text from r
            where game_uid = 9415000000000102), '(1,1)',
  'Bravo reinforced Alpha once; the marches at another alliance''s city and on 581 do not count');
select is((select (reinforced_members, reinforced_waves)::text from r
            where game_uid = 9415000000000101), '(0,0)',
  'a march at the owner''s own city is not a reinforcement');

create temp table r2 on commit drop as select * from public.siege_member_scores('2026-11-05');
select is((select count(*) from r2), 3::bigint, 'a siege with no battle stream lists every member');
select is((select count(*) from r2 where reinforced_members is not null or waves_held is not null),
  0::bigint, 'and every stream column is null there: not captured, not none');

reset role;

-- A late first sighting moves nothing: wave 4 alone would have said wave 5.
select is((select (wave_seq, min(captured_at))::text from public.siege_wave_sightings
            where wave_seq = 1003 group by wave_seq),
  '(1003,"2026-12-10 16:06:10+00")', 'wave 4 was first seen inside wave 5''s window');

-- Without the siege's start, waves cannot be numbered; reinforcements still count.
delete from public.alliance_event_times where idempotency_key = 'test:415:start';
select pg_temp.act_as('00000000-0000-4000-8000-0000000f4301');
set local role authenticated;
create temp table r3 on commit drop as select * from public.siege_member_scores();
select is((select count(*) from r3 where waves_held is not null or fell_at_wave is not null),
  0::bigint, 'no siege start: no wave numbers');
select is((select reinforced_waves from r3 where game_uid = 9415000000000103), 2,
  'but the reinforcements are still counted');
select is((select count(*) from r3), 3::bigint, 'and every member is still listed');
reset role;

select * from finish();
rollback;
