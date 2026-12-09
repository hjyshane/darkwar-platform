-- 0377: a Frankie day is one unit, judged from the board at the end.
--
-- 11-07  both battles' times seen; the board opened during round 1 (15:10)
--        and after round 2 (01:40), never in between.
--          Alpha   80 by 15:10, unchanged after
--          Bravo   only on the board at the end: round 2 only, 500
--          Charlie never on the board
--          Delta   200 at the end, but ticked absent by an officer
-- 11-10  round 2's time seen; the board opened only between the battles.
--          Alpha   90
-- 11-13  round 2's time never seen; the board opened after round 1.
--          Alpha   60
-- 11-16  no board read; an officer ticked Charlie present.
begin;
create extension if not exists pgtap with schema extensions;

select plan(14);

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count)
values ('00000000-0000-4000-8000-00000000e901', 580, 'ext-fr377', 'FrankieDay', true, 4);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_id": "00000000-0000-4000-8000-00000000e901"}');
select public.resolve_own_alliance();

insert into public.players (player_id, server_id, game_uid, current_name, power, hq_level) values
  ('00000000-0000-4000-8000-00000000e101', 580, 9377000000000101, 'Alpha', 90, 30),
  ('00000000-0000-4000-8000-00000000e102', 580, 9377000000000102, 'Bravo', 80, 29),
  ('00000000-0000-4000-8000-00000000e103', 580, 9377000000000103, 'Charlie', 70, 28),
  ('00000000-0000-4000-8000-00000000e104', 580, 9377000000000104, 'Delta', 60, 27);

-- One batch, one captured_at (CLAUDE.md).
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, member_rank, hq_level, power, presence_redacted, online_state)
select '00000000-0000-4000-8000-00000000e0b1', 'al.rank', 'test',
       'test:377:roster:' || v.game_uid, now() - interval '1 day',
       '00000000-0000-4000-8000-000000000c01', 580,
       '00000000-0000-4000-8000-00000000e901', 580, v.player_id,
       v.game_uid, v.name, 3, 30, 1, false, 'online'
from (values
    ('00000000-0000-4000-8000-00000000e101'::uuid, 9377000000000101::bigint, 'Alpha'),
    ('00000000-0000-4000-8000-00000000e102'::uuid, 9377000000000102::bigint, 'Bravo'),
    ('00000000-0000-4000-8000-00000000e103'::uuid, 9377000000000103::bigint, 'Charlie'),
    ('00000000-0000-4000-8000-00000000e104'::uuid, 9377000000000104::bigint, 'Delta')
  ) as v(player_id, game_uid, name);

create function pg_temp.slot(key text, n int, starts timestamptz, ends timestamptz)
returns void language sql as $$
  insert into public.alliance_event_times
    (observation_id, source_command, parser_version, idempotency_key, captured_at,
     collector_id, collected_from_server_id, event_key, slot, alliance_id, starts_at, ends_at)
  values ('00000000-0000-4000-8000-00000000e0b2', 'get.alliance.boss.activity.info.new',
          'test', 'test:377:slot:' || key, starts - interval '6 hours',
          '00000000-0000-4000-8000-000000000c01', 580, 'bio_mutant', n,
          '00000000-0000-4000-8000-00000000e901', starts, ends);
$$;
create function pg_temp.read(key text, at timestamptz)
returns void language sql as $$
  insert into public.boss_damage_reads
    (snapshot_id, observation_id, source_command, parser_version, idempotency_key,
     captured_at, collector_id, collected_from_server_id, held_on, entries, hitters,
     total_damage)
  values (gen_random_uuid(), '00000000-0000-4000-8000-00000000e0b3',
          'alliance.boss.damage.rank.new', 'test', 'test:377:read:' || key, at,
          '00000000-0000-4000-8000-000000000c01', 580, (at - interval '2 hours')::date,
          1, 1, 1);
$$;
create function pg_temp.hit(key text, who uuid, uid bigint, at timestamptz, dmg bigint)
returns void language sql as $$
  insert into public.boss_damage_scores
    (snapshot_id, observation_id, source_command, parser_version, idempotency_key,
     captured_at, collector_id, collected_from_server_id, server_id, player_id,
     game_uid, held_on, damage)
  values (gen_random_uuid(), '00000000-0000-4000-8000-00000000e0b4',
          'alliance.boss.damage.rank.new', 'test', 'test:377:hit:' || key, at,
          '00000000-0000-4000-8000-000000000c01', 580, 580, who, uid,
          (at - interval '2 hours')::date, dmg);
$$;

-- 11-07: read during round 1 and after round 2, nothing between.
select pg_temp.slot('a1', 1, '2026-11-07 15:00Z', '2026-11-07 15:32Z');
select pg_temp.slot('a2', 2, '2026-11-08 01:00Z', '2026-11-08 01:32Z');
select pg_temp.read('a-live', '2026-11-07 15:10Z');
select pg_temp.read('a-end', '2026-11-08 01:40Z');
select pg_temp.hit('a-alpha', '00000000-0000-4000-8000-00000000e101', 9377000000000101, '2026-11-07 15:10Z', 80);
select pg_temp.hit('a-bravo', '00000000-0000-4000-8000-00000000e102', 9377000000000102, '2026-11-08 01:40Z', 500);
select pg_temp.hit('a-delta', '00000000-0000-4000-8000-00000000e104', 9377000000000104, '2026-11-08 01:40Z', 200);

-- 11-10: read between the battles only.
select pg_temp.slot('b1', 1, '2026-11-10 15:00Z', '2026-11-10 15:32Z');
select pg_temp.slot('b2', 2, '2026-11-11 01:00Z', '2026-11-11 01:32Z');
select pg_temp.read('b-mid', '2026-11-10 15:40Z');
select pg_temp.hit('b-alpha', '00000000-0000-4000-8000-00000000e101', 9377000000000101, '2026-11-10 15:40Z', 90);

-- 11-13: round 2's time never seen; read after round 1.
select pg_temp.slot('c1', 1, '2026-11-13 15:00Z', '2026-11-13 15:32Z');
select pg_temp.read('c-end', '2026-11-13 15:40Z');
select pg_temp.hit('c-alpha', '00000000-0000-4000-8000-00000000e101', 9377000000000101, '2026-11-13 15:40Z', 60);

-- Ticks: Delta absent on a board day, Charlie present on a day with no board.
insert into public.event_attendance (kind, held_on, player_id, attended) values
  ('frankie', '2026-11-07', '00000000-0000-4000-8000-00000000e104', false),
  ('frankie', '2026-11-16', '00000000-0000-4000-8000-00000000e103', true);

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-00000000e301', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'fr377-member@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-00000000e301', 'member', 'fr377 member');

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
$$;
create function pg_temp.cell(day date, who text) returns text language sql as $$
  select coalesce(v.attended::text, 'unknown') || ' ' || coalesce(v.score::text, '-')
    from public.event_verdicts('2026-11-02T02:00:00Z', '2026-11-23T02:00:00Z') v
    join public.players p on p.player_id = v.player_id
   where v.kind = 'frankie' and v.held_on = day and p.current_name = who;
$$;
create function pg_temp.tally(who text) returns jsonb language sql as $$
  select r.typed_events -> 'frankie'
    from public.member_participation('2026-11-02T02:00:00Z', '2026-11-23T02:00:00Z') r
   where r.current_name = who;
$$;

select pg_temp.act_as('00000000-0000-4000-8000-00000000e301');
set local role authenticated;

-- 1-2. One row per member per day, never one per battle.
select is(
  (select count(*)::int
     from public.event_verdicts('2026-11-02T02:00:00Z', '2026-11-23T02:00:00Z')
    where kind = 'frankie'),
  16, 'four members on four days: sixteen verdicts');
select is(
  (select array_agg(distinct round)
     from public.event_verdicts('2026-11-02T02:00:00Z', '2026-11-23T02:00:00Z')
    where kind = 'frankie'),
  array[0], 'a Frankie day has no rounds');

-- 3-6. 11-07, from the board at the end.
select is(pg_temp.cell('2026-11-07', 'Alpha'), 'true 80', 'hit in round 1: present, with the board''s figure');
select is(pg_temp.cell('2026-11-07', 'Bravo'), 'true 500',
  'hit only in round 2, with no read between the battles: still present');
select is(pg_temp.cell('2026-11-07', 'Charlie'), 'false -',
  'never on the board, read after the last battle: absent');
select is(pg_temp.cell('2026-11-07', 'Delta'), 'false -', 'an officer''s tick wins over the board');

-- 7-9. Whether "not on the board" means absent depends on the last battle.
select is(pg_temp.cell('2026-11-10', 'Alpha'), 'true 90', 'a read between the battles shows who hit');
select is(pg_temp.cell('2026-11-10', 'Charlie'), 'unknown -',
  'but not who missed: round 2 was still to come');
select is(pg_temp.cell('2026-11-13', 'Charlie'), 'false -',
  'with no second battle seen, a read after the first is the end');

-- 10-11. A day with no board read is the officers', as before.
select is(pg_temp.cell('2026-11-16', 'Charlie'), 'true -', 'a tick on a day with no board');
select is(pg_temp.cell('2026-11-16', 'Alpha'), 'unknown -', 'nobody ticked is not known');

-- 12-13. The report counts days.
select is(pg_temp.tally('Alpha'),
  '{"held": 4, "attended": 3, "missed": 0, "score": 230}'::jsonb,
  'Alpha: three days hit, 11-16 not known');
select is(pg_temp.tally('Charlie'),
  '{"held": 4, "attended": 1, "missed": 2, "score": null}'::jsonb,
  'Charlie: absent 11-07 and 11-13, ticked 11-16, 11-10 not known');

-- 14. The event board reads the same single row.
select is(
  (select count(*)::int from public.event_board('frankie') where event_day = '2026-11-07'),
  4, 'event_board: one row per member for the day');
reset role;

select * from finish();
rollback;
