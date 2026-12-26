-- 0443: a collector whose disk is nearly full is announced once a day, and rally
-- marches are kept for fourteen days, and what two screens need past them.
begin;
create extension if not exists pgtap with schema extensions;

select plan(17);

insert into public.notification_channels (channel, webhook_url)
values ('alarm-443', 'https://discord.test/webhooks/alarm443');
delete from public.app_settings where key = 'discord_notifications';
insert into public.app_settings (key, value) values ('discord_notifications', '{}'::jsonb);
insert into public.collectors (collector_id, name, status, version)
select ('00000000-0000-4000-8000-0000000443c' || i)::uuid, 'pc-' || i, 'healthy', 'test'
  from generate_series(1, 4) i;

create function pg_temp.beat(i int, disk jsonb, ago interval default '10 seconds')
returns void language sql as $$
  insert into public.collector_heartbeats
    (collector_id, status, version, outbox_depth, details, reported_at)
  values (('00000000-0000-4000-8000-0000000443c' || i)::uuid, 'healthy', 'test', 0,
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
   set value = '{"collector_disk_low": {"enabled": true, "channel": "alarm-443"}}'::jsonb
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

-- ------------------------------------------------------------- rally marches
-- p_at is a UTC instant. A walk to a rally shows a squad, a home and a pace;
-- `heroes` picks the squad.
delete from internal.retention_state;
create function pg_temp.march(key text, uid int, p_at timestamp, heroes int[] default '{1,2,3,4,5}',
                              status int default 1, leader boolean default false, server int default 580)
returns void language sql as $$
  insert into public.alliance_march_snapshots
    (snapshot_id, observation_id, source_command, parser_version, idempotency_key, captured_at,
     collector_id, collected_from_server_id, server_id, game_uid, rally_uuid, march_uuid,
     is_leader, march_target, march_status, from_pos, to_pos, started_at, arrives_at, heroes)
  values (gen_random_uuid(), gen_random_uuid(), 'push.alliance.march.create', 'test',
          'test:443:' || key, p_at at time zone 'UTC',
          '00000000-0000-4000-8000-0000000443c1', 580, server, 4430000000 + uid, 'r', 'm', leader,
          case when leader then 7 else 6 end, status, 100200, 100300,
          p_at at time zone 'UTC', p_at at time zone 'UTC' + interval '1 minute',
          (select coalesce(jsonb_agg(jsonb_build_object('hero_id', h, 'level', extract(day from p_at)) order by o),
                           '[]'::jsonb) from unnest(heroes) with ordinality u(h, o)));
$$;
create function pg_temp.d(days int, clock time default '10:00') returns timestamp
language sql as $$ select (now() at time zone 'UTC')::date - days + clock $$;

-- Player 1 walks all the time with one squad; another was last seen 40 and 41
-- days ago. On day 20 there are marches in and out of the war's hours.
select pg_temp.march('1 now', 1, pg_temp.d(1));
select pg_temp.march('1 keep day 13', 1, pg_temp.d(13));
select pg_temp.march('1 drop day 20 early', 1, pg_temp.d(20, '09:00'));
select pg_temp.march('1 keep day 20 last', 1, pg_temp.d(20, '20:00'));
select pg_temp.march('1 drop day 20 war', 1, pg_temp.d(20, '13:40'));
select pg_temp.march('1 keep day 20 war last', 1, pg_temp.d(20, '14:59'));
select pg_temp.march('1 drop day 30', 1, pg_temp.d(30));
select pg_temp.march('1 keep other squad', 1, pg_temp.d(40), '{6,7,8,9,10}');
select pg_temp.march('1 drop other squad', 1, pg_temp.d(41), '{6,7,8,9,10}');
select pg_temp.march('1 drop three heroes', 1, pg_temp.d(42), '{6,7,8}');
select pg_temp.march('1 drop other squad day 95', 1, pg_temp.d(95), '{11,12,13,14,15}');
-- Player 2 has not walked to one in the fourteen days: led one, had arrived at one.
select pg_temp.march('2 led', 2, pg_temp.d(3), leader => true);
select pg_temp.march('2 arrived', 2, pg_temp.d(2), status => 7);
select pg_temp.march('2 keep day 30', 2, pg_temp.d(30));
select pg_temp.march('2 keep day 31', 2, pg_temp.d(31));
select pg_temp.march('2 drop day 95', 2, pg_temp.d(95));
-- Player 3 was last seen 100 days ago. Player 1's uid is on another server too.
select pg_temp.march('3 keep day 100', 3, pg_temp.d(100));
select pg_temp.march('3 drop day 120', 3, pg_temp.d(120));
select pg_temp.march('1 keep other server', 1, pg_temp.d(30), server => 579);

create temp table expected as
select idempotency_key from public.alliance_march_snapshots where idempotency_key like '%drop%';
create temp table before as select idempotency_key from public.alliance_march_snapshots;

select is((select count(*) from expected), 8::bigint, 'eight of the marches should go');
select is((select rows from public.retention_purge() where relation = 'alliance_march_snapshots'),
  8::bigint, 'the count says so');
select internal.retention_tick();
select is_empty(
  $$ select idempotency_key from public.alliance_march_snapshots
     intersect select idempotency_key from expected $$, 'the tick removes those');
select results_eq(
  $$ select idempotency_key from public.alliance_march_snapshots order by 1 $$,
  $$ select idempotency_key from before except select idempotency_key from expected order by 1 $$,
  'and nothing else');
select ok(
  (select pass_finished_at is not null and last_error is null
     from internal.retention_state where relation = 'alliance_march_snapshots'),
  'in a finished pass');
select is((select count(*) from internal.retention_rules()),
  (select count(distinct relation) from internal.retention_rules()), 'one rule a table');

select * from finish();
rollback;
