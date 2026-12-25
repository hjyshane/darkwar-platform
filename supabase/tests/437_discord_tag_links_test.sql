-- 0437: an admin says which Discord user an account is, for mentions only. Who
-- may read and write that, that the person's own Discord identity wins, that
-- one Discord user is one account, how the member list is read, and that a
-- merged account's link follows it.
begin;
create extension if not exists pgtap with schema extensions;

select plan(44);

-- ---------------------------------------------------------------------------
-- Two alliances of ours. An admin; an officer and three members of the first
-- (one with a Discord identity of their own); a member of the second.

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own) values
  ('00000000-0000-4000-8000-0000004370a1', 580, 'ext-436', 'TagOurs', true),
  ('00000000-0000-4000-8000-0000004370a2', 580, 'ext-436-other', 'TagOther', true);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value) values
  ('own_alliance', '{"alliance_ids": ["00000000-0000-4000-8000-0000004370a1",
                                       "00000000-0000-4000-8000-0000004370a2"]}');

insert into auth.users (id, instance_id, aud, role, email)
select v.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v.email
from (values
    ('00000000-0000-4000-8000-0000004370c1'::uuid, 'tag-admin@test.invalid'),
    ('00000000-0000-4000-8000-0000004370c2', 'tag-officer@test.invalid'),
    ('00000000-0000-4000-8000-0000004370c3', 'tag-ann@test.invalid'),
    ('00000000-0000-4000-8000-0000004370c4', 'tag-ben@test.invalid'),
    ('00000000-0000-4000-8000-0000004370c5', 'tag-own@test.invalid'),
    ('00000000-0000-4000-8000-0000004370c6', 'tag-theirs@test.invalid')
  ) as v(id, email);
insert into public.players (player_id, server_id, game_uid, current_name) values
  ('00000000-0000-4000-8000-0000004370b1', 580, 9436000000000001, 'AnnMain'),
  ('00000000-0000-4000-8000-0000004370b2', 580, 9436000000000002, 'AnnAlt');
insert into public.app_users (user_id, role, display_name, player_id) values
  ('00000000-0000-4000-8000-0000004370c1', 'admin', 'Tag Admin', null),
  ('00000000-0000-4000-8000-0000004370c2', 'officer', 'Tag Officer', null),
  ('00000000-0000-4000-8000-0000004370c3', 'member', 'Ann', '00000000-0000-4000-8000-0000004370b1'),
  ('00000000-0000-4000-8000-0000004370c4', 'member', 'Ben', null),
  ('00000000-0000-4000-8000-0000004370c5', 'member', 'Own', null),
  ('00000000-0000-4000-8000-0000004370c6', 'viewer', 'Theirs', null);
insert into public.user_players (player_id, user_id) values
  ('00000000-0000-4000-8000-0000004370b1', '00000000-0000-4000-8000-0000004370c3'),
  ('00000000-0000-4000-8000-0000004370b2', '00000000-0000-4000-8000-0000004370c3')
on conflict (player_id) do nothing;
insert into public.alliance_memberships (user_id, alliance_id, role) values
  ('00000000-0000-4000-8000-0000004370c2', '00000000-0000-4000-8000-0000004370a1', 'officer'),
  ('00000000-0000-4000-8000-0000004370c3', '00000000-0000-4000-8000-0000004370a1', 'member'),
  ('00000000-0000-4000-8000-0000004370c4', '00000000-0000-4000-8000-0000004370a1', 'member'),
  ('00000000-0000-4000-8000-0000004370c5', '00000000-0000-4000-8000-0000004370a1', 'member'),
  ('00000000-0000-4000-8000-0000004370c6', '00000000-0000-4000-8000-0000004370a2', 'member')
on conflict (user_id, alliance_id) do update set role = excluded.role;
-- The permissions grid is per alliance (0200): only this alliance's row here.
delete from public.role_permissions where capability = 'members.manage' and role = 'officer';

insert into auth.identities (id, user_id, provider, provider_id, identity_data) values
  (gen_random_uuid(), '00000000-0000-4000-8000-0000004370c5', 'discord', '436000000000000005',
   '{"sub": "436000000000000005", "full_name": "own_name"}');

create function pg_temp.act_as(who uuid, p_alliance uuid default null) returns void
language sql as $$
  select set_config('request.jwt.claims',
                    json_build_object('sub', who, 'role', 'authenticated')::text, true);
  select set_config('request.headers',
                    case when p_alliance is null then '{}'
                         else json_build_object('x-alliance-id', p_alliance)::text end, true);
$$;

-- pg_net where the suite runs without it (0411's stub).
do $$
begin
  create schema if not exists net;
  if to_regprocedure('net.http_get(text, jsonb, jsonb, integer)') is null then
    create sequence net.stub_437_ids start 43600;
    create function net.http_get(
      url text, params jsonb default '{}', headers jsonb default '{}',
      timeout_milliseconds integer default 5000)
    returns bigint language sql as $f$ select nextval('net.stub_437_ids') $f$;
  end if;
  if to_regclass('net._http_response') is null then
    create table net._http_response (
      id bigint, status_code int, content_type text, headers jsonb, content text,
      timed_out boolean, error_msg text, created timestamptz default now());
  end if;
end $$;

create function pg_temp.answer(p_status int, p_content text) returns void language sql as $$
  select internal.discord_take(r.request_id, p_status, p_content, false, null)
    from internal.discord_requests r
   where r.alliance_id = '00000000-0000-4000-8000-0000004370a1' and r.kind = 'members'
     and r.answered_at is null
$$;
create function pg_temp.account(p_user uuid) returns jsonb language sql as $$
  select a from jsonb_array_elements(public.discord_tag_board() -> 'accounts') a
   where a ->> 'user_id' = p_user::text
$$;

-- ---------------------------------------------------------------------------
-- 1-9. Who may not.

select ok(not has_table_privilege('authenticated', 'internal.discord_links', 'select')
      and not has_table_privilege('authenticated', 'internal.discord_members', 'select')
      and not has_table_privilege('authenticated', 'internal.discord_member_reads', 'select'),
  'the tables are not readable from the browser');
select ok(not has_function_privilege('anon', 'public.discord_tag_board()', 'execute')
      and not has_function_privilege('anon', 'public.refresh_discord_members()', 'execute')
      and not has_function_privilege('anon', 'public.set_discord_tag(uuid, text)', 'execute'),
  'nothing here is for the signed out');
select ok(not has_function_privilege('authenticated', 'internal.discord_user_id(uuid)', 'execute')
      and not has_function_privilege('authenticated', 'internal.discord_tag_accounts()', 'execute'),
  'nor are the pieces for the signed in');

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004370c3');
select throws_ok($$ select public.discord_tag_board() $$, '42501', null,
  'a member cannot read who is who');
select throws_ok($$ select public.refresh_discord_members() $$, '42501', null,
  'nor ask for the member list');
select throws_ok(
  $$ select public.set_discord_tag('00000000-0000-4000-8000-0000004370c3', '436000000000000003') $$,
  '42501', null, 'nor link even their own account');
select pg_temp.act_as('00000000-0000-4000-8000-0000004370c2');
select throws_ok($$ select public.discord_tag_board() $$, '42501', null,
  'an officer without members.manage cannot read it either');
select throws_ok(
  $$ select public.set_discord_tag('00000000-0000-4000-8000-0000004370c3', '436000000000000003') $$,
  '42501', null, 'nor link anybody');
reset role;
select is((select count(*)::int from internal.discord_links), 0, 'and nothing was written');

-- ---------------------------------------------------------------------------
-- 10-14. An officer WITH members.manage: their own alliance only.

insert into public.role_permissions (role, capability, allowed) values
  ('officer', 'members.manage', true);
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004370c2');
-- Tag Admin holds no membership, so the primary alliance's screens list it, as
-- the Members table does (0195 account_in_view).
select ok(
  (select array_agg(a ->> 'name' order by a ->> 'name')
          = array['Ann', 'Ben', 'Own', 'Tag Admin', 'Tag Officer']
     from jsonb_array_elements(public.discord_tag_board() -> 'accounts') a)
  and (select array_agg(d.display_name order by d.display_name)
              = array['Ann', 'Ben', 'Own', 'Tag Admin', 'Tag Officer']
         from public.app_user_directory d),
  'the board lists the accounts the Members table does, one row each, not the other alliance''s');
select throws_ok(
  $$ select public.set_discord_tag('00000000-0000-4000-8000-0000004370c6', '436000000000000006') $$,
  '42501', null, 'an account of the other alliance cannot be linked from this one');
select throws_ok(
  $$ select public.set_discord_tag('00000000-0000-4000-8000-0000004370c3', '@ann') $$,
  '22023', null, 'a name is not an ID');
select is(public.set_discord_tag('00000000-0000-4000-8000-0000004370c3', ' 436000000000000003 '),
  'linked', 'their own alliance''s account is linked by a pasted ID');
reset role;
select is(internal.discord_user_id('00000000-0000-4000-8000-0000004370c3'), '436000000000000003',
  'and every alert now mentions that Discord user');

-- ---------------------------------------------------------------------------
-- 15-21. The rules.

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004370c1', '00000000-0000-4000-8000-0000004370a1');
select is(public.set_discord_tag('00000000-0000-4000-8000-0000004370c4', '436000000000000003'),
  'taken', 'one Discord user is one account');
select is(public.set_discord_tag('00000000-0000-4000-8000-0000004370c4', '436000000000000005'),
  'taken', 'nor may one that somebody proved be given to another account');
select is(public.set_discord_tag('00000000-0000-4000-8000-0000004370c5', '436000000000000009'),
  'own', 'an account with its own Discord identity is not overridden');
select is(pg_temp.account('00000000-0000-4000-8000-0000004370c5') ->> 'source', 'own',
  'the board says that one is their own');
select is(pg_temp.account('00000000-0000-4000-8000-0000004370c3') ->> 'source', 'admin',
  'and the linked one an admin''s');
select is(pg_temp.account('00000000-0000-4000-8000-0000004370c3') -> 'characters',
  '["AnnMain", "AnnAlt"]'::jsonb, 'with their characters, the main one first');
reset role;
select is(internal.discord_user_id('00000000-0000-4000-8000-0000004370c5'), '436000000000000005',
  'their own identity is still whom the alerts mention');

-- 22-24. Ann later proves another Discord; and someone proves the ID an admin gave Ben.
insert into internal.discord_links (user_id, discord_user_id) values
  ('00000000-0000-4000-8000-0000004370c4', '436000000000000004');
select is(internal.discord_user_id('00000000-0000-4000-8000-0000004370c4'), '436000000000000004',
  'Ben is linked');
insert into auth.identities (id, user_id, provider, provider_id, identity_data) values
  (gen_random_uuid(), '00000000-0000-4000-8000-0000004370c3', 'discord', '436000000000000033', '{}'),
  (gen_random_uuid(), '00000000-0000-4000-8000-0000004370c6', 'discord', '436000000000000004', '{}');
select is(internal.discord_user_id('00000000-0000-4000-8000-0000004370c3'), '436000000000000033',
  'an identity proved later beats the admin''s link');
select ok((select count(*) = 1 from internal.discord_links
            where user_id = '00000000-0000-4000-8000-0000004370c4')
  and internal.discord_user_id('00000000-0000-4000-8000-0000004370c4') is null,
  'and a link to a Discord user another account proved mentions nobody');
delete from auth.identities where provider_id in ('436000000000000033', '436000000000000004');

-- 25-27. Taking it back, and the record.
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004370c1', '00000000-0000-4000-8000-0000004370a1');
select is(public.set_discord_tag('00000000-0000-4000-8000-0000004370c4', null), 'cleared',
  'blank takes a link back');
reset role;
select is((select count(*)::int from internal.discord_links
            where user_id = '00000000-0000-4000-8000-0000004370c4'), 0, 'and it is gone');
select is((select count(*)::int from public.audit_logs
            where action = 'app_users.discord_tag'
              and entity_id in ('00000000-0000-4000-8000-0000004370c3',
                                '00000000-0000-4000-8000-0000004370c4')), 2,
  'each change is in the audit log, refusals are not');

-- 28-30. Ann proves another Discord again. Her old link is not in use, so
-- it does not hold the ID.
insert into auth.identities (id, user_id, provider, provider_id, identity_data) values
  (gen_random_uuid(), '00000000-0000-4000-8000-0000004370c3', 'discord', '436000000000000033', '{}');
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004370c1', '00000000-0000-4000-8000-0000004370a1');
select is(public.set_discord_tag('00000000-0000-4000-8000-0000004370c4', '436000000000000003'),
  'linked', 'an ID left on an account that connected another Discord can be given away');
reset role;
select ok(internal.discord_user_id('00000000-0000-4000-8000-0000004370c4') = '436000000000000003'
  and internal.discord_user_id('00000000-0000-4000-8000-0000004370c3') = '436000000000000033',
  'each is mentioned as their own');
select is((select count(*)::int from public.audit_logs
            where action = 'app_users.discord_tag'
              and entity_id = '00000000-0000-4000-8000-0000004370c3'
              and before ->> 'discord_user_id' = '436000000000000003'
              and after ->> 'discord_user_id' is null), 1,
  'and the link that gave way is in the audit log');
-- As it was, for the tests below.
delete from auth.identities where provider_id = '436000000000000033';
update internal.discord_links set user_id = '00000000-0000-4000-8000-0000004370c3'
 where discord_user_id = '436000000000000003';

-- ---------------------------------------------------------------------------
-- 31-41. The member list.

update internal.gift_discord_feed set bot_token = null where singleton;
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004370c1', '00000000-0000-4000-8000-0000004370a1');
select is(public.refresh_discord_members(), 'no-bot', 'no token: said, not attempted');
reset role;
update internal.gift_discord_feed set bot_token = 'test-token-436' where singleton;
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004370c1', '00000000-0000-4000-8000-0000004370a1');
select is(public.refresh_discord_members(), 'no-server',
  'a server not learned from a webhook is not asked about');
reset role;
insert into internal.discord_directory (alliance_id, guild_id, roles) values
  ('00000000-0000-4000-8000-0000004370a1', '436000000000000100', '[{"id": "1", "name": "R4"}]');
insert into internal.discord_members (alliance_id, discord_user_id, name, seen_at) values
  ('00000000-0000-4000-8000-0000004370a1', '436000000000000077', 'Gone', now() - interval '1 day');
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004370c1', '00000000-0000-4000-8000-0000004370a1');
select is(public.refresh_discord_members(), 'sent', 'the bot is asked');
select is(public.refresh_discord_members(), 'wait', 'once at a time');
reset role;

-- A full page: 1,000 people, one of them a bot.
select pg_temp.answer(200, (
  select jsonb_agg(jsonb_build_object('nick', null, 'user', jsonb_build_object(
           'id', (436000000000010000 + n)::text, 'username', 'user' || n, 'bot', n = 1)))::text
    from generate_series(1, 1000) n));
select ok(
  (select count(*) = 1 from internal.discord_requests
    where alliance_id = '00000000-0000-4000-8000-0000004370a1' and kind = 'members')
  and (select read_at is null from internal.discord_member_reads
        where alliance_id = '00000000-0000-4000-8000-0000004370a1')
  and exists (select 1 from internal.discord_members where name = 'Gone'),
  'a full page asks for the next, and drops nobody yet');
select pg_temp.answer(200,
  '[{"nick": "Ann in CBFW", "user": {"id": "436000000000000003", "username": "ann", "global_name": "Ann"}},
    {"nick": null, "user": {"id": "436000000000000004", "username": "ben", "global_name": "Benny"}},
    {"user": {"id": "nonsense", "username": "x"}}]');
select is((select count(*)::int from internal.discord_members
            where alliance_id = '00000000-0000-4000-8000-0000004370a1'), 1001,
  'both pages are kept, without the bot, the malformed one, or whoever left');
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004370c1', '00000000-0000-4000-8000-0000004370a1');
select is(
  (select array_agg(m ->> 'name' order by m ->> 'id')
     from jsonb_array_elements(public.discord_tag_board() -> 'members') m
    where m ->> 'id' in ('436000000000000003', '436000000000000004')),
  array['Ann in CBFW', 'Benny'], 'named as the server shows them');
select is(pg_temp.account('00000000-0000-4000-8000-0000004370c3') ->> 'discord_name', 'Ann in CBFW',
  'and a linked account shows that name');
select pg_temp.act_as('00000000-0000-4000-8000-0000004370c1', '00000000-0000-4000-8000-0000004370a2');
select is(public.discord_tag_board() -> 'members', '[]'::jsonb,
  'another alliance does not see this server''s people');
reset role;

-- Server Members Intent off: said, the list and the roles kept.
update internal.discord_member_reads set asked_at = now() - interval '1 minute'
 where alliance_id = '00000000-0000-4000-8000-0000004370a1';
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004370c1', '00000000-0000-4000-8000-0000004370a1');
select public.refresh_discord_members();
reset role;
select pg_temp.answer(403, '{"message": "Missing Access", "code": 50001}');
select ok(
  (select last_error like '%Server Members Intent%' from internal.discord_member_reads
    where alliance_id = '00000000-0000-4000-8000-0000004370a1')
  and (select count(*) = 1001 from internal.discord_members
        where alliance_id = '00000000-0000-4000-8000-0000004370a1'),
  'a refusal names the switch to turn on and keeps the last list');
select ok(
  (select problem is null and jsonb_array_length(roles) = 1 from internal.discord_directory
    where alliance_id = '00000000-0000-4000-8000-0000004370a1'),
  'and does not say the bot is out of the server');

-- ---------------------------------------------------------------------------
-- 42-44. Accounts that go away.

insert into internal.merged_accounts (user_id, merged_into) values
  ('00000000-0000-4000-8000-0000004370c3', '00000000-0000-4000-8000-0000004370c4');
select is(internal.discord_user_id('00000000-0000-4000-8000-0000004370c4'), '436000000000000003',
  'a merged account''s link follows it into the one that is kept');
select is((select count(*)::int from internal.discord_links
            where user_id = '00000000-0000-4000-8000-0000004370c3'), 0, 'and leaves the closed one');
delete from public.app_users where user_id = '00000000-0000-4000-8000-0000004370c4';
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004370c1', '00000000-0000-4000-8000-0000004370a1');
select is(public.set_discord_tag('00000000-0000-4000-8000-0000004370c2', '436000000000000003'),
  'linked', 'a removed account does not hold on to its Discord user');
reset role;

select * from finish();
rollback;
