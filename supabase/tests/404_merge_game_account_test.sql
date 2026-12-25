-- 0404: an admin merges a game-made account into the person's other account:
-- everything they own moves, the higher role wins, the game-made one closes.
begin;
create extension if not exists pgtap with schema extensions;

select plan(32);

-- A admin, O officer (main Opal). G and G2 were made by game sign-in, each with
-- its character. G3 was made by a scan of Opal, which O already held, so it got
-- no character. E is G's person's email account: a viewer, no main, a pending
-- claim on G's character. W signed up with email and is still waiting.
insert into public.players (player_id, server_id, game_uid, current_name, power) values
  ('00000000-0000-4000-8000-000000404b01', 580, 9404000000000001, 'Gee', 90),
  ('00000000-0000-4000-8000-000000404b02', 580, 9404000000000002, 'Gee Two', 80),
  ('00000000-0000-4000-8000-000000404b03', 580, 9404000000000003, 'Opal', 70);

-- Game-made accounts carry the app_metadata the Edge Function writes (0365).
insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data)
select v.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v.email,
       case when v.game then '{"provider": "email", "made_by_game": true}'::jsonb
            else '{"provider": "email"}'::jsonb end
from (values
    ('00000000-0000-4000-8000-000000404a01'::uuid, 'merge-admin@test.invalid', false),
    ('00000000-0000-4000-8000-000000404a02', 'merge-officer@test.invalid', false),
    ('00000000-0000-4000-8000-000000404d01', 'game-9404000000000001@game.invalid', true),
    ('00000000-0000-4000-8000-000000404d02', 'game-9404000000000002@game.invalid', true),
    ('00000000-0000-4000-8000-000000404d03', 'merge-e@test.invalid', false),
    ('00000000-0000-4000-8000-000000404d04', 'merge-w@test.invalid', false),
    ('00000000-0000-4000-8000-000000404d05', 'game-9404000000000003@game.invalid', true)
  ) as v(id, email, game);

insert into public.alliances (alliance_id, server_id, external_id, current_name) values
  ('00000000-0000-4000-8000-000000404c01', 580, 'merge404x', 'Other X');

insert into public.app_users (user_id, role, display_name, player_id) values
  ('00000000-0000-4000-8000-000000404a01', 'admin', 'Admin', null),
  ('00000000-0000-4000-8000-000000404a02', 'officer', 'Officer', '00000000-0000-4000-8000-000000404b03'),
  ('00000000-0000-4000-8000-000000404d01', 'member', 'Gee', '00000000-0000-4000-8000-000000404b01'),
  ('00000000-0000-4000-8000-000000404d02', 'member', 'Gee Two', '00000000-0000-4000-8000-000000404b02'),
  ('00000000-0000-4000-8000-000000404d03', 'viewer', 'Email E', null),
  ('00000000-0000-4000-8000-000000404d05', 'viewer', 'Gee Three', null);

insert into internal.game_logins (game_uid, user_id, made_account) values
  (9404000000000001, '00000000-0000-4000-8000-000000404d01', true),
  (9404000000000002, '00000000-0000-4000-8000-000000404d02', true),
  (9404000000000003, '00000000-0000-4000-8000-000000404d05', true);

insert into public.alliance_memberships (user_id, alliance_id, role) values
  ('00000000-0000-4000-8000-000000404d01', '00000000-0000-4000-8000-000000404c01', 'officer'),
  ('00000000-0000-4000-8000-000000404d03', '00000000-0000-4000-8000-000000404c01', 'member');

insert into public.player_claims (user_id, player_id, status, decided_at, decided_by) values
  ('00000000-0000-4000-8000-000000404d01', '00000000-0000-4000-8000-000000404b01', 'approved',
   now(), '00000000-0000-4000-8000-000000404d01');
insert into public.player_claims (user_id, player_id, status) values
  ('00000000-0000-4000-8000-000000404d03', '00000000-0000-4000-8000-000000404b01', 'pending');

-- G and E both favourite G's character (a duplicate, dropped); G also server 580.
insert into public.favourites (user_id, player_id, server_id) values
  ('00000000-0000-4000-8000-000000404d01', '00000000-0000-4000-8000-000000404b01', null),
  ('00000000-0000-4000-8000-000000404d01', null, 580),
  ('00000000-0000-4000-8000-000000404d03', '00000000-0000-4000-8000-000000404b01', null);
insert into public.planner_plans (user_id, name) values
  ('00000000-0000-4000-8000-000000404d01', 'Gee plan');
insert into public.shield_alerts (player_id, user_id) values
  ('00000000-0000-4000-8000-000000404b01', '00000000-0000-4000-8000-000000404d01');
insert into public.audit_logs (actor_user_id, action, entity_type) values
  ('00000000-0000-4000-8000-000000404d01', 'test.before_merge', 'test');

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
$$;

-- A guide by A, a comment on it by G.
select pg_temp.act_as('00000000-0000-4000-8000-000000404a01');
insert into public.guides (guide_id, title, body, category, published_at) values
  ('00000000-0000-4000-8000-000000404e01', 'Merge', 'Read me.', 'tip', now());
select pg_temp.act_as('00000000-0000-4000-8000-000000404d01');
insert into public.post_comments (guide_id, body) values
  ('00000000-0000-4000-8000-000000404e01', 'from the game account');

create function pg_temp.scan(p_token uuid, p_game_uid bigint) returns text language sql as $$
  select public.game_login_issue(p_token, 'global');
  select outcome || '/' || coalesce(user_id::text, '-')
    from public.game_login_resolve(p_token, p_game_uid, gen_random_uuid());
$$;

-- ------------------------------------------------------- who may call what
select ok(
  not has_function_privilege('anon', 'public.merge_game_account(uuid, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.accounts_for_merge()', 'execute')
  and not has_function_privilege('authenticated', 'internal.app_role_rank(public.app_role)', 'execute')
  and not has_function_privilege('authenticated', 'internal.app_users_refuse_merged()', 'execute')
  and not has_function_privilege('authenticated', 'internal.made_by_game(uuid)', 'execute'),
  'anon calls neither merge function; the helpers are the definers'' alone');

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000404a02');
select throws_ok($$ select * from internal.merged_accounts $$, '42501', null,
  'nobody reads the merged-accounts list directly');
select is((select count(*)::int from public.accounts_for_merge()), 0,
  'an officer is shown no accounts to merge');
select throws_ok(
  $$ select public.merge_game_account('00000000-0000-4000-8000-000000404d01',
                                      '00000000-0000-4000-8000-000000404d03') $$,
  '42501', null, 'an officer cannot merge accounts');

-- ------------------------------------------------------------- the picker
select pg_temp.act_as('00000000-0000-4000-8000-000000404a01');
select is(
  (select made_by_game::text || '/' || main_player_name || '/' || game_uid
     from public.accounts_for_merge() where user_id = '00000000-0000-4000-8000-000000404d01'),
  'true/Gee/9404000000000001', 'the admin sees G as game-made, with its character');
select is(
  (select coalesce(role::text, 'waiting') || '/' || made_by_game::text
     from public.accounts_for_merge() where user_id = '00000000-0000-4000-8000-000000404d04'),
  'waiting/false', 'an account still waiting to join is a merge target, role null');

-- ----------------------------------------------------------------- refusals
select throws_ok(
  $$ select public.merge_game_account('00000000-0000-4000-8000-000000404d03',
                                      '00000000-0000-4000-8000-000000404d01') $$,
  '22023', null, 'an email account is not merged away');
select throws_ok(
  $$ select public.merge_game_account('00000000-0000-4000-8000-000000404d01',
                                      '00000000-0000-4000-8000-000000404d01') $$,
  '22023', null, 'an account is not merged into itself');

-- -------------------------------------------------------------- G into E
select is(
  public.merge_game_account('00000000-0000-4000-8000-000000404d01',
                            '00000000-0000-4000-8000-000000404d03'),
  '{"characters": 1, "game_sign_ins": 1, "favourites": 1, "planner_plans": 1,
    "shield_alerts": 1, "comments": 1}'::jsonb,
  'the merge reports what moved; the duplicate favourite did not');
reset role;

select is(
  (select role::text || '/' || display_name || '/' || coalesce(player_id::text, '-')
     from public.app_users where user_id = '00000000-0000-4000-8000-000000404d03'),
  'member/Email E/00000000-0000-4000-8000-000000404b01',
  'E takes the higher role, keeps its name, and G''s character becomes its main');
select is(
  (select user_id from public.user_players where player_id = '00000000-0000-4000-8000-000000404b01'),
  '00000000-0000-4000-8000-000000404d03'::uuid, 'the character is linked to E');
select is(
  (select user_id::text || '/' || made_account::text
     from internal.game_logins where game_uid = 9404000000000001),
  '00000000-0000-4000-8000-000000404d03/false',
  'sign-in with the game now opens E, and E may turn it off');
select is(
  (select status || '/' || player_id::text || '/' || decided_by::text
     from public.player_claims where user_id = '00000000-0000-4000-8000-000000404d03'),
  'approved/00000000-0000-4000-8000-000000404b01/00000000-0000-4000-8000-000000404d03',
  'E''s pending claim gives way to G''s approved one, decided by the same person');
select is(
  (select count(*)::int from public.favourites
    where user_id = '00000000-0000-4000-8000-000000404d03'),
  2, 'E keeps its favourite and gains G''s other one');
select is(
  (select count(*)::int from public.planner_plans
    where user_id = '00000000-0000-4000-8000-000000404d03')
  + (select count(*)::int from public.shield_alerts
      where user_id = '00000000-0000-4000-8000-000000404d03'),
  2, 'the plan and the shield alert are E''s');
select is(
  (select author_user_id from public.post_comments where body = 'from the game account'),
  '00000000-0000-4000-8000-000000404d03'::uuid, 'G''s comment is E''s');
select is(
  (select role::text from public.alliance_memberships
    where user_id = '00000000-0000-4000-8000-000000404d03'
      and alliance_id = '00000000-0000-4000-8000-000000404c01'),
  'officer', 'in the other alliance E takes G''s higher role');
select is(
  (select count(*)::int from public.app_users where user_id = '00000000-0000-4000-8000-000000404d01')
  || '/' || (select merged_into::text from internal.merged_accounts
              where user_id = '00000000-0000-4000-8000-000000404d01'),
  '0/00000000-0000-4000-8000-000000404d03', 'G is closed and recorded as merged into E');
select is(
  (select actor_user_id::text from public.audit_logs where action = 'test.before_merge')
  || '/' || (select actor_user_id::text from public.audit_logs
              where action = 'app_users.merged'
                and entity_id = '00000000-0000-4000-8000-000000404d01'),
  '00000000-0000-4000-8000-000000404d03/00000000-0000-4000-8000-000000404a01',
  'G''s audit rows name E, and the merge is logged under the admin');
select throws_ok(
  $$ insert into public.app_users (user_id, role) values
       ('00000000-0000-4000-8000-000000404d01', 'member') $$,
  '42501', null, 'a merged account can never be given access again');
-- The merge made E an officer, and an officer turns game sign-in on themselves
-- (0435).
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-000000404d03"}', true);
select public.set_game_sign_in(9404000000000001, true);
select is(
  pg_temp.scan('00000000-0000-4000-8000-000000404f01', 9404000000000001),
  'existing/00000000-0000-4000-8000-000000404d03', 'once E turns it on, the next scan of the character opens E');

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000404a01');
select ok(
  not exists (select 1 from public.waiting_to_join()
               where user_id = '00000000-0000-4000-8000-000000404d01')
  and exists (select 1 from public.waiting_to_join()
               where user_id = '00000000-0000-4000-8000-000000404d04'),
  'the closed game account is not somebody waiting to join; W still is');
select throws_ok(
  $$ select public.merge_game_account('00000000-0000-4000-8000-000000404d01',
                                      '00000000-0000-4000-8000-000000404d03') $$,
  '22023', null, 'a merged account cannot be merged twice');

-- ------------------------------------------- G2 into W, who is still waiting
select lives_ok(
  $$ select public.merge_game_account('00000000-0000-4000-8000-000000404d02',
                                      '00000000-0000-4000-8000-000000404d04') $$,
  'a game account merges into an account still waiting to join');
select ok(
  not exists (select 1 from public.waiting_to_join()
               where user_id = '00000000-0000-4000-8000-000000404d04'),
  'W is no longer waiting');
reset role;
select is(
  (select role::text || '/' || display_name || '/' || player_id::text
     from public.app_users where user_id = '00000000-0000-4000-8000-000000404d04'),
  'member/Gee Two/00000000-0000-4000-8000-000000404b02',
  'W gets G2''s role, name and character');

-- ------------------------- G3, whose character O holds, into E: its only way in
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000404a01');
select lives_ok(
  $$ select public.merge_game_account('00000000-0000-4000-8000-000000404d05',
                                      '00000000-0000-4000-8000-000000404d03') $$,
  'a game account with no character merges');
reset role;
select is(
  (select user_id::text || '/' || made_account::text
     from internal.game_logins where game_uid = 9404000000000003),
  '00000000-0000-4000-8000-000000404d03/true',
  'a sign-in for a character E does not hold stays made_account, so no scan drops it');
select is(
  (select role::text from public.app_users where user_id = '00000000-0000-4000-8000-000000404d03'),
  'member', 'a lower role never lowers E');

-- E now holds a made_account sign-in, but E is still an email account: being
-- game-made is the account's own app_metadata, not a login row it was handed.
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000404a01');
select is(
  (select made_by_game from public.accounts_for_merge()
    where user_id = '00000000-0000-4000-8000-000000404d03'),
  false, 'holding a made_account sign-in does not make E game-made in the picker');
select throws_ok(
  $$ select public.merge_game_account('00000000-0000-4000-8000-000000404d03',
                                      '00000000-0000-4000-8000-000000404d04') $$,
  '22023', null, 'nor can E then be merged away and closed');
reset role;

-- ------------------------------------------- the comment author stays put
select pg_temp.act_as('00000000-0000-4000-8000-000000404a01');
update public.post_comments set author_user_id = '00000000-0000-4000-8000-000000404a02'
 where body = 'from the game account';
select set_config('dw.merge_from', '00000000-0000-4000-8000-000000404a01', true);
select set_config('dw.merge_into', '00000000-0000-4000-8000-000000404a02', true);
update public.post_comments set author_user_id = '00000000-0000-4000-8000-000000404a02'
 where body = 'from the game account';
select is(
  (select author_user_id from public.post_comments where body = 'from the game account'),
  '00000000-0000-4000-8000-000000404d03'::uuid,
  'outside the merge, and for any other pair, an author change is put back');

select * from finish();
rollback;
