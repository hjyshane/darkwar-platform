-- 0379: gift key expiry alerts. A key the Gift Center refused is announced in
-- Discord once per expiry: the member mentioned when Discord is linked, the
-- rest listed for the officers after 15 quiet minutes (or once an hour old).
-- Only keys the alliance still sends codes to, not Left out, from the last day,
-- and not a VN key refused on its first day.
begin;
create extension if not exists pgtap with schema extensions;

select plan(36);

-- ---------------------------------------------------------------- set-up

-- Two alliances of ours (A is the primary) and one that is not.
update public.alliances set is_own = false where is_own;
delete from public.app_settings where key = 'own_alliance';
insert into public.alliances
  (alliance_id, server_id, external_id, current_name, current_code, is_own, member_count)
values
  ('00000000-0000-4000-8000-000000379a01', 580, 'ext-giftexp-a', 'GiftExpA', 'GKA', true, 9),
  ('00000000-0000-4000-8000-000000379a02', 580, 'ext-giftexp-b', 'GiftExpB', 'GKB', true, 1),
  ('00000000-0000-4000-8000-000000379a03', 580, 'ext-giftexp-c', 'GiftExpC', 'GKC', false, 1);
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_ids": ["00000000-0000-4000-8000-000000379a01",
                                            "00000000-0000-4000-8000-000000379a02"]}');
select public.resolve_own_alliance();

-- A routes both events; B routes nothing yet.
delete from public.app_settings where key = 'discord_notifications';
delete from public.alliance_settings
 where alliance_id = '00000000-0000-4000-8000-000000379a02' and key = 'discord_notifications';
insert into public.app_settings (key, value)
values ('discord_notifications',
        '{"gift_key_expired": {"enabled": true, "channel": "t379m"},
          "gift_key_expired_officers": {"enabled": true, "channel": "t379o"}}');
insert into public.notification_channels (channel, webhook_url, enabled, alliance_id) values
  ('t379m', 'https://discord.invalid/379m', true, '00000000-0000-4000-8000-000000379a01'),
  ('t379o', 'https://discord.invalid/379o', true, '00000000-0000-4000-8000-000000379a01'),
  ('t379b', 'https://discord.invalid/379b', true, '00000000-0000-4000-8000-000000379a02');

-- 03 Invited is a saved ID with no player row: an invite-link key.
insert into public.players (player_id, server_id, game_uid, current_name) values
  ('00000000-0000-4000-8000-000000379b01', 580, 9379000000000001, 'Linked'),
  ('00000000-0000-4000-8000-000000379b02', 580, 9379000000000002, 'NoDiscord'),
  ('00000000-0000-4000-8000-000000379b04', 580, 9379000000000004, 'LeftOut'),
  ('00000000-0000-4000-8000-000000379b05', 580, 9379000000000005, 'Gone'),
  ('00000000-0000-4000-8000-000000379b06', 580, 9379000000000006, 'Old'),
  ('00000000-0000-4000-8000-000000379b07', 580, 9379000000000007, 'Working'),
  ('00000000-0000-4000-8000-000000379b08', 580, 9379000000000008, 'VnFresh'),
  ('00000000-0000-4000-8000-000000379b09', 580, 9379000000000009, 'Recent'),
  ('00000000-0000-4000-8000-000000379b10', 580, 9379000000000010, 'Bravo'),
  ('00000000-0000-4000-8000-000000379b11', 580, 9379000000000011, 'VnOld');

-- One captured_at per batch: alliance_roster_latest takes the newest instant.
-- 05 Gone is on no roster of A's, and is not one of its saved IDs.
insert into public.collectors (collector_id, name)
values ('00000000-0000-4000-8000-000000379c01', 'gift key expiry probe');
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, member_rank, hq_level, power, presence_redacted)
select '00000000-0000-4000-8000-000000379c02', 'al.rank', 'test',
       'test:379:roster:' || p.game_uid, '2026-12-01T10:00:00Z',
       '00000000-0000-4000-8000-000000379c01', 580, v.alliance_id, 580, p.player_id,
       p.game_uid, p.current_name, 1, 30, 10, false
from (values
    ('00000000-0000-4000-8000-000000379b01'::uuid, '00000000-0000-4000-8000-000000379a01'::uuid),
    ('00000000-0000-4000-8000-000000379b02', '00000000-0000-4000-8000-000000379a01'),
    ('00000000-0000-4000-8000-000000379b04', '00000000-0000-4000-8000-000000379a01'),
    ('00000000-0000-4000-8000-000000379b05', '00000000-0000-4000-8000-000000379a03'),
    ('00000000-0000-4000-8000-000000379b06', '00000000-0000-4000-8000-000000379a01'),
    ('00000000-0000-4000-8000-000000379b07', '00000000-0000-4000-8000-000000379a01'),
    ('00000000-0000-4000-8000-000000379b08', '00000000-0000-4000-8000-000000379a01'),
    ('00000000-0000-4000-8000-000000379b09', '00000000-0000-4000-8000-000000379a01'),
    ('00000000-0000-4000-8000-000000379b10', '00000000-0000-4000-8000-000000379a02'),
    ('00000000-0000-4000-8000-000000379b11', '00000000-0000-4000-8000-000000379a01')
  ) as v(player_id, alliance_id)
join public.players p on p.player_id = v.player_id;

insert into public.gift_extra_players (alliance_id, game_uid, label)
values ('00000000-0000-4000-8000-000000379a01', 9379000000000003, 'Invited');
insert into public.gift_claim_exclusions (alliance_id, game_uid)
values ('00000000-0000-4000-8000-000000379a01', 9379000000000004);

-- U1 (Discord) plays every A character but NoDiscord, Recent and VnOld; U2
-- signed in by email only; U3 (Discord) plays Bravo in B.
insert into auth.users (id, instance_id, aud, role, email)
select v.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v.email
from (values
    ('00000000-0000-4000-8000-000000379d01'::uuid, 'giftexp-u1@test.invalid'),
    ('00000000-0000-4000-8000-000000379d02', 'giftexp-u2@test.invalid'),
    ('00000000-0000-4000-8000-000000379d03', 'giftexp-u3@test.invalid')
  ) as v(id, email);
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-000000379d01', 'member', 'U1'),
  ('00000000-0000-4000-8000-000000379d02', 'member', 'U2'),
  ('00000000-0000-4000-8000-000000379d03', 'member', 'U3');
insert into public.user_players (player_id, user_id) values
  ('00000000-0000-4000-8000-000000379b01', '00000000-0000-4000-8000-000000379d01'),
  ('00000000-0000-4000-8000-000000379b04', '00000000-0000-4000-8000-000000379d01'),
  ('00000000-0000-4000-8000-000000379b05', '00000000-0000-4000-8000-000000379d01'),
  ('00000000-0000-4000-8000-000000379b06', '00000000-0000-4000-8000-000000379d01'),
  ('00000000-0000-4000-8000-000000379b07', '00000000-0000-4000-8000-000000379d01'),
  ('00000000-0000-4000-8000-000000379b08', '00000000-0000-4000-8000-000000379d01'),
  ('00000000-0000-4000-8000-000000379b02', '00000000-0000-4000-8000-000000379d02'),
  ('00000000-0000-4000-8000-000000379b10', '00000000-0000-4000-8000-000000379d03');
insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at) values
  ('111111111111111379', '00000000-0000-4000-8000-000000379d01', '{}', 'discord', now()),
  ('00000000-0000-4000-8000-000000379d02', '00000000-0000-4000-8000-000000379d02', '{}', 'email', now()),
  ('333333333333333379', '00000000-0000-4000-8000-000000379d03', '{}', 'discord', now());

-- The keys. now() is the transaction's: every relative time below is exact.
insert into public.gift_player_keys
  (alliance_id, game_uid, player_uuid, store, updated_at, expired_at)
select v.alliance_id, v.game_uid, gen_random_uuid(), v.store,
       now() - v.saved_ago, now() - v.expired_ago
from (values
    ('00000000-0000-4000-8000-000000379a01'::uuid, 9379000000000001::bigint, 'global',
       interval '8 days', interval '5 minutes'),
    ('00000000-0000-4000-8000-000000379a01', 9379000000000002, 'global', interval '8 days', interval '20 minutes'),
    ('00000000-0000-4000-8000-000000379a01', 9379000000000003, 'global', interval '8 days', interval '25 minutes'),
    ('00000000-0000-4000-8000-000000379a01', 9379000000000004, 'global', interval '8 days', interval '20 minutes'),
    ('00000000-0000-4000-8000-000000379a01', 9379000000000005, 'global', interval '8 days', interval '20 minutes'),
    ('00000000-0000-4000-8000-000000379a01', 9379000000000006, 'global', interval '9 days', interval '2 days'),
    ('00000000-0000-4000-8000-000000379a01', 9379000000000007, 'global', interval '1 day', null),
    ('00000000-0000-4000-8000-000000379a01', 9379000000000008, 'vn', interval '2 hours', interval '1 hour'),
    ('00000000-0000-4000-8000-000000379a01', 9379000000000009, 'global', interval '8 days', interval '2 minutes'),
    ('00000000-0000-4000-8000-000000379a02', 9379000000000010, 'global', interval '8 days', interval '30 minutes'),
    ('00000000-0000-4000-8000-000000379a01', 9379000000000011, 'vn', interval '8 days', interval '20 minutes')
  ) as v(alliance_id, game_uid, store, saved_ago, expired_ago);

-- ------------------------------------------------------ who may call what
select ok(
  not has_function_privilege('authenticated', 'internal.detect_gift_key_expiry()', 'execute')
  and not has_function_privilege('anon', 'internal.detect_gift_key_expiry()', 'execute')
  and not has_function_privilege('authenticated', 'internal.gift_expired_keys_unannounced()', 'execute'),
  'the detector and its candidate list are not callable from the API');
select ok(
  not has_table_privilege('authenticated', 'internal.gift_key_expiry_notices', 'select')
  and not has_table_privilege('authenticated', 'internal.gift_key_expiry_notices', 'insert')
  and not has_table_privilege('anon', 'internal.gift_key_expiry_notices', 'select'),
  'nobody signed in or out holds a privilege on what was announced');

-- ----------------------------------------------------------- RLS, negative
set local role authenticated;
select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-4000-8000-000000379d01')::text, true);
select throws_ok($$ select * from internal.gift_key_expiry_notices $$,
  '42501', null, 'a member cannot read what was announced');
select throws_ok($$ select internal.detect_gift_key_expiry() $$,
  '42501', null, 'nor run the detector');
reset role;

-- ---------------------------------------------------------- the candidates
select is(
  (select array_agg(name order by name) from internal.gift_expired_keys_unannounced()),
  array['Bravo', 'Invited', 'Linked', 'NoDiscord', 'Recent', 'VnOld'],
  'expired in the last day, still sent codes, not left out, not a VN key refused on its first day');
select is(
  (select row(user_id is null, player_id is null)::text
     from internal.gift_expired_keys_unannounced() where game_uid = 9379000000000003),
  row(true, true)::text,
  'a saved ID with no site account is a candidate under its label');

-- ----------------------------------------------------- 1. the member, mentioned
select is(internal.detect_gift_key_expiry(), 1,
  'the first minute mentions the one member Discord can reach; the officers wait');
select is(
  (select row(channel, ping_user_id, player_id, anchor_at = now() - interval '5 minutes',
              expires_at = now() + interval '1 day')::text
     from public.notification_outbox where event = 'gift_key_expired'),
  row('t379m', '111111111111111379', '00000000-0000-4000-8000-000000379b01'::uuid, true, true)::text,
  'the member is mentioned in the alliance''s channel, about that expiry');
select is(
  (select title from public.notification_outbox where event = 'gift_key_expired'),
  'Gift Center key expired — Linked',
  'the title names the character');
select ok(
  (select body like '%<t:' || extract(epoch from now() - interval '5 minutes')::bigint || ':R>%'
          and body like '%[Link it again](https://cbfw.us/#/account/gift-key)%'
     from public.notification_outbox where event = 'gift_key_expired'),
  'the text says when, and links to the page that links it again');
select is(
  (select vars from public.notification_outbox where event = 'gift_key_expired'),
  jsonb_build_object(
    'name', 'Linked',
    'expired', '<t:' || extract(epoch from now() - interval '5 minutes')::bigint || ':R>',
    'link', 'https://cbfw.us/#/account/gift-key'),
  'its parts for a saved template (0412)');
select is(
  (select how from internal.gift_key_expiry_notices where game_uid = 9379000000000001),
  'mentioned',
  'the expiry is remembered as mentioned');
select is(
  (select count(*)::int from public.notification_outbox where event = 'gift_key_expired_officers'),
  0,
  'an expiry two minutes ago holds the officers'' list: the code may still be going out');
select is(internal.detect_gift_key_expiry(), 0, 'the next minute says nothing again');

-- ------------------------------------------------- 2. the officers, once quiet
update public.gift_player_keys set expired_at = now() - interval '16 minutes'
 where game_uid = 9379000000000009;
select is(internal.detect_gift_key_expiry(), 1, '15 quiet minutes: one list for A');
select is(
  (select row(channel, ping_user_id, title)::text
     from public.notification_outbox where event = 'gift_key_expired_officers'),
  row('t379o', null::text, 'Gift Center keys expired — 4 members to remind')::text,
  'in the officers'' channel, mentioning nobody, with the count');
select ok(
  (select body like '%• Invited — no site account%'
          and body like '%• NoDiscord — Discord not linked%'
          and body like '%• Recent — no site account%'
          and body like '%• VnOld — no site account%'
     from public.notification_outbox where event = 'gift_key_expired_officers'),
  'each name with the reason nobody was mentioned');
select is(
  (select vars from public.notification_outbox where event = 'gift_key_expired_officers'),
  jsonb_build_object(
    'count', '4',
    'names', '• Invited — no site account' || chr(10) || '• NoDiscord — Discord not linked'
             || chr(10) || '• Recent — no site account' || chr(10) || '• VnOld — no site account',
    'link', 'https://cbfw.us/#/account/gift-key'),
  'the count and the list, apart, for a saved template (0412)');
select ok(
  (select position('• Invited' in body) < position('• NoDiscord' in body)
          and position('• NoDiscord' in body) < position('• Recent' in body)
     from public.notification_outbox where event = 'gift_key_expired_officers'),
  'in name order');
select ok(
  (select body !~ '• (Linked|LeftOut|Gone|Old|Working|VnFresh|Bravo)'
     from public.notification_outbox where event = 'gift_key_expired_officers'),
  'not the member already mentioned, nor anyone the rules leave out, nor another alliance''s');
select is(
  (select count(*)::int from internal.gift_key_expiry_notices
    where alliance_id = '00000000-0000-4000-8000-000000379a01' and how = 'listed'),
  4,
  'the four are remembered as listed');
select is(
  (select count(*)::int from internal.gift_key_expiry_notices
    where game_uid in (9379000000000004, 9379000000000005, 9379000000000006,
                       9379000000000007, 9379000000000008)),
  0,
  'the left out, the departed, the old, the working and the VN first day: none');
select is(internal.detect_gift_key_expiry(), 0, 'and the next minute says nothing again');

-- ------------------------------------------------ an alliance with it switched off
select is(
  (select count(*)::int from internal.gift_key_expiry_notices
    where alliance_id = '00000000-0000-4000-8000-000000379a02'),
  0,
  'B routes nothing: its expiry is not used up, so it can still be told');
insert into public.alliance_settings (alliance_id, key, value)
values ('00000000-0000-4000-8000-000000379a02', 'discord_notifications',
        '{"gift_key_expired_officers": {"enabled": true, "channel": "t379b"}}');
select is(internal.detect_gift_key_expiry(), 1,
  'once B lists for its officers, the expiry from 30 minutes ago goes out');
select ok(
  (select channel = 't379b' and body like '%• Bravo' || chr(10) || '%'
     from public.notification_outbox
    where event = 'gift_key_expired_officers' and title like '%1 member to remind'),
  'to B''s channel, with no reason beside the name: B mentions nobody, so its officers hear of it');

-- ------------------------------------------------------- a key expiring again
-- Linked saved a new key, and that one was refused too.
update public.gift_player_keys set expired_at = now() - interval '1 minute'
 where game_uid = 9379000000000001;
select is(internal.detect_gift_key_expiry(), 1, 'a new expiry of the same key is a new mention');
select is(
  (select count(*)::int from public.notification_outbox
    where event = 'gift_key_expired' and player_id = '00000000-0000-4000-8000-000000379b01'),
  2,
  'beside the first');

-- ------------------------------------------------------ the hour does not wait
-- A fresh expiry (Recent, a minute ago) beside one an hour old (NoDiscord).
update public.gift_player_keys set expired_at = now() - interval '1 minute'
 where game_uid = 9379000000000009;
update public.gift_player_keys set expired_at = now() - interval '61 minutes'
 where game_uid = 9379000000000002;
select is(internal.detect_gift_key_expiry(), 1,
  'an expiry an hour old is listed though a newer one is still settling');
select is(
  (select count(*)::int from public.notification_outbox
    where event = 'gift_key_expired_officers' and channel = 't379o'
      and title = 'Gift Center keys expired — 2 members to remind'),
  1,
  'with the newer one in the same list');

-- ------------------------------------------------------------ the deliverer
select ok('gift_key_expired' = any (internal.database_owned_events())
          and 'gift_key_expired_officers' = any (internal.database_owned_events()),
  'the database owns both events, so dw-notify must skip them');
select is(
  (select count(*)::int
     from internal.next_alerts(1000) n
     join public.notification_outbox o using (notification_id)
    where o.event in ('gift_key_expired', 'gift_key_expired_officers')),
  5,
  'the deliverer picks up every one of them');
select is(
  (select n.payload -> 'allowed_mentions' -> 'users'
     from internal.next_alerts(1000) n
     join public.notification_outbox o using (notification_id)
    where o.event = 'gift_key_expired'
    order by o.created_at limit 1),
  '["111111111111111379"]'::jsonb,
  'and posts the member''s mention, opening that one user only');
select is(
  (select n.payload -> 'allowed_mentions'
     from internal.next_alerts(1000) n
     join public.notification_outbox o using (notification_id)
    where o.event = 'gift_key_expired_officers'
    order by o.created_at limit 1),
  '{"parse": []}'::jsonb,
  'the officers'' list mentions nobody');

-- -------------------------------------------------------------- the line
select is(internal.gift_key_expired_line('_x_', null, null), '• \_x\_ — no site account',
  'a name is escaped so Discord does not draw it in italics');
select is(internal.gift_key_expired_line('A', '00000000-0000-4000-8000-000000379d01', '1'), '• A',
  'a member who could be mentioned has no reason beside the name');

select * from finish();
rollback;
