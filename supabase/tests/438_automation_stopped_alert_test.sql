-- 0438: a collector whose automation has not reached its window for half an hour
-- is announced once a day.
begin;
create extension if not exists pgtap with schema extensions;

select plan(13);

insert into public.notification_channels (channel, webhook_url)
values ('alarm-438', 'https://discord.test/webhooks/alarm438');
delete from public.app_settings where key = 'discord_notifications';
insert into public.app_settings (key, value) values ('discord_notifications', '{}'::jsonb);
insert into public.collectors (collector_id, name, status, version)
select ('00000000-0000-4000-8000-0000000438c' || i)::uuid, 'pc-' || i, 'healthy', 'test'
  from generate_series(1, 4) i;

create function pg_temp.beat(i int, stopped_for interval, ago interval default '10 seconds')
returns void language sql as $$
  insert into public.collector_heartbeats
    (collector_id, status, version, outbox_depth, details, reported_at)
  values (('00000000-0000-4000-8000-0000000438c' || i)::uuid, 'healthy', 'test', 0,
          case when stopped_for is null then '{}'::jsonb
               else jsonb_build_object('automation', jsonb_build_object(
                 'since', extract(epoch from now() - stopped_for)::bigint,
                 'windows', 'collector', 'reason', 'no window')) end,
          now() - ago);
$$;

-- 1 stopped for an hour, 2 for ten minutes, 3 was but is back, 4 is not reporting.
select pg_temp.beat(1, '1 hour');
select pg_temp.beat(2, '10 minutes');
select pg_temp.beat(3, '1 hour', '1 minute');
select pg_temp.beat(3, null);
select pg_temp.beat(4, '1 hour', '10 minutes');

select ok(
  not has_function_privilege('anon', 'internal.detect_automation_stopped()', 'execute')
  and not has_function_privilege('authenticated', 'internal.detect_automation_stopped()', 'execute'),
  'NEGATIVE: nobody signed in or out can run it');
select is(internal.detect_automation_stopped(), 0, 'not routed, not said');
update public.app_settings
   set value = '{"automation_stopped": {"enabled": true, "channel": "alarm-438"}}'::jsonb
 where key = 'discord_notifications';
select is(internal.detect_automation_stopped(), 1, 'only the one stopped for half an hour is said');
select is((select vars ->> 'collector' from public.notification_outbox where event = 'automation_stopped'),
  'pc-1', 'by name');
select is((select vars ->> 'windows' || '/' || (vars ->> 'reason') from public.notification_outbox
            where event = 'automation_stopped'), 'collector/no window', 'with the window and why');
select ok((select body like '%<t:%:R>%' from public.notification_outbox where event = 'automation_stopped'),
  'and since when');
select is(internal.detect_automation_stopped(), 0, 'once a day');

insert into public.collector_heartbeats
  (collector_id, status, version, outbox_depth, details, reported_at)
values ('00000000-0000-4000-8000-0000000438c2', 'healthy', 'test', 0,
        '{"automation": {"since": "yesterday"}}', now());
select lives_ok($$ select internal.detect_automation_stopped() $$, 'a since it cannot read is passed over');
delete from internal.step_failures;
select lives_ok($$ select internal.alerts_tick() $$, 'the minute tick runs');
select is((select count(*) from internal.step_failures), 0::bigint, 'with no failure');
select ok(pg_get_functiondef('internal.alerts_tick()'::regprocedure) like '%detect_automation_stopped%',
  'and it is one of its steps');
select ok('automation_stopped' = any (internal.database_owned_events()), 'the database delivers it');
select is((select sample_title from internal.discord_message_catalog() where event = 'automation_stopped'),
  'Automation stopped', 'and its words can be edited');

select * from finish();
rollback;
