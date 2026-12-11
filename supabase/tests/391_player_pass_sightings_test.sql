-- 0391: the monthly pass read from the pass frame and the pass vehicle.
--
-- Alpha's vehicle is seen, then an older sighting arrives late, then a
-- renewal. Bravo is seen by frame and by vehicle in one batch. Charlie has a
-- pass on record observed after the sighting that arrives for him. Member and
-- Officer are app accounts.
begin;
create extension if not exists pgtap with schema extensions;

select plan(14);

insert into public.players (player_id, server_id, game_uid, current_name) values
  ('00000000-0000-4000-8000-0000000fb101', 580, 9391000000000101, 'Alpha'),
  ('00000000-0000-4000-8000-0000000fb102', 580, 9391000000000102, 'Bravo'),
  ('00000000-0000-4000-8000-0000000fb103', 580, 9391000000000103, 'Charlie');

insert into public.player_month_cards (player_id, expires_at, observed_at)
values ('00000000-0000-4000-8000-0000000fb103', now() + interval '9 days', now());

create function pg_temp.sight(
  who uuid, uid bigint, kind text, ends timestamptz, seen timestamptz, tag text
) returns void language sql as $$
  insert into public.player_pass_sightings
    (snapshot_id, observation_id, source_command, parser_version, idempotency_key,
     captured_at, collector_id, collected_from_server_id, server_id, player_id,
     game_uid, evidence, expires_at)
  values (gen_random_uuid(), '00000000-0000-4000-8000-0000000fb0a1',
          'push.world.march.world.get.new', 'test', 'test:391:' || tag, seen,
          '00000000-0000-4000-8000-000000000c01', 580, 580, who, uid, kind, ends);
$$;

select has_table('public', 'player_pass_sightings', 'the sightings table exists');
select is((select relrowsecurity from pg_class where oid = 'public.player_pass_sightings'::regclass),
          true, 'row level security is on');

-- 1. A sighting becomes the current pass.
select pg_temp.sight('00000000-0000-4000-8000-0000000fb101', 9391000000000101, 'vehicle',
                     date_trunc('day', now()) + interval '20 days 2 hours', now() - interval '1 hour', 'a1');
select is((select expires_at from public.player_month_cards
            where player_id = '00000000-0000-4000-8000-0000000fb101'),
          date_trunc('day', now()) + interval '20 days 2 hours',
          'a vehicle sighting sets the pass end');

-- 2. An older sighting arriving late (a backfill) does not roll it back.
select pg_temp.sight('00000000-0000-4000-8000-0000000fb101', 9391000000000101, 'frame',
                     date_trunc('day', now()) - interval '10 days', now() - interval '40 days', 'a0');
select is((select expires_at from public.player_month_cards
            where player_id = '00000000-0000-4000-8000-0000000fb101'),
          date_trunc('day', now()) + interval '20 days 2 hours',
          'an older sighting does not overwrite a newer one');

-- 3. A renewal seen later moves it on.
select pg_temp.sight('00000000-0000-4000-8000-0000000fb101', 9391000000000101, 'frame',
                     date_trunc('day', now()) + interval '50 days 2 hours', now(), 'a2');
select is((select expires_at from public.player_month_cards
            where player_id = '00000000-0000-4000-8000-0000000fb101'),
          date_trunc('day', now()) + interval '50 days 2 hours',
          'a renewal seen later replaces it');
select is((select observed_at from public.player_month_cards
            where player_id = '00000000-0000-4000-8000-0000000fb101'),
          now(), 'and records when it was seen');

-- 4. Two in one batch: the newest wins.
insert into public.player_pass_sightings
  (snapshot_id, observation_id, source_command, parser_version, idempotency_key,
   captured_at, collector_id, collected_from_server_id, server_id, player_id,
   game_uid, evidence, expires_at)
values
  (gen_random_uuid(), '00000000-0000-4000-8000-0000000fb0a2', 'push.world.march.new', 'test',
   'test:391:b1', now() - interval '3 hours', '00000000-0000-4000-8000-000000000c01', 580, 580,
   '00000000-0000-4000-8000-0000000fb102', 9391000000000102, 'frame', now() + interval '5 days'),
  (gen_random_uuid(), '00000000-0000-4000-8000-0000000fb0a2', 'push.world.march.new', 'test',
   'test:391:b2', now() - interval '2 hours', '00000000-0000-4000-8000-000000000c01', 580, 580,
   '00000000-0000-4000-8000-0000000fb102', 9391000000000102, 'vehicle', now() + interval '35 days');
select is((select expires_at from public.player_month_cards
            where player_id = '00000000-0000-4000-8000-0000000fb102'),
          now() + interval '35 days', 'the newest sighting in a batch wins');

-- 5. A pass on record observed after the sighting stays.
select pg_temp.sight('00000000-0000-4000-8000-0000000fb103', 9391000000000103, 'frame',
                     now() + interval '1 day', now() - interval '1 day', 'c1');
select is((select expires_at from public.player_month_cards
            where player_id = '00000000-0000-4000-8000-0000000fb103'),
          now() + interval '9 days', 'a newer pass on record is kept');

-- 6. Only a frame or a vehicle is evidence.
select throws_ok(
  $$select pg_temp.sight('00000000-0000-4000-8000-0000000fb103', 9391000000000103, 'hat',
                         now() + interval '1 day', now(), 'c2')$$,
  '23514', null, 'evidence other than frame or vehicle is refused');

-- 7. Who may read it: officers, not members, not anon (the pass is finance).
insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000fb301', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'pass-member@test.invalid'),
  ('00000000-0000-4000-8000-0000000fb302', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'pass-officer@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-0000000fb301', 'member', 'pass member'),
  ('00000000-0000-4000-8000-0000000fb302', 'officer', 'pass officer');

select set_config('request.jwt.claims',
                  json_build_object('sub', '00000000-0000-4000-8000-0000000fb301')::text, true);
set local role authenticated;
select is((select count(*)::int from public.player_pass_sightings
            where game_uid between 9391000000000101 and 9391000000000103),
          0, 'a member reads no sightings');
select is((select count(*)::int from public.player_month_cards
            where player_id = '00000000-0000-4000-8000-0000000fb101'),
          0, 'nor the pass they set');
reset role;

select set_config('request.jwt.claims',
                  json_build_object('sub', '00000000-0000-4000-8000-0000000fb302')::text, true);
set local role authenticated;
select is((select count(*)::int from public.player_pass_sightings
            where game_uid between 9391000000000101 and 9391000000000103),
          6, 'an officer reads them all');
reset role;

set local role anon;
select throws_ok(
  $$select count(*) from public.player_pass_sightings$$,
  '42501', null, 'anon has no grant at all');
reset role;

select is((select count(*)::int from public.player_pass_sightings
            where game_uid between 9391000000000101 and 9391000000000103),
          6, 'the refused row was not written');

select * from finish();
rollback;
