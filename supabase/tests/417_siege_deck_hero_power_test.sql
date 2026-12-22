-- 0417: siege_member_lineups carries each arena deck hero's power.
--
-- Bravo has a defence deck of five; one hero's entry carried no power. Alpha
-- marched in a rally and has no deck. Outsider has a deck and is not on the
-- roster.
begin;
create extension if not exists pgtap with schema extensions;

select plan(10);

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count)
values ('00000000-0000-4000-8000-0000017f8501', 580, 'ext-deckpower', 'DeckPowerTest', true, 2);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_id": "00000000-0000-4000-8000-0000017f8501"}');
select public.resolve_own_alliance();

insert into public.players (player_id, server_id, game_uid, current_name, power, hq_level) values
  ('00000000-0000-4000-8000-0000017f8101', 580, 9417000000000101, 'Alpha', 90, 30),
  ('00000000-0000-4000-8000-0000017f8102', 580, 9417000000000102, 'Bravo', 80, 29),
  ('00000000-0000-4000-8000-0000017f8103', 580, 9417000000000103, 'Outsider', 70, 28);

-- One captured_at for the whole roster batch (CLAUDE.md).
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, member_rank, hq_level, power, presence_redacted, online_state)
select '00000000-0000-4000-8000-0000017f80b1', 'al.rank', 'test',
       'test:417:roster:' || v.game_uid, now() - interval '1 day',
       '00000000-0000-4000-8000-000000000c01', 580,
       '00000000-0000-4000-8000-0000017f8501', 580, v.player_id,
       v.game_uid, v.name, 3, 30, 1, false, 'online'
  from (values
      ('00000000-0000-4000-8000-0000017f8101'::uuid, 9417000000000101::bigint, 'Alpha'),
      ('00000000-0000-4000-8000-0000017f8102'::uuid, 9417000000000102::bigint, 'Bravo')
    ) as v(player_id, game_uid, name);

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-0000017f8301', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'deck-member@test.invalid'),
  ('00000000-0000-4000-8000-0000017f8302', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'deck-nobody@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-0000017f8301', 'member', 'deck member');

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
$$;

insert into public.arena_snapshots
  (snapshot_id, observation_id, source_command, parser_version, idempotency_key,
   captured_at, collector_id, collected_from_server_id, server_id, week_start)
values
  ('00000000-0000-4000-8000-0000017f8601', '00000000-0000-4000-8000-0000017f80d1',
   'user.get.arena.info', 'test', 'test:417:a1', now() - interval '2 days',
   '00000000-0000-4000-8000-000000000c01', 580, 580, now() - interval '3 days');

insert into public.arena_entries
  (snapshot_id, observation_id, source_command, parser_version, idempotency_key,
   captured_at, collector_id, collected_from_server_id, arena_snapshot_id,
   server_id, player_id, game_uid, name, rank, defense_power)
select v.id, '00000000-0000-4000-8000-0000017f80d1', 'user.get.arena.info', 'test',
       'test:417:e' || v.n, now() - interval '2 days',
       '00000000-0000-4000-8000-000000000c01', 580,
       '00000000-0000-4000-8000-0000017f8601',
       580, v.player_id, v.game_uid, v.name, v.n * 10, 1800000000
  from (values
      (1, '00000000-0000-4000-8000-0000017f8701'::uuid,
       '00000000-0000-4000-8000-0000017f8102'::uuid, 9417000000000102::bigint, 'Bravo'),
      (2, '00000000-0000-4000-8000-0000017f8702'::uuid,
       '00000000-0000-4000-8000-0000017f8103'::uuid, 9417000000000103::bigint, 'Outsider')
    ) as v(n, id, player_id, game_uid, name);

insert into public.arena_entry_heroes
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, arena_entry_id, server_id, player_id,
   game_uid, slot, hero_id, star, hero_power)
select '00000000-0000-4000-8000-0000017f80d1', 'user.get.arena.info', 'test',
       'test:417:h' || v.slot, now() - interval '2 days',
       '00000000-0000-4000-8000-000000000c01', 580,
       '00000000-0000-4000-8000-0000017f8701', 580,
       '00000000-0000-4000-8000-0000017f8102', 9417000000000102, v.slot, v.hero, 5, v.power
  from (values
      (1, 501, 6103600::bigint), (2, 502, 5935400), (3, 503, 5600800),
      (4, 504, 5485950), (5, 505, null)
    ) as v(slot, hero, power);

insert into public.alliance_march_snapshots
  (snapshot_id, observation_id, source_command, parser_version, idempotency_key,
   captured_at, collector_id, collected_from_server_id, server_id, player_id,
   game_uid, player_name, rally_uuid, march_uuid, is_leader, march_target,
   march_status, from_pos, to_pos, started_at, arrives_at, units, troop_factor, heroes)
values
  ('00000000-0000-4000-8000-0000017f8401', '00000000-0000-4000-8000-0000017f80c1',
   'push.alliance.march.refresh', 'test', 'test:417:m1', now() - interval '3 days',
   '00000000-0000-4000-8000-000000000c01', 580, 580, '00000000-0000-4000-8000-0000017f8101',
   9417000000000101, 'Alpha', 'r1', 'm1', false, 6, 1, 441425, 438400,
   now() - interval '3 days', now() - interval '3 days' + interval '21 seconds', 1000, 100.0,
   (select jsonb_agg(jsonb_build_object('hero_id', id, 'star', 5, 'level', 100,
                                        'power', 1000 * id))
      from generate_series(1, 5) id));

-- ------------------------------------------------------------- who may read

set local role anon;
select throws_ok($$select count(*) from public.siege_member_lineups()$$, '42501', null,
  'create or replace kept the grants: anon cannot call the member read');
reset role;

select pg_temp.act_as('00000000-0000-4000-8000-0000017f8302');
set local role authenticated;
select is(
  (select count(*) from public.siege_member_lineups() r,
          jsonb_array_elements(r.garrison -> 'heroes') h
    where h ->> 'power' is not null),
  0::bigint, 'an account that is no member reads no hero power');
reset role;

-- ------------------------------------------------------------- the read

select pg_temp.act_as('00000000-0000-4000-8000-0000017f8301');
set local role authenticated;

create temp table r on commit drop as select * from public.siege_member_lineups();

select is((select count(*) from r), 2::bigint,
  'one row per current member: the outsider''s deck does not bring them in');
select is((select jsonb_array_length(garrison -> 'heroes') from r
            where game_uid = 9417000000000102),
  5, 'the deck has its five heroes');
select is(
  (select array_agg((h ->> 'power')::bigint order by (h ->> 'hero_id')::int)
     from r, jsonb_array_elements(r.garrison -> 'heroes') h
    where r.game_uid = 9417000000000102 and h ->> 'power' is not null),
  array[6103600, 5935400, 5600800, 5485950]::bigint[],
  'each with its own power');
select is(
  (select count(*) from r, jsonb_array_elements(r.garrison -> 'heroes') h
    where r.game_uid = 9417000000000102
      and (h ->> 'hero_id')::int = 505 and h ? 'power' and h ->> 'power' is null),
  1::bigint, 'a hero whose entry carried no power is there, with none');
select is(
  (select count(*) from r, jsonb_array_elements(r.garrison -> 'heroes') h
    where r.game_uid = 9417000000000102 and (h ->> 'star')::int = 5),
  5::bigint, 'the stars are still there');
select is((select (garrison ->> 'power')::bigint from r where game_uid = 9417000000000102),
  1800000000::bigint, 'and so is the deck''s own power');
select is(
  (select array_agg((h ->> 'power')::int order by (h ->> 'hero_id')::int)
     from r, jsonb_array_elements(r.lineups -> 0 -> 'heroes') h
    where r.game_uid = 9417000000000101),
  array[1000, 2000, 3000, 4000, 5000], 'rally lineups carry hero powers, as since 0386');
select is((select garrison from r where game_uid = 9417000000000101), null,
  'a member with no arena deck still has no garrison');
reset role;

select * from finish();
rollback;
