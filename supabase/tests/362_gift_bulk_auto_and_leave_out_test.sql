-- 0362: Auto and Leave out for a whole selection in one call.
begin;
create extension if not exists pgtap with schema extensions;

select plan(10);

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count)
values ('00000000-0000-4000-8000-000000362a01', 580, 'ext-bulk', 'BulkTest', true, 3);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_id": "00000000-0000-4000-8000-000000362a01"}');
select public.resolve_own_alliance();

insert into public.players (player_id, server_id, game_uid, current_name, power, hq_level) values
  ('00000000-0000-4000-8000-000000362b01', 580, 9362000000000001, 'One', 90, 30),
  ('00000000-0000-4000-8000-000000362b02', 580, 9362000000000002, 'Two', 80, 29),
  ('00000000-0000-4000-8000-000000362b03', 580, 9362000000000003, 'Three', 70, 28);

-- ONE captured_at for the whole roster batch (CLAUDE.md).
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, member_rank, hq_level, power, presence_redacted, online_state)
select '00000000-0000-4000-8000-000000362c01', 'al.rank', 'test',
       'test:362:roster:' || v.game_uid, now() - interval '1 day',
       '00000000-0000-4000-8000-000000000c01', 580,
       '00000000-0000-4000-8000-000000362a01', 580, v.player_id,
       v.game_uid, v.name, 3, 30, 1, false, 'online'
from (values
    ('00000000-0000-4000-8000-000000362b01'::uuid, 9362000000000001::bigint, 'One'),
    ('00000000-0000-4000-8000-000000362b02'::uuid, 9362000000000002::bigint, 'Two'),
    ('00000000-0000-4000-8000-000000362b03'::uuid, 9362000000000003::bigint, 'Three')
  ) as v(player_id, game_uid, name);

-- One and Two have keys, Three has none.
insert into public.gift_player_keys (alliance_id, game_uid, player_uuid) values
  ('00000000-0000-4000-8000-000000362a01', 9362000000000001, '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a5b'),
  ('00000000-0000-4000-8000-000000362a01', 9362000000000002, '11111111-2222-4333-8444-555555555555');
insert into public.gift_codes (code, status) values ('BULKLIVE1', 'working'), ('BULKLIVE2', 'unverified');

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-000000362d01', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'bulk-member@test.invalid'),
  ('00000000-0000-4000-8000-000000362d02', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'bulk-officer@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-000000362d01', 'member', 'bulk member'),
  ('00000000-0000-4000-8000-000000362d02', 'officer', 'bulk officer');

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
$$;

select ok(
  not has_function_privilege('anon', 'public.set_gift_auto_claim_players(bigint[], boolean)', 'execute')
  and not has_function_privilege('anon', 'public.set_gift_exclusions(bigint[], boolean)', 'execute'),
  'anon can reach neither');

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000362d01');
select throws_ok(
  $$ select public.set_gift_auto_claim_players(array[9362000000000001]::bigint[], true) $$,
  '42501', null, 'a member cannot tick a selection');
select throws_ok(
  $$ select public.set_gift_exclusions(array[9362000000000001]::bigint[], true) $$,
  '42501', null, 'nor leave one out');

-- ------------------------------------------------------------ Auto, all at once
select pg_temp.act_as('00000000-0000-4000-8000-000000362d02');
select is(
  public.set_gift_auto_claim_players(
    array[9362000000000001, 9362000000000002, 9362000000000003]::bigint[], true),
  4, 'ticking three queues the two live codes for each of the two with a key');
select is(
  (select count(*)::int from public.gift_member_status() where auto_claim), 3,
  'and all three are ticked, the keyless one too');
select is(
  public.set_gift_auto_claim_players(array[9362000000000001, 9362000000000002]::bigint[], false),
  0, 'unticking two');
select is(
  (select array_agg(game_uid) from public.gift_member_status() where auto_claim),
  array[9362000000000003]::bigint[], 'leaves only the third ticked');

-- ------------------------------------------------------- Leave out, all at once
select is(
  public.set_gift_exclusions(array[9362000000000001, 9362000000000002]::bigint[], true),
  2, 'leaving two out');
select is(
  (select count(*)::int from public.gift_code_claims
    where alliance_id = '00000000-0000-4000-8000-000000362a01' and status = 'queued'),
  0, 'cancels what was waiting for them');
select is(
  public.set_gift_exclusions(array[9362000000000001, 9362000000000002]::bigint[], false),
  2, 'and taking them back in changes two');
reset role;

select * from finish();
rollback;
