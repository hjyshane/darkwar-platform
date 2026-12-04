-- 0363: invite links. An officer makes one (only its hash is kept); anyone with
-- it may submit a scan, signed out; nothing is saved until the store itself
-- confirms the key logs in as that player; a withdrawn or expired link does
-- nothing.
begin;
create extension if not exists pgtap with schema extensions;

select plan(35);

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count)
values ('00000000-0000-4000-8000-000000363a01', 580, 'ext-invite', 'InviteTest', true, 1);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_id": "00000000-0000-4000-8000-000000363a01"}');
select public.resolve_own_alliance();

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-000000363d01', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'invite-member@test.invalid'),
  ('00000000-0000-4000-8000-000000363d02', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'invite-officer@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-000000363d01', 'member', 'invite member'),
  ('00000000-0000-4000-8000-000000363d02', 'officer', 'invite officer');

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
$$;
create temp table secrets (name text primary key, secret text);
grant all on secrets to authenticated, anon;
create function pg_temp.secret(n text) returns text language sql as $$
  select secret from secrets where name = n;
$$;

-- --------------------------------------------------------------- making one
select ok(
  not has_function_privilege('anon', 'public.create_gift_invite(text, int, int)', 'execute')
  and not has_function_privilege('anon', 'public.revoke_gift_invite(uuid)', 'execute'),
  'anon cannot make or withdraw invites');
select ok(
  has_function_privilege('anon', 'public.gift_invite_info(text)', 'execute')
  and has_function_privilege('anon', 'public.submit_gift_invite_scan(text, bigint, uuid, text, text)', 'execute')
  and has_function_privilege('anon', 'public.gift_invite_scan_status(text, uuid)', 'execute'),
  'but can use one, signed out');

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000363d01');
select throws_ok($$ select public.create_gift_invite('nope') $$, '42501', null,
  'a member cannot make an invite');

select pg_temp.act_as('00000000-0000-4000-8000-000000363d02');
insert into secrets values ('main', public.create_gift_invite('December', 7, null));
select ok(pg_temp.secret('main') ~ '^[0-9a-f]{64}$', 'an officer makes one and sees its secret once');
select throws_ok($$ select public.create_gift_invite('x', 45) $$, '22023', null,
  'an invite lasts at most 30 days');
select throws_ok($$ select secret_hash from public.gift_invites $$, '42501', null,
  'not even its hash can be read back');
select is((select count(*)::int from public.gift_invites), 1, 'officers see the invite listed');
reset role;

select is(
  (select secret_hash from public.gift_invites), internal.gift_invite_secret_hash(pg_temp.secret('main')),
  'what is stored is the hash of the secret, not the secret');

-- -------------------------------------------------------- using it, signed out
set local role anon;
select is(
  (select alliance_name || '/' || usable from public.gift_invite_info(pg_temp.secret('main'))),
  'InviteTest/true', 'the link names its alliance and is usable');
select is((select count(*)::int from public.gift_invite_info('not-a-secret')), 0,
  'a wrong secret shows nothing');
select throws_ok(
  $$ select public.submit_gift_invite_scan('not-a-secret', 9363000000000001,
       '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a5b', 'global', 'Alt') $$,
  '22023', null, 'a wrong secret cannot submit');

insert into secrets values ('link1', public.submit_gift_invite_scan(pg_temp.secret('main'),
  9363000000000001, '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a5b', 'vn', 'Alt'));
select is(
  public.submit_gift_invite_scan(pg_temp.secret('main'), 9363000000000001,
    '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a5b', 'vn', 'Alt')::text,
  pg_temp.secret('link1'), 'submitting the same scan again is the same check');
select is(
  (select status from public.gift_invite_scan_status(pg_temp.secret('main'), pg_temp.secret('link1')::uuid)),
  'pending', 'the scan waits to be checked');
reset role;

-- ------------------------------------------------- the store confirms: saved
update internal.gift_invite_links set status = 'verifying', sent_at = now()
 where link_id = pg_temp.secret('link1')::uuid;
select is(
  internal.gift_invite_settle(pg_temp.secret('link1')::uuid, 200,
    '{"code":0,"result":{"token":"9363000000000001","uuid":"3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a5b"}}', false),
  'saved', 'the store answers with that player: saved');
select is(
  (select store || '/' || player_uuid::text from public.gift_player_keys
    where alliance_id = '00000000-0000-4000-8000-000000363a01' and game_uid = 9363000000000001),
  'vn/3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a5b', 'the key is saved with its store');
select is(
  (select label from public.gift_extra_players
    where alliance_id = '00000000-0000-4000-8000-000000363a01' and game_uid = 9363000000000001),
  'Alt', 'and the account, not on the roster, is saved under its name');
select is((select uses from public.gift_invites), 1, 'the invite counts one use');

-- --------------------------------------- the store names someone else: refused
set local role anon;
insert into secrets values ('link2', public.submit_gift_invite_scan(pg_temp.secret('main'),
  9363000000000002, '11111111-2222-4333-8444-555555555555', 'global', 'Other'));
reset role;
update internal.gift_invite_links set status = 'verifying', sent_at = now()
 where link_id = pg_temp.secret('link2')::uuid;
select is(
  internal.gift_invite_settle(pg_temp.secret('link2')::uuid, 200,
    '{"code":0,"result":{"token":"9363000000000001"}}', false),
  'refused', 'a key that logs in as a different player is refused');
select is(
  (select count(*)::int from public.gift_player_keys where game_uid = 9363000000000002),
  0, 'and nothing is saved for the claimed player');

-- ------------------------------------------- one use left, two scans waiting
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000363d02');
insert into secrets values ('cap', public.create_gift_invite('one', 7, 1));
reset role;
set local role anon;
insert into secrets values ('capA', public.submit_gift_invite_scan(pg_temp.secret('cap'),
  9363000000000004, '22222222-3333-4444-8555-666666666666', 'global', 'A'));
insert into secrets values ('capB', public.submit_gift_invite_scan(pg_temp.secret('cap'),
  9363000000000005, '33333333-4444-4555-8666-777777777777', 'global', 'B'));
reset role;
update internal.gift_invite_links set status = 'verifying', sent_at = now()
 where link_id in (pg_temp.secret('capA')::uuid, pg_temp.secret('capB')::uuid);
select is(
  internal.gift_invite_settle(pg_temp.secret('capA')::uuid, 200,
    '{"code":0,"result":{"token":"9363000000000004"}}', false),
  'saved', 'a one-use link saves its first confirmed scan');
select is(
  internal.gift_invite_settle(pg_temp.secret('capB')::uuid, 200,
    '{"code":0,"result":{"token":"9363000000000005"}}', false),
  'refused', 'and refuses the second, which was still waiting when the use ran out');
select is(
  (select error from internal.gift_invite_links where link_id = pg_temp.secret('capB')::uuid),
  'this invite link was withdrawn, expired or used up meanwhile',
  'saying why, so the page can tell the member');
set local role anon;
select throws_ok(
  $$ select public.submit_gift_invite_scan(pg_temp.secret('cap'), 9363000000000006,
       '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a5b', 'global', 'C') $$,
  '22023', null, 'a used-up link takes no more scans');
reset role;

-- ------------------------------------------------------------------ hammered
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000363d02');
insert into secrets values ('busy', public.create_gift_invite('busy', 7, null));
reset role;
insert into internal.gift_invite_links (invite_id, game_uid, player_uuid, store, status)
select i.invite_id, 9364000000000000 + g, gen_random_uuid(), 'global', 'refused'
  from public.gift_invites i, generate_series(1, 200) g
 where i.secret_hash = internal.gift_invite_secret_hash(pg_temp.secret('busy'));
set local role anon;
select throws_ok(
  $$ select public.submit_gift_invite_scan(pg_temp.secret('busy'), 9363000000000007,
       '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a5b', 'global', 'D') $$,
  '22023', 'too many scans through this link just now; try again later',
  'a link takes at most 200 scans an hour');
reset role;

-- ------------------------------------------------------- another alliance
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count)
values ('00000000-0000-4000-8000-000000363a02', 581, 'ext-invite-2', 'Elsewhere', false, 1);
insert into public.gift_invites (alliance_id, secret_hash, expires_at)
values ('00000000-0000-4000-8000-000000363a02', 'elsewhere', now() + interval '1 day');
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000363d02');
select is(
  (select count(*)::int from public.gift_invites
    where alliance_id = '00000000-0000-4000-8000-000000363a02'),
  0, 'invites of another alliance stay hidden from an officer');
reset role;

-- ---------------------------------------------------------- withdrawn, expired
set local role anon;
insert into secrets values ('link3', public.submit_gift_invite_scan(pg_temp.secret('main'),
  9363000000000008, '44444444-5555-4666-8777-888888888888', 'global', 'Waiting'));
reset role;
update internal.gift_invite_links set status = 'verifying', sent_at = now()
 where link_id = pg_temp.secret('link3')::uuid;
insert into secrets
select 'main_id', invite_id::text from public.gift_invites
 where secret_hash = internal.gift_invite_secret_hash(pg_temp.secret('main'));
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000363d02');
select public.revoke_gift_invite(pg_temp.secret('main_id')::uuid);
reset role;
select is(
  internal.gift_invite_settle(pg_temp.secret('link3')::uuid, 200,
    '{"code":0,"result":{"token":"9363000000000008"}}', false),
  'refused', 'a scan still waiting when its link is withdrawn saves nothing');
set local role anon;
select is((select usable from public.gift_invite_info(pg_temp.secret('main'))), false,
  'a withdrawn link says so');
select throws_ok(
  $$ select public.submit_gift_invite_scan(pg_temp.secret('main'), 9363000000000003,
       '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a5b', 'global', 'Late') $$,
  '22023', null, 'and takes no more scans');
reset role;

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000363d02');
insert into secrets values ('old', public.create_gift_invite('old', 1, null));
reset role;
update public.gift_invites set expires_at = now() - interval '1 minute'
 where secret_hash = internal.gift_invite_secret_hash(pg_temp.secret('old'));
set local role anon;
select is((select usable from public.gift_invite_info(pg_temp.secret('old'))), false,
  'an expired link is not usable');
reset role;

-- ------------------------------------------ settled by pg_cron: no signed-in user
-- In production gift_invite_tick settles scans from pg_cron, with no JWT, so
-- current_app_role() is 'viewer' and alliance_roster_latest's role check alone
-- would hide every row. The roster still answers because these functions are
-- security definer, owned by postgres, and the view's is_service_request()
-- (0077, restored by 0152 after 0150 dropped it) is true for postgres. Every
-- settle above ran with an officer's claims still set, so none of them would
-- notice that breaking: a roster member would then also be saved as an extra
-- ID, and keep getting codes after leaving the alliance.
--
-- Two roster batches, ONE captured_at each (CLAUDE.md): Kept is on both, Gone
-- only on the older one, so Gone has left.
insert into public.players (player_id, server_id, game_uid, current_name, power, hq_level) values
  ('00000000-0000-4000-8000-000000363b01', 580, 9363000000000009, 'Kept', 90, 30),
  ('00000000-0000-4000-8000-000000363b02', 580, 9363000000000010, 'Gone', 80, 29);
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, member_rank, hq_level, power, presence_redacted, online_state)
select '00000000-0000-4000-8000-000000363c01', 'al.rank', 'test',
       'test:363:roster:' || v.batch || ':' || v.game_uid, v.captured_at,
       '00000000-0000-4000-8000-000000000c01', 580,
       '00000000-0000-4000-8000-000000363a01', 580, v.player_id,
       v.game_uid, v.name, 3, 30, 1, false, 'online'
from (values
    ('old', now() - interval '2 days', '00000000-0000-4000-8000-000000363b01'::uuid, 9363000000000009::bigint, 'Kept'),
    ('old', now() - interval '2 days', '00000000-0000-4000-8000-000000363b02'::uuid, 9363000000000010::bigint, 'Gone'),
    ('new', now() - interval '1 hour', '00000000-0000-4000-8000-000000363b01'::uuid, 9363000000000009::bigint, 'Kept')
  ) as v(batch, captured_at, player_id, game_uid, name);

insert into public.gift_invites (invite_id, alliance_id, secret_hash, expires_at)
values ('00000000-0000-4000-8000-000000363e01', '00000000-0000-4000-8000-000000363a01',
        'settled-by-cron', now() + interval '1 day');
insert into internal.gift_invite_links
  (link_id, invite_id, game_uid, player_uuid, store, name, status, sent_at)
values
  ('00000000-0000-4000-8000-000000363f01', '00000000-0000-4000-8000-000000363e01',
   9363000000000009, '55555555-6666-4777-8888-999999999999', 'global', 'Kept', 'verifying', now()),
  ('00000000-0000-4000-8000-000000363f02', '00000000-0000-4000-8000-000000363e01',
   9363000000000010, '66666666-7777-4888-8999-aaaaaaaaaaaa', 'global', 'Gone', 'verifying', now());

-- '{}' rather than '': the harness stub's auth.uid() casts without nullif.
select set_config('request.jwt.claims', '{}', true);
select ok(auth.uid() is null and public.current_app_role() = 'viewer',
  'what follows runs as the cron job does: nobody signed in');
select is(
  internal.gift_invite_settle('00000000-0000-4000-8000-000000363f01', 200,
    '{"code":0,"result":{"token":"9363000000000009"}}', false),
  'saved', 'a confirmed scan for a player on the newest roster is saved');
select is(
  (select player_uuid::text from public.gift_player_keys
    where alliance_id = '00000000-0000-4000-8000-000000363a01' and game_uid = 9363000000000009),
  '55555555-6666-4777-8888-999999999999', 'with their key');
select is(
  (select count(*)::int from public.gift_extra_players
    where alliance_id = '00000000-0000-4000-8000-000000363a01' and game_uid = 9363000000000009),
  0, 'but not also as a saved ID: the roster already lists them');
select is(
  internal.gift_invite_settle('00000000-0000-4000-8000-000000363f02', 200,
    '{"code":0,"result":{"token":"9363000000000010"}}', false),
  'saved', 'a confirmed scan for a player only on an older roster is saved');
select is(
  (select label from public.gift_extra_players
    where alliance_id = '00000000-0000-4000-8000-000000363a01' and game_uid = 9363000000000010),
  'Gone', 'as a saved ID: only the newest roster counts');

select * from finish();
rollback;
