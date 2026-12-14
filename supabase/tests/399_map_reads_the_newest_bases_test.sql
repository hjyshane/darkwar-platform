-- 0399: map_atlas reads world_city_newest, one row per (map, base), kept by a
-- trigger as sightings arrive - and the answer is the one 0318/0334 computed
-- from every sighting.
begin;
create extension if not exists pgtap with schema extensions;

select plan(26);

select has_table('public', 'world_city_newest', 'the newest sighting of each base has a table');
select has_trigger('public', 'world_city_snapshots', 'world_city_newest_insert',
  'a sighting updates it as it arrives');
select ok((select relrowsecurity from pg_class where oid = 'public.world_city_newest'::regclass),
  'row level security is on');
select ok(not has_function_privilege('authenticated', 'internal.world_city_newest_rebuild()', 'execute'),
  'nobody in the API can run the rebuild');
select ok(not has_function_privilege('authenticated', 'internal.world_city_newest_on_insert()', 'execute'),
  'nor the trigger function');
select ok(position('world_city_snapshots' in
                   (select prosrc from pg_proc where oid = 'public.map_atlas(int)'::regprocedure)) = 0,
  'map_atlas reads the one-row-per-base table, never the sightings');

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000399f1', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'newest-member@test.invalid'),
  ('00000000-0000-4000-8000-0000000399f2', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'newest-nobody@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-0000000399f1', 'member', 'newest member');
insert into public.collectors (collector_id, name)
values ('00000000-0000-4000-8000-0000000399c1', 'newest-test');

-- The uid's last six digits are the server it was made on (its server_id).
-- p_map null: a row from before 0318, read as that server.
create function pg_temp.city(p_uid bigint, p_map int, p_at timestamptz, p_name text, p_key text)
returns void language sql as $$
  insert into public.world_city_snapshots
    (observation_id, source_command, parser_version, idempotency_key, captured_at,
     collector_id, collected_from_server_id, server_id, map_server_id, game_uid,
     point_id, x, y, name, hq_level)
  values (gen_random_uuid(), 'world.get.new', 't', 'wcn:' || p_key, p_at,
          '00000000-0000-4000-8000-0000000399c1', 580, (p_uid % 1000000)::int, p_map, p_uid,
          9001, 9, 1, p_name, 25);
$$;

-- Emigrant: made on 578, seen there, then living on 580.
select pg_temp.city(9739901000000578, 578, '2027-06-07T12:00Z', 'Emigrant', 'a1');
select pg_temp.city(9739901000000578, 580, '2027-06-10T11:00Z', 'Emigrant', 'a2');
-- Resident: twice on 578, then an OLDER sighting arrives late.
select pg_temp.city(9739902000000578, 578, '2027-06-10T10:00Z', 'Resident', 'b1');
select pg_temp.city(9739902000000578, 578, '2027-06-10T11:00Z', 'Resident', 'b2');
select pg_temp.city(9739902000000578, 578, '2027-06-10T07:00Z', 'Resident', 'b3');
-- OldRow: only a sighting from before 0318.
select pg_temp.city(9739903000000578, null, '2026-11-14T15:00Z', 'OldRow', 'c1');
-- Arrival: made on 580, an old 580 row, then seen on 578's map.
select pg_temp.city(9739904000000580, null, '2027-06-07T12:00Z', 'Arrival', 'd1');
select pg_temp.city(9739904000000580, 578, '2027-06-10T10:00Z', 'Arrival', 'd2');

-- Batch: one statement carrying the same base twice.
select lives_ok($$
  insert into public.world_city_snapshots
    (observation_id, source_command, parser_version, idempotency_key, captured_at,
     collector_id, collected_from_server_id, server_id, map_server_id, game_uid,
     point_id, x, y, name, hq_level)
  values
    (gen_random_uuid(), 'world.get.new', 't', 'wcn:e1', '2027-06-10T11:30Z',
     '00000000-0000-4000-8000-0000000399c1', 580, 578, 578, 9739905000000578, 9002, 9, 2, 'Batch', 25),
    (gen_random_uuid(), 'world.get.new', 't', 'wcn:e2', '2027-06-10T11:50Z',
     '00000000-0000-4000-8000-0000000399c1', 580, 578, 578, 9739905000000578, 9003, 9, 3, 'Batch', 26)
$$, 'a batch that sees one base twice is one row, not an error');

create temp table fixture_uids (game_uid bigint primary key);
insert into fixture_uids values
  (9739901000000578), (9739902000000578), (9739903000000578), (9739904000000580), (9739905000000578);
grant select on fixture_uids to authenticated, anon;

-- ---------------------------------------------------------------------------
-- What the trigger kept.

select is((select count(*)::int from public.world_city_newest n
            join fixture_uids f using (game_uid)), 7,
  'one row per map each base was seen on: Emigrant and Arrival two, the rest one');
select is((select captured_at from public.world_city_newest
            where map_server_id = 578 and game_uid = 9739902000000578),
  '2027-06-10T11:00Z'::timestamptz,
  'a sighting that arrives late does not replace a newer one');
select is((select array[captured_at::text, y::text, hq_level::text] from public.world_city_newest
            where map_server_id = 578 and game_uid = 9739905000000578),
  array['2027-06-10 11:50:00+00', '3', '26'],
  'within one batch the newer sighting wins, every column of it');
select is((select array[map_server_id::text, map_named::text] from public.world_city_newest
            where game_uid = 9739903000000578),
  array['578', 'false'],
  'a row from before 0318 is filed under its home server, marked as not naming its map');

-- ---------------------------------------------------------------------------
-- The same answer as every sighting gives (0318's rule, 0334's text).

create function pg_temp.from_sightings(p int) returns text[] language sql as $$
  select coalesce(array_agg(l.game_uid || '@' || extract(epoch from l.captured_at)::bigint
                            order by l.game_uid), '{}')
    from (select distinct on (w.game_uid) w.game_uid, w.captured_at
            from public.world_city_snapshots w
            join fixture_uids f using (game_uid)
           where coalesce(w.map_server_id, w.server_id) = p
           order by w.game_uid, w.captured_at desc) l
   where not exists (select 1 from public.world_city_snapshots o
                      where o.game_uid = l.game_uid
                        and o.captured_at > l.captured_at
                        and coalesce(o.map_server_id, o.server_id) <> p);
$$;
create function pg_temp.atlas(p int) returns text[] language sql as $$
  select coalesce(array_agg((e ->> 0) || '@' || (e ->> 6) order by (e ->> 0)::bigint), '{}')
    from jsonb_array_elements(public.map_atlas(p) -> 'bases') e
   where (e ->> 0)::bigint in (select game_uid from fixture_uids);
$$;

select is(pg_temp.atlas(578), pg_temp.from_sightings(578), '578: the same bases at the same sightings');
select is(pg_temp.atlas(580), pg_temp.from_sightings(580), '580: the same');
select is(cardinality(pg_temp.atlas(578)), 4,
  'and 578 is not empty: Resident, OldRow, Arrival and Batch');

-- Retention removes Emigrant's old 578 sighting (a newer one exists). The row
-- here stays; the 580 sighting still hides it.
delete from public.world_city_snapshots where idempotency_key = 'wcn:a1';
select is(pg_temp.atlas(578), pg_temp.from_sightings(578),
  'after retention deletes a sighting the answer is still the same');
select is((select count(*)::int from public.world_city_newest
            where map_server_id = 578 and game_uid = 9739901000000578), 1,
  'the row it left here is still there - and still hidden');

-- ---------------------------------------------------------------------------
-- The rebuild gives back what the trigger kept.

create temp table kept as
  select n.* from public.world_city_newest n join fixture_uids f using (game_uid);
-- The one row retention orphaned is the trigger's alone; the rebuild cannot know it.
delete from kept where map_server_id = 578 and game_uid = 9739901000000578;
delete from public.world_city_newest where game_uid in (select game_uid from fixture_uids);
select ok(internal.world_city_newest_rebuild() >= 6, 'the rebuild writes the missing rows');
select set_eq(
  $$ select n.* from public.world_city_newest n join fixture_uids f using (game_uid) $$,
  $$ select * from kept $$,
  'the rebuild gives back exactly what the trigger kept');
select is(internal.world_city_newest_rebuild(), 0::bigint,
  'run again over a table that is up to date, it writes nothing');
select is(pg_temp.atlas(578), pg_temp.from_sightings(578), 'and the map still agrees');

-- ---------------------------------------------------------------------------
-- Who reads it.

set local role anon;
select throws_ok($$ select game_uid from public.world_city_newest $$,
  '42501', null, 'anon cannot read the bases');
reset role;

select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-4000-8000-0000000399f2', 'role', 'authenticated')::text, true);
set local role authenticated;
select is_empty($$ select n.game_uid from public.world_city_newest n
                    join fixture_uids f using (game_uid) $$,
  'a signed-in account with no role reads no bases');
select is(pg_temp.atlas(578), '{}'::text[], 'and its map is empty');
reset role;

select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-4000-8000-0000000399f1', 'role', 'authenticated')::text, true);
set local role authenticated;
select is((select count(*)::int from public.world_city_newest n join fixture_uids f using (game_uid)), 6,
  'a member reads them');
select is(
  (select array_agg(e ->> 7 order by e ->> 7)
     from jsonb_array_elements(public.map_atlas(578) -> 'bases') e
    where (e ->> 0)::bigint in (select game_uid from fixture_uids)),
  array['Arrival', 'Batch', 'OldRow', 'Resident'],
  'and the member''s 578 map has the four who live there, not the one who left');
select throws_ok($$ insert into public.world_city_newest
                      (map_server_id, game_uid, map_named, captured_at, x, y)
                    values (578, 1, true, now(), 0, 0) $$,
  '42501', null, 'a member cannot write a base');

select * from finish();
rollback;
