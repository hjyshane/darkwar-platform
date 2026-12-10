-- 0379: an alarm can ping @everyone, and an entry can choose its own ping.
--
-- @everyone is a setting, never text: the payload opens it only for a row
-- that says so. An entry's ping overrides its board's in both directions (a
-- board that pings can be silenced for one entry, and one entry can ping on a
-- board that does not), and the moved notice follows the entry, not the board.
--
-- And a deleted game board's entries go back on it with the steps they had:
-- re-seeding from the restored board's defaults would switch on alarms an
-- officer had turned into something else.
begin;
create extension if not exists pgtap with schema extensions;

select plan(30);

-- ---------------------------------------------------------------- set-up

update public.alliances set is_own = false where is_own;
delete from public.app_settings where key = 'own_alliance';
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count)
values ('00000000-0000-4000-8000-0000000379a1', 580, 'ext-ping', 'PingTest', true, 2);
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_id": "00000000-0000-4000-8000-0000000379a1"}');
select public.resolve_own_alliance();

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000379b1', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'ping-officer@test.invalid'),
  ('00000000-0000-4000-8000-0000000379b2', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'ping-member@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-0000000379b1', 'officer', 'ping officer'),
  ('00000000-0000-4000-8000-0000000379b2', 'member', 'ping member');

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
$$;

insert into public.notification_channels (channel, webhook_url, alliance_id) values
  ('t379-ch', 'https://discord.invalid/379', '00000000-0000-4000-8000-0000000379a1');

-- A board that pings a role, and one that pings @everyone.
insert into public.schedule_categories (alliance_id, category, label, channel, ping_role_id)
values ('00000000-0000-4000-8000-0000000379a1', 't379_role', 'Role board', 't379-ch',
        '123456789012345678');
insert into public.schedule_categories (alliance_id, category, label, channel, ping_everyone)
values ('00000000-0000-4000-8000-0000000379a1', 't379_all', 'Everyone board', 't379-ch', true);

-- Each starts in an hour, so its "start:60" step is due in this transaction.
insert into public.schedule_events
  (schedule_event_id, alliance_id, title, category, starts_at, ping)
values
  ('00000000-0000-4000-8000-0000000379e1', '00000000-0000-4000-8000-0000000379a1',
   'follows everyone board', 't379_all', now() + interval '60 minutes', null),
  ('00000000-0000-4000-8000-0000000379e2', '00000000-0000-4000-8000-0000000379a1',
   'silenced', 't379_role', now() + interval '60 minutes', 'none'),
  ('00000000-0000-4000-8000-0000000379e3', '00000000-0000-4000-8000-0000000379a1',
   'own role', 't379_all', now() + interval '60 minutes', '876543210987654321'),
  ('00000000-0000-4000-8000-0000000379e4', '00000000-0000-4000-8000-0000000379a1',
   'everyone here', 't379_role', now() + interval '60 minutes', 'everyone'),
  ('00000000-0000-4000-8000-0000000379e5', '00000000-0000-4000-8000-0000000379a1',
   'follows role board', 't379_role', now() + interval '60 minutes', null);

select internal.detect_schedule_reminders();

-- Whom an entry's "start:60" alarm pings: 'role|everyone'.
create function pg_temp.pinged(p_entry uuid) returns text language sql as $$
  select coalesce(o.ping_role_id, '-') || '|' || o.ping_everyone
    from public.notification_outbox o
   where o.schedule_event_id = p_entry and o.alarm_step = 'start:60'
$$;

-- ------------------------------------------------------------ the columns

select throws_ok($$ update public.schedule_events set ping = 'here'
    where schedule_event_id = '00000000-0000-4000-8000-0000000379e1' $$,
  '23514', null, 'an entry ping is none, everyone or a role ID: not here');
select throws_ok($$ update public.schedule_events set ping = '12345'
    where schedule_event_id = '00000000-0000-4000-8000-0000000379e1' $$,
  '23514', null, 'a short number is not a role ID');
select is((select ping_everyone from public.schedule_categories where category = 't379_role'),
  false, 'a board pings @everyone only when told to');

-- -------------------------------------------------------------- the detector

select is((select count(*)::int from public.notification_outbox
            where schedule_event_id::text like '00000000-0000-4000-8000-0000000379e%'
              and alarm_step = 'start:60'),
  5, 'each entry has its start:60 alarm queued');
select is(pg_temp.pinged('00000000-0000-4000-8000-0000000379e1'), '-|true',
  'an entry with no ping of its own pings @everyone when its board does');
select is(pg_temp.pinged('00000000-0000-4000-8000-0000000379e5'), '123456789012345678|false',
  'and its board''s role when that is what the board pings');
select is(pg_temp.pinged('00000000-0000-4000-8000-0000000379e2'), '-|false',
  '"none" silences a board that pings a role');
select is(pg_temp.pinged('00000000-0000-4000-8000-0000000379e3'), '876543210987654321|false',
  'an entry''s own role replaces its board''s @everyone');
select is(pg_temp.pinged('00000000-0000-4000-8000-0000000379e4'), '-|true',
  '"everyone" replaces its board''s role');

-- --------------------------------------------------------------- the payload

select is(internal.alert_payload('Server Clash', 'b', null, null, true) ->> 'content',
  '@everyone Server Clash', '@everyone leads the content');
select is(internal.alert_payload('Server Clash', 'b', null, null, true) -> 'allowed_mentions',
  '{"parse": ["everyone"]}'::jsonb, 'and allowed_mentions lets it notify');
select is(internal.alert_payload('T', 'b', '123456789012345678', null, true) -> 'allowed_mentions',
  '{"parse": ["everyone"], "roles": ["123456789012345678"]}'::jsonb,
  'a role and @everyone together');
select is(internal.alert_payload('T', 'b', '123456789012345678', null, true) ->> 'content',
  '@everyone <@&123456789012345678> T', 'both are in the content');
select is(internal.alert_payload('T', '@everyone come', null, null, false) -> 'allowed_mentions',
  '{"parse": []}'::jsonb, '@everyone typed in a message still notifies nobody');
select is(internal.alert_payload('T', 'b', '123456789012345678', null),
  internal.alert_payload('T', 'b', '123456789012345678', null, false),
  'the four-argument form is the five without @everyone');

select is((select a.payload ->> 'content'
             from internal.next_alerts(50) a
             join public.notification_outbox o using (notification_id)
            where o.schedule_event_id = '00000000-0000-4000-8000-0000000379e1'
              and o.alarm_step = 'start:60'),
  '@everyone follows everyone board', 'next_alerts posts @everyone for that row');
select is((select a.payload -> 'allowed_mentions'
             from internal.next_alerts(50) a
             join public.notification_outbox o using (notification_id)
            where o.schedule_event_id = '00000000-0000-4000-8000-0000000379e2'
              and o.alarm_step = 'start:60'),
  '{"parse": []}'::jsonb, 'and nothing for a silenced one');

-- ---------------------------------------------------------- the moved notice

update public.notification_outbox set delivered_at = now()
 where schedule_event_id = '00000000-0000-4000-8000-0000000379e4' and alarm_step = 'start:60';
update public.schedule_events set starts_at = starts_at + interval '1 hour'
 where schedule_event_id = '00000000-0000-4000-8000-0000000379e4';

select is((select coalesce(ping_role_id, '-') || '|' || ping_everyone
             from public.notification_outbox
            where schedule_event_id = '00000000-0000-4000-8000-0000000379e4'
              and idempotency_key like 'alarm-moved:%'),
  '-|true', 'the moved notice pings whom the entry pings, not the board''s role');

-- ------------------------------------------------------- putting entries back

-- A pick board with its own steps (30 min only), two of its game entries, a
-- manual entry on it, and an entry of another game board. Then it is deleted:
-- 0203 leaves every one of them with no board.
insert into public.schedule_categories (alliance_id, category, label, start_reminders)
values ('00000000-0000-4000-8000-0000000379a1', 'game_black_gold', 'Black Gold', '{30}');
insert into public.schedule_categories (alliance_id, category, label)
values ('00000000-0000-4000-8000-0000000379a1', 'game_bio_mutant', 'Frankie');
insert into public.schedule_events
  (schedule_event_id, alliance_id, title, category, starts_at, source, source_key)
values
  ('00000000-0000-4000-8000-0000000379f1', '00000000-0000-4000-8000-0000000379a1',
   'Black Gold, team A', 'game_black_gold', now() + interval '2 days', 'captured', 'black_gold:1:2026-12-13'),
  ('00000000-0000-4000-8000-0000000379f2', '00000000-0000-4000-8000-0000000379a1',
   'Black Gold, team B', 'game_black_gold', now() + interval '2 days', 'captured', 'black_gold:2:2026-12-13'),
  ('00000000-0000-4000-8000-0000000379f3', '00000000-0000-4000-8000-0000000379a1',
   'typed by hand', 'game_black_gold', now() + interval '2 days', 'manual', null),
  ('00000000-0000-4000-8000-0000000379f4', '00000000-0000-4000-8000-0000000379a1',
   'Frankie 1', 'game_bio_mutant', now() + interval '2 days', 'captured', 'bio_mutant:1:2026-12-13');
delete from public.schedule_categories
 where alliance_id = '00000000-0000-4000-8000-0000000379a1'
   and category in ('game_black_gold', 'game_bio_mutant');

-- Restored with the column defaults (12 h / 1 h / 5 min), as the tab does.
insert into public.schedule_categories (alliance_id, category, label)
values ('00000000-0000-4000-8000-0000000379a1', 'game_black_gold', 'Black Gold');

create function pg_temp.steps(p_entry uuid) returns text language sql as $$
  select coalesce(string_agg(minutes_before::text, ',' order by minutes_before desc), '')
    from public.schedule_reminders where schedule_event_id = p_entry
$$;

select is(pg_temp.steps('00000000-0000-4000-8000-0000000379f1'), '30',
  'a game entry keeps its board''s steps after the board is deleted');

select pg_temp.act_as('00000000-0000-4000-8000-0000000379b2');
set local role authenticated;
select is(public.reattach_alarm_entries('game_black_gold'), 0,
  'a member puts nothing back');
reset role;

select pg_temp.act_as('00000000-0000-4000-8000-0000000379b1');
set local role authenticated;
select is(public.reattach_alarm_entries('game_black_gold'), 2,
  'an officer puts back the board''s two game entries');
reset role;

select is((select array_agg(coalesce(category, '-') order by schedule_event_id)
             from public.schedule_events
            where schedule_event_id in ('00000000-0000-4000-8000-0000000379f1',
                                        '00000000-0000-4000-8000-0000000379f2',
                                        '00000000-0000-4000-8000-0000000379f3',
                                        '00000000-0000-4000-8000-0000000379f4')),
  array['game_black_gold', 'game_black_gold', '-', '-'],
  'only its own game entries: not the manual one, not another board''s');
select is(pg_temp.steps('00000000-0000-4000-8000-0000000379f1'), '30',
  'and each keeps the steps it had, not the restored board''s defaults');
select is(current_setting('dw.alarm_reattach', true), 'off',
  'the step seeding is switched back on when it is done');

-- Any other board change seeds as before (0322).
update public.schedule_events set category = 'game_black_gold'
 where schedule_event_id = '00000000-0000-4000-8000-0000000379f3';
select is(pg_temp.steps('00000000-0000-4000-8000-0000000379f3'), '720,60,30,5',
  'an entry put on a board by hand still gets that board''s steps, beside its own');
select is(public.reattach_alarm_entries('kill-day'), 0,
  'a board of the alliance''s own has no game entries to put back');

-- --------------------------------------------------------------- the refusals

select pg_temp.act_as('00000000-0000-4000-8000-0000000379b2');
set local role authenticated;

select is_empty($$ update public.schedule_events set ping = 'everyone'
    where schedule_event_id = '00000000-0000-4000-8000-0000000379e5' returning 1 $$,
  'a member cannot make an entry ping @everyone');
select is_empty($$ update public.schedule_categories set ping_everyone = true
    where category = 't379_role' returning 1 $$,
  'a member cannot make a board ping @everyone');

reset role;

select pg_temp.act_as('00000000-0000-4000-8000-0000000379b1');
set local role authenticated;

select lives_ok($$ update public.schedule_events set ping = 'everyone'
    where schedule_event_id = '00000000-0000-4000-8000-0000000379e5' $$,
  'an officer can');

reset role;

select is((select ping from public.schedule_events
            where schedule_event_id = '00000000-0000-4000-8000-0000000379e5'),
  'everyone', 'and it is saved');

select * from finish();
rollback;
