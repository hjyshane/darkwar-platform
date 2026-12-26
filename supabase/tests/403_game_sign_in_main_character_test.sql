-- 0403: an account's main character signs in to it with the game, with no trip
-- to the account page; other linked characters are still refused until turned
-- on; turning the main character off holds across scans.
begin;
create extension if not exists pgtap with schema extensions;

select plan(22);

insert into public.players (player_id, server_id, game_uid, current_name, power) values
  ('00000000-0000-4000-8000-000000403b01', 580, 9403000000000001, 'Mainly', 90),
  ('00000000-0000-4000-8000-000000403b02', 580, 9403000000000002, 'Farmy', 80),
  ('00000000-0000-4000-8000-000000403b04', 580, 9403000000000004, 'Fresh', 60);

-- M made an account with email: main character Mainly, a farm Farmy. N's main is
-- Fresh, never scanned. C has no character. The main's user_players row is
-- written by 0193's mirror trigger.
insert into auth.users (id, instance_id, aud, role, email)
select v.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v.email
from (values
    ('00000000-0000-4000-8000-000000403d01'::uuid, 'main-m@test.invalid'),
    ('00000000-0000-4000-8000-000000403d02', 'main-c@test.invalid'),
    ('00000000-0000-4000-8000-000000403d03', 'main-n@test.invalid')
  ) as v(id, email);
insert into public.app_users (user_id, role, display_name, player_id) values
  ('00000000-0000-4000-8000-000000403d01', 'member', 'M', '00000000-0000-4000-8000-000000403b01'),
  ('00000000-0000-4000-8000-000000403d02', 'member', 'C', null),
  ('00000000-0000-4000-8000-000000403d03', 'member', 'N', '00000000-0000-4000-8000-000000403b04');
insert into public.user_players (player_id, user_id) values
  ('00000000-0000-4000-8000-000000403b02', '00000000-0000-4000-8000-000000403d01');

-- Both linked their own keys and claimed with them: since 0438 a picked character
-- alone is not enough, nor a key the store never took (0453).
insert into public.alliances (alliance_id, server_id, external_id, current_name)
values ('00000000-0000-4000-8000-000000403a01', 580, 'keys-403', 'Keys');
insert into public.gift_player_keys (alliance_id, game_uid, player_uuid, added_by) values
  ('00000000-0000-4000-8000-000000403a01', 9403000000000001, gen_random_uuid(), '00000000-0000-4000-8000-000000403d01'),
  ('00000000-0000-4000-8000-000000403a01', 9403000000000004, gen_random_uuid(), '00000000-0000-4000-8000-000000403d03');
insert into public.gift_codes (code, status) values ('KEYS403', 'working');
insert into public.gift_code_claims (code_id, alliance_id, game_uid, status, started_at)
select c.code_id, k.alliance_id, k.game_uid, 'done', k.updated_at + interval '1 minute'
  from public.gift_player_keys k cross join public.gift_codes c
 where c.code = 'KEYS403' and k.alliance_id = '00000000-0000-4000-8000-000000403a01';

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
$$;

create function pg_temp.scan(p_token uuid, p_game_uid bigint) returns text language sql as $$
  select public.game_login_issue(p_token, 'global');
  select outcome || '/' || coalesce(user_id::text, '-')
    from public.game_login_resolve(p_token, p_game_uid, gen_random_uuid());
$$;

-- ------------------------------------------------------- who may call what
select ok(
  not has_function_privilege('anon', 'internal.game_login_main_owner(bigint)', 'execute')
  and not has_function_privilege('authenticated', 'internal.game_login_main_owner(bigint)', 'execute')
  and not has_function_privilege('anon', 'internal.game_login_lock(bigint)', 'execute')
  and not has_function_privilege('authenticated', 'internal.game_login_lock(bigint)', 'execute'),
  'the main-owner lookup and the lock are the definer functions'' alone');

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000403d01');
select throws_ok($$ select * from internal.game_login_opt_outs $$, '42501', null,
  'an account cannot read who opted out');
reset role;

-- ------------------------------------------------------------ main character
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000403d03');
select is(
  (select enabled from public.my_game_sign_ins() where game_uid = 9403000000000004),
  true, 'a main character reads as on before it was ever scanned: a scan would sign it in');
reset role;

select is(pg_temp.scan('22222222-0000-4000-8000-000000000001', 9403000000000001),
  'existing/00000000-0000-4000-8000-000000403d01',
  'an email account''s main character signs in to it, with nothing turned on');
select is(
  (select user_id::text || '/' || made_account::text || '/' || (last_used_at is not null)
     from internal.game_logins where game_uid = 9403000000000001),
  '00000000-0000-4000-8000-000000403d01/false/true',
  'as if turned on from the account page: not an account the game made');
select is(pg_temp.scan('22222222-0000-4000-8000-000000000002', 9403000000000001),
  'existing/00000000-0000-4000-8000-000000403d01', 'and again next time');
select is((select count(*)::int from auth.users where email like 'game-9403%'), 0,
  'no second account is made for it');

-- --------------------------------------------- other linked characters: taken
select is(pg_temp.scan('22222222-0000-4000-8000-000000000003', 9403000000000002),
  'taken/-', 'a second character of that account is still refused until turned on');
select is((select count(*)::int from internal.game_logins where game_uid = 9403000000000002), 0,
  'and nothing signs in anywhere for it');

-- ---------------------------------------------------------------- the switch
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000403d01');
select lives_ok($$ select public.set_game_sign_in(9403000000000001, false) $$,
  'M turns the main character off');
select is(
  (select enabled from public.my_game_sign_ins() where game_uid = 9403000000000001),
  false, 'and sees it off');
reset role;
select is(pg_temp.scan('22222222-0000-4000-8000-000000000005', 9403000000000001),
  'taken/-', 'off holds: the next scan is refused, not turned back on');

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000403d01');
select lives_ok($$ select public.set_game_sign_in(9403000000000001, true) $$,
  'M turns it back on');
reset role;
select is((select count(*)::int from internal.game_login_opt_outs where game_uid = 9403000000000001),
  0, 'which clears the opt-out');
select is(pg_temp.scan('22222222-0000-4000-8000-000000000006', 9403000000000001),
  'existing/00000000-0000-4000-8000-000000403d01', 'and the scan signs in again');

-- Never scanned: turning it off still has to stick.
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000403d03');
select public.set_game_sign_in(9403000000000004, false);
select is(
  (select enabled from public.my_game_sign_ins() where game_uid = 9403000000000004),
  false, 'a main character turned off before its first scan reads off');
reset role;
select is(pg_temp.scan('22222222-0000-4000-8000-000000000007', 9403000000000004),
  'taken/-', 'and its first scan is refused');

-- Somebody else's character: turning it off writes nothing.
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000403d02');
select lives_ok($$ select public.set_game_sign_in(9403000000000001, false) $$,
  'turning off a character that is not yours does nothing');
reset role;
select is(
  (select count(*)::int from internal.game_login_opt_outs where game_uid = 9403000000000001)
  || '/' || (select user_id::text from internal.game_logins where game_uid = 9403000000000001),
  '0/00000000-0000-4000-8000-000000403d01', 'M''s sign-in is untouched');

-- ------------------------------------------------ a row outliving the link
-- Mainly leaves M and becomes C's main (0193's mirror moves user_players). M's
-- row from the scans above must not keep signing in to M.
update public.app_users set player_id = null
 where user_id = '00000000-0000-4000-8000-000000403d01';
update public.app_users set player_id = '00000000-0000-4000-8000-000000403b01'
 where user_id = '00000000-0000-4000-8000-000000403d02';
update public.gift_player_keys set added_by = '00000000-0000-4000-8000-000000403d02'
 where game_uid = 9403000000000001;
select is(pg_temp.scan('22222222-0000-4000-8000-000000000008', 9403000000000001),
  'existing/00000000-0000-4000-8000-000000403d02',
  'a character given to another account signs in there, not where it used to');
select is(
  (select string_agg(user_id::text, ',') from internal.game_logins where game_uid = 9403000000000001),
  '00000000-0000-4000-8000-000000403d02', 'the old account''s row is gone');

-- An account the game made has no other way in: its row stands with no link.
insert into internal.game_logins (game_uid, user_id, made_account)
values (9403000000000009, '00000000-0000-4000-8000-000000403d03', true);
select is(pg_temp.scan('22222222-0000-4000-8000-000000000009', 9403000000000009),
  'existing/00000000-0000-4000-8000-000000403d03',
  'a game-made account''s row is never dropped as stale');

select * from finish();
rollback;
