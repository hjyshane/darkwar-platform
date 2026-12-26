-- 0442: a stopped collector is not announced while another one has the game.
begin;
create extension if not exists pgtap with schema extensions;

select plan(10);

insert into public.notification_channels (channel, webhook_url)
values ('alarm-442', 'https://discord.test/webhooks/alarm442');
delete from public.app_settings where key = 'discord_notifications';
insert into public.app_settings (key, value) values ('discord_notifications',
  '{"automation_stopped": {"enabled": true, "channel": "alarm-442"}}'::jsonb);
insert into public.collectors (collector_id, name, status, version)
select ('00000000-0000-4000-8000-0000000442c' || i)::uuid, 'pc-' || i, 'healthy', 'test'
  from generate_series(1, 2) i;

-- pc-1 has been stopped for an hour each time. pc-2 is what changes: how long ago
-- it got a packet, how long its own windows have been away, and when it reported.
create function pg_temp.said(packet interval, stopped_for interval default null,
                             windows text default 'collector', ago interval default '10 seconds')
returns int language plpgsql as $$
begin
  delete from public.notification_outbox where event = 'automation_stopped';
  delete from public.collector_heartbeats
   where collector_id::text like '00000000-0000-4000-8000-0000000442c%';
  insert into public.collector_heartbeats
    (collector_id, status, version, last_packet_at, outbox_depth, details, reported_at)
  values
    ('00000000-0000-4000-8000-0000000442c1', 'healthy', 'test', now() - interval '5 hours', 0,
     jsonb_build_object('automation', jsonb_build_object(
       'since', extract(epoch from now() - interval '1 hour')::bigint,
       'windows', 'collector', 'reason', 'closed')), now()),
    ('00000000-0000-4000-8000-0000000442c2', 'healthy', 'test', now() - packet, 0,
     case when stopped_for is null then '{}'::jsonb
          else jsonb_build_object('automation', jsonb_build_object(
            'since', extract(epoch from now() - stopped_for)::bigint,
            'windows', windows, 'reason', 'closed')) end, now() - ago);
  perform internal.detect_automation_stopped();
  return (select count(*)::int from public.notification_outbox
           where event = 'automation_stopped' and vars ->> 'collector' = 'pc-1');
end;
$$;

select is(pg_temp.said('1 minute'), 0, 'the other PC has the game: not said');
select is(pg_temp.said('29 minutes'), 0, 'nor after a quiet spell shorter than half an hour');
select is(pg_temp.said('31 minutes'), 1, 'the other one gets nothing: said');
select is(pg_temp.said(null), 1, 'the other one never got anything: said');
select is(pg_temp.said('1 minute', ago => '10 minutes'), 1, 'the other one stopped reporting: said');
select is(pg_temp.said('5 minutes', '5 minutes'), 0, 'changing over from one PC to the other: not said');
select is(pg_temp.said('1 minute', '1 hour'), 1,
  'its packets are of another window, its collector window is away too: said');
select is(pg_temp.said('1 minute', '1 hour', 'pagoda'), 0,
  'the other one collects with a second window closed: not said');

select pg_temp.said('31 minutes', '1 hour');
select is((select count(*) from public.notification_outbox where event = 'automation_stopped'),
  2::bigint, 'both stopped: both are said');

select ok(
  not has_function_privilege('anon', 'internal.detect_automation_stopped()', 'execute')
  and not has_function_privilege('authenticated', 'internal.detect_automation_stopped()', 'execute'),
  'NEGATIVE: nobody signed in or out can run it');

select * from finish();
rollback;
