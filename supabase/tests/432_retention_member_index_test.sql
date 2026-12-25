-- 0432: a step that meets the statement timeout costs that step, not the tick.
begin;
create extension if not exists pgtap with schema extensions;

select plan(9);

-- CI's database runs the real cron: a tick may have finished every table already.
delete from internal.retention_state;

select has_index('public', 'alliance_member_snapshots', 'alliance_member_snapshots_member_captured_idx',
  array['alliance_id', 'game_uid', 'captured_at'], 'a member''s newer reading has an index');

insert into public.collectors (collector_id, name, status, version)
values ('00000000-0000-4000-8000-0000000c0432', 'timeout test', 'offline', 'test');
insert into public.world_truck_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, server_id, truck_uuid)
select gen_random_uuid(), 'world.get.new', 'test', 'test:432:' || age || ':' || g,
       now() - make_interval(hours => age),
       '00000000-0000-4000-8000-0000000c0432', 580, 581, 'truck-432-' || g
from generate_series(1, 5) g, unnest(array[2, 1]) age;

select ok((select count(*) > 0 from public.alliance_member_snapshots),
  'the slow table has rows to read');

-- Two tables: trucks first, then one whose rule never comes back.
create temp table two_rules as
select case relation when 'world_truck_snapshots' then 1 else 2 end as ord, relation,
       case relation when 'world_truck_snapshots' then predicate
                     else 'pg_sleep(30) is null' end as predicate
  from internal.retention_rules()
 where relation in ('world_truck_snapshots', 'alliance_member_snapshots');
grant select on two_rules to public;
create or replace function internal.retention_rules()
returns table (ord int, relation text, predicate text)
language sql set search_path = ''
as $$ select ord, relation, predicate from pg_temp.two_rules $$;

set local statement_timeout = '2s';
select lives_ok($$ select internal.retention_tick() $$, 'a timeout does not fail the tick');
set local statement_timeout = 0;

select is((select count(*) from public.world_truck_snapshots where idempotency_key like 'test:432:2:%'),
  0::bigint, 'the table before it keeps its work');
select ok(
  (select last_error like '57014%' and served_at is not null
     from internal.retention_state where relation = 'alliance_member_snapshots'),
  'the timeout is written down and the table goes to the back of the queue');
select is((select step_pages from internal.retention_state where relation = 'alliance_member_snapshots'),
  250, 'with a quarter of the step');

-- The same table once its rule is quick again.
update two_rules set predicate = 'false' where relation = 'alliance_member_snapshots';
select lives_ok($$ select internal.retention_tick() $$, 'the next tick runs');
select ok(
  (select pass_finished_at is not null and last_error is null
     from internal.retention_state where relation = 'alliance_member_snapshots'),
  'and finishes the table');
select is((select step_pages from internal.retention_state where relation = 'alliance_member_snapshots'),
  null, 'after which the full step is back');

select * from finish();
rollback;
