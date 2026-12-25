-- 0258, reworked by 0431: the ticks remove, and the daily pass writes down what
-- they did and flags a table that has fallen behind.
begin;
create extension if not exists pgtap with schema extensions;

select plan(12);

-- CI's database runs the real cron: a tick may have finished every table already.
delete from internal.retention_state;

-- The seed's roster is dated 2026-07-27. It crossed the 3-month line on 2026-10-27 and
-- began to count as purgeable, so these totals drifted from the rows below with the
-- calendar. The test is about its own rows; clear the seed's (rolled back with the rest).
delete from public.alliance_member_snapshots where idempotency_key not like 'test:%';


insert into public.collectors (collector_id, name, status, version)
values ('00000000-0000-4000-8000-00000000cf58', 'daily test', 'offline', 'test')
on conflict do nothing;

insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count)
values ('00000000-0000-4000-8000-0000000058bb'::uuid, 581, 'bbbb0000000000000000000000000058', 'THEIRS', false, 1);

-- Three expired stranger rows (presence_redacted true keeps the alliance not-own).
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, game_uid, name,
   presence_redacted)
select gen_random_uuid(), 'al.rank', 'test', 'test:daily:' || g, now() - interval '40 days',
  '00000000-0000-4000-8000-00000000cf58', 580, '00000000-0000-4000-8000-0000000058bb',
  581, 958000000 + g, 'S' || g, true
from generate_series(1, 3) g;
-- Each of them was read again later, so the 40-day-old row is history. (The later ones
-- are out of the window too, but they are the latest of their member and stay: 0299.)
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, game_uid, name,
   presence_redacted)
select gen_random_uuid(), 'al.rank', 'test', 'keep:daily:' || g, now() - interval '35 days',
  '00000000-0000-4000-8000-00000000cf58', 580, '00000000-0000-4000-8000-0000000058bb',
  581, 958000000 + g, 'S' || g, true
from generate_series(1, 3) g;

-- The cron.job row is not asserted: the local stub has no cron.job table.
select has_function('internal', 'retention_daily', array[]::text[], 'the daily pass exists');

select is((select count(*) from internal.retention_runs), 0::bigint, 'no runs yet');

-- A log written before any tick ran must not read as "all is well".
select internal.retention_daily();
select is((select behind from internal.retention_runs order by run_id desc limit 1), true,
  'a day on which nothing ran is behind');

select internal.retention_tick();
select internal.retention_daily();

select is(
  (select (deleted ->> 'alliance_member_snapshots')::bigint
     from internal.retention_runs order by run_id desc limit 1),
  3::bigint, 'the day logs the three expired rows the tick removed');

select is(
  (select count(*) from public.alliance_member_snapshots where idempotency_key like 'test:daily:%'),
  0::bigint, 'and they are gone');

select is(
  (select count(*) from public.alliance_member_snapshots where idempotency_key like 'keep:daily:%'),
  3::bigint, 'the newest row of each member stays, however old');

select is((select behind from internal.retention_runs order by run_id desc limit 1), false,
  'every table finished a pass, so not behind');

select ok((select db_bytes > 0 from internal.retention_runs order by run_id desc limit 1),
  'database size is recorded');

select internal.retention_daily();
select is((select deleted from internal.retention_runs order by run_id desc limit 1), '{}'::jsonb,
  'rows are counted in one day only');

-- One table that has not finished in three days is enough.
update internal.retention_state set pass_finished_at = now() - interval '4 days'
 where relation = 'world_city_snapshots';
select internal.retention_daily();
select is((select behind from internal.retention_runs order by run_id desc limit 1), true,
  'one table without a finished pass in three days reports behind');

set local role authenticated;
select throws_ok($$ select internal.retention_daily() $$, '42501', null,
  'not callable by signed-in users');
select throws_ok($$ select internal.retention_tick() $$, '42501', null,
  'and neither is the tick');
reset role;

select * from finish();
rollback;
