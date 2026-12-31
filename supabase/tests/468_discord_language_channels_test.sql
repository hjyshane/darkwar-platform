-- 0468: each language channel gets one translated copy of every member alert,
-- and the English message is what it always was. What is copied and what is not,
-- that a copy pings nobody and is not taken for an earlier alert, that a failure
-- never costs the English row, and who may set a language channel up.
begin;
create extension if not exists pgtap with schema extensions;

select plan(57);

-- ---------------------------------------------------------------------------
-- Fixtures: two alliances of ours; ours has an English channel, a second one,
-- and later language channels. A member, an officer, an admin.

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own) values
  ('00000000-0000-4000-8000-0000004680a1', 580, 'ext-468', 'LangOurs', true),
  ('00000000-0000-4000-8000-0000004680a2', 580, 'ext-468-other', 'LangOther', true);
delete from public.app_settings where key in ('own_alliance', 'discord_notifications');
insert into public.app_settings (key, value) values
  ('own_alliance', '{"alliance_ids": ["00000000-0000-4000-8000-0000004680a1",
                                       "00000000-0000-4000-8000-0000004680a2"]}'),
  ('discord_notifications', '{"schedule_reminder": {"channel": "l468-en", "enabled": true},
                             "departures": {"channel": "l468-gone", "enabled": false}}');
insert into public.notification_channels (channel, webhook_url, enabled, alliance_id) values
  ('l468-en', 'https://discord.com/api/webhooks/4680001/en', true, '00000000-0000-4000-8000-0000004680a1'),
  ('l468-en2', 'https://discord.com/api/webhooks/4680002/en2', true, '00000000-0000-4000-8000-0000004680a1'),
  ('l468-other', 'https://discord.com/api/webhooks/4680003/other', true, '00000000-0000-4000-8000-0000004680a2');

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-0000004680c1', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'lang-member@test.invalid'),
  ('00000000-0000-4000-8000-0000004680c2', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'lang-officer@test.invalid'),
  ('00000000-0000-4000-8000-0000004680c3', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'lang-admin@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-0000004680c1', 'member', 'lang member'),
  ('00000000-0000-4000-8000-0000004680c2', 'officer', 'lang officer'),
  ('00000000-0000-4000-8000-0000004680c3', 'admin', 'lang admin');

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims',
                    json_build_object('sub', who, 'role', 'authenticated')::text, true);
$$;

-- pg_net where the suite runs without it, as in 411.
do $$
begin
  create schema if not exists net;
  if to_regprocedure('net.http_post(text, jsonb, jsonb, jsonb, integer)') is null then
    create sequence net.stub_468_ids start 46800;
    create function net.http_post(
      url text, body jsonb default '{}', params jsonb default '{}',
      headers jsonb default '{}', timeout_milliseconds integer default 5000)
    returns bigint language sql as $f$ select nextval('net.stub_468_ids') $f$;
  end if;
end $$;

-- One message as its sender queues it, pings and all.
create function pg_temp.say(p_event text, p_key text, p_channel text default 'l468-en',
                            p_step text default null)
returns void language plpgsql as $$
declare s public.notification_outbox := internal.discord_sample(p_event, p_channel);
begin
  insert into public.notification_outbox
    (channel, event, idempotency_key, title, body, vars, ping_user_id, ping_role_id, ping_everyone,
     ping_user_ids, player_id, schedule_event_id, alarm_step, anchor_at, expires_at, image_url)
  values (p_channel, p_event, p_key, coalesce(s.title, 'T'), coalesce(s.body, 'B'), s.vars,
          '100000000000000001', '200000000000000001', true, array['300000000000000001'],
          '00000000-0000-4000-8000-0000004680d1', '00000000-0000-4000-8000-0000004680e9',
          p_step, now(), now() + interval '10 minutes', 'https://img.test/a.png');
end $$;

create function pg_temp.copies(p_key text) returns text[] language sql as $$
  select array_agg(language || ' ' || channel order by language)
    from public.notification_outbox
   where language is not null and right(idempotency_key, length(p_key) + 1) = ':' || p_key
$$;

-- --------------------------------------------------- with no language channel

select pg_temp.say('member_attacked', 'k1');
select is((select count(*)::int from public.notification_outbox where idempotency_key like '%k1'), 1,
  'no language channel, no copy');

-- ------------------------------------------------------------------- copies

insert into public.notification_channels (channel, webhook_url, enabled, alliance_id, language) values
  ('l468-ko', 'https://discord.com/api/webhooks/4680004/ko', true, '00000000-0000-4000-8000-0000004680a1', 'ko'),
  ('l468-fr', 'https://discord.com/api/webhooks/4680005/fr', true, '00000000-0000-4000-8000-0000004680a1', 'fr'),
  ('l468-de', 'https://discord.com/api/webhooks/4680006/de', false, '00000000-0000-4000-8000-0000004680a1', 'de'),
  ('l468-o-ko', 'https://discord.com/api/webhooks/4680007/oko', true, '00000000-0000-4000-8000-0000004680a2', 'ko');

select throws_ok(
  $$ insert into public.notification_channels (channel, webhook_url, alliance_id, language)
     values ('l468-ko2', 'x', '00000000-0000-4000-8000-0000004680a1', 'ko') $$,
  '23505', null, 'one channel per language and alliance');

select throws_ok(
  $$ insert into public.notification_channels (channel, webhook_url, alliance_id, language)
     values ('l468-gone', 'x', '00000000-0000-4000-8000-0000004680a1', 'it') $$,
  '22023', null, 'nor one named like a removed channel messages are still routed to');
select lives_ok(
  $$ insert into public.notification_channels (channel, webhook_url, alliance_id, language)
     values ('l468-gone', 'x', '00000000-0000-4000-8000-0000004680a2', 'it') $$,
  'another alliance''s routing is not in the way');
delete from public.notification_channels where channel = 'l468-gone';

select pg_temp.say('member_attacked', 'k2');
select is(pg_temp.copies('k2'), array['fr l468-fr', 'ko l468-ko'],
  'one copy per switched-on language channel of that alliance');
select results_eq(
  $$ select title, ping_user_id, ping_role_id, ping_everyone, alarm_step
       from public.notification_outbox where idempotency_key = 'k2' $$,
  $$ values ('Under attack — Ann'::text, '100000000000000001'::text, '200000000000000001'::text,
             true, null::text) $$,
  'the English row is untouched');
select results_eq(
  $$ select title, ping_user_id, ping_role_id, ping_everyone, ping_user_ids, player_id,
            schedule_event_id, anchor_at
       from public.notification_outbox where idempotency_key like 'lang:ko:%:k2' $$,
  $$ values ('공격받는 중: Ann'::text, null::text, null::text, false, '{}'::text[], null::uuid,
             null::uuid, null::timestamptz) $$,
  'a copy is translated and names nobody the detectors look up');
select results_eq(
  $$ select c.image_url, c.expires_at = e.expires_at, c.created_at = e.created_at
       from public.notification_outbox c, public.notification_outbox e
      where c.idempotency_key like 'lang:ko:%:k2' and e.idempotency_key = 'k2' $$,
  $$ values ('https://img.test/a.png'::text, true, true) $$,
  'and keeps the picture and the expiry');

do $$
declare e text;
begin
  foreach e in array internal.discord_language_events() loop
    perform pg_temp.say(e, 'all-' || e);
  end loop;
  for e in select c.event from internal.discord_message_catalog() c
            where c.event <> all (internal.discord_language_events()) loop
    perform pg_temp.say(e, 'none-' || e);
  end loop;
  perform pg_temp.say('test', 'none-test');
  perform pg_temp.say('message_test', 'none-message_test');
end $$;
select is(
  (select array_agg(distinct event order by event) from public.notification_outbox
    where language = 'ko' and idempotency_key like '%:all-%'),
  array(select e from unnest(internal.discord_language_events()) e order by e),
  'every member alert is copied: the trigger and discord_language_events agree');
select is(
  (select count(*)::int from public.notification_outbox
    where language is not null and idempotency_key like '%none-%'), 0,
  'no officer, collector or database alert is, and no test');
select cmp_ok(
  (select count(*)::int from public.notification_outbox where idempotency_key like 'none-%'), '>', 8,
  'though those were queued');

select pg_temp.say('shield_alert', 'k3', 'l468-en', 'test');
select is(pg_temp.copies('k3'), null, 'a member''s own shield test is not copied');

select pg_temp.say('departures', 'k4', 'l468-other');
select is(pg_temp.copies('k4'), array['ko l468-o-ko'], 'the other alliance''s message goes to its own channel');

select pg_temp.say('notices', 'notice:n1:2027-01-01T00:00:00+00:00:l468-en', 'l468-en');
select pg_temp.say('notices', 'notice:n1:2027-01-01T00:00:00+00:00:l468-en2', 'l468-en2');
select is(pg_temp.copies('notice:n1:2027-01-01T00:00:00+00:00'), array['fr l468-fr', 'ko l468-ko'],
  'a notice in two channels is one copy per language');
insert into public.notification_outbox (channel, event, idempotency_key, title, body, vars)
select channel, event, idempotency_key, title, body, vars from public.notification_outbox
 where idempotency_key = 'k2' on conflict do nothing;
select is(pg_temp.copies('k2'), array['fr l468-fr', 'ko l468-ko'], 'a repeated insert adds none');

-- ---------------------------------------------------------------- rendering

insert into public.discord_message_settings
  (alliance_id, event, title_template, body_template, mention_roles, mention_everyone, color)
values ('00000000-0000-4000-8000-0000004680a1', 'member_attacked', 'HIT {name}', 'By {attackers}',
        array['400000000000000001'], true, 255);
select is(
  (select public.discord_payload(o) from public.notification_outbox o
    where o.idempotency_key like 'lang:ko:%:k2'),
  '{"embeds": [{"title": "HIT Ann", "description": "By Raider [ENM] #585 ×2", "color": 255}],
    "allowed_mentions": {"parse": []}}'::jsonb,
  'a copy takes the alliance''s wording and colour, and none of its mentions');
select ok(
  (select public.discord_payload(o) ->> 'content' like '@everyone%' from public.notification_outbox o
    where o.idempotency_key = 'k2'),
  'the English message still mentions');
delete from public.discord_message_settings;

-- ----------------------------------------------------------------- failures

delete from internal.discord_phrases where phrase = 'attack_title' and language = 'fr';
select lives_ok($$ select pg_temp.say('member_attacked', 'k5') $$, 'a missing phrase does not stop the alert');
select results_eq(
  $$ select language, title from public.notification_outbox
      where idempotency_key like 'lang:%:k5' order by 1 $$,
  $$ values ('fr'::text, 'Under attack — Ann'::text), ('ko', '공격받는 중: Ann') $$,
  'that language gets the English text, the others theirs');
alter table public.notification_outbox add constraint l468_no_fr
  check (language is distinct from 'fr') not valid;
select lives_ok($$ select pg_temp.say('member_attacked', 'k6') $$, 'nor does a copy that cannot be written');
select is(pg_temp.copies('k6'), array['ko l468-ko'], 'the other language is still written');
select is((select count(*)::int from public.notification_outbox where idempotency_key = 'k6'), 1,
  'and so is the English row');
alter table public.notification_outbox drop constraint l468_no_fr;

-- ----------------------------------------------------------------- the queue

delete from public.notification_outbox;
do $$ begin
  perform pg_temp.say('member_attacked', 'q1');
  perform pg_temp.say('member_attacked', 'q2');
  perform pg_temp.say('member_attacked', 'q3');
end $$;
select is(
  array(select o.language is null from internal.next_alerts(9) n
          join public.notification_outbox o using (notification_id)
         order by array_position(array(select notification_id from internal.next_alerts(9)), n.notification_id)),
  array[true, true, true, false, false, false, false, false, false],
  'English is posted first, however many copies wait');
select is(internal.deliver_owned_alerts(), 9, 'one pass takes them all');

-- -------------------------------------------------------------- the calendar

insert into public.schedule_categories
  (alliance_id, category, label, channel, message_template, message_translations)
values ('00000000-0000-4000-8000-0000004680a1', 'b468', 'Board', 'l468-en2', 'Vote now', '{"ko": "투표하세요"}');
insert into public.schedule_events (schedule_event_id, alliance_id, title, category, starts_at)
values ('00000000-0000-4000-8000-0000004680e1', '00000000-0000-4000-8000-0000004680a1',
        'Black Gold, team A', 'b468', date_trunc('second', now()) + interval '59 minutes');
delete from public.schedule_reminders where schedule_event_id = '00000000-0000-4000-8000-0000004680e1';
insert into public.schedule_reminders (schedule_event_id, minutes_before)
values ('00000000-0000-4000-8000-0000004680e1', 60);
select is(internal.detect_schedule_reminders(), 1, 'one reminder is due');
select is(
  (select body from public.notification_outbox where event = 'schedule_reminder' and language is null),
  (select 'Vote now' || E'\n\n' || 'Starts <t:' || e || ':F> (<t:' || e || ':R>)'
     from (select extract(epoch from starts_at)::bigint as e from public.schedule_events
            where schedule_event_id = '00000000-0000-4000-8000-0000004680e1') t),
  'its English text is what it was');
select results_eq(
  $$ select title, body from public.notification_outbox
      where event = 'schedule_reminder' and language = 'ko' $$,
  $$ select 'Black Gold, A팀'::text, '투표하세요' || E'\n\n' || '시작: <t:' || e || ':F> (<t:' || e || ':R>)'
       from (select extract(epoch from starts_at)::bigint as e from public.schedule_events
              where schedule_event_id = '00000000-0000-4000-8000-0000004680e1') t $$,
  'the Korean copy has the board''s Korean message, the line and the title');
select alike(
  (select body from public.notification_outbox where event = 'schedule_reminder' and language = 'fr'),
  E'Vote now\n\nDébut : %', 'French, with no message of its own, has the original');
select is(internal.detect_schedule_reminders(), 0, 'and it is due once');

update public.notification_outbox set delivered_at = now() where event = 'schedule_reminder';
update public.schedule_events set starts_at = starts_at + interval '1 hour'
 where schedule_event_id = '00000000-0000-4000-8000-0000004680e1';
select alike(
  (select body from public.notification_outbox
    where idempotency_key like 'alarm-moved:%' and language is null),
  '**Black Gold, team A moved** — now <t:%', 'a move is announced as before');
select alike(
  (select body from public.notification_outbox
    where idempotency_key like '%alarm-moved:%' and language = 'ko'),
  '**시간 변경: Black Gold, A팀** → <t:%:F> (<t:%:R>)', 'and in Korean');

-- -------------------------------------------------------------- who may what

update internal.gift_discord_feed set bot_token = 'test-token' where singleton;
insert into internal.gift_discord_feed (singleton, bot_token)
select true, 'test-token' where not exists (select 1 from internal.gift_discord_feed);
insert into internal.discord_directory (alliance_id, guild_id, channels) values
  ('00000000-0000-4000-8000-0000004680a1', '468000000000000100',
   '[{"id": "468000000000000201", "name": "alertes", "type": 0}]');

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-0000004680c1');
select is((select count(*)::int from public.notification_channels), 0, 'a member reads no channel');
select is((select count(*)::int from public.notification_channel_names), 0, 'nor any name');
select throws_ok($$ select public.send_language_channel_test('ko') $$, '42501', null, 'a member tests nothing');
select throws_ok(
  $$ select public.preview_discord_message('member_attacked', null, null, null, false, null, null, null, 'ko') $$,
  '42501', null, 'a member previews nothing');
select throws_ok($$ select public.create_discord_webhook('x', '468000000000000201', 'it') $$, '42501', null,
  'a member makes no channel');

select pg_temp.act_as('00000000-0000-4000-8000-0000004680c2');
select throws_ok($$ select public.send_language_channel_test('ko') $$, '42501', null, 'nor does an officer test one');
select throws_ok($$ select public.create_discord_webhook('x', '468000000000000201', 'it') $$, '42501', null,
  'or make one');
update public.notification_channels set language = 'it' where channel = 'l468-en';
select is(
  (select array_agg(channel || ' ' || coalesce(language, '-') order by channel) from public.notification_channel_names),
  array['l468-de de', 'l468-en -', 'l468-en2 -', 'l468-fr fr', 'l468-ko ko'],
  'an officer sees which languages have a channel, and has changed none');
select is(
  public.preview_discord_message('shield_alert', null, null, null, false, null, null, null, 'ko')
    #>> '{embeds,0,title}', '쉴드 꺼짐: Ann', 'an officer''s preview in Korean');
select is(
  public.preview_discord_message('shield_alert', null, null, null, false, null, null, null)
    #>> '{embeds,0,title}', 'Shield down — Ann', 'and in English, as today');
select ok(
  not (public.preview_discord_message('shield_alert', null, null, array['400000000000000001'], true, null, null, null, 'ko')
       ? 'content'), 'a language preview shows no mention');
select throws_ok(
  $$ select public.preview_discord_message('player_claim', null, null, null, false, null, null, null, 'ko') $$,
  '22023', null, 'a message that is only sent in English has no other preview');

select pg_temp.act_as('00000000-0000-4000-8000-0000004680c3');
select is(public.send_language_channel_test('ko'), 'sent', 'an admin''s test is sent');
select is(public.send_language_channel_test('ko'), 'wait', 'once a minute');
select is(public.send_language_channel_test('de'), 'off', 'not to a channel that is off');
select is(public.send_language_channel_test('vi'), 'off', 'nor one that is not there');
select throws_ok($$ select public.create_discord_webhook('x', '468000000000000201', 'en') $$, '22023', null,
  'English has no language channel');
select throws_ok($$ select public.create_discord_webhook('x', '468000000000000201', 'fr') $$, '22023', null,
  'a language with a channel gets no second');
select throws_ok($$ select public.create_discord_webhook('l468-en', '468000000000000201', 'it') $$, '22023', null,
  'nor does one take over an ordinary channel');
select throws_ok($$ select public.create_discord_webhook('l468-gone', '468000000000000201', 'it') $$, '22023', null,
  'nor take a name messages are still routed to');
select throws_ok($$ select public.create_discord_webhook('l468-ko', '468000000000000201') $$, '22023', null,
  'and an ordinary channel does not take over a language''s');
select is(public.create_discord_webhook('l468-late', '468000000000000201'), 'sent', 'an ordinary one, as before');
select is(public.create_discord_webhook('l468-it', '468000000000000201', 'it'), 'sent', 'a new one is asked for');
select is(public.create_discord_webhook('l468-it-b', '468000000000000201', 'it'), 'wait', 'once');
reset role;

select internal.discord_take(
  (select request_id from internal.discord_requests where detail ->> 'language' = 'it'),
  200, '{"id": "468000000000000901", "token": "tok"}', false, null);
select is((select language from public.notification_channels where channel = 'l468-it'), 'it',
  'and saved with its language when Discord answers');

-- The name became a language's while Discord was answering an ordinary request.
insert into public.notification_channels (channel, webhook_url, alliance_id, language)
values ('l468-late', 'https://discord.com/api/webhooks/4680009/late', '00000000-0000-4000-8000-0000004680a1', 'vi');
select internal.discord_take(
  (select request_id from internal.discord_requests where detail ->> 'channel' = 'l468-late'),
  200, '{"id": "468000000000000902", "token": "tok"}', false, null);
select is((select webhook_url from public.notification_channels where channel = 'l468-late'),
  'https://discord.com/api/webhooks/4680009/late', 'a late answer does not replace its webhook');

select * from finish();
rollback;
