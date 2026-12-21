-- 0411: the bot reads an alliance's Discord server - the one its own webhooks
-- post into - so roles and channels are picked by name, and an admin's picked
-- channel gets a webhook. Who may ask, what each Discord answer does to the
-- directory, that a server is only ever learned from the alliance's own
-- webhooks, and that a made webhook becomes that alliance's channel.
begin;
create extension if not exists pgtap with schema extensions;

select plan(45);

-- ---------------------------------------------------------------------------
-- Fixtures: two alliances of ours, webhooks for each; a member, an officer, an
-- admin. No bot token yet.

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own) values
  ('00000000-0000-4000-8000-0000004110a1', 580, 'ext-411', 'DirOurs', true),
  ('00000000-0000-4000-8000-0000004110a2', 580, 'ext-411-other', 'DirOther', true);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value) values
  ('own_alliance', '{"alliance_ids": ["00000000-0000-4000-8000-0000004110a1",
                                       "00000000-0000-4000-8000-0000004110a2"]}');

insert into public.notification_channels (channel, webhook_url, enabled, alliance_id) values
  ('dir-ours-1', 'https://discord.com/api/webhooks/4110001/ours-one', true,
   '00000000-0000-4000-8000-0000004110a1'),
  ('dir-ours-2', 'https://discordapp.com/api/v9/webhooks/4110002/ours-two?wait=true', false,
   '00000000-0000-4000-8000-0000004110a1'),
  ('dir-theirs', 'https://discord.com/api/webhooks/4110003/theirs', true,
   '00000000-0000-4000-8000-0000004110a2');

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-0000004110c1', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'dir-member@test.invalid'),
  ('00000000-0000-4000-8000-0000004110c2', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'dir-officer@test.invalid'),
  ('00000000-0000-4000-8000-0000004110c3', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'dir-admin@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-0000004110c1', 'member', 'dir member'),
  ('00000000-0000-4000-8000-0000004110c2', 'officer', 'dir officer'),
  ('00000000-0000-4000-8000-0000004110c3', 'admin', 'dir admin');

update internal.gift_discord_feed set bot_token = null where singleton;

create function pg_temp.act_as(who uuid, p_alliance uuid default null) returns void
language sql as $$
  select set_config('request.jwt.claims',
                    json_build_object('sub', who, 'role', 'authenticated')::text, true);
  select set_config('request.headers',
                    case when p_alliance is null then '{}'
                         else json_build_object('x-alliance-id', p_alliance)::text end, true);
$$;

-- pg_net where the suite runs without it (the local stub): request ids and
-- nothing sent. In CI the real one queues requests the rollback discards.
do $$
begin
  create schema if not exists net;
  if to_regclass('net.stub_411_ids') is null
     and to_regprocedure('net.http_get(text, jsonb, jsonb, integer)') is null then
    create sequence net.stub_411_ids start 41100;
    create function net.http_get(
      url text, params jsonb default '{}', headers jsonb default '{}',
      timeout_milliseconds integer default 5000)
    returns bigint language sql as $f$ select nextval('net.stub_411_ids') $f$;
  end if;
  if to_regprocedure('net.http_post(text, jsonb, jsonb, jsonb, integer)') is null then
    if to_regclass('net.stub_411_ids') is null then
      create sequence net.stub_411_ids start 41100;
    end if;
    create function net.http_post(
      url text, body jsonb default '{}', params jsonb default '{}',
      headers jsonb default '{}', timeout_milliseconds integer default 5000)
    returns bigint language sql as $f$ select nextval('net.stub_411_ids') $f$;
  end if;
  if to_regclass('net._http_response') is null then
    create table net._http_response (
      id bigint, status_code int, content_type text, headers jsonb, content text,
      timed_out boolean, error_msg text, created timestamptz default now());
  end if;
end $$;

-- Answer the alliance's unanswered question of a kind (and channel), as
-- Discord would.
create function pg_temp.answer(
  p_alliance uuid, p_kind text, p_status int, p_content text, p_channel text default null)
returns void language sql as $$
  select internal.discord_take(r.request_id, p_status, p_content, false, null)
    from internal.discord_requests r
   where r.alliance_id = p_alliance and r.kind = p_kind and r.answered_at is null
     and (p_channel is null or r.detail ->> 'channel' = p_channel)
$$;

create function pg_temp.dir(p_alliance uuid) returns internal.discord_directory
language sql as $$
  select * from internal.discord_directory where alliance_id = p_alliance
$$;

-- The throttle reads now(), which a transaction does not move.
create function pg_temp.unthrottle() returns void language sql as $$
  update internal.discord_directory set asked_at = null where alliance_id is not null
$$;

-- ---------------------------------------------------------------------------
-- 1-4. Who may ask.

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004110c1');
select throws_ok($$ select public.discord_directory() $$, '42501', null,
  'a member who words nothing and keeps no alarms cannot read the server');
select throws_ok($$ select public.refresh_discord_directory() $$, '42501', null,
  'nor ask Discord again');
select throws_ok($$ select public.create_discord_webhook('x', '411000000000000201') $$, '42501',
  null, 'nor make a webhook');
select pg_temp.act_as('00000000-0000-4000-8000-0000004110c2');
select throws_ok($$ select public.create_discord_webhook('x', '411000000000000201') $$, '42501',
  null, 'an officer reads the server but making a webhook is for admins');

-- ---------------------------------------------------------------------------
-- 5-6. No bot token: said, not attempted.

select is(public.refresh_discord_directory(), 'no-bot', 'with no token nothing is asked');
select is(public.discord_directory() ->> 'problem', 'no-bot', 'and the screen is told why');
reset role;

-- ---------------------------------------------------------------------------
-- 7-10. With the token: every webhook of OUR alliance, and the application.

update internal.gift_discord_feed set bot_token = 'test-token-411' where singleton;
select pg_temp.unthrottle();
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004110c2');
select is(public.refresh_discord_directory(), 'sent', 'an officer asks Discord');
reset role;
select results_eq(
  $$ select detail ->> 'channel' from internal.discord_requests
      where kind = 'webhook' order by 1 $$,
  $$ values ('dir-ours-1'), ('dir-ours-2') $$,
  'each of our webhooks is asked which server it posts into, off ones too, and never another alliance''s');
select is((select count(*)::int from internal.discord_requests where kind = 'application'), 1,
  'and the bot''s application, for the invite link');
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004110c2');
select is(public.refresh_discord_directory(), 'wait', 'asking again at once waits');
reset role;

-- ---------------------------------------------------------------------------
-- 11-18. The answers.

select pg_temp.answer('00000000-0000-4000-8000-0000004110a1', 'application', 200,
  '{"id": "411000000000000001", "name": "darkwar"}');
select pg_temp.answer('00000000-0000-4000-8000-0000004110a1', 'webhook', 200,
  '{"type": 1, "id": "4110001", "guild_id": "411000000000000100",
    "channel_id": "411000000000000201", "token": "ours-one"}', 'dir-ours-1');
select is((pg_temp.dir('00000000-0000-4000-8000-0000004110a1')).guild_id, null,
  'one webhook answered is not yet the server: the others may disagree');
select pg_temp.answer('00000000-0000-4000-8000-0000004110a1', 'webhook', 200,
  '{"type": 1, "id": "4110002", "guild_id": "411000000000000100",
    "channel_id": "411000000000000202", "token": "ours-two"}', 'dir-ours-2');
select is((pg_temp.dir('00000000-0000-4000-8000-0000004110a1')).guild_id, '411000000000000100',
  'every webhook in one server: that is the alliance''s server');
select is((pg_temp.dir('00000000-0000-4000-8000-0000004110a1')).webhooks,
  '{"dir-ours-1": "411000000000000201", "dir-ours-2": "411000000000000202"}'::jsonb,
  'and each channel name knows the Discord channel it posts into');
select results_eq(
  $$ select kind from internal.discord_requests
      where alliance_id = '00000000-0000-4000-8000-0000004110a1'
        and detail ->> 'guild' = '411000000000000100' order by 1 $$,
  $$ values ('channels'), ('guild'), ('roles') $$,
  'a server new to the alliance is read at once: itself, its roles, its channels');

select pg_temp.answer('00000000-0000-4000-8000-0000004110a1', 'guild', 200,
  '{"id": "411000000000000100", "name": "CBFW Discord"}');
select pg_temp.answer('00000000-0000-4000-8000-0000004110a1', 'roles', 200,
  '[{"id": "411000000000000100", "name": "@everyone", "position": 0, "color": 0},
    {"id": "411000000000000301", "name": "R4", "position": 3, "color": 15158332,
     "mentionable": true},
    {"id": "411000000000000302", "name": "Member", "position": 1, "color": 0},
    {"id": "411000000000000303", "name": "darkwar", "position": 2, "managed": true}]');
select pg_temp.answer('00000000-0000-4000-8000-0000004110a1', 'channels', 200,
  '[{"id": "411000000000000200", "type": 4, "name": "ALERTS", "position": 0},
    {"id": "411000000000000201", "type": 0, "name": "kill-day", "position": 1,
     "parent_id": "411000000000000200"},
    {"id": "411000000000000203", "type": 2, "name": "Lounge", "position": 2},
    {"id": "411000000000000202", "type": 5, "name": "news", "position": 3},
    {"id": "411000000000000204", "type": 15, "name": "forum", "position": 4}]');
select is((pg_temp.dir('00000000-0000-4000-8000-0000004110a1')).guild_name, 'CBFW Discord',
  'the server''s name');
select is(
  (select array_agg(r ->> 'name' order by n)
     from jsonb_array_elements((pg_temp.dir('00000000-0000-4000-8000-0000004110a1')).roles)
          with ordinality as x(r, n)),
  array['R4', 'darkwar', 'Member'],
  'roles highest first, @everyone left out (it is a checkbox)');
select is(
  (select array_agg(c ->> 'name' order by n)
     from jsonb_array_elements((pg_temp.dir('00000000-0000-4000-8000-0000004110a1')).channels)
          with ordinality as x(c, n)),
  array['ALERTS', 'kill-day', 'news'],
  'channels a webhook can post into, and their categories; no voice, no forum');

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004110c2');
select ok(
  (select d ->> 'problem' is null and d ->> 'pending' = 'false'
          and d ->> 'invite_url' like
              '%client_id=411000000000000001%permissions=536937472&guild_id=411000000000000100%'
     from public.discord_directory() d),
  'the screen gets the server, nothing pending, and an invite link with Manage Webhooks');
reset role;

-- ---------------------------------------------------------------------------
-- 19-21. The bot is not in that server.

select pg_temp.unthrottle();
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004110c2');
select public.refresh_discord_directory();
reset role;
select pg_temp.answer('00000000-0000-4000-8000-0000004110a1', 'webhook', 200,
  '{"guild_id": "411000000000000100", "channel_id": "411000000000000201"}');
select pg_temp.answer('00000000-0000-4000-8000-0000004110a1', 'guild', 403,
  '{"message": "Missing Access", "code": 50001}');
select is((pg_temp.dir('00000000-0000-4000-8000-0000004110a1')).problem, 'not-in-server',
  'a 403 on the server means the bot is not in it');
select is((pg_temp.dir('00000000-0000-4000-8000-0000004110a1')).roles, '[]'::jsonb,
  'and the roles it can no longer vouch for are dropped');
insert into internal.discord_requests (request_id, alliance_id, kind, detail)
values (4119001, '00000000-0000-4000-8000-0000004110a1', 'roles',
        '{"guild": "411000000000000999"}');
select internal.discord_take(4119001, 200, '[{"id": "411000000000000399", "name": "Old"}]',
                             false, null);
select is((pg_temp.dir('00000000-0000-4000-8000-0000004110a1')).roles, '[]'::jsonb,
  'an answer about a server the alliance no longer uses is ignored');

-- ---------------------------------------------------------------------------
-- 22-23. Webhooks that disagree, and webhooks that are gone.

select pg_temp.unthrottle();
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004110c2');
select public.refresh_discord_directory();
reset role;
select pg_temp.answer('00000000-0000-4000-8000-0000004110a1', 'webhook', 200,
  '{"guild_id": "411000000000000100", "channel_id": "411000000000000201"}', 'dir-ours-1');
select pg_temp.answer('00000000-0000-4000-8000-0000004110a1', 'webhook', 200,
  '{"guild_id": "411000000000000555", "channel_id": "411000000000000556"}', 'dir-ours-2');
select ok(
  (select problem = 'several-servers' and guild_id = '411000000000000100'
     from pg_temp.dir('00000000-0000-4000-8000-0000004110a1')),
  'webhooks in two servers: said, and the server is not switched on one webhook''s word');

select pg_temp.unthrottle();
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004110c2');
select public.refresh_discord_directory();
reset role;
select pg_temp.answer('00000000-0000-4000-8000-0000004110a1', 'webhook', 404,
  '{"message": "Unknown Webhook", "code": 10015}');
select is((pg_temp.dir('00000000-0000-4000-8000-0000004110a1')).problem, 'no-webhook',
  'every webhook deleted in Discord: the alliance is asked for a working one');

-- A webhook pasted right after: the screen asks again at once, not in 15 s.
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004110c2');
select is(public.refresh_discord_directory(), 'sent',
  'told it has no webhook, the alliance may ask again at once');
reset role;
select ok(
  (select problem is null and last_error is null
     from pg_temp.dir('00000000-0000-4000-8000-0000004110a1')),
  'and "no webhook" is cleared while the webhooks are asked about');
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004110c2');
select is(public.refresh_discord_directory(), 'wait',
  'but a second ask straight after that one waits as before');
reset role;

-- Back to a readable server for what follows.
select pg_temp.unthrottle();
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004110c2');
select public.refresh_discord_directory();
reset role;
select pg_temp.answer('00000000-0000-4000-8000-0000004110a1', 'webhook', 200,
  '{"guild_id": "411000000000000100", "channel_id": "411000000000000201"}');
select pg_temp.answer('00000000-0000-4000-8000-0000004110a1', 'guild', 200,
  '{"id": "411000000000000100", "name": "CBFW Discord"}');
select pg_temp.answer('00000000-0000-4000-8000-0000004110a1', 'roles', 200,
  '[{"id": "411000000000000301", "name": "R4", "position": 3}]');
select pg_temp.answer('00000000-0000-4000-8000-0000004110a1', 'channels', 200,
  '[{"id": "411000000000000200", "type": 4, "name": "ALERTS", "position": 0},
    {"id": "411000000000000201", "type": 0, "name": "kill-day", "position": 1}]');
select is((pg_temp.dir('00000000-0000-4000-8000-0000004110a1')).problem, null,
  'a good read clears the problem');

-- ---------------------------------------------------------------------------
-- 25-33. An admin picks a channel; the bot makes the webhook.

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004110c3');
select throws_ok($$ select public.create_discord_webhook('dir-new', '411000000000000777') $$,
  '22023', null, 'a channel id that is not in the alliance''s server is refused');
select throws_ok($$ select public.create_discord_webhook('dir-new', '411000000000000200') $$,
  '22023', null, 'so is a category');
select throws_ok($$ select public.create_discord_webhook('dir-theirs', '411000000000000201') $$,
  '22023', null, 'and a name another alliance already uses');
select throws_ok($$ select public.create_discord_webhook('  ', '411000000000000201') $$,
  '22023', null, 'and no name');
select is(public.create_discord_webhook(' dir-new ', '411000000000000201'), 'sent',
  'a text channel of our server: the bot is asked to make a webhook');
select is(public.create_discord_webhook('dir-new', '411000000000000201'), 'wait',
  'a second press while the first is out waits');
reset role;

select pg_temp.answer('00000000-0000-4000-8000-0000004110a1', 'create', 200,
  '{"type": 1, "id": "411000000000000900", "token": "made-token", "name": "Dark War",
    "channel_id": "411000000000000201", "guild_id": "411000000000000100"}');
select ok(
  (select webhook_url = 'https://discord.com/api/webhooks/411000000000000900/made-token'
          and enabled and alliance_id = '00000000-0000-4000-8000-0000004110a1'
          and updated_by = '00000000-0000-4000-8000-0000004110c3'
     from public.notification_channels where channel = 'dir-new'),
  'the made webhook is saved as our channel, on, stamped with the admin who picked it');
select is((pg_temp.dir('00000000-0000-4000-8000-0000004110a1')).webhooks ->> 'dir-new',
  '411000000000000201', 'and the screen knows which Discord channel it posts into');

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004110c3');
select is(public.create_discord_webhook('dir-fail', '411000000000000201'), 'sent',
  'another one');
reset role;
select pg_temp.answer('00000000-0000-4000-8000-0000004110a1', 'create', 403,
  '{"message": "Missing Permissions", "code": 50013}');
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004110c3');
select ok(
  (select c ->> 'done' = 'true' and c ->> 'error' like '%Manage Webhooks%'
     from jsonb_array_elements(public.discord_directory() -> 'creates') c
    where c ->> 'channel' = 'dir-fail'),
  'a bot without Manage Webhooks is reported in words that say what to give it');
reset role;
select is((select count(*)::int from public.notification_channels where channel = 'dir-fail'), 0,
  'and nothing is saved');

-- ---------------------------------------------------------------------------
-- 34-35. Another alliance of ours has its own directory.

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004110c3', '00000000-0000-4000-8000-0000004110a2');
select is(public.discord_directory() -> 'guild', 'null'::jsonb,
  'viewing the other alliance shows nothing of the first one''s server');
select is(public.refresh_discord_directory(), 'sent', 'and it asks about its own');
reset role;
select results_eq(
  $$ select detail ->> 'channel' from internal.discord_requests
      where alliance_id = '00000000-0000-4000-8000-0000004110a2' and kind = 'webhook' $$,
  $$ values ('dir-theirs') $$,
  'only its own webhook');

-- ---------------------------------------------------------------------------
-- 37-41. The pieces.

select is(internal.discord_webhook_api(
            'https://discordapp.com/api/v9/webhooks/4110002/ours-two?wait=true'),
  'https://discord.com/api/v10/webhooks/4110002/ours-two',
  'a saved webhook URL in any spelling is asked on v10, without its query');
select is(internal.discord_webhook_api('https://example.com/api/webhooks/1/x'), null,
  'something else is not a webhook');
select ok((select prosrc ~ '[^.\w]net\._http_response\M' from pg_proc
            where oid = 'internal.discord_settle(uuid)'::regprocedure),
  'settling reads pg_net''s answers');

insert into internal.discord_requests (request_id, alliance_id, kind, detail, sent_at)
values (4119002, '00000000-0000-4000-8000-0000004110a1', 'guild',
        '{"guild": "411000000000000100"}', now() - interval '4 minutes');
select internal.discord_settle('00000000-0000-4000-8000-0000004110a1');
select ok(
  (select problem = 'error' and last_error like '%No answer%'
     from pg_temp.dir('00000000-0000-4000-8000-0000004110a1'))
  and not exists (select 1 from internal.discord_requests where request_id = 4119002),
  'a question nobody answered in three minutes ends, and says so');

select * from finish();
rollback;
