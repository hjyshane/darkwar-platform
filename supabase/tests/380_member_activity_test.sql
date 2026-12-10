-- 0380: member_activity, the roster's own evidence of play.
--
-- Fixed dates, game days 2026-09-14 to 09-17, so nothing depends on the day
-- the suite runs. Four members, one of each kind the function has to tell
-- apart: one who plays (power up and down, online every step), one whose power
-- fell while offline (hit, not playing), one whose presence is redacted, and
-- one whose power stood still while kills rose. A fifth player belongs to
-- somebody else's alliance and must not appear.
begin;
create extension if not exists pgtap with schema extensions;

select plan(19);

-- ---------------------------------------------------------------- set-up

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count)
values
  ('00000000-0000-4000-8000-00000000c901', 580, 'ext-activity', 'ActivityTest', true, 4),
  ('00000000-0000-4000-8000-00000000c902', 580, 'ext-activity-other', 'OtherTest', false, 1);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_id": "00000000-0000-4000-8000-00000000c901"}');
select public.resolve_own_alliance();

insert into public.players (player_id, server_id, game_uid, current_name, power, hq_level) values
  ('00000000-0000-4000-8000-00000000c101', 580, 9379000000000101, 'Ace', 95, 30),
  ('00000000-0000-4000-8000-00000000c102', 580, 9379000000000102, 'Bea', 50, 30),
  ('00000000-0000-4000-8000-00000000c103', 580, 9379000000000103, 'Cid', 30, 30),
  ('00000000-0000-4000-8000-00000000c104', 580, 9379000000000104, 'Dee', 50, 30),
  ('00000000-0000-4000-8000-00000000c105', 580, 9379000000000105, 'Eve', 70, 30);

-- Every sighting in one statement, so the roster is computed once, from the
-- newest batch: the four members at 09-17 20:00, sharing one captured_at
-- (CLAUDE.md: members written a moment apart are a roster of one).
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, member_rank, hq_level, power, kills, presence_redacted,
   online_state, offline_since)
select '00000000-0000-4000-8000-00000000c0b1', 'al.rank', 'test',
       'test:379:' || v.key, v.at::timestamptz,
       '00000000-0000-4000-8000-000000000c01', 580, v.alliance_id, 580, v.player_id,
       v.game_uid, v.name, 2, 30, v.power, v.kills, v.redacted, v.state,
       v.off::timestamptz
from (values
    -- Ace: 100, then 105 and 110 on the same day (the last one is the day's),
    -- 90 after a fight, 95. Gone offline again after every earlier sighting,
    -- or seen online.
    ('a1', '2026-09-14T10:00:00Z', 'Ace', '00000000-0000-4000-8000-00000000c101'::uuid, 9379000000000101::bigint,
     '00000000-0000-4000-8000-00000000c901'::uuid, 100::bigint, 10::bigint, false, 'offline', '2026-09-14T09:00:00Z'),
    ('a2', '2026-09-15T08:00:00Z', 'Ace', '00000000-0000-4000-8000-00000000c101', 9379000000000101,
     '00000000-0000-4000-8000-00000000c901', 105, 10, false, 'offline', '2026-09-15T07:00:00Z'),
    ('a3', '2026-09-15T12:00:00Z', 'Ace', '00000000-0000-4000-8000-00000000c101', 9379000000000101,
     '00000000-0000-4000-8000-00000000c901', 110, 12, false, 'offline', '2026-09-15T11:00:00Z'),
    ('a4', '2026-09-16T12:00:00Z', 'Ace', '00000000-0000-4000-8000-00000000c101', 9379000000000101,
     '00000000-0000-4000-8000-00000000c901', 90, 30, false, 'online', null),
    ('a5', '2026-09-17T20:00:00Z', 'Ace', '00000000-0000-4000-8000-00000000c101', 9379000000000101,
     '00000000-0000-4000-8000-00000000c901', 95, 30, false, 'offline', '2026-09-17T19:00:00Z'),
    -- Bea: last went offline on 09-01 and never came back; her power halves
    -- on 09-16 all the same.
    ('b1', '2026-09-14T10:00:00Z', 'Bea', '00000000-0000-4000-8000-00000000c102', 9379000000000102,
     '00000000-0000-4000-8000-00000000c901', 100, 5, false, 'offline', '2026-09-01T00:00:00Z'),
    ('b2', '2026-09-15T12:00:00Z', 'Bea', '00000000-0000-4000-8000-00000000c102', 9379000000000102,
     '00000000-0000-4000-8000-00000000c901', 100, 5, false, 'offline', '2026-09-01T00:00:00Z'),
    ('b3', '2026-09-16T12:00:00Z', 'Bea', '00000000-0000-4000-8000-00000000c102', 9379000000000102,
     '00000000-0000-4000-8000-00000000c901', 50, 5, false, 'offline', '2026-09-01T00:00:00Z'),
    ('b4', '2026-09-17T20:00:00Z', 'Bea', '00000000-0000-4000-8000-00000000c102', 9379000000000102,
     '00000000-0000-4000-8000-00000000c901', 50, 5, false, 'offline', '2026-09-01T00:00:00Z'),
    -- Cid: redacted every time (the server says online, offLineTime 0).
    ('c1', '2026-09-15T12:00:00Z', 'Cid', '00000000-0000-4000-8000-00000000c103', 9379000000000103,
     '00000000-0000-4000-8000-00000000c901', 10, null, true, 'online', null),
    ('c2', '2026-09-16T12:00:00Z', 'Cid', '00000000-0000-4000-8000-00000000c103', 9379000000000103,
     '00000000-0000-4000-8000-00000000c901', 20, null, true, 'online', null),
    ('c3', '2026-09-17T20:00:00Z', 'Cid', '00000000-0000-4000-8000-00000000c103', 9379000000000103,
     '00000000-0000-4000-8000-00000000c901', 30, null, true, 'online', null),
    -- Dee: 01:30 UTC on 09-14 is still game day 09-13, before the range; then
    -- the same power twice with kills rising.
    ('d0', '2026-09-14T01:30:00Z', 'Dee', '00000000-0000-4000-8000-00000000c104', 9379000000000104,
     '00000000-0000-4000-8000-00000000c901', 999, 0, false, 'online', null),
    ('d1', '2026-09-16T12:00:00Z', 'Dee', '00000000-0000-4000-8000-00000000c104', 9379000000000104,
     '00000000-0000-4000-8000-00000000c901', 50, 1, false, 'offline', '2026-09-16T11:00:00Z'),
    ('d2', '2026-09-17T20:00:00Z', 'Dee', '00000000-0000-4000-8000-00000000c104', 9379000000000104,
     '00000000-0000-4000-8000-00000000c901', 50, 5, false, 'offline', '2026-09-17T19:00:00Z'),
    -- Eve: somebody else's member.
    ('e1', '2026-09-15T12:00:00Z', 'Eve', '00000000-0000-4000-8000-00000000c105', 9379000000000105,
     '00000000-0000-4000-8000-00000000c902', 70, 0, false, 'online', null),
    ('e2', '2026-09-16T12:00:00Z', 'Eve', '00000000-0000-4000-8000-00000000c105', 9379000000000105,
     '00000000-0000-4000-8000-00000000c902', 80, 0, false, 'online', null)
  ) as v(key, at, name, player_id, game_uid, alliance_id, power, kills, redacted, state, off);

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-00000000c301', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'activity-viewer@test.invalid'),
  ('00000000-0000-4000-8000-00000000c302', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'activity-member@test.invalid'),
  ('00000000-0000-4000-8000-00000000c303', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'activity-officer@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-00000000c301', 'viewer', 'activity viewer'),
  ('00000000-0000-4000-8000-00000000c302', 'member', 'activity member'),
  ('00000000-0000-4000-8000-00000000c303', 'officer', 'activity officer');

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
$$;

-- ------------------------------------------------------------- an officer

select pg_temp.act_as('00000000-0000-4000-8000-00000000c303');
set local role authenticated;

create temp table got on commit drop as
  select * from public.member_activity('2026-09-14T02:00:00Z', '2026-09-18T02:00:00Z');

select is((select count(*)::int from got), 4, 'one row per current member');
select is((select count(*)::int from got where current_name = 'Eve'), 0,
  'somebody else''s member is not on it');

select is(
  (select row(days_seen, steps, steps_moved, steps_played, steps_online, steps_presence_known)::text
     from got where current_name = 'Ace'),
  '(4,3,3,3,3,3)',
  'a member who plays: four days seen, three steps, all moved and all online');
select is(
  (select row(power_rose, power_fell, power_first, power_last, largest_fall, kills_gained)::text
     from got where current_name = 'Ace'),
  '(2,1,100,95,20,20)',
  'a fall counts as movement like a rise; a day is read at its last sighting (110, not 105)');
select is(
  (select last_online_at from got where current_name = 'Ace'),
  '2026-09-17T19:00:00Z'::timestamptz,
  'last online is the offLineTime the newest sighting carried');

select is((select count(*)::int from got where current_name = 'Bea'), 1, 'Bea has a row');
select is(
  (select row(steps, steps_moved, steps_played, steps_online, steps_presence_known)::text
     from got where current_name = 'Bea'),
  '(3,1,0,0,3)',
  'power that fell while the member stayed offline moved, but is not play');
select is(
  (select row(largest_fall, last_online_at)::text from got where current_name = 'Bea'),
  row(50::bigint, '2026-09-01T00:00:00Z'::timestamptz)::text,
  'the fall is still reported, with the last login weeks before it');

select is((select count(*)::int from got where current_name = 'Cid'), 1, 'Cid has a row');
select is(
  (select row(steps, steps_moved, steps_played, steps_online, steps_presence_known)::text
     from got where current_name = 'Cid'),
  '(2,2,2,0,0)',
  'with presence redacted, a change counts on its own and the steps say presence was unknown');
select ok(
  (select last_online_at is null and kills_gained is null from got where current_name = 'Cid'),
  'and a member never seen unredacted has no last login, nor kills without readings');

select is(
  (select row(days_seen, steps, steps_moved, steps_played, kills_gained, power_rose, power_fell)::text
     from got where current_name = 'Dee'),
  '(2,1,1,1,4,0,0)',
  'kills rising with power unchanged is movement; 01:30 UTC belongs to the day before the range');
select ok(
  (select largest_fall is null from got where current_name = 'Dee'),
  'no fall, no largest fall');

select is(
  (select row(days_seen, last_online_at)::text
     from public.member_activity('2026-09-14T02:00:00Z', '2026-09-17T20:00:00Z')
    where current_name = 'Ace'),
  row(3, '2026-09-16T12:00:00Z'::timestamptz)::text,
  'the end is exclusive, and so is the last login looked up before it (seen online: its own time)');

select is(
  (select count(*)::int
     from public.member_activity('2026-09-18T02:00:00Z', '2026-09-14T02:00:00Z')),
  0, 'a reversed range answers nothing');
select is(
  (select count(*)::int
     from public.member_activity('2026-05-01T02:00:00Z', '2026-09-18T02:00:00Z')),
  0, 'nor does one longer than roster history is kept');

-- ------------------------------------------------- everybody else gets nothing

select pg_temp.act_as('00000000-0000-4000-8000-00000000c302');
select is(
  (select count(*)::int
     from public.member_activity('2026-09-14T02:00:00Z', '2026-09-18T02:00:00Z')),
  0, 'a member is answered with nothing, not with names and empty figures');

select pg_temp.act_as('00000000-0000-4000-8000-00000000c301');
select is(
  (select count(*)::int
     from public.member_activity('2026-09-14T02:00:00Z', '2026-09-18T02:00:00Z')),
  0, 'nor is a viewer');

reset role;
set local role anon;
select throws_ok(
  $$ select * from public.member_activity('2026-09-14T02:00:00Z', '2026-09-18T02:00:00Z') $$,
  '42501', null, 'anon may not call it at all');
reset role;

select * from finish();
rollback;
