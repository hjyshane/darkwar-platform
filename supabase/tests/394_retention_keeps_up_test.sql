-- 0394: the map keeps every Capital Clash window besides a day and the newest of each
-- base; the arena keeps two weeks and every player's newest entry; season buildings
-- keep thirty days and the newest reading of each building.
begin;
create extension if not exists pgtap with schema extensions;

select plan(22);

insert into public.collectors (collector_id, name, status, version)
values ('00000000-0000-4000-8000-00000000cf94', 'retention 0394 test', 'offline', 'test')
on conflict do nothing;
insert into public.servers (server_id, server_group) values (573, 'test') on conflict do nothing;

-- The seed's rows in these tables are old enough to count; this test is about its own.
delete from public.world_city_snapshots where idempotency_key not like 'test:%';
delete from public.arena_snapshots where idempotency_key not like 'test:%';
delete from public.arena_entries where idempotency_key not like 'test:%';
delete from public.season_building_snapshots where idempotency_key not like 'test:%';

create function pg_temp.city(p_key text, p_uid bigint, p_hours int) returns void language sql as $$
  insert into public.world_city_snapshots
    (observation_id, source_command, parser_version, idempotency_key, captured_at,
     collector_id, collected_from_server_id, server_id, game_uid, point_id, x, y)
  values (gen_random_uuid(), 'world.get.new', 't', p_key, now() - make_interval(hours => p_hours),
          '00000000-0000-4000-8000-00000000cf94', 580, 573, p_uid, 1, 1, 1);
$$;
create function pg_temp.board(p_id uuid, p_key text, p_days int) returns void language sql as $$
  insert into public.arena_snapshots
    (snapshot_id, observation_id, source_command, parser_version, idempotency_key, captured_at,
     collector_id, collected_from_server_id, server_id, week_start)
  values (p_id, gen_random_uuid(), 'arena.rank', 't', p_key, now() - make_interval(days => p_days),
          '00000000-0000-4000-8000-00000000cf94', 580, 573, now() - make_interval(days => p_days));
$$;
create function pg_temp.entry(p_id uuid, p_board uuid, p_key text, p_uid bigint, p_days int)
returns void language sql as $$
  insert into public.arena_entries
    (snapshot_id, observation_id, source_command, parser_version, idempotency_key, captured_at,
     collector_id, collected_from_server_id, arena_snapshot_id, server_id, game_uid, rank)
  values (p_id, gen_random_uuid(), 'arena.rank', 't', p_key, now() - make_interval(days => p_days),
          '00000000-0000-4000-8000-00000000cf94', 580, p_board, 573, p_uid, 1);
  insert into public.arena_entry_heroes
    (observation_id, source_command, parser_version, idempotency_key, captured_at,
     collector_id, collected_from_server_id, arena_entry_id, server_id, game_uid, hero_id)
  values (gen_random_uuid(), 'arena.rank', 't', p_key || ':h', now() - make_interval(days => p_days),
          '00000000-0000-4000-8000-00000000cf94', 580, p_id, 573, p_uid, 7);
$$;
create function pg_temp.building(p_key text, p_uid bigint, p_type int, p_days int)
returns void language sql as $$
  insert into public.season_building_snapshots
    (observation_id, source_command, parser_version, idempotency_key, captured_at,
     collector_id, collected_from_server_id, server_id, game_uid, point_id, x, y,
     building_type_id, level)
  values (gen_random_uuid(), 'season.building', 't', p_key, now() - make_interval(days => p_days),
          '00000000-0000-4000-8000-00000000cf94', 580, 573, p_uid, 1, 1, 1, p_type, 3);
$$;

-- THE MAP. A base seen 80, 50 and 3 hours ago - the 50-hour sighting inside a Capital
-- Clash window - and another base seen once, 200 hours ago.
insert into public.capital_clash_window_overrides (held_on, starts_at, ends_at, note)
values ('1999-12-31', now() - interval '51 hours', now() - interval '49 hours', '0394 test');
select pg_temp.city('test:394:c1', 9394000000000573, 80);
select pg_temp.city('test:394:c2', 9394000000000573, 50);
select pg_temp.city('test:394:c3', 9394000000000573, 3);
select pg_temp.city('test:394:c4', 9394000000001573, 200);

-- THE ARENA. Player 1001 is on boards 30, 20 and 2 days old; player 1002 only on the
-- 20-day board.
select pg_temp.board('00000000-0000-4000-8000-000000394a00', 'test:394:a0', 30);
select pg_temp.board('00000000-0000-4000-8000-000000394a01', 'test:394:a1', 20);
select pg_temp.board('00000000-0000-4000-8000-000000394a02', 'test:394:a2', 2);
select pg_temp.entry('00000000-0000-4000-8000-000000394e00', '00000000-0000-4000-8000-000000394a00',
                     'test:394:e0', 1001, 30);
select pg_temp.entry('00000000-0000-4000-8000-000000394e01', '00000000-0000-4000-8000-000000394a01',
                     'test:394:e1', 1001, 20);
select pg_temp.entry('00000000-0000-4000-8000-000000394e02', '00000000-0000-4000-8000-000000394a01',
                     'test:394:e2', 1002, 20);
select pg_temp.entry('00000000-0000-4000-8000-000000394e03', '00000000-0000-4000-8000-000000394a02',
                     'test:394:e3', 1001, 2);

-- SEASON BUILDINGS. Player 2001's building type 5 read 40 and 20 days ago, type 6 once
-- 60 days ago, and an untyped building 50 and 45 days ago; player 2002's type 5 once,
-- 45 days ago.
select pg_temp.building('test:394:b1', 2001, 5, 40);
select pg_temp.building('test:394:b2', 2001, 5, 20);
select pg_temp.building('test:394:b3', 2001, 6, 60);
select pg_temp.building('test:394:b4', 2002, 5, 45);
select pg_temp.building('test:394:b5', 2001, null, 50);
select pg_temp.building('test:394:b6', 2001, null, 45);

-- Only the service role may run it.
set local role authenticated;
select throws_ok($$ select * from public.retention_purge() $$, '42501', null,
  'a signed-in user cannot run the purge');
reset role;

set local role service_role;

-- COUNTING removes nothing and says what would go.
select is((select rows from public.retention_purge() where relation = 'world_city_snapshots'), 1::bigint,
  'the map: one sighting would go - neither the newest, the last day, nor a clash window');
select is((select rows from public.retention_purge() where relation = 'arena_entries'), 2::bigint,
  'the arena: two entries would go - older than two weeks and not the player''s newest');
select is((select rows from public.retention_purge() where relation = 'season_building_snapshots'), 2::bigint,
  'season buildings: two readings would go - older than thirty days and not the newest');
select is((select count(*)::int from public.world_city_snapshots where idempotency_key like 'test:394:c%'), 4,
  'counting deleted nothing');

-- REMOVING.
select ok((select count(*) from public.retention_purge(true)) > 0, 'the purge removes rows');

select is((select count(*)::int from public.world_city_snapshots where idempotency_key = 'test:394:c1'), 0,
  'an old sighting outside every window goes');
select is((select count(*)::int from public.world_city_snapshots where idempotency_key = 'test:394:c2'), 1,
  'a sighting inside a Capital Clash window stays, however old');
select is((select count(*)::int from public.world_city_snapshots where idempotency_key = 'test:394:c3'), 1,
  'the last day stays');
select is((select count(*)::int from public.world_city_snapshots where idempotency_key = 'test:394:c4'), 1,
  'the newest sighting of a base stays, however old');

select is((select count(*)::int from public.arena_entries where idempotency_key in ('test:394:e0', 'test:394:e1')), 0,
  'a player''s older entries go once they are past two weeks');
select is((select count(*)::int from public.arena_entry_heroes where idempotency_key in ('test:394:e0:h', 'test:394:e1:h')), 0,
  'with their heroes');
select is((select count(*)::int from public.arena_entries where idempotency_key = 'test:394:e2'), 1,
  'a player''s newest entry stays, however old');
select is((select count(*)::int from public.arena_entry_heroes where idempotency_key = 'test:394:e2:h'), 1,
  'with its heroes - the siege simulator''s deck');
select is((select count(*)::int from public.arena_entries where idempotency_key = 'test:394:e3'), 1,
  'the last two weeks stay');
select is((select count(*)::int from public.arena_snapshots where idempotency_key = 'test:394:a0'), 0,
  'an old board with no entry left goes');
select is((select count(*)::int from public.arena_snapshots where idempotency_key in ('test:394:a1', 'test:394:a2')), 2,
  'a board that still holds an entry stays, and so does a recent one');

select is((select count(*)::int from public.season_building_snapshots where idempotency_key = 'test:394:b1'), 0,
  'an old reading of a building read again later goes');
select is((select count(*)::int from public.season_building_snapshots where idempotency_key = 'test:394:b5'), 0,
  'an untyped building counts as one building');
select is((select array_agg(idempotency_key order by idempotency_key) from public.season_building_snapshots
            where idempotency_key like 'test:394:b%'),
  array['test:394:b2', 'test:394:b3', 'test:394:b4', 'test:394:b6'],
  'the last thirty days and the newest reading of each building stay');

select is((select count(*) from public.retention_purge() where relation in
            ('world_city_snapshots', 'arena_entries', 'arena_snapshots', 'season_building_snapshots')), 0::bigint,
  'a second pass finds nothing left to remove');
select ok(exists (select 1 from pg_indexes where schemaname = 'public'
                   and indexname = 'arena_entries_uid_captured_idx'),
  'arena entries can be found by player uid');

select * from finish();
rollback;
