-- 0387: siege_member_lineups reads each member's arena deck by index.
--
-- The read must keep 0386's answers: the newest deck WITH a power (a newer
-- reading without one is passed over), its heroes, a row for a member with no
-- deck, and no one outside the roster. And create or replace must keep 0386's
-- grants. Bravo has three readings, the newest without a power; Charlie has
-- only readings without one; Alpha has none; Outsider has a deck but is not a
-- member.
begin;
create extension if not exists pgtap with schema extensions;

select plan(9);

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count)
values ('00000000-0000-4000-8000-0000000f9501', 580, 'ext-arena-index', 'ArenaIndexTest', true, 3);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_id": "00000000-0000-4000-8000-0000000f9501"}');
select public.resolve_own_alliance();

insert into public.players (player_id, server_id, game_uid, current_name, power, hq_level) values
  ('00000000-0000-4000-8000-0000000f9101', 580, 9387000000000101, 'Alpha', 90, 30),
  ('00000000-0000-4000-8000-0000000f9102', 580, 9387000000000102, 'Bravo', 80, 29),
  ('00000000-0000-4000-8000-0000000f9103', 580, 9387000000000103, 'Charlie', 75, 29),
  ('00000000-0000-4000-8000-0000000f9104', 580, 9387000000000104, 'Outsider', 70, 28);

-- One captured_at for the whole roster batch (CLAUDE.md).
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, member_rank, hq_level, power, presence_redacted, online_state)
select '00000000-0000-4000-8000-0000000f90b1', 'al.rank', 'test',
       'test:387:roster:' || v.game_uid, now() - interval '1 day',
       '00000000-0000-4000-8000-000000000c01', 580,
       '00000000-0000-4000-8000-0000000f9501', 580, v.player_id,
       v.game_uid, v.name, 3, 30, 1, false, 'online'
from (values
    ('00000000-0000-4000-8000-0000000f9101'::uuid, 9387000000000101::bigint, 'Alpha'),
    ('00000000-0000-4000-8000-0000000f9102'::uuid, 9387000000000102::bigint, 'Bravo'),
    ('00000000-0000-4000-8000-0000000f9103'::uuid, 9387000000000103::bigint, 'Charlie')
  ) as v(player_id, game_uid, name);

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000f9301', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'arena-index-member@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-0000000f9301', 'member', 'arena index member');

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
$$;

-- Four arena boards; each reading below sits on the board of its day.
insert into public.arena_snapshots
  (snapshot_id, observation_id, source_command, parser_version, idempotency_key,
   captured_at, collector_id, collected_from_server_id, server_id, week_start)
select v.id, '00000000-0000-4000-8000-0000000f90d1', 'user.get.arena.info', 'test',
       'test:387:a' || v.n, now() - v.age,
       '00000000-0000-4000-8000-000000000c01', 580, 580, now() - v.age - interval '1 day'
  from (values
      (1, '00000000-0000-4000-8000-0000000f9601'::uuid, interval '20 days'),
      (2, '00000000-0000-4000-8000-0000000f9602'::uuid, interval '6 days'),
      (3, '00000000-0000-4000-8000-0000000f9603'::uuid, interval '1 day'),
      (4, '00000000-0000-4000-8000-0000000f9604'::uuid, interval '2 days')
    ) as v(n, id, age);

insert into public.arena_entries
  (snapshot_id, observation_id, source_command, parser_version, idempotency_key,
   captured_at, collector_id, collected_from_server_id, arena_snapshot_id,
   server_id, player_id, game_uid, name, rank, defense_power)
select v.id, '00000000-0000-4000-8000-0000000f90d1', 'user.get.arena.info', 'test',
       'test:387:e' || v.n, now() - v.age,
       '00000000-0000-4000-8000-000000000c01', 580, v.board,
       580, v.player_id, v.game_uid, v.name, v.n * 10, v.power
  from (values
      -- Bravo: older, newer, and newest without a power.
      (1, '00000000-0000-4000-8000-0000000f9701'::uuid, interval '20 days',
       '00000000-0000-4000-8000-0000000f9601'::uuid,
       '00000000-0000-4000-8000-0000000f9102'::uuid, 9387000000000102::bigint, 'Bravo',
       1500000000::bigint),
      (2, '00000000-0000-4000-8000-0000000f9702'::uuid, interval '6 days',
       '00000000-0000-4000-8000-0000000f9602'::uuid,
       '00000000-0000-4000-8000-0000000f9102'::uuid, 9387000000000102::bigint, 'Bravo',
       1800000000::bigint),
      (3, '00000000-0000-4000-8000-0000000f9703'::uuid, interval '1 day',
       '00000000-0000-4000-8000-0000000f9603'::uuid,
       '00000000-0000-4000-8000-0000000f9102'::uuid, 9387000000000102::bigint, 'Bravo',
       null::bigint),
      -- Charlie: readings, none with a power.
      (4, '00000000-0000-4000-8000-0000000f9704'::uuid, interval '6 days',
       '00000000-0000-4000-8000-0000000f9602'::uuid,
       '00000000-0000-4000-8000-0000000f9103'::uuid, 9387000000000103::bigint, 'Charlie',
       null::bigint),
      (5, '00000000-0000-4000-8000-0000000f9705'::uuid, interval '1 day',
       '00000000-0000-4000-8000-0000000f9603'::uuid,
       '00000000-0000-4000-8000-0000000f9103'::uuid, 9387000000000103::bigint, 'Charlie',
       null::bigint),
      -- Outsider: a deck, but not on the roster.
      (6, '00000000-0000-4000-8000-0000000f9706'::uuid, interval '2 days',
       '00000000-0000-4000-8000-0000000f9604'::uuid,
       '00000000-0000-4000-8000-0000000f9104'::uuid, 9387000000000104::bigint, 'Outsider',
       2500000000::bigint)
    ) as v(n, id, age, board, player_id, game_uid, name, power);

-- Bravo's heroes on the 6-day deck (the one with a power) and on the newest.
insert into public.arena_entry_heroes
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, arena_entry_id, server_id, player_id,
   game_uid, slot, hero_id, star)
select '00000000-0000-4000-8000-0000000f90d1', 'user.get.arena.info', 'test',
       'test:387:h' || v.entry || ':' || v.slot, now() - interval '6 days',
       '00000000-0000-4000-8000-000000000c01', 580,
       v.entry, 580,
       '00000000-0000-4000-8000-0000000f9102', 9387000000000102, v.slot, v.hero, 5
  from (values
      ('00000000-0000-4000-8000-0000000f9702'::uuid, 1, 501),
      ('00000000-0000-4000-8000-0000000f9702'::uuid, 2, 502),
      ('00000000-0000-4000-8000-0000000f9702'::uuid, 3, 503),
      ('00000000-0000-4000-8000-0000000f9702'::uuid, 4, 504),
      ('00000000-0000-4000-8000-0000000f9702'::uuid, 5, 505),
      ('00000000-0000-4000-8000-0000000f9703'::uuid, 1, 601),
      ('00000000-0000-4000-8000-0000000f9703'::uuid, 2, 602)
    ) as v(entry, slot, hero);

-- ------------------------------------------------------------- grants kept

set local role anon;
select throws_ok($$select count(*) from public.siege_member_lineups()$$, '42501', null,
  'create or replace kept 0386''s grants: anon still cannot call the member read');
reset role;

-- ------------------------------------------------------------- the read

select pg_temp.act_as('00000000-0000-4000-8000-0000000f9301');
set local role authenticated;

create temp table r on commit drop as select * from public.siege_member_lineups();

select is((select count(*) from r), 3::bigint,
  'one row per current member: the outsider''s deck does not bring them in');
select is((select (garrison ->> 'power')::bigint from r where game_uid = 9387000000000102),
  1800000000::bigint, 'the newest deck WITH a power: a newer reading without one is passed over');
select is((select garrison ->> 'seen_at' from r where game_uid = 9387000000000102) is not null,
  true, 'with the date it was read');
select is(
  (select array_agg((h ->> 'hero_id')::int order by (h ->> 'hero_id')::int)
     from r, jsonb_array_elements(r.garrison -> 'heroes') h
    where r.game_uid = 9387000000000102),
  array[501, 502, 503, 504, 505], 'and that deck''s heroes, not the newer reading''s');
select is((select count(*) from r where game_uid = 9387000000000103), 1::bigint,
  'a member whose readings all lack a power is still a row');
select is((select garrison from r where game_uid = 9387000000000103), null,
  'with no garrison');
select is((select count(*) from r where game_uid = 9387000000000101), 1::bigint,
  'a member with no reading at all is a row too');
select is((select garrison from r where game_uid = 9387000000000101), null,
  'with no garrison');
reset role;

select * from finish();
rollback;
