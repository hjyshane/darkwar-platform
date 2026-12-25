-- 0428: a base's skin travels from the sighting to the map and the Kill day radar, at the
-- end of each base's array; the names table is the map's audience and nobody's to write.
begin;
create extension if not exists pgtap with schema extensions;
select plan(24);

insert into auth.users (id, instance_id, aud, role, email)
select ('00000000-0000-4000-8000-000000428d0' || n)::uuid,
       '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       'skin428-' || n || '@test.invalid'
from generate_series(1, 3) n;
insert into public.app_users (user_id, role, display_name)
select ('00000000-0000-4000-8000-000000428d0' || n)::uuid,
       (case n when 1 then 'member' when 2 then 'community' else 'viewer' end)::public.app_role,
       'S' || n
from generate_series(1, 3) n;
insert into public.collectors (collector_id, name)
values ('00000000-0000-4000-8000-000000428c01', 'skin-428');

delete from public.duel_matchups;
insert into public.duel_matchups
  (snapshot_id, observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, server_id, alliance_external_id, alliance_code,
   opponent_server_id, opponent_external_id, opponent_code, fight_starts_at, fight_ends_at)
values (gen_random_uuid(), gen_random_uuid(), 'hero.event.info.get', 't', 'skin428:duel',
        now() - interval '2 days', '00000000-0000-4000-8000-000000428c01', 580, 580, 'us', 'US',
        566, 'them', 'THM', now() - interval '2 hours', now() + interval '22 hours');

create function pg_temp.act_as(n int) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '00000000-0000-4000-8000-000000428d0' || n)::text, true);
$$;
create function pg_temp.uid(n int) returns bigint language sql immutable as $$
  select 9428000000000000 + n * 1000 + 566 $$;
create function pg_temp.city(n int, p_at interval, p_skin int, p_end timestamptz default null)
returns void language sql as $$
  insert into public.world_city_snapshots
    (observation_id, source_command, parser_version, idempotency_key, captured_at,
     collector_id, collected_from_server_id, server_id, map_server_id, game_uid,
     point_id, x, y, name, hq_level, in_alliance, alliance_code, skin_id, skin_end_at)
  values (gen_random_uuid(), 'world.get.new', 't', 'skin428:' || gen_random_uuid(), now() + p_at,
          '00000000-0000-4000-8000-000000428c01', 580, 566, 566, pg_temp.uid(n),
          9001, n * 50, 7, 'Base' || n, 25, true, 'THM', p_skin, p_end);
$$;
create function pg_temp.on_map(n int) returns jsonb language sql as $$
  select b from jsonb_array_elements(public.map_atlas(566) -> 'bases') b
   where (b ->> 0)::bigint = pg_temp.uid(n)
$$;
create function pg_temp.on_radar(n int) returns jsonb language sql as $$
  select b from jsonb_array_elements(public.kill_day_radar(566)) b
   where (b ->> 0)::bigint = pg_temp.uid(n)
$$;

-- 1 wears one for good, 2 on loan, 3 none, 4 took its skin off, 5 put one on in a batch
-- that arrived before an older one.
select pg_temp.city(1, interval '-10 min', 10016);
select pg_temp.city(2, interval '-10 min', 10029, '2027-06-01T00:00:00Z');
select pg_temp.city(3, interval '-10 min', null);
select pg_temp.city(4, interval '-60 min', 10020);
select pg_temp.city(4, interval '-10 min', null);
select pg_temp.city(5, interval '-10 min', 10025);
select pg_temp.city(5, interval '-60 min', null);

-- ------------------------------------------------------------ the newest row

select is(
  (select array_agg(n.skin_id order by n.game_uid) from public.world_city_newest n
    where n.game_uid between pg_temp.uid(1) and pg_temp.uid(5)),
  array[10016, 10029, null, null, 10025],
  'each base keeps the skin of its newest sighting, taken off included');

update public.world_city_newest set captured_at = captured_at - interval '1 day', skin_id = null
 where game_uid = pg_temp.uid(1);
select ok(internal.world_city_newest_rebuild() > 0, 'the rebuild moves a stale row forward');
select is((select skin_id from public.world_city_newest where game_uid = pg_temp.uid(1)), 10016,
  'and puts its skin back');

-- ------------------------------------------------------- the map and the radar

select pg_temp.act_as(1);
set local role authenticated;
select is(jsonb_array_length(pg_temp.on_map(1)), 11, 'the map: two more elements, at the end');
select is(pg_temp.on_map(1) ->> 7, 'Base1', 'the ones before them did not move');
select is(pg_temp.on_map(1) -> 9, '10016'::jsonb, 'a skin for good');
select is(pg_temp.on_map(1) -> 10, 'null'::jsonb, 'has no end');
select is((pg_temp.on_map(2) ->> 10)::bigint,
  extract(epoch from timestamptz '2027-06-01T00:00:00Z')::bigint, 'one on loan says when');
select is(jsonb_array_length(pg_temp.on_map(3)), 11, 'a base without one is on the map');
select is(pg_temp.on_map(3) -> 9, 'null'::jsonb, 'and wears none');

select is(jsonb_array_length(pg_temp.on_radar(1)), 20, 'the radar: two more elements, at the end');
select is(pg_temp.on_radar(1) -> 17, 'true'::jsonb, 'the ones before them did not move');
select is(pg_temp.on_radar(1) -> 18, '10016'::jsonb, 'the same skin');
select is((pg_temp.on_radar(2) ->> 19)::bigint,
  extract(epoch from timestamptz '2027-06-01T00:00:00Z')::bigint, 'and the same end');
select is(jsonb_array_length(pg_temp.on_radar(3)), 20, 'a base without one is on the radar');
select is(pg_temp.on_radar(3) -> 18, 'null'::jsonb, 'and wears none');
reset role;

-- ------------------------------------------------------------------ the names

set local role service_role;
select lives_ok($$ insert into public.game_base_skins (skin_id, name, name_ko)
                   values (942800, 'Test Skin', '시험') $$, 'the collector''s key writes a name');
reset role;
select lives_ok($$ insert into public.game_icons (icon_key, image, width, height)
                   values ('base_skin_942800', 'AAAA', 1, 1);
                   insert into public.game_icon_refs (kind, ref_id, icon_key)
                   values ('skin', '942800', 'base_skin_942800') $$, 'and a picture of kind skin');

set local role authenticated;
select pg_temp.act_as(1);
select is((select name from public.game_base_skins where skin_id = 942800), 'Test Skin',
  'a member reads it');
select throws_ok($$ insert into public.game_base_skins (skin_id) values (942801) $$, '42501', null,
  'and cannot write one');
select pg_temp.act_as(2);
select is((select name from public.game_base_skins where skin_id = 942800), 'Test Skin',
  'community reads it, as it reads the map');
select pg_temp.act_as(3);
select is_empty('select 1 from public.game_base_skins', 'a viewer reads none');
select throws_ok('truncate public.game_base_skins', '42501', null, 'nor empties it');
reset role;
set local role anon;
select throws_ok('select * from public.game_base_skins', '42501', null, 'signed out: refused');
reset role;

select * from finish();
rollback;
