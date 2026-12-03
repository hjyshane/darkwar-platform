-- 0360: auto-claim per player. With the alliance switch off, a new code is
-- queued only for players ticked "Auto" who have a key (and are not left out);
-- ticking queues what is live now; the alliance switch still means everyone.
begin;
create extension if not exists pgtap with schema extensions;

select plan(14);

-- ------------------------------------------------------------------- fixtures
update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count)
values ('00000000-0000-4000-8000-000000360a01', 580, 'ext-auto', 'AutoTest', true, 4);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_id": "00000000-0000-4000-8000-000000360a01"}');
select public.resolve_own_alliance();

-- Ticked with a key, keyed but not ticked, ticked without a key, ticked but left out.
insert into public.players (player_id, server_id, game_uid, current_name, power, hq_level) values
  ('00000000-0000-4000-8000-000000360b01', 580, 9360000000000001, 'Ticked', 90, 30),
  ('00000000-0000-4000-8000-000000360b02', 580, 9360000000000002, 'NotTicked', 80, 29),
  ('00000000-0000-4000-8000-000000360b03', 580, 9360000000000003, 'NoKey', 70, 28),
  ('00000000-0000-4000-8000-000000360b04', 580, 9360000000000004, 'LeftOut', 60, 27);

-- ONE captured_at for the whole roster batch (CLAUDE.md).
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, member_rank, hq_level, power, presence_redacted, online_state)
select '00000000-0000-4000-8000-000000360c01', 'al.rank', 'test',
       'test:360:roster:' || v.game_uid, now() - interval '1 day',
       '00000000-0000-4000-8000-000000000c01', 580,
       '00000000-0000-4000-8000-000000360a01', 580, v.player_id,
       v.game_uid, v.name, 3, 30, 1, false, 'online'
from (values
    ('00000000-0000-4000-8000-000000360b01'::uuid, 9360000000000001::bigint, 'Ticked'),
    ('00000000-0000-4000-8000-000000360b02'::uuid, 9360000000000002::bigint, 'NotTicked'),
    ('00000000-0000-4000-8000-000000360b03'::uuid, 9360000000000003::bigint, 'NoKey'),
    ('00000000-0000-4000-8000-000000360b04'::uuid, 9360000000000004::bigint, 'LeftOut')
  ) as v(player_id, game_uid, name);

insert into public.gift_player_keys (alliance_id, game_uid, player_uuid) values
  ('00000000-0000-4000-8000-000000360a01', 9360000000000001, '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a5b'),
  ('00000000-0000-4000-8000-000000360a01', 9360000000000002, '11111111-2222-4333-8444-555555555555'),
  ('00000000-0000-4000-8000-000000360a01', 9360000000000004, 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
insert into public.gift_claim_exclusions (alliance_id, game_uid)
values ('00000000-0000-4000-8000-000000360a01', 9360000000000004);

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-000000360d01', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'auto-member@test.invalid'),
  ('00000000-0000-4000-8000-000000360d02', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'auto-officer@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-000000360d01', 'member', 'auto member'),
  ('00000000-0000-4000-8000-000000360d02', 'officer', 'auto officer');

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
$$;
create function pg_temp.claims_for(uid bigint) returns int language sql as $$
  select count(*)::int from public.gift_code_claims
   where alliance_id = '00000000-0000-4000-8000-000000360a01' and game_uid = uid;
$$;
create function pg_temp.claimed_for_code(c text) returns bigint[] language sql as $$
  select coalesce(array_agg(cl.game_uid order by cl.game_uid), '{}')
    from public.gift_code_claims cl join public.gift_codes g using (code_id)
   where g.code = c and cl.alliance_id = '00000000-0000-4000-8000-000000360a01';
$$;

-- Two live codes and a dead one; the alliance switch is off (no row).
insert into public.gift_codes (code, status) values
  ('AUTOLIVE1', 'unverified'), ('AUTOLIVE2', 'working'), ('AUTODEAD3', 'expired');

-- ---------------------------------------------------------------- who may tick
select ok(
  not has_function_privilege('anon', 'public.set_gift_auto_claim_player(bigint, boolean)', 'execute'),
  'anon cannot tick anyone');

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000360d01');
select throws_ok($$ select public.set_gift_auto_claim_player(9360000000000001, true) $$,
  '42501', null, 'a member cannot tick anyone');

-- ------------------------------------------------ ticking claims what is live
select pg_temp.act_as('00000000-0000-4000-8000-000000360d02');
select is(public.set_gift_auto_claim_player(9360000000000001, true), 2,
  'ticking a player with a key queues the two live codes for them');
select is(public.set_gift_auto_claim_player(9360000000000003, true), 0,
  'ticking a player without a key queues nothing yet');
select is(public.set_gift_auto_claim_player(9360000000000004, true), 0,
  'nor does ticking a player who is left out');
select is(
  (select array_agg(game_uid order by game_uid) from public.gift_member_status() where auto_claim),
  array[9360000000000001, 9360000000000003, 9360000000000004]::bigint[],
  'the member list says who is ticked');
reset role;

-- ------------------------------------------------------- a new code arrives
insert into public.gift_codes (code) values ('AUTONEW4');
select is(pg_temp.claimed_for_code('AUTONEW4'), array[9360000000000001]::bigint[],
  'a new code goes to the ticked player with a key, and only them');
select is(pg_temp.claims_for(9360000000000002), 0,
  'a keyed player who is not ticked gets nothing with the alliance switch off');

-- ------------------------------------- a key saved for a ticked player catches up
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000360d02');
select public.set_gift_player_keys(array[9360000000000003]::bigint[],
  array['cccccccc-dddd-4eee-8fff-000000000000']::uuid[]);
reset role;
select is(pg_temp.claims_for(9360000000000003), 3,
  'when the ticked player''s key is saved, every live code is queued for them');

-- --------------------------------------------------------------- unticking
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000360d02');
select is(public.set_gift_auto_claim_player(9360000000000001, false), 0, 'an officer unticks');
select is(
  (select auto_claim from public.gift_member_status() where game_uid = 9360000000000001),
  false, 'and the list says so');
reset role;
insert into public.gift_codes (code) values ('AUTONEW5');
select is(pg_temp.claimed_for_code('AUTONEW5'), array[9360000000000003]::bigint[],
  'the next new code skips the unticked player');

-- ------------------------------------------- the alliance switch still means all
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000360d02');
select public.set_gift_auto_claim(true);
reset role;
insert into public.gift_codes (code) values ('AUTONEW6');
select is(pg_temp.claimed_for_code('AUTONEW6'),
  array[9360000000000001, 9360000000000002, 9360000000000003]::bigint[],
  'with the alliance switch on, everyone with a key gets it, ticked or not');
select is(pg_temp.claims_for(9360000000000004), 0, 'and the left-out player still nothing');

select * from finish();
rollback;
