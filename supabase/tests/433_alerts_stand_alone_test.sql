-- 0433: a detector that breaks does not silence the others, failures and
-- refused rows are announced once a day, and two rights are narrowed.
begin;
create extension if not exists pgtap with schema extensions;

select plan(27);

delete from internal.step_failures;
insert into public.notification_channels (channel, webhook_url)
values ('alarm-433', 'https://discord.test/webhooks/alarm433');
delete from public.app_settings where key = 'discord_notifications';
insert into public.app_settings (key, value) values ('discord_notifications', '{}'::jsonb);

-- ------------------------------------------------------------------ the steps
create function internal.step_433_good() returns int language sql as $$ select 2 $$;
create function internal.step_433_void() returns void language sql as $$ select $$;
create function internal.step_433_bad() returns int language sql as $$ select 1 / 0 $$;
create function internal.step_433_slow() returns void language sql as $$ select pg_sleep(30) $$;

select is(internal.run_steps(array['step_433_bad', 'step_433_void', 'step_433_good']), 2::bigint,
  'the steps after a broken one still run and are counted');
select ok((select error like '22012%' and failures = 1 from internal.step_failures
            where step = 'step_433_bad'), 'the broken one is written down');
select is((select count(*) from internal.step_failures), 1::bigint, 'and only that one');
select internal.run_steps(array['step_433_bad']);
select is((select failures from internal.step_failures where step = 'step_433_bad'), 2::bigint,
  'a second failure counts on the same row');

set local statement_timeout = '1s';
select lives_ok($$ select internal.run_steps(array['step_433_slow', 'step_433_good']) $$,
  'a timeout does not fail the caller');
set local statement_timeout = 0;
select ok((select error like '57014%' from internal.step_failures where step = 'step_433_slow'),
  'and is written down');

-- Every step the ticks name exists and runs.
select lives_ok($$ select internal.alerts_tick() $$, 'the minute tick runs');
select lives_ok($$ select internal.kill_day_tick() $$, 'the kill day tick runs');
select lives_ok($$ select internal.push_tick() $$, 'the push tick runs');
select lives_ok($$ select internal.run_steps(array['detect_push_attacks',
  'detect_push_shield_ending', 'detect_push_shield_down', 'detect_push_gift_keys']) $$,
  'and its detectors, which it skips with no device on');
select is((select string_agg(step, ',') from internal.step_failures where step not like 'step_433%'),
  null, 'with no failure among them');

-- --------------------------------------------------------------- the messages
select is(internal.detect_job_failures(), 0, 'not routed, not said');
update public.app_settings
   set value = '{"job_failed": {"enabled": true, "channel": "alarm-433"},
                 "sync_rejected": {"enabled": true, "channel": "alarm-433"}}'::jsonb
 where key = 'discord_notifications';
select ok(internal.detect_job_failures() >= 2, 'both failed steps are announced');
select is(
  (select vars ->> 'job' from public.notification_outbox
    where event = 'job_failed' and idempotency_key like 'job_failed:step_433_bad:%'),
  'step_433_bad', 'by name');
select is(internal.detect_job_failures(), 0, 'once a day');

insert into public.collectors (collector_id, name, status, version)
values ('00000000-0000-4000-8000-0000000c0433', 'pc-433', 'offline', 'test');
insert into public.collector_heartbeats (collector_id, status, version, outbox_depth, details, reported_at)
values ('00000000-0000-4000-8000-0000000c0433', 'sync_backlog', 'test', 0, '{"dead_letters": 12}', now()),
       ('00000000-0000-4000-8000-0000000c0433', 'healthy', 'test', 0, '{}', now());
select is(internal.detect_sync_rejected(), 1, 'refused rows are announced, whichever process beat last');
select is((select vars from public.notification_outbox where event = 'sync_rejected'),
  '{"collector": "pc-433", "count": "12"}'::jsonb, 'with the collector and the count');
select is(internal.detect_sync_rejected(), 0, 'once a day');
select ok(internal.database_owned_events() @> array['job_failed', 'sync_rejected'],
  'the database delivers both');

-- ----------------------------------------------------------------- the rights
create function pg_temp.act_as(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true)
$$;
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-000000043301', 'o433@example.test'),
  ('00000000-0000-4000-8000-000000043302', 'a433@example.test');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-000000043301', 'officer', 'o433'),
  ('00000000-0000-4000-8000-000000043302', 'admin', 'a433');

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000043301');
select throws_ok($$ select * from public.retention_report() $$, '42501', null,
  'NEGATIVE: an officer cannot run retention');
select throws_ok($$ delete from public.member_roster_current $$, '42501', null,
  'NEGATIVE: nor delete the roster summary');
select throws_ok($$ update public.alliance_latest_current set name = 'x' $$, '42501', null,
  'NEGATIVE: nor edit the alliance board');
select throws_ok($$ insert into public.alliance_growth_current (alliance_id) values (gen_random_uuid()) $$,
  '42501', null, 'NEGATIVE: nor add to the growth board');
select lives_ok($$ select count(*) from public.member_roster_current $$, 'but reads them');
select throws_ok($$ select * from internal.step_failures $$, '42501', null,
  'NEGATIVE: the failures are not for signed-in users');

-- An admin asking to keep nothing still gets the policy's count.
select pg_temp.act_as('00000000-0000-4000-8000-000000043302');
create temp table asked as select * from public.retention_report();
select results_eq(
  $$ select relation, rows from public.retention_report(false, interval '0', interval '0') order by 1 $$,
  $$ select relation, rows from asked order by 1 $$,
  'a shorter window than the policy is not granted');
reset role;

select is(
  (select count(*) from pg_policies where schemaname = 'public' and policyname like 'member_write%'
     and tablename in ('member_roster_current', 'alliance_latest_current', 'alliance_growth_current')),
  0::bigint, 'the write policies are gone');

select * from finish();
rollback;
