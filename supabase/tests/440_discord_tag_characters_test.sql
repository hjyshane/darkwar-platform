-- 0440: an admin says which Discord user a character with NO website account is.
-- Who may, that only this alliance's roster is listed, that one person may be
-- several characters, and that the tag moves to the account once there is one.
-- That the two alerts use it is in 397 and 408.
begin;
create extension if not exists pgtap with schema extensions;

select plan(26);

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own) values
  ('00000000-0000-4000-8000-0000004400a1', 580, 'ext-440', 'CharOurs', true),
  ('00000000-0000-4000-8000-0000004400a2', 580, 'ext-440-other', 'CharOther', true);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value) values
  ('own_alliance', '{"alliance_ids": ["00000000-0000-4000-8000-0000004400a1",
                                       "00000000-0000-4000-8000-0000004400a2"]}');

insert into auth.users (id, instance_id, aud, role, email)
select v.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v.email
from (values
    ('00000000-0000-4000-8000-0000004400c1'::uuid, 'char-officer@test.invalid'),
    ('00000000-0000-4000-8000-0000004400c2', 'char-member@test.invalid'),
    ('00000000-0000-4000-8000-0000004400c3', 'char-new@test.invalid'),
    ('00000000-0000-4000-8000-0000004400c4', 'char-own@test.invalid')
  ) as v(id, email);
insert into public.players (player_id, server_id, game_uid, current_name) values
  ('00000000-0000-4000-8000-0000004400b1', 580, 9440000000000001, 'HasSite'),
  ('00000000-0000-4000-8000-0000004400b2', 580, 9440000000000002, 'NoSite'),
  ('00000000-0000-4000-8000-0000004400b3', 580, 9440000000000003, 'NoSiteAlt'),
  ('00000000-0000-4000-8000-0000004400b4', 580, 9440000000000004, 'NoSiteToo'),
  ('00000000-0000-4000-8000-0000004400b5', 580, 9440000000000005, 'Elsewhere');
-- One captured_at per roster batch.
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id, game_uid, name)
select '00000000-0000-4000-8000-00000000f440', 'al.rank', 'test', 't:440:roster:' || p.game_uid,
       now() - interval '1 hour', '00000000-0000-4000-8000-000000000c01', 580,
       case when p.game_uid = 9440000000000005 then '00000000-0000-4000-8000-0000004400a2'::uuid
            else '00000000-0000-4000-8000-0000004400a1' end,
       580, p.player_id, p.game_uid, p.current_name
  from public.players p
 where p.game_uid between 9440000000000001 and 9440000000000005;

insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-0000004400c1', 'officer', 'Char Officer'),
  ('00000000-0000-4000-8000-0000004400c2', 'member', 'Char Member'),
  ('00000000-0000-4000-8000-0000004400c3', 'member', 'Char New'),
  ('00000000-0000-4000-8000-0000004400c4', 'member', 'Char Own');
insert into public.user_players (player_id, user_id) values
  ('00000000-0000-4000-8000-0000004400b1', '00000000-0000-4000-8000-0000004400c2');
insert into public.alliance_memberships (user_id, alliance_id, role) values
  ('00000000-0000-4000-8000-0000004400c1', '00000000-0000-4000-8000-0000004400a1', 'officer'),
  ('00000000-0000-4000-8000-0000004400c2', '00000000-0000-4000-8000-0000004400a1', 'member')
on conflict (user_id, alliance_id) do update set role = excluded.role;
insert into auth.identities (id, user_id, provider, provider_id, identity_data) values
  (gen_random_uuid(), '00000000-0000-4000-8000-0000004400c4', 'discord', '440000000000000009', '{}');
delete from public.role_permissions where capability = 'members.manage' and role = 'officer';

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims',
                    json_build_object('sub', who, 'role', 'authenticated')::text, true);
$$;

-- Whether this transaction holds the lock that tagging a character and linking
-- it to an account both take. One session cannot race itself, so this pins the lock.
create function pg_temp.holds_lock(who uuid) returns boolean language sql as $$
  select exists (
    select 1 from pg_locks l,
           hashtextextended('internal.discord_character_links:' || who, 0) k
     where l.locktype = 'advisory' and l.pid = pg_backend_pid() and l.granted
       and l.classid = ((k >> 32) & 4294967295)::oid
       and l.objid = (k & 4294967295)::oid);
$$;

-- pg_net where the suite runs without it (0411's stub): the board settles answers.
do $$
begin
  create schema if not exists net;
  if to_regclass('net._http_response') is null then
    create table net._http_response (
      id bigint, status_code int, content_type text, headers jsonb, content text,
      timed_out boolean, error_msg text, created timestamptz default now());
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1-7. Who may not.

select ok(pg_temp.holds_lock('00000000-0000-4000-8000-0000004400b1')
      and not pg_temp.holds_lock('00000000-0000-4000-8000-0000004400b2'),
  'linking a character to an account holds that character''s lock');

select ok(not has_table_privilege('authenticated', 'internal.discord_character_links', 'select')
      and not has_table_privilege('anon', 'internal.discord_character_links', 'select'),
  'the table is not readable from the browser');
select ok(not has_function_privilege('anon', 'public.set_discord_character_tag(uuid, text)', 'execute'),
  'the signed out cannot tag');
select ok(not has_function_privilege('authenticated', 'internal.discord_player_id(uuid)', 'execute'),
  'nor may the signed in ask who a character is');
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004400c2');
select throws_ok(
  $$ select public.set_discord_character_tag('00000000-0000-4000-8000-0000004400b2', '440000000000000002') $$,
  '42501', null, 'a member cannot tag');
select pg_temp.act_as('00000000-0000-4000-8000-0000004400c1');
select throws_ok(
  $$ select public.set_discord_character_tag('00000000-0000-4000-8000-0000004400b2', '440000000000000002') $$,
  '42501', null, 'nor an officer without members.manage');
reset role;
select is((select count(*)::int from internal.discord_character_links), 0, 'and nothing was written');

-- ---------------------------------------------------------------------------
-- 8-19. An officer WITH members.manage.

insert into public.role_permissions (role, capability, allowed) values
  ('officer', 'members.manage', true);
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004400c1');
select is(
  (select array_agg(c ->> 'name' order by c ->> 'name')
     from jsonb_array_elements(public.discord_tag_board() -> 'characters') c),
  array['NoSite', 'NoSiteAlt', 'NoSiteToo'],
  'the board lists this alliance''s characters no account has, and only those');
select throws_ok(
  $$ select public.set_discord_character_tag('00000000-0000-4000-8000-0000004400b5', '440000000000000002') $$,
  '42501', null, 'the other alliance''s character cannot be tagged from this one');
select throws_ok(
  $$ select public.set_discord_character_tag('00000000-0000-4000-8000-0000004400b2', '@nosite') $$,
  '22023', null, 'a name is not an ID');
select is(public.set_discord_character_tag('00000000-0000-4000-8000-0000004400b1', '440000000000000002'),
  'account', 'a character with an account is tagged through it');
select is(public.set_discord_character_tag('00000000-0000-4000-8000-0000004400b2', ' 440000000000000002 '),
  'linked', 'one without is tagged');
select is(public.set_discord_character_tag('00000000-0000-4000-8000-0000004400b3', '440000000000000002'),
  'linked', 'and so is the same person''s alt');
select is(public.set_discord_character_tag('00000000-0000-4000-8000-0000004400b4', '440000000000000004'),
  'linked', 'and somebody else');
select is(
  (select c ->> 'discord_id' from jsonb_array_elements(public.discord_tag_board() -> 'characters') c
    where c ->> 'name' = 'NoSite'), '440000000000000002', 'the board shows it');
select is(public.set_discord_character_tag('00000000-0000-4000-8000-0000004400b4', ''),
  'cleared', 'blank takes it back');
reset role;
select ok(pg_temp.holds_lock('00000000-0000-4000-8000-0000004400b2'),
  'and so does tagging it');
select ok(internal.discord_player_id('00000000-0000-4000-8000-0000004400b2') = '440000000000000002'
  and internal.discord_player_id('00000000-0000-4000-8000-0000004400b4') is null,
  'alerts mention the tagged one, and not the one taken back');
select is((select count(*)::int from public.audit_logs
            where action = 'players.discord_tag'
              and actor_user_id = '00000000-0000-4000-8000-0000004400c1'), 4,
  'each change is in the audit log, refusals are not');

-- ---------------------------------------------------------------------------
-- 20-26. The character gets an account.

insert into public.user_players (player_id, user_id) values
  ('00000000-0000-4000-8000-0000004400b2', '00000000-0000-4000-8000-0000004400c3');
select is((select count(*)::int from internal.discord_character_links
            where player_id = '00000000-0000-4000-8000-0000004400b2'), 0,
  'the character''s own tag is gone');
select is(internal.discord_user_id('00000000-0000-4000-8000-0000004400c3'), '440000000000000002',
  'the account has it');
select is(internal.discord_player_id('00000000-0000-4000-8000-0000004400b2'), '440000000000000002',
  'and the character is still mentioned as the same person');

-- The alt joins an account that proved another Discord: that one wins.
insert into public.user_players (player_id, user_id) values
  ('00000000-0000-4000-8000-0000004400b3', '00000000-0000-4000-8000-0000004400c4');
select is((select count(*)::int from internal.discord_links
            where user_id = '00000000-0000-4000-8000-0000004400c4'), 0,
  'an account with its own Discord takes no tag over');
select is(internal.discord_player_id('00000000-0000-4000-8000-0000004400b3'), '440000000000000009',
  'and its character is mentioned as that');

-- A third character, tagged as somebody who is already another account.
insert into internal.discord_character_links (player_id, discord_user_id) values
  ('00000000-0000-4000-8000-0000004400b4', '440000000000000002');
select lives_ok($$ insert into public.user_players (player_id, user_id) values
  ('00000000-0000-4000-8000-0000004400b4', '00000000-0000-4000-8000-0000004400c2') $$,
  'a tag that is already another account does not stop the character being claimed');
select is(internal.discord_user_id('00000000-0000-4000-8000-0000004400c2'), null,
  'and is not given to a second one');

select * from finish();
rollback;
