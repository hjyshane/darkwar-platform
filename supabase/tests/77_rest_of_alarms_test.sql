-- 0131: the three events that never needed the collector.
--
-- Same shape as 0130, and the assertions are the same two questions: is the
-- switch respected before anything is queried, and does the key say what an
-- already-announced thing is.
--
-- `schedule_reminder` gets the most attention because it is the only event in
-- the system whose fact EXPIRES. Everything else stays true while it waits.
begin;
create extension if not exists pgtap with schema extensions;

select plan(11);

insert into public.notification_channels (channel, webhook_url) values
  ('alarm', 'https://discord.test/webhooks/alarm'),
  ('bears', 'https://discord.test/webhooks/bears');

delete from public.app_settings where key = 'discord_notifications';
insert into public.app_settings (key, value) values ('discord_notifications', '{}'::jsonb);

-- A step due now (0322 copies the board's 60-minute step onto the entry) on a
-- board with no channel of its own: with the switch off it has nowhere to go.
-- Since 0323 a board WITH a channel sends whatever the switch says — the
-- switch is the fallback, not a gate (323 proves that half).
insert into public.schedule_categories (category, label) values ('quiet', 'Quiet board');
insert into public.schedule_events (schedule_event_id, title, category, starts_at)
values ('00000000-0000-4000-8000-0000000ec002', 'Quiet rally', 'quiet', now() + interval '60 minutes');

-- --------------------------------------------------------------- the switches
select is(internal.detect_player_claims(), 0, 'claims: off writes nothing');
select is(internal.detect_new_signups(), 0, 'signups: off writes nothing');
select is(internal.detect_schedule_reminders(), 0, 'reminders: off writes nothing');

update public.app_settings set value = jsonb_build_object(
  'player_claim',      jsonb_build_object('enabled', true, 'channel', 'alarm'),
  'new_signup',        jsonb_build_object('enabled', true, 'channel', 'alarm'),
  'schedule_reminder', jsonb_build_object('enabled', true, 'channel', 'alarm'))
where key = 'discord_notifications';

-- ------------------------------------------------------------------- signups
insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000ea001', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'waiting@test.invalid'),
  ('00000000-0000-4000-8000-0000000ea002', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'member@test.invalid');
insert into public.app_users (user_id, role)
values ('00000000-0000-4000-8000-0000000ea002', 'member');

select is(
  internal.detect_new_signups(), 1,
  'only the account with no app_users row is waiting - the row does not exist '
  'rather than saying viewer (0021, 0123)');

-- -------------------------------------------------------------------- claims
insert into public.players (player_id, server_id, game_uid, current_name)
values ('00000000-0000-4000-8000-0000000eb001', 580, 9900000000000001, 'Shane');
insert into public.player_claims (user_id, player_id, status)
values ('00000000-0000-4000-8000-0000000ea002', '00000000-0000-4000-8000-0000000eb001', 'pending');

select is(
  (select count(*) from public.notification_outbox
    where event = 'player_claim'
      and idempotency_key like 'player_claim:00000000-0000-4000-8000-0000000ea002:9900000000000001:%'),
  0::bigint,
  'nothing is queued until the detector runs');

select is(internal.detect_player_claims(), 1, 'a pending claim is announced once');

-- The parts a saved template may use (0412).
select is(
  (select vars - 'filed' from public.notification_outbox where event = 'player_claim'),
  '{"member": "member 00000000", "name": "Shane"}'::jsonb,
  'a claim names the account and the character for a template (0412)');
-- auth.users.created_at has no default in Supabase's own schema (the local
-- stub gives it one), so the expected time is read from the row: a date, or
-- 'unknown' as the body says "Sign-up date unknown."
select is(
  (select vars from public.notification_outbox where event = 'new_signup'),
  (select jsonb_build_object(
            'account', '00000000',
            'signed_up', coalesce(
              to_char(a.created_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || 'Z', 'unknown'))
     from auth.users a where a.id = '00000000-0000-4000-8000-0000000ea001'),
  'a sign-up gives the account and when it signed up, or that it is unknown (0412)');

-- ----------------------------------------------------------------- reminders
insert into public.schedule_categories (category, label, channel)
values ('bear', 'Bear hunt', 'bears');
insert into public.schedule_events (schedule_event_id, title, category, starts_at)
values ('00000000-0000-4000-8000-0000000ec001', 'Bear hunt', 'bear', now() + interval '30 minutes');
insert into public.schedule_reminders (schedule_event_id, minutes_before)
values ('00000000-0000-4000-8000-0000000ec001', 30);

select is(
  (select channel from public.notification_outbox where event = 'schedule_reminder'
    order by notification_id desc limit 1),
  NULL,
  'nothing yet - the detector has not run');

select internal.detect_schedule_reminders();

-- The board's channel, not the settings one: one webhook per board is why
-- 0124 put the channel on the category at all.
select is(
  (select channel from public.notification_outbox
    where idempotency_key like 'alarm:00000000-0000-4000-8000-0000000ec001:%'),
  'bears',
  'a reminder follows its board''s channel, with the settings channel only as '
  'the fallback');
select is(
  (select channel from public.notification_outbox
    where idempotency_key like 'alarm:00000000-0000-4000-8000-0000000ec002:%'),
  'alarm',
  'and the board with no channel, silent while the switch was off, now uses it');

select * from finish();
rollback;
