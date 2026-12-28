-- 0461: who may make an account by scanning (our rosters, or server 580), and the
-- game UID + password and email code steps of accounts the game made.
begin;
create extension if not exists pgtap with schema extensions;

select plan(48);

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count)
values ('00000000-0000-4000-8000-000000461a01', 580, 'ext-461', 'Ours461', true, 1);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_ids": ["00000000-0000-4000-8000-000000461a01"]}');
select public.resolve_own_alliance();

insert into public.players (player_id, server_id, game_uid, current_name, current_alliance_id) values
  ('00000000-0000-4000-8000-000000461b01', 580, 9461000000000001, 'OnRoster', null),
  -- Last seen with us, and gone since: the scan proves whose it is.
  ('00000000-0000-4000-8000-000000461b02', 580, 9461000000000002, 'LeftUs',
   '00000000-0000-4000-8000-000000461a01');
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, member_rank, hq_level, power, presence_redacted)
values ('00000000-0000-4000-8000-000000461c01', 'al.rank', 'test', 'test:461:roster',
        '2026-12-20T10:00:00Z', '00000000-0000-4000-8000-000000000c01', 580,
        '00000000-0000-4000-8000-000000461a01', 580, '00000000-0000-4000-8000-000000461b01',
        9461000000000001, 'OnRoster', 1, 30, 10, false);

insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data)
select ('00000000-0000-4000-8000-000000461d0' || i)::uuid, '00000000-0000-0000-0000-000000000000',
       'authenticated', 'authenticated', 'cs-' || i || '@test.invalid',
       case when i = 9 then '{}'::jsonb else '{"made_by_game": true}'::jsonb end
  from generate_series(1, 9) i;

create function pg_temp.act_as(i int) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', '00000000-0000-4000-8000-000000461d0' || i)::text, true);
$$;
create function pg_temp.scan(i int, p_server int, p_token uuid default gen_random_uuid())
returns text language plpgsql as $$
declare v text;
begin
  perform public.game_login_issue(p_token, 'global');
  select outcome || '/' || coalesce(right(user_id::text, 1), '-') into v
    from public.game_login_resolve(p_token, 9461000000000000 + i, gen_random_uuid(), p_server);
  return v;
end $$;
create function pg_temp.role_of(i int) returns text language sql as $$
  select role::text from public.app_users
   where user_id = ('00000000-0000-4000-8000-000000461d0' || i)::uuid;
$$;

-- ------------------------------------------------------------ who may call what
select is(
  array(select p.oid::regprocedure::text from pg_proc p
         where p.proname in ('game_login_resolve', 'game_login_attach', 'game_login_password_account',
                             'email_code_issue', 'email_code_redeem', 'game_login_link',
                             'community_server')
           and (has_function_privilege('anon', p.oid, 'execute')
                or has_function_privilege('authenticated', p.oid, 'execute'))),
  array[]::text[], 'no step can be called from a browser');
select ok(
  has_function_privilege('service_role', 'public.game_login_resolve(uuid, bigint, uuid, integer)', 'execute')
  and has_function_privilege('service_role', 'public.game_login_password_account(bigint, text)', 'execute')
  and has_function_privilege('service_role', 'public.email_code_issue(uuid, text, text)', 'execute')
  and has_function_privilege('service_role', 'public.email_code_redeem(uuid, text)', 'execute'),
  'the Edge Function''s service role can call them');
set local role authenticated;
select pg_temp.act_as(1);
select throws_ok($$ select * from internal.email_codes $$, '42501', null, 'nor read the codes');
select throws_ok($$ select * from internal.game_login_attempts $$, '42501', null, 'nor the attempts');
reset role;

-- ------------------------------------------------------------- who gets a place
select is(pg_temp.scan(3, 581), 'other_server/-', 'a player of another server makes no account');
select is(pg_temp.scan(3, null), 'other_server/-', 'nor one whose server the store did not say');
select is(
  (select count(*)::int from internal.game_login_tickets
    where game_uid = 9461000000000003 and outcome = 'refused' and used_at is not null),
  2, 'and those tickets are spent');
select throws_ok(
  $$ select * from public.game_login_attach(
       (select token from internal.game_login_tickets where game_uid = 9461000000000003 limit 1),
       '00000000-0000-4000-8000-000000461d03', gen_random_uuid(), 'x') $$,
  '22023', null, 'a refused ticket makes no account');

select is(pg_temp.scan(1, 579), 'new/-', 'somebody on our roster may, wherever they are');
select is(
  (select linked from public.game_login_attach(
     (select token from internal.game_login_tickets where game_uid = 9461000000000001),
     '00000000-0000-4000-8000-000000461d01', gen_random_uuid(), 'OnRoster')),
  true, 'linked');
select is(pg_temp.role_of(1), 'member', 'as a member');

-- Never swept: 580 by the store's word, and no player row yet.
select is(pg_temp.scan(4, 580), 'new/-', 'a 580 player nobody has swept may');
select is(
  (select coalesce(alliance_id::text, '-') || '/' || linked from public.game_login_attach(
     (select token from internal.game_login_tickets where game_uid = 9461000000000004),
     '00000000-0000-4000-8000-000000461d04', gen_random_uuid(), 'Newcomer')),
  '-/true', 'with no alliance, and the character linked');
select is(pg_temp.role_of(4), 'community', 'as a community account');
select is(
  (select p.current_name || '/' || p.server_id from public.players p
     join public.user_players up on up.player_id = p.player_id
    where up.user_id = '00000000-0000-4000-8000-000000461d04'),
  'Newcomer/580', 'to a player row made for it');
select is((select count(*)::int from public.alliance_memberships
            where user_id = '00000000-0000-4000-8000-000000461d04'), 0, 'and no membership');
select is((select count(*)::int from public.gift_player_keys
            where game_uid = 9461000000000004), 0, 'and no key filed');

select is(pg_temp.scan(2, 580), 'new/-', 'so may somebody who left us');
select is(
  (select linked from public.game_login_attach(
     (select token from internal.game_login_tickets where game_uid = 9461000000000002),
     '00000000-0000-4000-8000-000000461d02', gen_random_uuid(), 'LeftUs')),
  true, 'with their own character');
select is(pg_temp.role_of(2), 'community', 'as a community account too');

-- A ticket that says new but not which server (written before 0461).
insert into internal.game_login_tickets (token, store, used_at, game_uid, outcome)
values ('00000000-0000-4000-8000-000000461e01', 'global', now(), 9461000000000005, 'new');
select throws_ok(
  $$ select * from public.game_login_attach('00000000-0000-4000-8000-000000461e01',
       '00000000-0000-4000-8000-000000461d05', gen_random_uuid(), 'x') $$,
  '22023', null, 'the server is asked again when the account is attached');

-- ------------------------------------------------------- accounts that exist
select is(pg_temp.scan(4, 581), 'existing/4', 'an account signs in from any server');
select is(pg_temp.role_of(4), 'community', 'and keeps its role');
select is(pg_temp.scan(1, 580), 'existing/1', 'a member too');
select is(pg_temp.role_of(1), 'member', 'who is not moved to community');

insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-000000461d06', 'viewer', 'Waiting');
insert into internal.game_logins (game_uid, user_id, made_account) values
  (9461000000000006, '00000000-0000-4000-8000-000000461d06', true),
  -- Removed by an officer: the sign-in stays, the row is gone.
  (9461000000000007, '00000000-0000-4000-8000-000000461d07', true);
select is(pg_temp.scan(6, 581), 'existing/6', 'one still waiting signs in from elsewhere');
select is(pg_temp.role_of(6), 'viewer', 'and still waits');
select is(pg_temp.scan(6, 580), 'existing/6', 'from 580');
select is(pg_temp.role_of(6), 'community', 'it becomes a community account');
select is(
  (select p.game_uid from public.app_users u join public.players p on p.player_id = u.player_id
    where u.user_id = '00000000-0000-4000-8000-000000461d06'),
  9461000000000006, 'with its character');
select is(pg_temp.scan(7, 580), 'existing/7', 'one an officer removed signs in');
select is(pg_temp.role_of(7), null, 'and is not let back in');

-- ------------------------------------------------------ game UID and password
select is(
  (select admitted || '/' || right(user_id::text, 1)
     from public.game_login_password_account(9461000000000004, 'caller-a')),
  'true/4', 'a UID finds the account the game made for it');
select is(
  (select admitted || '/' || coalesce(user_id::text, '-')
     from public.game_login_password_account(9461000000000099, 'caller-a')),
  'true/-', 'and an unknown one says so only to the function');
insert into internal.game_logins (game_uid, user_id, made_account, opted_in)
values (9461000000000008, '00000000-0000-4000-8000-000000461d09', false, true);
select is(
  (select user_id from public.game_login_password_account(9461000000000008, 'caller-a')),
  null, 'an account with an address of its own is not found by UID');
insert into internal.game_login_attempts (source, game_uid)
select 'caller-b', 9461000000000100 + i from generate_series(1, 10) i;
select is(
  (select admitted from public.game_login_password_account(9461000000000004, 'caller-b')),
  false, 'one caller has ten tries in a quarter of an hour');
insert into internal.game_login_attempts (source, game_uid)
select 'caller-' || i, 9461000000000006 from generate_series(10, 39) i;
select is(
  (select admitted from public.game_login_password_account(9461000000000006, 'caller-c')),
  false, 'and one UID thirty, whoever asks');

-- ------------------------------------------------------------ adding an address
select throws_ok(
  $$ select public.email_code_issue('00000000-0000-4000-8000-000000461d09', 'a@test.invalid', 'h') $$,
  '42501', null, 'an account with a real address changes it the usual way');
select is(public.email_code_issue('00000000-0000-4000-8000-000000461d04', ' New@Test.invalid ', 'h1'),
  true, 'a code goes out');
select is(public.email_code_redeem('00000000-0000-4000-8000-000000461d06', 'h1'), null,
  'another account cannot use it');
select is(public.email_code_redeem('00000000-0000-4000-8000-000000461d04', 'wrong'), null,
  'a wrong code gives nothing');
select is(
  public.email_code_redeem('00000000-0000-4000-8000-000000461d04', 'h1')
  || '/' || coalesce(public.email_code_redeem('00000000-0000-4000-8000-000000461d04', 'h1'), '-'),
  'new@test.invalid/-', 'the right one gives the address, once');

select public.email_code_issue('00000000-0000-4000-8000-000000461d04', 'b@test.invalid', 'h2');
update internal.email_codes set tries = 5 where code_hash = 'h2';
select is(public.email_code_redeem('00000000-0000-4000-8000-000000461d04', 'h2'), null,
  'five wrong tries end a code');
select public.email_code_issue('00000000-0000-4000-8000-000000461d04', 'c@test.invalid', 'h3');
select is(public.email_code_issue('00000000-0000-4000-8000-000000461d04', 'd@test.invalid', 'h4'),
  false, 'three mails an hour');
update internal.email_codes set created_at = now() - interval '31 minutes' where code_hash = 'h3';
select is(public.email_code_redeem('00000000-0000-4000-8000-000000461d04', 'h3'), null,
  'and a code lasts thirty minutes');
insert into internal.email_codes (user_id, email, code_hash)
select '00000000-0000-4000-8000-000000461d01', 'x' || i || '@test.invalid', 'x'
  from generate_series(1, 3) i;
select is(public.email_code_issue('00000000-0000-4000-8000-000000461d06', 'C@test.invalid', 'h5'),
  true, 'another account may still ask');
insert into internal.email_codes (user_id, email, code_hash, created_at)
select '00000000-0000-4000-8000-000000461d06', 'w' || i || '@test.invalid', 'x',
       now() - interval '5 hours'
  from generate_series(1, 4) i;
select is(public.email_code_issue('00000000-0000-4000-8000-000000461d06', 'e@test.invalid', 'h7'),
  false, 'five mails a day for one account');
insert into internal.email_codes (user_id, email, code_hash)
select '00000000-0000-4000-8000-000000461d01', 'y' || i || '@test.invalid', 'x'
  from generate_series(1, 90) i;
select is(public.email_code_issue('00000000-0000-4000-8000-000000461d02', 'z@test.invalid', 'h6'),
  false, 'until the site has sent its day''s share');

select * from finish();
rollback;
