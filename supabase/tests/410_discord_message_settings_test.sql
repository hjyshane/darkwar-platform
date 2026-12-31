-- 0410: every Discord message's wording, mentions, colour and sender name, per
-- alliance. That only discord.messages (officers and admins by default) may
-- read or save them, that with nothing saved both senders post exactly what
-- 0408 posted, that a saved template, role, colour and name dress the real
-- payload and the preview alike, and that a test posts at once and mentions
-- nobody.
begin;
create extension if not exists pgtap with schema extensions;

select plan(47);

-- ---------------------------------------------------------------------------
-- Fixtures: our alliance and a stranger, a channel each; a member, an officer.

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own) values
  ('00000000-0000-4000-8000-0000004100a1', 580, 'ext-410', 'WordsOurs', true),
  ('00000000-0000-4000-8000-0000004100a2', 580, 'ext-410-other', 'WordsElsewhere', false);
delete from public.app_settings where key in ('own_alliance', 'discord_notifications');
insert into public.app_settings (key, value) values
  ('own_alliance', '{"alliance_ids": ["00000000-0000-4000-8000-0000004100a1"]}'),
  ('discord_notifications',
   '{"departures": {"enabled": true, "channel": "words-ours"},
     "shield_alert": {"enabled": true, "channel": "words-ours"},
     "notices": {"enabled": false, "channel": "words-ours"}}');

insert into public.notification_channels (channel, webhook_url, enabled, alliance_id) values
  ('words-ours', 'https://discord.test/api/webhooks/410/ours', true,
   '00000000-0000-4000-8000-0000004100a1'),
  ('words-elsewhere', 'https://discord.test/api/webhooks/410/elsewhere', true,
   '00000000-0000-4000-8000-0000004100a2');

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-0000004100c1', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'words-member@test.invalid'),
  ('00000000-0000-4000-8000-0000004100c2', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'words-officer@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-0000004100c1', 'member', 'words member'),
  ('00000000-0000-4000-8000-0000004100c2', 'officer', 'words officer');

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, true);
  select set_config('request.headers', '{}', true);
$$;

-- pg_net where the suite runs without it (the local stub): a request id and
-- nothing sent. In CI the real one queues a request the rollback discards.
do $$
begin
  if to_regprocedure('net.http_post(text, jsonb, jsonb, jsonb, integer)') is null then
    create schema if not exists net;
    create function net.http_post(
      url text, body jsonb default '{}', params jsonb default '{}',
      headers jsonb default '{}', timeout_milliseconds integer default 5000)
    returns bigint language sql as 'select 4100::bigint';
  end if;
end $$;

-- The stranger's settings, written as the owner: nobody here may read them.
insert into public.discord_message_settings (alliance_id, event, title_template)
values ('00000000-0000-4000-8000-0000004100a2', 'departures', 'Theirs: {name}');

-- An outbox row as a sender writes it, never inserted.
create function pg_temp.row_(
  p_channel text, p_event text, p_title text, p_body text, p_vars jsonb default null,
  p_role text default null, p_user text default null, p_everyone boolean default null,
  p_users text[] default null)
returns public.notification_outbox language plpgsql as $$
declare o public.notification_outbox;
begin
  o.channel := p_channel; o.event := p_event; o.idempotency_key := 'k';
  o.title := p_title; o.body := p_body; o.vars := p_vars;
  o.ping_role_id := p_role; o.ping_user_id := p_user; o.ping_everyone := p_everyone;
  o.ping_user_ids := p_users;
  return o;
end $$;

-- ---------------------------------------------------------------------------
-- Shape and defaults.

select has_table('public', 'discord_message_settings', 'discord_message_settings exists');
select is(
  (select array_agg(role::text order by role::text) from public.role_permissions
    where capability = 'discord.messages' and allowed and alliance_id is null),
  array['admin', 'officer'],
  'discord.messages is the officers'' and admins'' by default');
select ok('message_test' = any (internal.database_owned_events()),
  'a message test is posted by the database');
select ok(not has_function_privilege('authenticated',
  'public.discord_payload(public.notification_outbox)', 'execute'),
  'NEGATIVE: a signed-in user cannot call discord_payload');
select ok(has_function_privilege('service_role',
  'public.discord_payload(public.notification_outbox)', 'execute'),
  'the service role (dw-notify) can');

-- ---------------------------------------------------------------------------
-- Filling a template.

select is(internal.discord_fill('{name} left — {body}', '{"name": "{body}", "body": "x"}'),
  '{body} left — x', 'one pass: a value that looks like a placeholder stays as it is');
select is(internal.discord_fill('Hi {nobody}', '{}'), 'Hi {nobody}',
  'a placeholder with no value is left as typed');

-- ---------------------------------------------------------------------------
-- With nothing saved, exactly 0408's payload.

select is(public.discord_payload(pg_temp.row_('words-ours', 'departures', 'T', 'B')),
  internal.alert_payload('T', 'B', null, null, null, null),
  'no mentions: 0408''s payload');
select is(public.discord_payload(pg_temp.row_('words-ours', 'schedule_reminder', 'T', 'B',
            p_role => '123456789012345678', p_everyone => true)),
  internal.alert_payload('T', 'B', '123456789012345678', null, true, null),
  'an alarm''s role and @everyone: 0408''s payload');
select is(public.discord_payload(pg_temp.row_('words-ours', 'schedule_reminder', 'T', 'B',
            p_user => '200000000000000001',
            p_users => array['200000000000000002', '200000000000000001'])),
  internal.alert_payload('T', 'B', null, '200000000000000001', false,
                         array['200000000000000002', '200000000000000001']),
  'a team''s users: 0408''s payload');

-- ---------------------------------------------------------------------------
-- Who may read and save.

set local role authenticated;

select pg_temp.act_as('00000000-0000-4000-8000-0000004100c1');
select throws_ok($$ select public.save_discord_message('departures', 'x', null, null, false, null, null, null) $$,
  '42501', null, 'NEGATIVE: a member cannot save');
select throws_ok($$ select public.preview_discord_message('departures', null, null, null, false, null, null, null) $$,
  '42501', null, 'NEGATIVE: a member cannot preview');
select throws_ok($$ select public.send_discord_message_test('departures') $$,
  '42501', null, 'NEGATIVE: a member cannot send a test');
select throws_ok($$ select * from public.discord_message_catalog() $$,
  '42501', null, 'NEGATIVE: a member cannot read the catalogue');
select is((select count(*)::int from public.discord_message_settings), 0,
  'NEGATIVE: a member reads no settings');
select throws_ok($$ insert into public.discord_message_settings (alliance_id, event)
                    values ('00000000-0000-4000-8000-0000004100a1', 'notices') $$,
  '42501', null, 'NEGATIVE: nobody writes the table directly');

select pg_temp.act_as('00000000-0000-4000-8000-0000004100c2');
select ok((select count(*) from public.discord_message_catalog()) >= 14,
  'an officer reads the catalogue');
select is((select placeholders from public.discord_message_catalog() where event = 'departures'),
  array['title', 'body', 'name', 'alliance', 'last_seen', 'power'],
  'with what each message''s template may use');
select ok(not exists (select 1 from public.discord_message_catalog() where event = 'schedule_reminder'),
  'alarms are worded on their boards, not here');

select throws_ok($$ select public.save_discord_message('nope', 'x', null, null, false, null, null, null) $$,
  '22023', null, 'an unknown message is refused');
select throws_ok($$ select public.save_discord_message('departures', null, null, array['12'], false, null, null, null) $$,
  '22023', null, 'a role that is not an ID is refused');
select throws_ok($$ select public.save_discord_message('departures', null, null, null, false, null, 'Discord Bot', null) $$,
  '22023', null, 'a name Discord would refuse is refused here first');
select throws_ok($$ select public.save_discord_message('departures', null, null, null, false, 16777216, null, null) $$,
  '22023', null, 'a colour past white is refused');

select lives_ok($$ select public.save_discord_message('departures',
    '👋 {name} left', E'{name} ({alliance}) — {power}\n\n{body}',
    array['<@&300000000000000001>', '300000000000000002', '300000000000000001'],
    false, 15158332, 'Roster', 'https://cdn.test/roster.png') $$,
  'an officer saves a departure''s wording, roles, colour and name');

select is(
  (select row(title_template, mention_roles, color, username, updated_by)::text
     from public.discord_message_settings),
  row('👋 {name} left', array['300000000000000001', '300000000000000002'], 15158332, 'Roster',
      '00000000-0000-4000-8000-0000004100c2'::uuid)::text,
  'stored for the alliance on screen, each role once, pasted mentions as IDs; the officer reads only that row');

-- The preview is the same renderer on a sample, under unsaved settings.
select is(
  public.preview_discord_message('departures', '{name} is gone', null, null, true, null, null, null)
    -> 'embeds' -> 0 ->> 'title',
  'Ann is gone', 'the preview fills a sample with the unsaved template');
select is(
  public.preview_discord_message('departures', '{name} is gone', null, null, true, null, null, null)
    -> 'allowed_mentions',
  '{"parse": ["everyone"]}'::jsonb, 'and shows the mentions it would make');

-- A test: routed off, sent, then held for the minute.
select is(public.send_discord_message_test('notices'), 'off', 'a message routed nowhere is not tested');
select is(public.send_discord_message_test('departures'), 'sent', 'a test is sent');
select is(public.send_discord_message_test('departures'), 'wait', 'a second one in the same minute is not');

reset role;

select ok(
  (select transport_request_id is not null and attempts = 1 and dress_as = 'departures'
     from public.notification_outbox where event = 'message_test'),
  'the test went to pg_net in the same call, dressed as a departure');
select is(
  (select public.discord_payload(o) -> 'allowed_mentions'
     from public.notification_outbox o where event = 'message_test'),
  '{"parse": []}'::jsonb, 'a test notifies nobody');
select alike(
  (select public.discord_payload(o) ->> 'content'
     from public.notification_outbox o where event = 'message_test'),
  '**Test** — how this message will look · would mention <@&300000000000000001> <@&300000000000000002>',
  'and says so, showing who the real one would mention');

-- ---------------------------------------------------------------------------
-- What a real row of ours posts now.

select is(
  public.discord_payload(pg_temp.row_('words-ours', 'departures', 'Member left the alliance',
    'sys', '{"name": "Ann", "alliance": "Alpha", "power": "41,200,000"}')),
  jsonb_build_object(
    'content', '<@&300000000000000001> <@&300000000000000002> 👋 Ann left',
    'embeds', jsonb_build_array(jsonb_build_object(
      'title', '👋 Ann left', 'description', E'Ann (Alpha) — 41,200,000\n\nsys', 'color', 15158332)),
    'allowed_mentions', jsonb_build_object(
      'parse', jsonb_build_array(),
      'roles', jsonb_build_array('300000000000000001', '300000000000000002')),
    'username', 'Roster', 'avatar_url', 'https://cdn.test/roster.png'),
  'a departure: the template over its vars, the roles named and opened, the colour, the name');

select is(
  public.discord_payload(pg_temp.row_('words-elsewhere', 'departures', 'Member left the alliance',
    'sys', '{"name": "Ann"}')) -> 'embeds' -> 0 ->> 'title',
  'Theirs: Ann', 'a stranger''s channel takes the stranger''s settings, not ours');

select is(
  public.discord_payload(pg_temp.row_('words-ours', 'shield_alert', 'Shield ending — Ann', 'b',
    p_user => '200000000000000001')),
  internal.alert_payload('Shield ending — Ann', 'b', null, '200000000000000001', false, null),
  'a message with no settings of its own is untouched');

-- The cron posts the dressed payload.
insert into public.notification_outbox (channel, event, idempotency_key, title, body, vars)
values ('words-ours', 'member_attacked', 'test:410:attack', 'Under attack — Ann', 'b', null);
insert into public.discord_message_settings (alliance_id, event, title_template, color)
values ('00000000-0000-4000-8000-0000004100a1', 'member_attacked', '⚔ {title}', 255);
select is(
  (select payload -> 'embeds' -> 0 from internal.next_alerts(50)
    where notification_id = (select notification_id from public.notification_outbox
                              where idempotency_key = 'test:410:attack')),
  '{"title": "⚔ Under attack — Ann", "description": "b", "color": 255}'::jsonb,
  'the database''s cron posts the dressed payload');

-- Saving everything blank is "as the sender wrote it": no row at all.
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004100c2');
select lives_ok($$ select public.save_discord_message('departures', '', '', array[]::text[], false, null, ' ', '') $$,
  'reset to the sender''s wording');
reset role;
select is(
  (select count(*)::int from public.discord_message_settings
    where alliance_id = '00000000-0000-4000-8000-0000004100a1' and event = 'departures'),
  0, 'leaves no row behind');

-- Length: the database cuts only what it posts itself. A guide's board
-- markup is stripped by dw-notify, which then cuts; cutting the raw text here
-- first would drop the closing link (Codex, #791).
select is(
  char_length(public.discord_payload(pg_temp.row_('words-ours', 'guides', 'T',
    repeat('[Hold]{red} ', 450) || '[Read it on the dashboard](https://cbfw.us/#/guides/1)'))
    -> 'embeds' -> 0 ->> 'description'),
  450 * 12 + 54,
  'a guide the collector posts reaches it whole, markup and link included');
select is(
  char_length(public.discord_payload(pg_temp.row_('words-ours', 'shield_alert', 'T',
    repeat('x', 5000))) -> 'embeds' -> 0 ->> 'description'),
  4096,
  'an alert the database posts is still cut to Discord''s cap');

-- Send to Discord on a rank period carries the placeholders the automatic
-- report carries, so a saved template does not post its tokens (Codex, #791).
update public.app_settings
set value = value || '{"rank_period": {"enabled": true, "channel": "words-ours"}}'
where key = 'discord_notifications';
insert into public.players (player_id, server_id, game_uid, current_name) values
  ('00000000-0000-4000-8000-0000004100b1', 580, 9941000000000001, 'Ann'),
  ('00000000-0000-4000-8000-0000004100b2', 580, 9941000000000002, 'Ben');
insert into public.rank_period_snapshots
  (player_id, game_uid, name, period_start, period_end, scoring_version, tier,
   tier_reason, activity_score, alliance_id)
values
  ('00000000-0000-4000-8000-0000004100b1', 9941000000000001, 'Ann',
   '2026-06-01 02:00+00', '2026-06-08 02:00+00', 7, 'R2', 'score', 40,
   '00000000-0000-4000-8000-0000004100a1'),
  ('00000000-0000-4000-8000-0000004100b2', 9941000000000002, 'Ben',
   '2026-06-01 02:00+00', '2026-06-08 02:00+00', 7, 'R2', 'score', 40,
   '00000000-0000-4000-8000-0000004100a1'),
  ('00000000-0000-4000-8000-0000004100b1', 9941000000000001, 'Ann',
   '2026-06-08 02:00+00', '2026-06-15 02:00+00', 7, 'R3', 'score', 60,
   '00000000-0000-4000-8000-0000004100a1'),
  ('00000000-0000-4000-8000-0000004100b2', 9941000000000002, 'Ben',
   '2026-06-08 02:00+00', '2026-06-15 02:00+00', 7, 'R2', 'score', 41,
   '00000000-0000-4000-8000-0000004100a1');

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004100c2');
select alike(public.announce_rank_period('2026-06-08 02:00+00'), 'Queued for #words-ours%',
  'an officer sends a finished period by hand');
select lives_ok($$ select public.save_discord_message('rank_period', '{period} · v{version}',
    E'{tiers}\n{changes}', array[]::text[], false, null, null, null) $$,
  'and words its announcement with the report''s placeholders');
reset role;

select is(
  (select vars from public.notification_outbox where idempotency_key = 'rank_period:2026-06-08:7'),
  jsonb_build_object('period', '2026-06-08 → 2026-06-15', 'version', '7',
                     'tiers', 'R2 1  R3 1', 'ungraded', '', 'changes', '· Ann: R2 → R3'),
  'the hand-sent row carries the values, formatted as the collector formats them');
select is(
  (select public.discord_payload(o) -> 'embeds' -> 0 ->> 'title'
     from public.notification_outbox o where idempotency_key = 'rank_period:2026-06-08:7'),
  '2026-06-08 → 2026-06-15 · v7',
  'so the saved template posts the period, not {period}');

-- An officer with discord.messages turned off for the alliance is refused.
insert into public.role_permissions (role, capability, allowed, alliance_id)
values ('officer', 'discord.messages', false, '00000000-0000-4000-8000-0000004100a1')
on conflict (role, capability, alliance_id) do update set allowed = false;
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004100c2');
select throws_ok($$ select public.save_discord_message('departures', 'x', null, null, false, null, null, null) $$,
  '42501', null, 'NEGATIVE: with the capability turned off, an officer cannot save');
select is((select count(*)::int from public.discord_message_settings), 0,
  'NEGATIVE: nor read the settings');
reset role;

select * from finish();
rollback;
