-- 0389: member_online_hours, the hours of the day each member is seen online.
--
-- Fixed dates in 2026-09, so nothing depends on the day the suite runs. Three
-- members: one seen online and going offline at several hours, one whose only
-- logout is weeks before the range, one whose presence is redacted. A fourth
-- player belongs to somebody else's alliance and must not appear.
begin;
create extension if not exists pgtap with schema extensions;

select plan(13);

-- ---------------------------------------------------------------- set-up

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count)
values
  ('00000000-0000-4000-8000-00000000d901', 580, 'ext-hours', 'HoursTest', true, 3),
  ('00000000-0000-4000-8000-00000000d902', 580, 'ext-hours-other', 'OtherHours', false, 1);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_id": "00000000-0000-4000-8000-00000000d901"}');
select public.resolve_own_alliance();

insert into public.players (player_id, server_id, game_uid, current_name, power, hq_level) values
  ('00000000-0000-4000-8000-00000000d101', 580, 9385000000000101, 'Ana', 90, 30),
  ('00000000-0000-4000-8000-00000000d102', 580, 9385000000000102, 'Bo', 50, 30),
  ('00000000-0000-4000-8000-00000000d103', 580, 9385000000000103, 'Cy', 30, 30),
  ('00000000-0000-4000-8000-00000000d104', 580, 9385000000000104, 'Di', 70, 30);

-- One statement, and the newest batch (09-17 20:00) shares one captured_at, so
-- the roster is all three (CLAUDE.md: a moment apart is a roster of one).
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, member_rank, hq_level, power, kills, presence_redacted,
   online_state, offline_since)
select '00000000-0000-4000-8000-00000000d0b1', 'al.rank', 'test',
       'test:385:' || v.key, v.at::timestamptz,
       '00000000-0000-4000-8000-000000000c01', 580, v.alliance_id, 580, v.player_id,
       v.game_uid, v.name, 2, 30, 50, 0, v.redacted, v.state, v.off::timestamptz
from (values
    -- Ana: seen online at 14:20 on 09-15, logged off at 08:30 that morning
    -- (carried by two sightings: one mark), and at 23:59 on 09-16. A logout at
    -- 01:00 on 09-14 is before the range, though the sighting carrying it is in.
    ('a1', '2026-09-14T03:00:00Z', 'Ana', '00000000-0000-4000-8000-00000000d101'::uuid, 9385000000000101::bigint,
     '00000000-0000-4000-8000-00000000d901'::uuid, false, 'offline', '2026-09-14T01:00:00Z'),
    ('a2', '2026-09-15T09:00:00Z', 'Ana', '00000000-0000-4000-8000-00000000d101', 9385000000000101,
     '00000000-0000-4000-8000-00000000d901', false, 'offline', '2026-09-15T08:30:00Z'),
    ('a3', '2026-09-15T10:00:00Z', 'Ana', '00000000-0000-4000-8000-00000000d101', 9385000000000101,
     '00000000-0000-4000-8000-00000000d901', false, 'offline', '2026-09-15T08:30:00Z'),
    ('a4', '2026-09-15T14:20:00Z', 'Ana', '00000000-0000-4000-8000-00000000d101', 9385000000000101,
     '00000000-0000-4000-8000-00000000d901', false, 'online', null),
    ('a5', '2026-09-17T20:00:00Z', 'Ana', '00000000-0000-4000-8000-00000000d101', 9385000000000101,
     '00000000-0000-4000-8000-00000000d901', false, 'offline', '2026-09-16T23:59:00Z'),
    -- Bo: gone since 09-01; every sighting says so.
    ('b1', '2026-09-15T09:00:00Z', 'Bo', '00000000-0000-4000-8000-00000000d102', 9385000000000102,
     '00000000-0000-4000-8000-00000000d901', false, 'offline', '2026-09-01T00:00:00Z'),
    ('b2', '2026-09-17T20:00:00Z', 'Bo', '00000000-0000-4000-8000-00000000d102', 9385000000000102,
     '00000000-0000-4000-8000-00000000d901', false, 'offline', '2026-09-01T00:00:00Z'),
    -- Cy: redacted (the server says online, offLineTime 0), which is no mark.
    ('c1', '2026-09-15T14:00:00Z', 'Cy', '00000000-0000-4000-8000-00000000d103', 9385000000000103,
     '00000000-0000-4000-8000-00000000d901', true, 'online', null),
    ('c2', '2026-09-17T20:00:00Z', 'Cy', '00000000-0000-4000-8000-00000000d103', 9385000000000103,
     '00000000-0000-4000-8000-00000000d901', true, 'online', null),
    -- Di: somebody else's member.
    ('d1', '2026-09-15T14:00:00Z', 'Di', '00000000-0000-4000-8000-00000000d104', 9385000000000104,
     '00000000-0000-4000-8000-00000000d902', false, 'online', null)
  ) as v(key, at, name, player_id, game_uid, alliance_id, redacted, state, off);

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-00000000d301', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'hours-viewer@test.invalid'),
  ('00000000-0000-4000-8000-00000000d302', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'hours-member@test.invalid'),
  ('00000000-0000-4000-8000-00000000d303', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'hours-officer@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-00000000d301', 'viewer', 'hours viewer'),
  ('00000000-0000-4000-8000-00000000d302', 'member', 'hours member'),
  ('00000000-0000-4000-8000-00000000d303', 'officer', 'hours officer');

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
$$;

-- ------------------------------------------------------------- an officer

select pg_temp.act_as('00000000-0000-4000-8000-00000000d303');
set local role authenticated;

create temp table got on commit drop as
  select * from public.member_online_hours('2026-09-14T02:00:00Z', '2026-09-18T02:00:00Z');

select is((select count(*)::int from got), 3, 'one row per current member');
select is(
  (select count(*)::int from got
    where player_id = '00000000-0000-4000-8000-00000000d104'),
  0, 'somebody else''s member is not on it');

select is((select count(*)::int from got
            where player_id = '00000000-0000-4000-8000-00000000d101'), 1, 'Ana has a row');
-- 09-15: hour 8 (the logout, once however many sightings carry it) and hour
-- 14 (seen online): 256 + 16384. 09-16: hour 23, read off a sighting on 09-17.
select is(
  (select hours from got where player_id = '00000000-0000-4000-8000-00000000d101'),
  '{"2026-09-15": 16640, "2026-09-16": 8388608}'::jsonb,
  'each date carries the hours seen online and the hours gone offline in; none before the range');

select is((select count(*)::int from got
            where player_id = '00000000-0000-4000-8000-00000000d102'), 1, 'Bo has a row');
select is(
  (select hours from got where player_id = '00000000-0000-4000-8000-00000000d102'),
  '{}'::jsonb,
  'a member whose only logout is before the range was never seen online in it');

select is((select count(*)::int from got
            where player_id = '00000000-0000-4000-8000-00000000d103'), 1, 'Cy has a row');
select is(
  (select hours from got where player_id = '00000000-0000-4000-8000-00000000d103'),
  '{}'::jsonb,
  'a redacted "online" is no evidence of anything');

select is(
  (select hours from public.member_online_hours('2026-09-14T02:00:00Z', '2026-09-15T14:20:00Z')
    where player_id = '00000000-0000-4000-8000-00000000d101'),
  '{"2026-09-15": 256}'::jsonb,
  'the end is exclusive');

select is(
  (select count(*)::int
     from public.member_online_hours('2026-09-18T02:00:00Z', '2026-09-14T02:00:00Z'))
  + (select count(*)::int
       from public.member_online_hours('2026-05-01T02:00:00Z', '2026-09-18T02:00:00Z')),
  0, 'a reversed range, or one longer than roster history is kept, answers nothing');

-- ------------------------------------------------- everybody else gets nothing

select pg_temp.act_as('00000000-0000-4000-8000-00000000d302');
select is(
  (select count(*)::int
     from public.member_online_hours('2026-09-14T02:00:00Z', '2026-09-18T02:00:00Z')),
  0, 'a member is answered with nothing: the hours somebody keeps are for officers');

select pg_temp.act_as('00000000-0000-4000-8000-00000000d301');
select is(
  (select count(*)::int
     from public.member_online_hours('2026-09-14T02:00:00Z', '2026-09-18T02:00:00Z')),
  0, 'nor is a viewer');

reset role;
set local role anon;
select throws_ok(
  $$ select * from public.member_online_hours('2026-09-14T02:00:00Z', '2026-09-18T02:00:00Z') $$,
  '42501', null, 'anon may not call it at all');
reset role;

select * from finish();
rollback;
