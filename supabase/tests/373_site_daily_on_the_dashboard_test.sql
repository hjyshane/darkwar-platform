-- 0373: officers switch the store's daily reward reader and see what it did;
-- members opt their own characters in and out; opting out stops a run at once;
-- moving a key to another alliance carries the opt-in with it.
begin;
create extension if not exists pgtap with schema extensions;

select plan(27);

-- --------------------------------------------------------------- fixtures
update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count)
values
  ('00000000-0000-4000-8000-000000373a01', 580, 'ext-373a', 'Daily373', true, 3),
  ('00000000-0000-4000-8000-000000373a02', 581, 'ext-373b', 'Other373', false, 1);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_id": "00000000-0000-4000-8000-000000373a01"}');
select public.resolve_own_alliance();

insert into public.players (player_id, server_id, game_uid, current_name, power, hq_level) values
  ('00000000-0000-4000-8000-000000373b01', 580, 9373000000000001, 'Mine', 90, 30),
  ('00000000-0000-4000-8000-000000373b02', 580, 9373000000000002, 'MineVN', 80, 29),
  ('00000000-0000-4000-8000-000000373b03', 580, 9373000000000003, 'MineNoKey', 70, 28),
  ('00000000-0000-4000-8000-000000373b04', 580, 9373000000000004, 'Theirs', 60, 27);

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-000000373d01', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'daily-member@test.invalid'),
  ('00000000-0000-4000-8000-000000373d02', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'daily-officer@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-000000373d01', 'member', 'daily member'),
  ('00000000-0000-4000-8000-000000373d02', 'officer', 'daily officer');
insert into public.user_players (player_id, user_id) values
  ('00000000-0000-4000-8000-000000373b01', '00000000-0000-4000-8000-000000373d01'),
  ('00000000-0000-4000-8000-000000373b02', '00000000-0000-4000-8000-000000373d01'),
  ('00000000-0000-4000-8000-000000373b03', '00000000-0000-4000-8000-000000373d01'),
  ('00000000-0000-4000-8000-000000373b04', '00000000-0000-4000-8000-000000373d02');

insert into public.gift_player_keys (alliance_id, game_uid, player_uuid, store) values
  ('00000000-0000-4000-8000-000000373a01', 9373000000000001, '6e1d2f3a-4b5c-4d6e-8f7a-8b9c0d1e2f01', 'global'),
  ('00000000-0000-4000-8000-000000373a01', 9373000000000002, '6e1d2f3a-4b5c-4d6e-8f7a-8b9c0d1e2f02', 'vn'),
  ('00000000-0000-4000-8000-000000373a01', 9373000000000004, '6e1d2f3a-4b5c-4d6e-8f7a-8b9c0d1e2f04', 'global');

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
$$;

-- No network here: the request is recorded instead of sent (rolled back).
create or replace function internal.site_daily_http(
  p_endpoint text, p_uid bigint, p_key uuid, p_lang text, p_store text)
returns bigint language sql as $$
  select set_config('test.daily_request', p_endpoint || ' ' || p_uid || ' ' || p_store, true);
  select 3730001::bigint;
$$;

-- ------------------------------------------------------------------- who may
select ok(
  not has_function_privilege('anon', 'public.site_daily_status()', 'execute')
  and not has_function_privilege('anon', 'public.set_site_daily_enabled(boolean)', 'execute')
  and not has_function_privilege('anon', 'public.my_site_daily()', 'execute')
  and not has_function_privilege('anon', 'public.set_my_site_daily(bigint, boolean)', 'execute'),
  'nobody signed out sees or changes any of it');

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000373d01');
select throws_ok($$ select * from public.site_daily_status() $$, '42501', null,
  'a member does not see the reader''s state');
select throws_ok($$ select public.set_site_daily_enabled(true) $$, '42501', null,
  'nor turn it on');

-- --------------------------------------------------------------- the officer
select pg_temp.act_as('00000000-0000-4000-8000-000000373d02');
select is((select enabled::text || '/' || players from public.site_daily_status()), 'false/0',
  'an officer sees it off, with nobody opted in');
select public.set_site_daily_enabled(true);
select ok((select enabled from public.site_daily_status()), 'and turns it on');

-- ------------------------------------------------------- the member's own choice
select pg_temp.act_as('00000000-0000-4000-8000-000000373d01');
select is(
  (select array_agg(name || ':' || usable || ':' || joined order by name) from public.my_site_daily()),
  array['Mine:true:false', 'MineNoKey:false:false', 'MineVN:true:false'],
  'a member sees their characters: any saved key that works can be used, nobody is in yet');
select is(public.set_my_site_daily(9373000000000001, true), true, 'a member opts a character in');
select is((select joined from public.my_site_daily() where game_uid = 9373000000000001), true,
  'and sees it in');
select is(public.set_my_site_daily(9373000000000002, true), true,
  'a character with a VN-store key can be too');
select public.set_my_site_daily(9373000000000002, false);
select throws_ok($$ select public.set_my_site_daily(9373000000000003, true) $$, '22023', null,
  'but not one with no key');
select throws_ok($$ select public.set_my_site_daily(9373000000000004, true) $$, '42501', null,
  'nor somebody else''s character');
select throws_ok($$ select public.set_my_site_daily(9373000000000004, false) $$, '42501', null,
  'and nobody else''s can be opted out either');

select pg_temp.act_as('00000000-0000-4000-8000-000000373d02');
select is((select players from public.site_daily_status()), 1,
  'the officer sees one player opted in, not who');
reset role;

-- ------------------------------------------------------- opting out mid-run
update internal.site_daily set start_after_minutes = 0 where singleton;
select is(internal.site_daily_tick(), 1, 'the day''s run starts for the opted-in character');
select is(current_setting('test.daily_request', true), 'gettask_new.php 9373000000000001 global',
  'with its first read');
select internal.site_daily_settle(
  (select step_id from internal.site_daily_steps where game_uid = 9373000000000001 and seq = 1),
  200, '{"code":0}', false, null);
update internal.site_daily
   set inflight_request = null, inflight_sent_at = null, inflight_step = null
 where singleton;

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000373d01');
select is(public.set_my_site_daily(9373000000000001, false), false, 'the member opts out');
reset role;
select is(internal.site_daily_tick(), 0, 'and nothing more is sent for them');
select is(
  (select count(*)::int from internal.site_daily_steps
    where game_uid = 9373000000000001 and status = 'skipped' and error = 'taken off the list'),
  6, 'the rest of the run is skipped at once, saying why');

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000373d02');
select is(
  (select last_run_done || '/' || last_run_failed || '/' || last_run_waiting
     from public.site_daily_status() where last_run_at is not null),
  '1/0/0', 'the officer sees how the last run went');

-- ------------------------------------------------------ the key moves alliance
select pg_temp.act_as('00000000-0000-4000-8000-000000373d01');
select public.set_my_site_daily(9373000000000001, true);
reset role;
select lives_ok(
  $$ update public.gift_player_keys set alliance_id = '00000000-0000-4000-8000-000000373a02'
      where game_uid = 9373000000000001 $$,
  'a key can still move to another alliance (0368) while its character is opted in');
select is(
  (select alliance_id from internal.site_daily_players where game_uid = 9373000000000001),
  '00000000-0000-4000-8000-000000373a02'::uuid, 'and the opt-in moves with it');

-- -------------------------------------------------------------- the VN store
select is(internal.site_daily_url('vn', 'getvip.php'), 'https://store-vn.darkwar-survival.com/getvip.php',
  'a VN key is read on the VN store''s own host');
select is(internal.site_daily_url('global', 'getvip.php'), 'https://pay.darkwar-survival.com/getvip.php',
  'a global key on the global store''s');
select is(internal.site_daily_url('cn', 'getvip.php'), null, 'and no other store is known');

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000373d01');
select public.set_my_site_daily(9373000000000002, true);
reset role;
select internal.site_daily_run_now();
select is(
  (select array_agg(endpoint order by seq) from internal.site_daily_steps
    where game_uid = 9373000000000002),
  array['gettask_new.php', 'getuser.php', 'getvip.php', 'getshop.php', 'getday7_new.php',
        'gettask_new.php'],
  'a VN run is six reads: the VN store has no home-page call');

-- ------------------------------------------------------------- turning it off
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000373d02');
select public.set_site_daily_enabled(false);
reset role;
select is(
  (select enabled::text || '/' || halted_reason from internal.site_daily),
  'false/turned off by an officer', 'an officer turns it off');

select ok(
  not has_table_privilege('authenticated', 'internal.site_daily_players', 'select'),
  'and nobody signed in reads who opted in directly');

select * from finish();
rollback;
