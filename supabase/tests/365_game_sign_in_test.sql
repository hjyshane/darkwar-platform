-- 0365: game sign-in. Only a ticket the Edge Function got from the store signs
-- anyone in, once; a character with no account gets one, and a member's place
-- when one of our rosters holds it; a character linked to an account signs in
-- there only once the owner turned it on.
begin;
create extension if not exists pgtap with schema extensions;

select plan(47);

-- Two alliances of ours (Primary first) and one that is not.
update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count)
values
  ('00000000-0000-4000-8000-000000365a01', 580, 'ext-game-p', 'GamePrimary', true, 3),
  ('00000000-0000-4000-8000-000000365a02', 580, 'ext-game-s', 'GameSecond', true, 1),
  ('00000000-0000-4000-8000-000000365a03', 580, 'ext-game-o', 'GameOther', false, 1);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_ids": ["00000000-0000-4000-8000-000000365a01",
                                           "00000000-0000-4000-8000-000000365a02"]}');
select public.resolve_own_alliance();

insert into public.players (player_id, server_id, game_uid, current_name, power) values
  ('00000000-0000-4000-8000-000000365b01', 580, 9365000000000001, 'Primo', 90),
  ('00000000-0000-4000-8000-000000365b02', 580, 9365000000000002, 'Secondo', 80),
  ('00000000-0000-4000-8000-000000365b03', 580, 9365000000000003, 'Claimed', 70),
  ('00000000-0000-4000-8000-000000365b04', 580, 9365000000000004, 'Outsider', 60),
  ('00000000-0000-4000-8000-000000365b05', 580, 9365000000000005, 'Owner', 50);

-- One captured_at per batch: alliance_roster_latest takes the newest instant.
insert into public.collectors (collector_id, name)
values ('00000000-0000-4000-8000-000000365c01', 'game sign-in probe');
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, member_rank, hq_level, power, presence_redacted)
select '00000000-0000-4000-8000-000000365c02', 'al.rank', 'test',
       'test:365:roster:' || v.game_uid, v.captured_at,
       '00000000-0000-4000-8000-000000365c01', 580, v.alliance_id, 580, v.player_id,
       v.game_uid, v.name, 1, 30, 10, false
from (values
    ('00000000-0000-4000-8000-000000365a01'::uuid, '00000000-0000-4000-8000-000000365b01'::uuid,
     9365000000000001::bigint, 'Primo', '2026-12-01T10:00:00Z'::timestamptz),
    ('00000000-0000-4000-8000-000000365a01', '00000000-0000-4000-8000-000000365b03',
     9365000000000003, 'Claimed', '2026-12-01T10:00:00Z'),
    ('00000000-0000-4000-8000-000000365a01', '00000000-0000-4000-8000-000000365b05',
     9365000000000005, 'Owner', '2026-12-01T10:00:00Z'),
    ('00000000-0000-4000-8000-000000365a02', '00000000-0000-4000-8000-000000365b02',
     9365000000000002, 'Secondo', '2026-12-01T11:00:00Z'),
    ('00000000-0000-4000-8000-000000365a03', '00000000-0000-4000-8000-000000365b04',
     9365000000000004, 'Outsider', '2026-12-01T12:00:00Z')
  ) as v(alliance_id, player_id, game_uid, name, captured_at);

-- E and F have accounts already, each with a character linked; the n-accounts
-- stand for the ones the Edge Function makes.
insert into auth.users (id, instance_id, aud, role, email)
select v.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v.email
from (values
    ('00000000-0000-4000-8000-000000365d01'::uuid, 'game-e@test.invalid'),
    ('00000000-0000-4000-8000-000000365d02', 'game-f@test.invalid'),
    ('00000000-0000-4000-8000-000000365d11', 'game-n1@test.invalid'),
    ('00000000-0000-4000-8000-000000365d12', 'game-n2@test.invalid'),
    ('00000000-0000-4000-8000-000000365d14', 'game-n4@test.invalid')
  ) as v(id, email);
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-000000365d01', 'member', 'E'),
  ('00000000-0000-4000-8000-000000365d02', 'member', 'F');
insert into public.user_players (player_id, user_id) values
  ('00000000-0000-4000-8000-000000365b03', '00000000-0000-4000-8000-000000365d01'),
  ('00000000-0000-4000-8000-000000365b05', '00000000-0000-4000-8000-000000365d02');

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
$$;

-- ------------------------------------------------------- who may call what
select ok(
  not has_function_privilege('anon', 'public.game_login_issue(uuid, text, text)', 'execute')
  and not has_function_privilege('anon', 'public.game_login_ticket(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.game_login_move(uuid, uuid, text)', 'execute')
  and not has_function_privilege('anon', 'public.game_login_resolve(uuid, bigint, uuid, integer)', 'execute')
  and not has_function_privilege('anon', 'public.game_login_attach(uuid, uuid, uuid, text)', 'execute'),
  'signed out, none of the sign-in steps can be called: they would make accounts');
select ok(
  not has_function_privilege('authenticated', 'public.game_login_resolve(uuid, bigint, uuid, integer)', 'execute')
  and not has_function_privilege('authenticated', 'public.game_login_attach(uuid, uuid, uuid, text)', 'execute')
  and not has_function_privilege('authenticated', 'public.game_login_issue(uuid, text, text)', 'execute'),
  'nor signed in');
select ok(
  has_function_privilege('service_role', 'public.game_login_resolve(uuid, bigint, uuid, integer)', 'execute')
  and has_function_privilege('service_role', 'public.game_login_attach(uuid, uuid, uuid, text)', 'execute'),
  'only the Edge Function''s service role');
select ok(
  not has_function_privilege('anon', 'public.set_game_sign_in(bigint, boolean)', 'execute')
  and not has_function_privilege('anon', 'public.my_game_sign_ins()', 'execute')
  and has_function_privilege('authenticated', 'public.set_game_sign_in(bigint, boolean)', 'execute'),
  'the owner''s switch is for signed-in accounts');

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000365d01');
select throws_ok($$ select * from internal.game_logins $$, '42501', null,
  'an account cannot read which character signs in where');
select throws_ok($$ select * from internal.game_login_tickets $$, '42501', null,
  'nor the tickets');
reset role;

-- ------------------------------------------------------------------ tickets
select lives_ok(
  $$ select public.game_login_issue('11111111-0000-4000-8000-000000000001', 'global') $$,
  'a token from the store becomes a ticket');
select is(public.game_login_ticket('11111111-0000-4000-8000-000000000001'), 'global',
  'and says which store to ask');
select is(public.game_login_ticket('11111111-0000-4000-8000-0000000000ff'), null,
  'a token this server never handed out is not a ticket');
select throws_ok($$ select public.game_login_issue(null, 'global') $$, '22023', null,
  'a ticket needs a token');

select ok(public.game_login_move('11111111-0000-4000-8000-000000000001',
  '11111111-0000-4000-8000-000000000002', 'vn'), 'a hand-off to the VN store carries on there');
select is(public.game_login_ticket('11111111-0000-4000-8000-000000000001'), null,
  'the handed-off token is spent');
select is(public.game_login_ticket('11111111-0000-4000-8000-000000000002'), 'vn',
  'the new one is asked at the VN store');
select ok(not public.game_login_move('11111111-0000-4000-8000-000000000002',
  '11111111-0000-4000-8000-000000000003', 'vn'), 'never to the same store: it cannot go round');

-- ------------------------------------------- new, on the primary alliance roster
select is(
  (select outcome || '/' || coalesce(user_id::text, '-') from public.game_login_resolve(
     '11111111-0000-4000-8000-000000000002', 9365000000000001,
     'aaaaaaaa-0000-4000-8000-000000000001')),
  'new/-', 'a character with no account: new');
select is(
  (select outcome from public.game_login_resolve(
     '11111111-0000-4000-8000-000000000002', 9365000000000001,
     'aaaaaaaa-0000-4000-8000-000000000001')),
  'expired', 'a ticket signs in once');

select is(
  (select coalesce(alliance_id::text, '-') || '/' || linked from public.game_login_attach(
     '11111111-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000365d11',
     'aaaaaaaa-0000-4000-8000-000000000001', 'Primo')),
  '00000000-0000-4000-8000-000000365a01/true', 'the new account joins the roster''s alliance, linked');
select is(
  (select role::text || '/' || display_name from public.app_users
    where user_id = '00000000-0000-4000-8000-000000365d11'),
  'member/Primo', 'as a member, named for the character');
select is(
  (select role::text from public.alliance_memberships
    where user_id = '00000000-0000-4000-8000-000000365d11'
      and alliance_id = '00000000-0000-4000-8000-000000365a01'),
  'member', 'with the primary alliance''s membership');
select is(
  (select user_id::text from public.user_players
    where player_id = '00000000-0000-4000-8000-000000365b01'),
  '00000000-0000-4000-8000-000000365d11', 'and the character linked');
select is(
  (select status from public.player_claims where user_id = '00000000-0000-4000-8000-000000365d11'),
  'approved', 'as a claim would');
select is(
  (select store || '/' || player_uuid::text from public.gift_player_keys
    where alliance_id = '00000000-0000-4000-8000-000000365a01' and game_uid = 9365000000000001),
  'vn/aaaaaaaa-0000-4000-8000-000000000001', 'the scanned token is the Gift Center key, with its store');
select is(
  (select made_account from internal.game_logins where game_uid = 9365000000000001),
  true, 'and the character signs in to it from now on');
select throws_ok(
  $$ select * from public.game_login_attach('11111111-0000-4000-8000-000000000002',
       '00000000-0000-4000-8000-000000365d12', 'aaaaaaaa-0000-4000-8000-000000000001', 'x') $$,
  '22023', null, 'a ticket makes one account, not two');

-- ------------------------------------------------- signing in again: existing
update public.gift_player_keys set expired_at = now()
 where game_uid = 9365000000000001;
select public.game_login_issue('11111111-0000-4000-8000-000000000010', 'global');
select is(
  (select outcome || '/' || user_id::text from public.game_login_resolve(
     '11111111-0000-4000-8000-000000000010', 9365000000000001,
     'aaaaaaaa-0000-4000-8000-000000000010')),
  'existing/00000000-0000-4000-8000-000000365d11', 'the same character signs in to that account');
select is(
  (select store || '/' || player_uuid::text || '/' || (expired_at is null)
     from public.gift_player_keys
    where alliance_id = '00000000-0000-4000-8000-000000365a01' and game_uid = 9365000000000001),
  'global/aaaaaaaa-0000-4000-8000-000000000010/true', 'and an expired key is renewed');

-- ---------------------------------------- new, on the second alliance's roster
select public.game_login_issue('11111111-0000-4000-8000-000000000020', 'global');
select is(
  (select outcome from public.game_login_resolve('11111111-0000-4000-8000-000000000020',
     9365000000000002, 'aaaaaaaa-0000-4000-8000-000000000020')),
  'new', 'Secondo has no account');
select is(
  (select coalesce(alliance_id::text, '-') || '/' || linked from public.game_login_attach(
     '11111111-0000-4000-8000-000000000020', '00000000-0000-4000-8000-000000365d12',
     'aaaaaaaa-0000-4000-8000-000000000020', 'Secondo')),
  '00000000-0000-4000-8000-000000365a02/true', 'and joins the second alliance');
select is(
  (select role::text from public.alliance_memberships
    where user_id = '00000000-0000-4000-8000-000000365d12'
      and alliance_id = '00000000-0000-4000-8000-000000365a02'),
  'member', 'as a member there, as a member code for it would');
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000365d12');
select is(public.current_app_role()::text, 'member', 'and the account is a member on screen');
reset role;

-- ------------------------------------------------- linked elsewhere: taken
select public.game_login_issue('11111111-0000-4000-8000-000000000030', 'global');
select is(
  (select outcome || '/' || coalesce(user_id::text, '-') from public.game_login_resolve(
     '11111111-0000-4000-8000-000000000030', 9365000000000003,
     'aaaaaaaa-0000-4000-8000-000000000030')),
  'taken/-', 'a character linked to an account that has not turned this on is refused');
select is((select count(*)::int from internal.game_logins where game_uid = 9365000000000003), 0,
  'and nothing signs in anywhere for it');
select is((select count(*)::int from public.gift_player_keys where game_uid = 9365000000000003), 0,
  'nor is its key saved');

-- --------------------------- on no roster of ours: a community account (0461)
select public.game_login_issue('11111111-0000-4000-8000-000000000040', 'global');
select is(
  (select outcome from public.game_login_resolve('11111111-0000-4000-8000-000000000040',
     9365000000000004, 'aaaaaaaa-0000-4000-8000-000000000040', 580)),
  'new', 'another alliance''s player may make an account');
select is(
  (select coalesce(alliance_id::text, '-') || '/' || linked from public.game_login_attach(
     '11111111-0000-4000-8000-000000000040', '00000000-0000-4000-8000-000000365d14',
     'aaaaaaaa-0000-4000-8000-000000000040', 'Outsider')),
  '-/true', 'joins no alliance, and has its character linked');
select is(
  (select role::text from public.app_users where user_id = '00000000-0000-4000-8000-000000365d14'),
  'community', 'a community account');
select is(
  (select count(*)::int from public.alliance_memberships
    where user_id = '00000000-0000-4000-8000-000000365d14'), 0, 'with no membership');
select is((select count(*)::int from public.gift_player_keys where game_uid = 9365000000000004), 0,
  'and no key saved: they link it when they want codes');

-- -------------------------------------------------------------- stale ticket
insert into internal.game_login_tickets (token, store, created_at)
values ('11111111-0000-4000-8000-000000000050', 'global', now() - interval '7 minutes');
select is(
  (select outcome from public.game_login_resolve('11111111-0000-4000-8000-000000000050',
     9365000000000005, 'aaaaaaaa-0000-4000-8000-000000000050')),
  'expired', 'a ticket older than its QR signs nobody in');

-- -------------------------------------------------------- the owner's switch
-- F claimed with the character's key: a picked character alone cannot be turned on (0453).
insert into public.gift_player_keys (alliance_id, game_uid, player_uuid, added_by)
values ('00000000-0000-4000-8000-000000365a01', 9365000000000005, gen_random_uuid(),
        '00000000-0000-4000-8000-000000365d02');
insert into public.gift_codes (code, status) values ('KEYS365', 'working');
insert into public.gift_code_claims (code_id, alliance_id, game_uid, status, started_at)
select c.code_id, k.alliance_id, k.game_uid, 'done', k.updated_at + interval '1 minute'
  from public.gift_player_keys k cross join public.gift_codes c
 where c.code = 'KEYS365' and k.game_uid = 9365000000000005;
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000365d02');
select lives_ok($$ select public.set_game_sign_in(9365000000000005, true) $$,
  'F turns game sign-in on for their own character');
select is(
  (select enabled::text || '/' || made_account::text from public.my_game_sign_ins()
    where game_uid = 9365000000000005),
  'true/false', 'and sees it on');
select throws_ok($$ select public.set_game_sign_in(9365000000000001, true) $$, '42501', null,
  'but not for a character that is not theirs');
reset role;

select public.game_login_issue('11111111-0000-4000-8000-000000000060', 'global');
select is(
  (select outcome || '/' || user_id::text from public.game_login_resolve(
     '11111111-0000-4000-8000-000000000060', 9365000000000005,
     'aaaaaaaa-0000-4000-8000-000000000060')),
  'existing/00000000-0000-4000-8000-000000365d02', 'now that character signs in to F''s account');

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000365d02');
select public.set_game_sign_in(9365000000000005, false);
select is(
  (select enabled from public.my_game_sign_ins() where game_uid = 9365000000000005),
  false, 'and F can turn it off again');

select pg_temp.act_as('00000000-0000-4000-8000-000000365d11');
select throws_ok($$ select public.set_game_sign_in(9365000000000001, false) $$, '22023', null,
  'an account the game made cannot lose its only way in');

select pg_temp.act_as('00000000-0000-4000-8000-000000365d14');
select is(
  (select name || '/' || enabled::text || '/' || made_account::text
     from public.my_game_sign_ins() where game_uid = 9365000000000004),
  'Outsider/true/true', 'an account outside the alliance sees what it signs in with');
reset role;

-- ------------------------------------------------------------- not on a loop
insert into internal.game_login_tickets (token, store)
select gen_random_uuid(), 'global' from generate_series(1, 300);
select throws_ok(
  $$ select public.game_login_issue('11111111-0000-4000-8000-000000000070', 'global') $$,
  '54000', null, 'three hundred QRs a minute is the most the store is asked for');

select * from finish();
rollback;
