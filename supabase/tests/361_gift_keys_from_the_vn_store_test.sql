-- 0361: a key remembers which web store it came from; a VN-store key refused by
-- the Gift Center is that player's own problem, never a reason to stop the
-- sender for everyone; global keys keep 0357's rule.
begin;
create extension if not exists pgtap with schema extensions;

select plan(11);

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count)
values ('00000000-0000-4000-8000-000000361a01', 580, 'ext-vn', 'VnTest', true, 2);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_id": "00000000-0000-4000-8000-000000361a01"}');
select public.resolve_own_alliance();

insert into public.players (player_id, server_id, game_uid, current_name, power, hq_level) values
  ('00000000-0000-4000-8000-000000361b01', 580, 9361000000000001, 'Mine', 90, 30);

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-000000361d01', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'vn-member@test.invalid'),
  ('00000000-0000-4000-8000-000000361d02', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'vn-officer@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-000000361d01', 'member', 'vn member'),
  ('00000000-0000-4000-8000-000000361d02', 'officer', 'vn officer');
insert into public.user_players (player_id, user_id) values
  ('00000000-0000-4000-8000-000000361b01', '00000000-0000-4000-8000-000000361d01')
on conflict (player_id) do nothing;

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
$$;

-- ------------------------------------------------------------- saving the store
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000361d02');
select is(
  public.set_gift_player_keys(array[9361000000000002, 9361000000000003]::bigint[],
    array['3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a5b', '11111111-2222-4333-8444-555555555555']::uuid[],
    array['vn', 'global']),
  2, 'an officer saves two keys, one from each store');
select is(
  public.set_gift_player_keys(array[9361000000000004]::bigint[],
    array['aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee']::uuid[]),
  1, 'and a caller that names no store still works');
select throws_ok(
  $$ select public.set_gift_player_keys(array[9361000000000005]::bigint[],
       array['aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee']::uuid[], array['jp']) $$,
  '22023', null, 'an unknown store is refused');

select pg_temp.act_as('00000000-0000-4000-8000-000000361d01');
select lives_ok(
  $$ select public.save_my_gift_key(9361000000000001, 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff', 'vn') $$,
  'a member saves their own VN-store key');
select is((select store from public.my_gift_keys() where game_uid = 9361000000000001), 'vn',
  'and sees which store it is from');
reset role;

select is(
  (select array_agg(store order by game_uid) from public.gift_player_keys
    where alliance_id = '00000000-0000-4000-8000-000000361a01'),
  array['vn', 'vn', 'global', 'global'], 'each key keeps its store; no store means global');

-- -------------------------------------- a fresh VN key refused: that player only
insert into public.gift_codes (code_id, code, status)
values ('00000000-0000-4000-8000-000000361e01', 'VNCODE1', 'working');
insert into public.gift_code_claims (claim_id, code_id, alliance_id, game_uid, status, attempt_count) values
  ('00000000-0000-4000-8000-000000361f01', '00000000-0000-4000-8000-000000361e01',
   '00000000-0000-4000-8000-000000361a01', 9361000000000002, 'running', 1),
  ('00000000-0000-4000-8000-000000361f02', '00000000-0000-4000-8000-000000361e01',
   '00000000-0000-4000-8000-000000361a01', 9361000000000003, 'running', 1);
update internal.gift_runner set enabled = true, halted_reason = null where singleton;

select internal.gift_apply_answer('00000000-0000-4000-8000-000000361f01', 'key_expired',
  '{"code":10006,"message":"system fail"}', '10006: system fail');
select is((select enabled from internal.gift_runner), true,
  'a VN-store key saved today and refused does not stop the sender');
select isnt(
  (select expired_at from public.gift_player_keys where game_uid = 9361000000000002),
  null, 'that key is marked expired');
-- (0361 said "may not take VN keys"; VN keys have been taken since 2026-12-15,
-- and since 0406 a refused new key says the same thing whatever its store.)
select ok(
  (select last_error = 'the Gift Center refused this new key: link it again'
     from public.gift_code_claims
    where claim_id = '00000000-0000-4000-8000-000000361f01'),
  'and its claim says to link it again');

-- -------------------- a different player refused right after it: stops (0406)
select internal.gift_apply_answer('00000000-0000-4000-8000-000000361f02', 'key_expired',
  '{"code":10006,"message":"system fail"}', '10006: system fail');
select ok(
  (select not enabled and halted_reason like '%two different players in a row%'
     from internal.gift_runner),
  'a global key refused right after the VN one, nothing taken between, stops the sender');

-- ------------------------------------------------------------- the list
insert into public.gift_extra_players (alliance_id, game_uid, label)
values ('00000000-0000-4000-8000-000000361a01', 9361000000000002, 'VN alt');
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000361d02');
select is((select key_store from public.gift_member_status() where game_uid = 9361000000000002),
  'vn', 'the member list shows a saved ID''s key is from the VN store');
reset role;

select * from finish();
rollback;
