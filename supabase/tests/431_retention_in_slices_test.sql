-- 0431: a tick resumes where the last one stopped, one table's error does not
-- stop the others, and the disk alert no longer waits for either.
begin;
create extension if not exists pgtap with schema extensions;

select plan(18);

-- CI's database runs the real cron: a tick may have finished every table already.
delete from internal.retention_state;

insert into public.collectors (collector_id, name, status, version)
values ('00000000-0000-4000-8000-0000000c0431', 'slices test', 'offline', 'test');

-- 600 trucks read twice. Only the newest reading of each stays, whatever its
-- age, so half the rows are expired and they fill several pages.
insert into public.world_truck_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, server_id, truck_uuid)
select gen_random_uuid(), 'world.get.new', 'test', 'test:431:' || age || ':' || g,
       now() - make_interval(hours => age),
       '00000000-0000-4000-8000-0000000c0431', 580, 581, 'truck-431-' || g
from generate_series(1, 600) g, unnest(array[2, 1]) age;

create temp table expired as
select ctid as at, idempotency_key
  from public.world_truck_snapshots where idempotency_key like 'test:431:2:%';

select is((select count(*) from expired), 600::bigint, 'six hundred readings are expired');
select ok((select count(distinct (at::text::point)[0]) > 2 from expired),
  'on more than two pages');

-- The count in the runbook and the rows a tick removes come from one list.
select is((select rows from public.retention_purge() where relation = 'world_truck_snapshots'),
  600::bigint, 'the count says six hundred');

-- No budget: the tables are known, nothing is read.
select is(internal.retention_tick(interval '0 seconds'), 0::bigint, 'no time, no work');
select is((select count(*) from internal.retention_state),
  (select count(*) from internal.retention_rules()), 'every rule has a row of state');

-- A pass that stopped after page 1 carries on at page 2.
update internal.retention_state
   set next_page = 2, pass_started_at = now() - interval '10 minutes'
 where relation = 'world_truck_snapshots';
select internal.retention_tick(p_pages := 1);
select is(
  (select count(*) from public.world_truck_snapshots w join expired e using (idempotency_key)),
  (select count(*) from expired where (at::text::point)[0] < 2),
  'only the pages before the stopping point keep their expired rows');
select ok(
  (select pass_finished_at > pass_started_at and steps > 1 and last_error is null
     from internal.retention_state where relation = 'world_truck_snapshots'),
  'and the pass finished, a page at a time');

-- Finished is finished, until tomorrow.
select is(internal.retention_tick(), 0::bigint, 'a table just finished is not read again');
select ok((select count(*) > 0 from public.world_truck_snapshots join expired using (idempotency_key)),
  'so what the first pass missed is still there');

update internal.retention_state
   set pass_started_at = now() - interval '22 hours', pass_finished_at = now() - interval '21 hours'
 where relation = 'world_truck_snapshots';
select internal.retention_tick();
select is(
  (select count(*) from public.world_truck_snapshots join expired using (idempotency_key)),
  0::bigint, 'the next day''s pass starts from the first page');
select is(
  (select count(*) from public.world_truck_snapshots where idempotency_key like 'test:431:1:%'),
  600::bigint, 'the newest reading of every truck stays');

-- One rule that cannot run.
insert into public.world_truck_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, server_id, truck_uuid)
select gen_random_uuid(), 'world.get.new', 'test', 'test:431:9:' || g, now() - interval '9 hours',
       '00000000-0000-4000-8000-0000000c0431', 580, 581, 'truck-431-' || g
from generate_series(1, 5) g;
update internal.retention_state
   set pass_started_at = now() - interval '22 hours', pass_finished_at = now() - interval '21 hours'
 where relation in ('alliance_member_snapshots', 'world_truck_snapshots');
create temp table real_rules as select * from internal.retention_rules();
grant select on real_rules to public;
create or replace function internal.retention_rules()
returns table (ord int, relation text, predicate text)
language sql set search_path = ''
as $$
  select ord, relation, case relation when 'alliance_member_snapshots' then 'no_such_column' else predicate end
  from pg_temp.real_rules
$$;
select ok((select count(*) > 0 from public.alliance_member_snapshots),
  'the table whose rule breaks has rows to read');
select lives_ok($$ select internal.retention_tick() $$, 'a rule that fails does not fail the tick');
select ok(
  (select last_error like '42703%' from internal.retention_state where relation = 'alliance_member_snapshots'),
  'its error is written down');
select is((select count(*) from public.world_truck_snapshots where idempotency_key like 'test:431:9:%'),
  0::bigint, 'and the other table was still served');

-- The alert.
insert into public.notification_channels (channel, webhook_url)
values ('alarm', 'https://discord.test/webhooks/alarm');
delete from public.app_settings where key = 'discord_notifications';
insert into public.app_settings (key, value)
values ('discord_notifications', '{"disk_high": {"enabled": true, "channel": "alarm"}}'::jsonb);
insert into internal.retention_runs (ran_at, db_bytes, batches, deleted, behind)
values (now() - interval '44 days', 1, 1, '{}', false);
select is(internal.detect_disk_high(1), 1, 'the disk alert speaks without a retention pass');
select ok(
  (select body like '%the job is not running%' from public.notification_outbox where event = 'disk_high'),
  'and says when the log has stopped');

set local role authenticated;
select throws_ok($$ select * from internal.retention_state $$, '42501', null,
  'the state is not for signed-in users');
reset role;

select * from finish();
rollback;
