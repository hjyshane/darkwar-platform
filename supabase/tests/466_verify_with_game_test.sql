-- 0466: an account with no place (an email sign-up) gets one by scanning.
begin;
create extension if not exists pgtap with schema extensions;

select plan(38);

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count)
values ('00000000-0000-4000-8000-000000466a01', 580, 'ext-466a', 'Ours466', true, 2),
       ('00000000-0000-4000-8000-000000466a02', 579, 'ext-466b', 'Second466', true, 1);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_ids": ["00000000-0000-4000-8000-000000466a01",
                                          "00000000-0000-4000-8000-000000466a02"]}');
select public.resolve_own_alliance();

-- Characters 1, 2 and 20 on the first roster, 3 on the second; 4 belongs to account 9.
insert into public.players (player_id, server_id, game_uid, current_name)
select ('00000000-0000-4000-8000-000000466b' || lpad(i::text, 2, '0'))::uuid, 580,
       9466000000000000 + i, 'Char' || i
  from unnest(array[1, 2, 3, 4, 20]) i;
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, member_rank, hq_level, power, presence_redacted)
select ('00000000-0000-4000-8000-000000466c' || lpad(i::text, 2, '0'))::uuid, 'al.rank', 'test', 'test:466:' || i,
       '2026-12-20T10:00:00Z', '00000000-0000-4000-8000-000000000c01', 580,
       case when i = 3 then '00000000-0000-4000-8000-000000466a02'
            else '00000000-0000-4000-8000-000000466a01' end::uuid,
       580, ('00000000-0000-4000-8000-000000466b' || lpad(i::text, 2, '0'))::uuid,
       9466000000000000 + i, 'Char' || i, 1, 30, 10, false
  from unnest(array[1, 2, 3, 20]) i;

insert into auth.users (id, instance_id, aud, role, email)
select ('00000000-0000-4000-8000-000000466d' || lpad(i::text, 2, '0'))::uuid,
       '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       'vg-' || i || '@test.invalid'
  from generate_series(1, 12) i;

create function pg_temp.acct(i int) returns uuid language sql as $$
  select ('00000000-0000-4000-8000-000000466d' || lpad(i::text, 2, '0'))::uuid;
$$;
create function pg_temp.verify(p_char int, p_acct int, p_server int) returns text
language plpgsql as $$
declare v_token uuid := gen_random_uuid();
begin
  perform public.game_login_issue(v_token, 'global');
  return public.game_login_verify(v_token, 9466000000000000 + p_char, gen_random_uuid(),
                                  pg_temp.acct(p_acct), p_server, 'Scan' || p_char);
end $$;
create function pg_temp.scan(p_char int) returns text language plpgsql as $$
declare v_token uuid := gen_random_uuid(); v text;
begin
  perform public.game_login_issue(v_token, 'global');
  select outcome || '/' || coalesce(right(user_id::text, 2), '-') into v
    from public.game_login_resolve(v_token, 9466000000000000 + p_char, gen_random_uuid(), 580);
  return v;
end $$;
create function pg_temp.role_of(i int) returns text language sql as $$
  select role::text from public.app_users where user_id = pg_temp.acct(i);
$$;
create function pg_temp.main_of(i int) returns bigint language sql as $$
  select p.game_uid from public.app_users u join public.players p on p.player_id = u.player_id
   where u.user_id = pg_temp.acct(i);
$$;

-- ------------------------------------------------------------ who may call it
select ok(
  not has_function_privilege('anon', 'public.game_login_verify(uuid, bigint, uuid, uuid, int, text)', 'execute')
  and not has_function_privilege('authenticated', 'public.game_login_verify(uuid, bigint, uuid, uuid, int, text)', 'execute'),
  'NEGATIVE: a browser cannot call it');
select ok(
  has_function_privilege('service_role', 'public.game_login_verify(uuid, bigint, uuid, uuid, int, text)', 'execute'),
  'the Edge Function can');
select is(
  public.game_login_verify(gen_random_uuid(), 9466000000000005, gen_random_uuid(),
                           pg_temp.acct(1), 580, 'x'),
  'expired', 'NEGATIVE: a token the function did not issue is worth nothing');

-- --------------------------------------------------- an email sign-up from 580
select is(pg_temp.verify(5, 1, 581), 'other_server', 'NEGATIVE: another server gets no place');
select is(pg_temp.verify(5, 1, null), 'other_server', 'NEGATIVE: nor one the store did not name');
select is(pg_temp.role_of(1), null, 'and the account still has none');
select is(pg_temp.verify(5, 1, 580), 'verified', 'a 580 player is verified');
select is(pg_temp.role_of(1), 'community', 'as a community account');
select is(pg_temp.main_of(1), 9466000000000005, 'with the character they scanned');
select is((select count(*)::int from public.alliance_memberships where user_id = pg_temp.acct(1)),
          0, 'and no membership');
select is((select count(*)::int from public.gift_player_keys where game_uid = 9466000000000005),
          0, 'and no key filed');
select is(pg_temp.scan(5), 'existing/01', 'signing in with the game then opens this account');
select is(pg_temp.verify(6, 1, 580), 'placed', 'a second scan changes nothing');
select is(pg_temp.main_of(1), 9466000000000005, 'not even the character');
select is((select count(*)::int from public.user_players where user_id = pg_temp.acct(1)),
          1, 'NEGATIVE: and adds none');

-- ------------------------------------------------------------- on our rosters
select is(pg_temp.verify(1, 2, 579), 'verified', 'somebody on our roster is, wherever they are');
select is(pg_temp.role_of(2), 'member', 'as a member');
select is(pg_temp.main_of(2), 9466000000000001, 'with their character');
select is((select count(*)::int from public.gift_player_keys where game_uid = 9466000000000001),
          1, 'and its key');
select is(pg_temp.verify(3, 3, 579), 'verified', 'and on the second alliance''s');
select is(
  (select alliance_id::text || '/' || role from public.alliance_memberships
    where user_id = pg_temp.acct(3)),
  '00000000-0000-4000-8000-000000466a02/member', 'a member of that one');

-- ------------------------------------------------------- somebody else's character
insert into public.app_users (user_id, role) values (pg_temp.acct(9), 'member');
insert into public.user_players (player_id, user_id)
values ('00000000-0000-4000-8000-000000466b04', pg_temp.acct(9));
select is(pg_temp.verify(4, 4, 580), 'taken', 'NEGATIVE: not with a character another account has');
insert into internal.game_logins (game_uid, user_id, made_account)
values (9466000000000007, pg_temp.acct(9), true);
select is(pg_temp.verify(7, 4, 580), 'taken', 'NEGATIVE: nor one with a game-made account');
select is(pg_temp.role_of(4), null, 'and the account has no place');

-- --------------------------------------------------- removed, left and demoted
insert into public.audit_logs (action, entity_type, entity_id, occurred_at) values
  ('app_users.left',    'app_users', pg_temp.acct(5)::text, now() - interval '2 days'),
  ('app_users.removed', 'app_users', pg_temp.acct(5)::text, now() - interval '1 day'),
  ('app_users.removed', 'app_users', pg_temp.acct(6)::text, now() - interval '2 days'),
  ('app_users.left',    'app_users', pg_temp.acct(6)::text, now() - interval '1 day');
select is(pg_temp.verify(2, 5, 580), 'removed',
          'NEGATIVE: one an officer removed does not come back, roster or not');
select is(pg_temp.role_of(5), null, 'and has no place');
select is(pg_temp.verify(8, 6, 580), 'verified', 'one who was let in again and left may');
select is(pg_temp.role_of(6), 'community', 'as a community account');

-- ------------------------------------- a removed person, with another account
insert into public.app_users (user_id, role, player_id)
values (pg_temp.acct(11), 'member', '00000000-0000-4000-8000-000000466b20');
select public.record_departure(pg_temp.acct(11), 'app_users.removed');
delete from public.app_users where user_id = pg_temp.acct(11);
select is((select count(*)::int from public.user_players where user_id = pg_temp.acct(11)), 0,
          'removal lets go of the character');
select is(pg_temp.scan(20), 'removed/-', 'NEGATIVE: which makes no new account by scanning');
select is(pg_temp.verify(20, 12, 580), 'removed', 'NEGATIVE: nor opens one made with an email');
select is(pg_temp.role_of(12), null, 'which has no place');

insert into public.app_users (user_id, role) values
  (pg_temp.acct(7), 'viewer'), (pg_temp.acct(8), 'viewer'), (pg_temp.acct(10), 'officer');
select is(pg_temp.verify(2, 7, 579), 'other_server',
          'NEGATIVE: a viewer row is not made a member by the roster');
select is(pg_temp.verify(2, 7, 580), 'verified', 'from 580 it is verified');
select is(pg_temp.role_of(7), 'community', 'as a community account only');
select is(pg_temp.verify(10, 10, 580), 'placed', 'staff scanning here change nothing');
select is(pg_temp.role_of(10), 'officer', 'and keep their role');
select is(
  (select string_agg(distinct outcome, ',' order by outcome) from internal.game_login_tickets
    where game_uid between 9466000000000001 and 9466000000000010 and used_at is null),
  null, 'every ticket is spent');

select * from finish();
rollback;
