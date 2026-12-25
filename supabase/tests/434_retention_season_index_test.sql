-- 0434: the rewritten season building rule removes what 0395's did, readings
-- without a building type included.
begin;
create extension if not exists pgtap with schema extensions;

select plan(5);

delete from internal.retention_state;
insert into public.collectors (collector_id, name, status, version)
values ('00000000-0000-4000-8000-0000000c0434', 'season rule test', 'offline', 'test');

-- For three players and four buildings, one of them unnamed: readings from 60,
-- 40, 35, 20 and 1 days ago. A fourth player was read once, 50 days ago.
insert into public.season_building_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, server_id, game_uid, building_type_id, point_id, x, y)
select gen_random_uuid(), 'world.get.new', 'test', 'test:434:' || u || ':' || coalesce(b, 0) || ':' || d,
       now() - make_interval(days => d), '00000000-0000-4000-8000-0000000c0434'::uuid, 580, 580,
       4340000000 + u, b, 1, 1, 1
from generate_series(1, 3) u, unnest(array[101, 102, 103, null]) b, unnest(array[60, 40, 35, 20, 1]) d
union all
select gen_random_uuid(), 'world.get.new', 'test', 'test:434:once:' || coalesce(b, 0),
       now() - interval '50 days', '00000000-0000-4000-8000-0000000c0434'::uuid, 580, 580,
       4340000009, b, 1, 1, 1
from unnest(array[101, null]) b;

create temp table expected as
select s.idempotency_key
  from public.season_building_snapshots s
 where s.captured_at < now() - interval '30 days'
   and exists (select 1 from public.season_building_snapshots n
                where n.game_uid = s.game_uid
                  and n.building_type_id is not distinct from s.building_type_id
                  and n.captured_at > s.captured_at
                  and n.captured_at < now() - interval '30 days');
create temp table before as select idempotency_key from public.season_building_snapshots;

select is((select count(*) from expected where idempotency_key like 'test:434:%'), 24::bigint,
  'the 60 and 40 day readings of twelve buildings are expired');
select is((select rows from public.retention_purge() where relation = 'season_building_snapshots'),
  (select count(*) from expected), 'the count is what the old rule counted');

select internal.retention_tick();
select is_empty(
  $$ select idempotency_key from public.season_building_snapshots
     intersect select idempotency_key from expected $$, 'the tick removes all of them');
select results_eq(
  $$ select idempotency_key from public.season_building_snapshots order by 1 $$,
  $$ select idempotency_key from before except select idempotency_key from expected order by 1 $$,
  'and nothing else');
select ok(
  (select pass_finished_at is not null and last_error is null
     from internal.retention_state where relation = 'season_building_snapshots'),
  'in a finished pass');

select * from finish();
rollback;
