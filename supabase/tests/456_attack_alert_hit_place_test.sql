-- 0456: the attack alert's "Base:" is where the base was hit. The map's last
-- sighting stands while the newest hit landed around it (within three tiles);
-- past that the base has moved, and the tile the hit landed on is given.
begin;
create extension if not exists pgtap with schema extensions;

select plan(13);

-- ---------------------------------------------------------------- set-up
update public.alliances set is_own = false where is_own;
delete from public.app_settings where key in ('own_alliance', 'discord_notifications');
insert into public.alliances
  (alliance_id, server_id, external_id, current_name, current_code, is_own, member_count)
values
  ('00000000-0000-4000-8000-000000456a01', 580, 'ext-hit-ours', 'HitOurs', 'HIT', true, 6);
insert into public.app_settings (key, value) values
  ('own_alliance', '{"alliance_id": "00000000-0000-4000-8000-000000456a01"}'),
  ('discord_notifications', '{"member_attacked": {"enabled": true, "channel": "t456"}}');
select public.resolve_own_alliance();
insert into public.notification_channels (channel, webhook_url, enabled, alliance_id)
values ('t456', 'https://discord.invalid/456', true, '00000000-0000-4000-8000-000000456a01');
insert into public.collectors (collector_id, name)
values ('00000000-0000-4000-8000-000000456c01', 'hit place probe');

create function pg_temp.t0() returns timestamptz language sql immutable as $$
  select '2026-12-05T02:30:00Z'::timestamptz
$$;

-- Every member's base was last seen at #580 X:107 Y:982, city id 94560000000009NN.
create temp table who (n int, name text);
insert into who values
  (1, 'Still'), (2, 'Moved'), (3, 'Abroad'), (4, 'Peeked'), (5, 'Blank'), (6, 'Edge'),
  (7, 'North'), (8, 'Rallied'), (9, 'Untold');
insert into public.players (player_id, server_id, game_uid, current_name)
select ('00000000-0000-4000-8000-000000456b0' || n)::uuid, 580, 9456000000000000 + n, name from who;
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, member_rank, hq_level, power, presence_redacted)
select '00000000-0000-4000-8000-000000456c02', 'al.rank', 'test', 'test:456:roster:' || n,
       '2026-12-04T10:00:00Z', '00000000-0000-4000-8000-000000456c01', 580,
       '00000000-0000-4000-8000-000000456a01', 580,
       ('00000000-0000-4000-8000-000000456b0' || n)::uuid, 9456000000000000 + n, name, 1, 30, 10, false
  from who;
insert into public.world_city_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, server_id, game_uid,
   point_id, x, y, name, hq_level, raw)
select gen_random_uuid(), 'world.get.new', 't', 'hit456:' || n, pg_temp.t0() - interval '1 hour',
       '00000000-0000-4000-8000-000000456c01', 580, 580, 9456000000000000 + n,
       982108, 107, 982, 'base', 30, jsonb_build_object('100', jsonb_build_array(9456000000000900 + n))
  from who;

-- A march at member p_n's city, landing on tile p_x, p_y (a map id is y*1000 + x + 1).
create function pg_temp.march(
  p_id int, p_n int, p_kind text, p_ago interval, p_server int, p_x int, p_y int)
returns void language sql as $$
  insert into public.world_attack_marches
    (snapshot_id, observation_id, source_command, parser_version, idempotency_key,
     captured_at, collector_id, collected_from_server_id, server_id, kind, march_uuid,
     march_type, march_target, march_status, owner_game_uid, owner_name,
     owner_alliance_code, owner_server_id, target_uuid, target_pos)
  values (('00000000-0000-4000-8000-000000456' || lpad(p_id::text, 3, '0'))::uuid,
          gen_random_uuid(), 'push.world.march.new', 't', 'hit456:march:' || p_id,
          pg_temp.t0() - p_ago, '00000000-0000-4000-8000-000000456c01', 580, p_server, p_kind,
          p_id::text, case p_kind when 'attack' then 0 when 'rally' then 1 else 4 end,
          case p_kind when 'attack' then 11 when 'rally' then 12 else 17 end, 1,
          9200000001000585, 'Raider', 'ENM', 585, 9456000000000900 + p_n, p_y * 1000 + p_x + 1);
$$;

-- Still: hit on the ring around the base. Edge: three tiles off, the furthest seen.
select pg_temp.march(1, 1, 'attack', '1 minute', 580, 109, 980);
select pg_temp.march(2, 6, 'attack', '1 minute', 580, 104, 985);
-- Moved: hit at the old place, then at a new one.
select pg_temp.march(3, 2, 'attack', '3 minutes', 580, 105, 980);
select pg_temp.march(4, 2, 'attack', '1 minute', 580, 491, 907);
-- Abroad: the same tile numbers on another server are another place.
select pg_temp.march(5, 3, 'attack', '1 minute', 579, 107, 982);
-- Peeked: a scout later than the hit does not say where it was hit.
select pg_temp.march(6, 4, 'attack', '2 minutes', 580, 491, 907);
select pg_temp.march(7, 4, 'scout', '1 minute', 580, 300, 300);
-- Blank: a march that names no tile.
select pg_temp.march(8, 5, 'attack', '1 minute', 580, null, null);
-- North: four tiles off along y alone.
select pg_temp.march(10, 7, 'attack', '1 minute', 580, 107, 986);
-- Rallied: a rally counts as a hit. Untold: the newest hit names no tile.
select pg_temp.march(11, 8, 'rally', '1 minute', 580, 491, 907);
select pg_temp.march(12, 9, 'attack', '2 minutes', 580, 491, 907);
select pg_temp.march(13, 9, 'attack', '1 minute', 580, null, null);

select is(internal.detect_member_attacks(pg_temp.t0()), 9, 'all nine members are told about');

create function pg_temp.place(p_n int) returns text language sql as $$
  select vars ->> 'coords' from public.notification_outbox
   where event = 'member_attacked'
     and player_id = ('00000000-0000-4000-8000-000000456b0' || p_n)::uuid
$$;

select is(pg_temp.place(1), '#580 X:107 Y:982', 'hit around the base: the sighting is exact and stands');
select is(pg_temp.place(6), '#580 X:107 Y:982', 'three tiles off is still around it');
select is(pg_temp.place(2), '#580 X:491 Y:907', 'the base has moved: where the newest hit landed');
select ok((select body like '%attacked 2 times%' || chr(10) || 'Base: #580 X:491 Y:907'
             from public.notification_outbox
            where event = 'member_attacked'
              and player_id = '00000000-0000-4000-8000-000000456b02'),
  'the message body says the same place, and still counts both hits');
select is(pg_temp.place(3), '#579 X:107 Y:982', 'hit on another server: that server');
select is(pg_temp.place(4), '#580 X:491 Y:907', 'a later scout does not move it');
select is(pg_temp.place(5), '#580 X:107 Y:982', 'no tile named: the last sighting');

select is(pg_temp.place(7), '#580 X:107 Y:986', 'four tiles off along y is a move');
select is(pg_temp.place(8), '#580 X:491 Y:907', 'a rally on a moved base says where too');
select is(pg_temp.place(9), '#580 X:491 Y:907', 'the newest hit that names a tile is used');

-- One tile past the ring is a move.
select pg_temp.march(9, 1, 'attack', '-19 minutes', 580, 111, 982);
select is(internal.detect_member_attacks(pg_temp.t0() + interval '20 minutes'), 1, 'Still is hit again');
select is((select vars ->> 'coords' from public.notification_outbox
            where event = 'member_attacked'
              and player_id = '00000000-0000-4000-8000-000000456b01'
            order by anchor_at desc limit 1),
  '#580 X:111 Y:982', 'four tiles off is a move');

select * from finish();
rollback;
