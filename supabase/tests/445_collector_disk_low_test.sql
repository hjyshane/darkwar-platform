-- 0445: a collector whose disk is nearly full is announced once a day.
begin;
create extension if not exists pgtap with schema extensions;

select plan(11);

insert into public.notification_channels (channel, webhook_url)
values ('alarm-445', 'https://discord.test/webhooks/alarm445');
delete from public.app_settings where key = 'discord_notifications';
insert into public.app_settings (key, value) values ('discord_notifications', '{}'::jsonb);
insert into public.collectors (collector_id, name, status, version)
select ('00000000-0000-4000-8000-0000000445c' || i)::uuid, 'pc-' || i, 'healthy', 'test'
  from generate_series(1, 4) i;

create function pg_temp.beat(i int, disk jsonb, ago interval default '10 seconds')
returns void language sql as $$
  insert into public.collector_heartbeats
    (collector_id, status, version, outbox_depth, details, reported_at)
  values (('00000000-0000-4000-8000-0000000445c' || i)::uuid, 'healthy', 'test', 0,
          case when disk is null then '{}'::jsonb else jsonb_build_object('disk', disk) end,
          now() - ago);
$$;

-- 1 is low, 2 was but has room again, 3 is not reporting, 4 sends something else.
select pg_temp.beat(1, '{"free_bytes": 13314398618, "total_bytes": 1000204886016}');
select pg_temp.beat(2, '{"free_bytes": 13314398618, "total_bytes": 1000204886016}', '1 minute');
select pg_temp.beat(2, null);
select pg_temp.beat(3, '{"free_bytes": 13314398618, "total_bytes": 1000204886016}', '10 minutes');
select pg_temp.beat(4, '{"free_bytes": "little", "total_bytes": 1000204886016}');

select ok(
  not has_function_privilege('anon', 'internal.detect_collector_disk_low()', 'execute')
  and not has_function_privilege('authenticated', 'internal.detect_collector_disk_low()', 'execute'),
  'NEGATIVE: nobody signed in or out can run it');
select is(internal.detect_collector_disk_low(), 0, 'not routed, not said');
update public.app_settings
   set value = '{"collector_disk_low": {"enabled": true, "channel": "alarm-445"}}'::jsonb
 where key = 'discord_notifications';
select is(internal.detect_collector_disk_low(), 1, 'only the one that is low now is said');
select is((select vars from public.notification_outbox where event = 'collector_disk_low'),
  '{"collector": "pc-1", "free": "12.4 GB", "total": "931.5 GB"}'::jsonb,
  'by name, with what is left of what');
select ok((select body like '%**pc-1** has 12.4 GB free of 931.5 GB%'
             from public.notification_outbox where event = 'collector_disk_low'), 'in its words');
select is(internal.detect_collector_disk_low(), 0, 'once a day');
delete from internal.step_failures;
select lives_ok($$ select internal.alerts_tick() $$, 'the minute tick runs');
select is((select count(*) from internal.step_failures), 0::bigint, 'with no failure');
select ok(pg_get_functiondef('internal.alerts_tick()'::regprocedure) like '%detect_collector_disk_low%',
  'and it is one of its steps');
select ok('collector_disk_low' = any (internal.database_owned_events()), 'the database delivers it');
select is((select sample_title from internal.discord_message_catalog() where event = 'collector_disk_low'),
  'Collector disk nearly full', 'and its words can be edited');

select * from finish();
rollback;
