-- 0358: codes read from the followed Discord channel, and claimed automatically
-- for everyone with a key once an officer turns that on.
begin;
create extension if not exists pgtap with schema extensions;

select plan(36);

-- ------------------------------------------------------------------- fixtures
update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count)
values ('00000000-0000-4000-8000-000000358a01', 580, 'ext-feed', 'FeedTest', true, 4);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_id": "00000000-0000-4000-8000-000000358a01"}');
select public.resolve_own_alliance();

-- Keyed, keyed but expired, no key, keyed but left out; plus a saved ID with a key.
insert into public.players (player_id, server_id, game_uid, current_name, power, hq_level) values
  ('00000000-0000-4000-8000-000000358b01', 580, 9358000000000001, 'Keyed', 90, 30),
  ('00000000-0000-4000-8000-000000358b02', 580, 9358000000000002, 'Expired', 80, 29),
  ('00000000-0000-4000-8000-000000358b03', 580, 9358000000000003, 'Keyless', 70, 28),
  ('00000000-0000-4000-8000-000000358b04', 580, 9358000000000004, 'LeftOut', 60, 27);

-- ONE captured_at for the whole roster batch (CLAUDE.md).
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, member_rank, hq_level, power, presence_redacted, online_state)
select '00000000-0000-4000-8000-000000358c01', 'al.rank', 'test',
       'test:358:roster:' || v.game_uid, now() - interval '1 day',
       '00000000-0000-4000-8000-000000000c01', 580,
       '00000000-0000-4000-8000-000000358a01', 580, v.player_id,
       v.game_uid, v.name, 3, 30, 1, false, 'online'
from (values
    ('00000000-0000-4000-8000-000000358b01'::uuid, 9358000000000001::bigint, 'Keyed'),
    ('00000000-0000-4000-8000-000000358b02'::uuid, 9358000000000002::bigint, 'Expired'),
    ('00000000-0000-4000-8000-000000358b03'::uuid, 9358000000000003::bigint, 'Keyless'),
    ('00000000-0000-4000-8000-000000358b04'::uuid, 9358000000000004::bigint, 'LeftOut')
  ) as v(player_id, game_uid, name);

insert into public.gift_extra_players (alliance_id, game_uid, label)
values ('00000000-0000-4000-8000-000000358a01', 9358000000000005, 'Saved');

insert into public.gift_player_keys (alliance_id, game_uid, player_uuid, expired_at) values
  ('00000000-0000-4000-8000-000000358a01', 9358000000000001, '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a5b', null),
  ('00000000-0000-4000-8000-000000358a01', 9358000000000002, '11111111-2222-4333-8444-555555555555', now()),
  ('00000000-0000-4000-8000-000000358a01', 9358000000000004, 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', null),
  ('00000000-0000-4000-8000-000000358a01', 9358000000000005, 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff', null);
insert into public.gift_claim_exclusions (alliance_id, game_uid)
values ('00000000-0000-4000-8000-000000358a01', 9358000000000004);

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-000000358d01', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'feed-member@test.invalid'),
  ('00000000-0000-4000-8000-000000358d02', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'feed-officer@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-000000358d01', 'member', 'feed member'),
  ('00000000-0000-4000-8000-000000358d02', 'officer', 'feed officer');

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
$$;
create function pg_temp.claims_for(uid bigint) returns int language sql as $$
  select count(*)::int from public.gift_code_claims
   where alliance_id = '00000000-0000-4000-8000-000000358a01' and game_uid = uid;
$$;

-- Codes already on the list: two live, one dead.
insert into public.gift_codes (code, status) values
  ('LIVEONE1', 'unverified'), ('LIVETWO2', 'working'), ('DEADONE3', 'expired');

-- ------------------------------------------------------------- the extractor
select is(
  array(select internal.gift_extract_codes(
    E'🎁 New gift code is live!\nCode: `XMAS2026`\nRedeem at https://darkwar-survival.com/giftCenter/ before 12/31')
    order by 1),
  array['XMAS2026'],
  'a highlighted code on a "code" line, and nothing from the words or the link');
select is(
  array(select internal.gift_extract_codes(E'**WEBSTORE210**\n兑换码：DW2026\n\nHAPPYNY26') order by 1),
  array['DW2026', 'HAPPYNY26', 'WEBSTORE210'],
  'bold, after a word for "code" in another language, and alone on a line');
select is(
  array(select internal.gift_extract_codes('Codes: ABC12345, ZZTOP999 and more') order by 1),
  array['ABC12345', 'ZZTOP999'],
  'every code on a line that says codes');
select is(
  array(select internal.gift_extract_codes(
    E'<@&123456789012345678> NEW EVENT TODAY!\nhttps://example.com/a/ABC123\n2026')),
  array[]::text[],
  'no code from a tag, a link, shouting, or a year');
select is(
  array(select internal.gift_extract_codes(internal.gift_discord_message_text(
    '{"id":"1","content":"","embeds":[{"title":"Gift","description":"Code: **EMBED777**",
      "fields":[{"name":"Also","value":"`FIELD888`"}]}]}'::jsonb)) order by 1),
  array['EMBED777', 'FIELD888'],
  'codes inside an embed and its fields are read too');

-- -------------------------------------------------- auto-claim is off by default
insert into public.gift_codes (code) values ('OFFCODE9');
select is(
  (select count(*)::int from public.gift_code_claims
    where alliance_id = '00000000-0000-4000-8000-000000358a01'),
  0, 'with auto-claim off a new code queues nothing');

-- -------------------------------------------------- turning it on claims what is live
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000358d01');
select throws_ok($$ select public.set_gift_auto_claim(true) $$, '42501', null,
  'a member cannot turn auto-claim on');
select throws_ok($$ select * from public.gift_feed_status() $$, '42501', null,
  'nor read the feed status');

select pg_temp.act_as('00000000-0000-4000-8000-000000358d02');
-- Live: LIVEONE1, LIVETWO2, OFFCODE9. Keyed and not left out: Keyed, Expired, Saved.
select is(public.set_gift_auto_claim(true), 9,
  'an officer turns it on and every live code is queued for everyone with a key');
reset role;

select is(pg_temp.claims_for(9358000000000002), 3, 'an expired key still gets its claims (they wait)');
select is(pg_temp.claims_for(9358000000000005), 3, 'and so does a saved player ID with a key');
select is(pg_temp.claims_for(9358000000000003), 0, 'nobody without a key is queued');
select is(pg_temp.claims_for(9358000000000004), 0, 'nor anybody left out');
select is(
  (select count(*)::int from public.gift_code_claims c join public.gift_codes g using (code_id)
    where g.code = 'DEADONE3'),
  0, 'and no dead code is queued');

-- ------------------------------------------------------- reading the channel
-- flags 2 = IS_CROSSPOST: copied in by the Follow. The followed channel can be
-- a chat channel, so a member's own message (no flag) is in the same answer.
select is(
  internal.gift_discord_ingest(200,
    '[{"id":"1200000000000000001","flags":2,"content":"New code: `XMAS2026`","embeds":[]},
      {"id":"999999999999999999","flags":2,"content":"**WEBSTORE210**\nfor everyone","embeds":[]},
      {"id":"1100000000000000000","flags":2,"content":"Patch notes, no codes here.","embeds":[]},
      {"id":"1250000000000000000","flags":0,"content":"my code: `MEMBER777` lol","embeds":[]}]',
    false, null),
  2, 'two new codes from three official posts');
select is(
  (select count(*)::int from public.gift_codes where code = 'MEMBER777'),
  0, 'and nothing from what a member wrote in the same channel');
select is(
  (select array_agg(source order by code) from public.gift_codes
    where code in ('WEBSTORE210', 'XMAS2026')),
  array['discord', 'discord'], 'filed as found in Discord');
select is(
  (select last_message_id from internal.gift_discord_feed), '1250000000000000000',
  'reading carries on past every message, compared as a number');
select is(
  (select count(*)::int from public.gift_code_claims c join public.gift_codes g using (code_id)
    where g.code = 'XMAS2026'),
  3, 'with auto-claim on, a code from Discord is queued for everyone with a key');
select is((select codes_found from internal.gift_discord_feed), 2, 'and counted');

select is(
  internal.gift_discord_ingest(200,
    '[{"id":"1200000000000000002","flags":2,"content":"Reminder: `XMAS2026` ends soon","embeds":[]}]',
    false, null),
  0, 'a code already on the list is not new');

select is(
  internal.gift_discord_ingest(200,
    '[{"id":"1300000000000000000","flags":2,"content":"","embeds":[]}]', false, null),
  0, 'a post with no text gives nothing');
select ok(
  (select last_error like '%Message Content Intent%' from internal.gift_discord_feed),
  'and says the bot is missing the Message Content intent');
select is(
  (select last_message_id from internal.gift_discord_feed), '1250000000000000000',
  'and does not move past that post, so it is read again once the intent is on');
select is(
  internal.gift_discord_ingest(200,
    '[{"id":"1300000000000000000","flags":2,"content":"Code: `LATE2026`","embeds":[]}]',
    false, null),
  1, 'the same post, read again with text, gives its code');
select is(
  (select coalesce(last_error, 'none') || '/' || last_message_id from internal.gift_discord_feed),
  'none/1300000000000000000', 'and the warning clears as reading moves on');

-- ------------------------------------------- a key saved later catches up
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000358d02');
select public.set_gift_player_keys(array[9358000000000003]::bigint[],
  array['cccccccc-dddd-4eee-8fff-000000000000']::uuid[]);
reset role;
-- Live now: LIVEONE1, LIVETWO2, OFFCODE9, XMAS2026, WEBSTORE210, LATE2026.
select is(pg_temp.claims_for(9358000000000003), 6,
  'saving a key queues every live code for that player');

-- ------------------------------------------------------- what officers see
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000358d02');
select is(
  (select auto_claim::text || '/' || feed_ready::text || '/' || codes_found
     from public.gift_feed_status()),
  'true/false/3', 'officers see auto-claim on, the feed not set up, and what it found');
select throws_ok($$ select public.set_gift_discord_feed_enabled(true) $$, '22023', null,
  'the feed cannot be turned on before the channel and token are saved');
select throws_ok($$ select bot_token from internal.gift_discord_feed $$, '42501', null,
  'the bot token cannot be read from the API');
reset role;

-- Checked as the owner: `authenticated` cannot even resolve names in `internal`.
select ok(
  not has_function_privilege('authenticated', 'internal.gift_discord_ingest(int, text, boolean, text)', 'execute')
  and not has_function_privilege('authenticated', 'internal.set_gift_discord_feed(text, text)', 'execute')
  and not has_function_privilege('authenticated', 'internal.gift_auto_enqueue(uuid, uuid, bigint)', 'execute'),
  'nor can anyone signed in run the feed''s internals');

select ok(
  not has_function_privilege('anon', 'public.set_gift_auto_claim(boolean)', 'execute')
  and not has_function_privilege('anon', 'public.gift_feed_status()', 'execute')
  and not has_function_privilege('anon', 'public.set_gift_discord_feed_enabled(boolean)', 'execute'),
  'anon can reach none of it');

-- --------------------------------------------------------- setting it up
-- A read asked with the old settings is still in the air.
update internal.gift_discord_feed
   set inflight_request = 4242, inflight_sent_at = now()
 where singleton;
select lives_ok(
  $$ select internal.set_gift_discord_feed('123456789012345678', 'not-a-real-token') $$,
  'an admin saves the channel and token with SQL');
select is(
  (select enabled::text || '/' || coalesce(last_message_id, 'none') from internal.gift_discord_feed),
  'true/none', 'which turns the feed on, reading a new channel from its newest posts');
select is(
  (select coalesce(inflight_request::text, 'none') from internal.gift_discord_feed),
  'none', 'and drops the read asked with the old channel or token');

-- ----------------------------------------------- a refused token stops the feed
select internal.gift_discord_ingest(401, '{"message":"401: Unauthorized","code":0}', false, null);
select ok(
  (select not enabled and halted_reason like '%(401)%' from internal.gift_discord_feed),
  'a refused token stops the feed and says why');

select * from finish();
rollback;
