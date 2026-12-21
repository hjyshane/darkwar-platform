-- 0367: shield expiry alerts. A member's own character, mentioned in the
-- alliance channel before its shield ends: only their own, only with a Discord
-- id Discord proved, only while a roster of ours holds it, once per step per
-- shield end, the latest due step only.
begin;
create extension if not exists pgtap with schema extensions;

select plan(47);

-- ---------------------------------------------------------------- set-up

-- One alliance of ours and one that is not.
update public.alliances set is_own = false where is_own;
delete from public.app_settings where key = 'own_alliance';
insert into public.alliances
  (alliance_id, server_id, external_id, current_name, current_code, is_own, member_count)
values
  ('00000000-0000-4000-8000-000000367a01', 580, 'ext-shield-ours', 'ShieldOurs', 'SHD', true, 8),
  ('00000000-0000-4000-8000-000000367a02', 580, 'ext-shield-them', 'ShieldThem', 'THM', false, 1);
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_id": "00000000-0000-4000-8000-000000367a01"}');
select public.resolve_own_alliance();

-- The routing and the channel a shield alert takes.
delete from public.app_settings where key = 'discord_notifications';
insert into public.app_settings (key, value)
values ('discord_notifications', '{"shield_alert": {"enabled": true, "channel": "t367"}}');
insert into public.notification_channels (channel, webhook_url, enabled, alliance_id)
values ('t367', 'https://discord.invalid/367', true, '00000000-0000-4000-8000-000000367a01');

insert into public.players (player_id, server_id, game_uid, current_name) values
  ('00000000-0000-4000-8000-000000367b01', 580, 9367000000000001, 'Shield_y'),
  ('00000000-0000-4000-8000-000000367b02', 580, 9367000000000002, 'NoDiscord'),
  ('00000000-0000-4000-8000-000000367b03', 580, 9367000000000003, 'Departed'),
  ('00000000-0000-4000-8000-000000367b04', 580, 9367000000000004, 'Stranger'),
  ('00000000-0000-4000-8000-000000367b05', 580, 9367000000000005, 'Quick'),
  ('00000000-0000-4000-8000-000000367b06', 580, 9367000000000006, 'Moved'),
  ('00000000-0000-4000-8000-000000367b07', 580, 9367000000000007, 'Ended'),
  ('00000000-0000-4000-8000-000000367b08', 580, 9367000000000008, 'WasDown'),
  ('00000000-0000-4000-8000-000000367b09', 580, 9367000000000009, 'Off');

-- One captured_at per batch: alliance_roster_latest takes the newest instant.
insert into public.collectors (collector_id, name)
values ('00000000-0000-4000-8000-000000367c01', 'shield alert probe');
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, member_rank, hq_level, power, presence_redacted)
select '00000000-0000-4000-8000-000000367c02', 'al.rank', 'test',
       'test:367:roster:' || p.game_uid,
       case when v.alliance_id = '00000000-0000-4000-8000-000000367a01'::uuid
            then '2026-12-01T10:00:00Z'::timestamptz else '2026-12-01T11:00:00Z' end,
       '00000000-0000-4000-8000-000000367c01', 580, v.alliance_id, 580, p.player_id,
       p.game_uid, p.current_name, 1, 30, 10, false
from (values
    ('00000000-0000-4000-8000-000000367b01'::uuid, '00000000-0000-4000-8000-000000367a01'::uuid),
    ('00000000-0000-4000-8000-000000367b02', '00000000-0000-4000-8000-000000367a01'),
    ('00000000-0000-4000-8000-000000367b03', '00000000-0000-4000-8000-000000367a02'),
    ('00000000-0000-4000-8000-000000367b04', '00000000-0000-4000-8000-000000367a01'),
    ('00000000-0000-4000-8000-000000367b05', '00000000-0000-4000-8000-000000367a01'),
    ('00000000-0000-4000-8000-000000367b06', '00000000-0000-4000-8000-000000367a01'),
    ('00000000-0000-4000-8000-000000367b07', '00000000-0000-4000-8000-000000367a01'),
    ('00000000-0000-4000-8000-000000367b08', '00000000-0000-4000-8000-000000367a01'),
    ('00000000-0000-4000-8000-000000367b09', '00000000-0000-4000-8000-000000367a01')
  ) as v(player_id, alliance_id)
join public.players p on p.player_id = v.player_id;

-- U1 plays five characters; U2 has no Discord; U3 left for another alliance;
-- U4 is somebody else, and is who 'Moved' is linked to now.
insert into auth.users (id, instance_id, aud, role, email)
select v.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v.email
from (values
    ('00000000-0000-4000-8000-000000367d01'::uuid, 'shield-u1@test.invalid'),
    ('00000000-0000-4000-8000-000000367d02', 'shield-u2@test.invalid'),
    ('00000000-0000-4000-8000-000000367d03', 'shield-u3@test.invalid'),
    ('00000000-0000-4000-8000-000000367d04', 'shield-u4@test.invalid')
  ) as v(id, email);
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-000000367d01', 'member', 'U1'),
  ('00000000-0000-4000-8000-000000367d02', 'member', 'U2'),
  ('00000000-0000-4000-8000-000000367d03', 'member', 'U3'),
  ('00000000-0000-4000-8000-000000367d04', 'member', 'U4');
insert into public.user_players (player_id, user_id) values
  ('00000000-0000-4000-8000-000000367b01', '00000000-0000-4000-8000-000000367d01'),
  ('00000000-0000-4000-8000-000000367b05', '00000000-0000-4000-8000-000000367d01'),
  ('00000000-0000-4000-8000-000000367b07', '00000000-0000-4000-8000-000000367d01'),
  ('00000000-0000-4000-8000-000000367b08', '00000000-0000-4000-8000-000000367d01'),
  ('00000000-0000-4000-8000-000000367b09', '00000000-0000-4000-8000-000000367d01'),
  ('00000000-0000-4000-8000-000000367b02', '00000000-0000-4000-8000-000000367d02'),
  ('00000000-0000-4000-8000-000000367b03', '00000000-0000-4000-8000-000000367d03'),
  ('00000000-0000-4000-8000-000000367b04', '00000000-0000-4000-8000-000000367d04'),
  ('00000000-0000-4000-8000-000000367b06', '00000000-0000-4000-8000-000000367d04');

-- Discord proved U1, U3 and U4. U2 signed in by email only.
insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at) values
  ('111111111111111111', '00000000-0000-4000-8000-000000367d01', '{}', 'discord', now()),
  ('333333333333333333', '00000000-0000-4000-8000-000000367d03', '{}', 'discord', now()),
  ('444444444444444444', '00000000-0000-4000-8000-000000367d04', '{}', 'discord', now()),
  ('00000000-0000-4000-8000-000000367d02', '00000000-0000-4000-8000-000000367d02', '{}', 'email', now());

-- A sighting of a base: when it was seen, and when its shield ends.
create function pg_temp.seen(p_uid bigint, p_at timestamptz, p_end timestamptz)
returns void language sql as $$
  insert into public.world_city_snapshots
    (observation_id, source_command, parser_version, idempotency_key, captured_at,
     collector_id, collected_from_server_id, server_id, game_uid,
     point_id, x, y, name, hq_level, shield_end_at)
  values (gen_random_uuid(), 'world.get.new', 't',
          'shield367:' || p_uid || ':' || extract(epoch from p_at), p_at,
          '00000000-0000-4000-8000-000000367c01', 580, 580, p_uid,
          321654, 321, 654, 'base', 30, p_end);
$$;

-- now() is the transaction's: every relative time below is exact.
select pg_temp.seen(9367000000000001, now() - interval '2 hours', now() + interval '60 minutes');
select pg_temp.seen(9367000000000002, now() - interval '2 hours', now() + interval '60 minutes');
select pg_temp.seen(9367000000000003, now() - interval '2 hours', now() + interval '60 minutes');
select pg_temp.seen(9367000000000005, now() - interval '2 hours', now() + interval '5 minutes');
select pg_temp.seen(9367000000000006, now() - interval '2 hours', now() + interval '60 minutes');
select pg_temp.seen(9367000000000007, now() - interval '3 hours', now() - interval '5 minutes');
-- Seen AFTER its shield ended: there was no shield up to alert about.
select pg_temp.seen(9367000000000008, now() - interval '1 minute', now() - interval '5 minutes');
select pg_temp.seen(9367000000000009, now() - interval '2 hours', now() + interval '60 minutes');

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
$$;

-- ------------------------------------------------------- who may call what
select ok(
  not has_function_privilege('anon', 'public.my_shield_alerts()', 'execute')
  and not has_function_privilege('anon', 'public.set_shield_alert(uuid, boolean, integer[])', 'execute')
  and not has_function_privilege('anon', 'public.send_shield_alert_test(uuid)', 'execute'),
  'signed out, nothing about shield alerts can be called');
select ok(
  has_function_privilege('authenticated', 'public.my_shield_alerts()', 'execute')
  and has_function_privilege('authenticated', 'public.set_shield_alert(uuid, boolean, integer[])', 'execute')
  and has_function_privilege('authenticated', 'public.send_shield_alert_test(uuid)', 'execute'),
  'signed in, a member reads and sets their own');
select ok(
  not has_function_privilege('authenticated', 'internal.detect_shield_alerts()', 'execute')
  and not has_function_privilege('authenticated', 'internal.discord_user_id(uuid)', 'execute'),
  'the detector and the Discord id lookup are not callable from the API');
select ok(
  not has_table_privilege('authenticated', 'public.shield_alerts', 'insert')
  and not has_table_privilege('authenticated', 'public.shield_alerts', 'update')
  and not has_table_privilege('authenticated', 'public.shield_alerts', 'delete')
  and not has_table_privilege('anon', 'public.shield_alerts', 'select'),
  'the table is written only through set_shield_alert');

-- ------------------------------------------------------------ the setting
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000367d01');
select lives_ok($$ select public.set_shield_alert('00000000-0000-4000-8000-000000367b01', true) $$,
  'a member turns their own character on');
select lives_ok($$ select public.set_shield_alert('00000000-0000-4000-8000-000000367b05', true, '{10,15,15}') $$,
  'and picks the steps for another');
select lives_ok($$ select public.set_shield_alert('00000000-0000-4000-8000-000000367b07', true, '{0}') $$,
  'the moment it ends is a step');
select lives_ok($$ select public.set_shield_alert('00000000-0000-4000-8000-000000367b08', true, '{0}') $$,
  'set up a base that was seen after its shield ended');
select lives_ok($$ select public.set_shield_alert('00000000-0000-4000-8000-000000367b09', false) $$,
  'and one that is switched off');
select throws_ok($$ select public.set_shield_alert('00000000-0000-4000-8000-000000367b01', true, '{}') $$,
  '22023', null, 'no step at all is refused');
select throws_ok($$ select public.set_shield_alert('00000000-0000-4000-8000-000000367b01', true, '{2000}') $$,
  '22023', null, 'a step over a day before the end is refused');
select throws_ok($$ select public.set_shield_alert('00000000-0000-4000-8000-000000367b02', true) $$,
  '42501', null, 'another member''s character is refused');
select is((select count(*)::int from public.shield_alerts), 5,
  'a member reads their own settings');
reset role;

select is((select steps from public.shield_alerts
            where player_id = '00000000-0000-4000-8000-000000367b01'), '{60,10}'::int[],
  'the default is an hour and ten minutes before');
select is((select steps from public.shield_alerts
            where player_id = '00000000-0000-4000-8000-000000367b05'), '{15,10}'::int[],
  'steps are kept once each, latest first');

-- The others' settings, as they would make them. 'Moved' carries U1 from
-- before its link went to U4.
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000367d02');
select public.set_shield_alert('00000000-0000-4000-8000-000000367b02', true);
select pg_temp.act_as('00000000-0000-4000-8000-000000367d03');
select public.set_shield_alert('00000000-0000-4000-8000-000000367b03', true);
reset role;
insert into public.shield_alerts (player_id, user_id, enabled, steps)
values ('00000000-0000-4000-8000-000000367b06', '00000000-0000-4000-8000-000000367d01', true, '{60,10}');

-- ----------------------------------------------------------- RLS, negative
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000367d04');
select is((select count(*)::int from public.shield_alerts), 0,
  'another member reads none of them');
select throws_ok(
  $$ insert into public.shield_alerts (player_id, user_id)
     values ('00000000-0000-4000-8000-000000367b04', '00000000-0000-4000-8000-000000367d04') $$,
  '42501', null, 'nor writes the table directly, even for their own character');
select throws_ok($$ select public.set_shield_alert('00000000-0000-4000-8000-000000367b01', false) $$,
  '42501', null, 'nor switches someone else''s alert off');
reset role;

-- -------------------------------------------------------------- Discord id
select is(internal.discord_user_id('00000000-0000-4000-8000-000000367d01'), '111111111111111111',
  'the Discord id is the identity Discord proved');
select ok(
  exists (select 1 from auth.identities where user_id = '00000000-0000-4000-8000-000000367d02')
  and internal.discord_user_id('00000000-0000-4000-8000-000000367d02') is null,
  'an account signed in another way has none');

-- ---------------------------------------------------------- the page's view
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000367d01');
select is((select count(*)::int from public.my_shield_alerts()), 5,
  'one row per character linked to the account, not per setting');
select is(
  (select row(enabled, steps, alliance_code, channel_ready, discord_linked,
              shield_end_at = now() + interval '60 minutes')::text
     from public.my_shield_alerts() where name = 'Shield_y'),
  row(true, '{60,10}'::int[], 'SHD', true, true, true)::text,
  'the setting, the roster, the channel, the Discord link and the shield as seen');
select pg_temp.act_as('00000000-0000-4000-8000-000000367d03');
select is(
  (select row(alliance_code, channel_ready)::text from public.my_shield_alerts()),
  row(null::text, false)::text,
  'a character no roster of ours holds says so');
reset role;

-- ------------------------------------------------------------- the detector
select is(internal.detect_shield_alerts(), 3, 'three alerts came due');
select is(
  (select row(alarm_step, ping_user_id, channel, anchor_at = now() + interval '60 minutes',
              expires_at = now() + interval '15 minutes')::text
     from public.notification_outbox
    where player_id = '00000000-0000-4000-8000-000000367b01' and event = 'shield_alert'),
  row('60', '111111111111111111', 't367', true, true)::text,
  'an hour before the end: mentions the owner in the routed channel, gone 15 minutes later');
select is(
  (select array_agg(alarm_step) from public.notification_outbox
    where player_id = '00000000-0000-4000-8000-000000367b05' and event = 'shield_alert'),
  array['10'],
  'two steps due at once send the later one only');
select is(
  (select row(alarm_step, title, expires_at = now() + interval '10 minutes')::text
     from public.notification_outbox
    where player_id = '00000000-0000-4000-8000-000000367b07' and event = 'shield_alert'),
  row('0', 'Shield down — Ended', true)::text,
  'the end itself is announced, and stays sendable 15 minutes after it');
select is(
  (select count(*)::int from public.notification_outbox
    where event = 'shield_alert' and player_id in (
      '00000000-0000-4000-8000-000000367b02', '00000000-0000-4000-8000-000000367b03',
      '00000000-0000-4000-8000-000000367b06', '00000000-0000-4000-8000-000000367b08',
      '00000000-0000-4000-8000-000000367b09')),
  0,
  'none without Discord, off our rosters, linked elsewhere now, down when seen, or off');
select is(
  (select title from public.notification_outbox
    where player_id = '00000000-0000-4000-8000-000000367b01' and event = 'shield_alert'),
  'Shield ending — Shield\_y',
  'the name is escaped so Discord does not draw it in italics');
select ok(
  (select body like '%<t:' || extract(epoch from now() + interval '60 minutes')::bigint || ':R>%'
          and body like '%Base: #580 X:321 Y:654%'
          and body like '%Last seen <t:' || extract(epoch from now() - interval '2 hours')::bigint
                        || ':R>%'
     from public.notification_outbox
    where player_id = '00000000-0000-4000-8000-000000367b01' and event = 'shield_alert'),
  'the text has the end as a countdown, the base, and how old the reading is');
select is(
  (select vars from public.notification_outbox
    where player_id = '00000000-0000-4000-8000-000000367b01' and event = 'shield_alert'),
  jsonb_build_object(
    'name', 'Shield\_y', 'status', 'ending',
    'ends_in', '<t:' || extract(epoch from now() + interval '60 minutes')::bigint || ':R>',
    'ends_at', '<t:' || extract(epoch from now() + interval '60 minutes')::bigint || ':F>',
    'coords', '#580 X:321 Y:654',
    'seen', '<t:' || extract(epoch from now() - interval '2 hours')::bigint || ':R>'),
  'the same parts, apart, for a saved template (0412)');
select is(
  (select vars ->> 'status' from public.notification_outbox
    where player_id = '00000000-0000-4000-8000-000000367b07' and event = 'shield_alert'),
  'ended',
  'the end itself says ended (0412)');

select is(internal.detect_shield_alerts(), 0, 'the next minute sends nothing again');

-- A later sighting of the same shield, 30 seconds apart: jitter, not a renewal.
select pg_temp.seen(9367000000000001, now() - interval '90 minutes',
                    now() + interval '60 minutes' - interval '30 seconds');
select is(internal.detect_shield_alerts(), 0, 'an end moving under 2 minutes is the same shield');

-- Shielded again: a new end, ten minutes away.
select pg_temp.seen(9367000000000001, now() - interval '30 minutes', now() + interval '10 minutes');
select is(internal.detect_shield_alerts(), 1, 'a renewed shield alerts again at its own time');
select is(
  (select array_agg(alarm_step order by alarm_step) from public.notification_outbox
    where player_id = '00000000-0000-4000-8000-000000367b01' and event = 'shield_alert'),
  array['10', '60'],
  'its ten-minute step, beside the first shield''s hour');

-- -------------------------------------------------------------- the payload
select is(internal.alert_payload('T', 'b', null, '111111111111111111') ->> 'content',
  '<@111111111111111111> T', 'a user mention leads the content');
select is(internal.alert_payload('T', 'b', null, '111111111111111111') -> 'allowed_mentions',
  '{"parse": [], "users": ["111111111111111111"]}'::jsonb,
  'and allowed_mentions opens that one user and nobody else');
select is(internal.alert_payload('T', 'b', '222222222222222222', '111111111111111111'),
  jsonb_build_object(
    'content', '<@&222222222222222222> <@111111111111111111> T',
    'embeds', '[{"title": "T", "description": "b"}]'::jsonb,
    'allowed_mentions', '{"parse": [], "roles": ["222222222222222222"], "users": ["111111111111111111"]}'::jsonb),
  'a role and a user together');
select ok(
  internal.alert_payload('T', 'b', '222222222222222222')
    = internal.alert_payload('T', 'b', '222222222222222222', null)
  and internal.alert_payload('T', 'b', null) = internal.alert_payload('T', 'b', null, null),
  'the three-argument form is unchanged');
select is(
  (select n.payload -> 'allowed_mentions' -> 'users'
     from internal.next_alerts(1000) n
     join public.notification_outbox o using (notification_id)
    where o.player_id = '00000000-0000-4000-8000-000000367b07'),
  '["111111111111111111"]'::jsonb,
  'the deliverer posts the mention it was queued with');
select ok('shield_alert' = any (internal.database_owned_events()),
  'the database owns the event, so dw-notify must skip it');

-- ---------------------------------------------------------------- the test
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000367d02');
select is(public.send_shield_alert_test('00000000-0000-4000-8000-000000367b02'), 'no_discord',
  'a test says when there is no Discord to mention');
select pg_temp.act_as('00000000-0000-4000-8000-000000367d03');
select is(public.send_shield_alert_test('00000000-0000-4000-8000-000000367b03'), 'not_on_roster',
  'or when no roster of ours holds the character');
reset role;
update public.app_settings
   set value = '{"shield_alert": {"enabled": false, "channel": "t367"}}'
 where key = 'discord_notifications';
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000367d04');
select is(public.send_shield_alert_test('00000000-0000-4000-8000-000000367b04'), 'no_channel',
  'or when the alliance has not picked a channel');
reset role;
update public.app_settings
   set value = '{"shield_alert": {"enabled": true, "channel": "t367"}}'
 where key = 'discord_notifications';
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000367d01');
select is(
  array[public.send_shield_alert_test('00000000-0000-4000-8000-000000367b02'),
        public.send_shield_alert_test('00000000-0000-4000-8000-000000367b01'),
        public.send_shield_alert_test('00000000-0000-4000-8000-000000367b01')],
  array['not_yours', 'queued', 'too_soon'],
  'only for one''s own character, and once per ten minutes');
reset role;
select is(
  (select row(alarm_step, ping_user_id, title, body like 'This is a test.%')::text
     from public.notification_outbox
    where event = 'shield_alert' and alarm_step = 'test'
      and player_id = '00000000-0000-4000-8000-000000367b01'),
  row('test', '111111111111111111', 'Test: shield alert — Shield\_y', true)::text,
  'the test mentions the member in the real channel and says it is a test');

select * from finish();
rollback;
