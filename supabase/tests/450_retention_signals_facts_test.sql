-- 0450: signals go after a day and facts after two weeks, the scores the facts repeat
-- stay, and the live updates carry no deletes.
begin;
create extension if not exists pgtap with schema extensions;

select plan(11);

delete from internal.retention_state;
delete from public.data_change_notifications;
delete from public.activity_facts;

insert into public.collectors (collector_id, name, status, version)
values ('00000000-0000-4000-8000-0000000c0450', 'signals rule test', 'offline', 'test');
insert into public.players (player_id, server_id, game_uid, current_name)
values ('00000000-0000-4000-8000-000000450b01', 580, 9450000000000001, 'P1');

insert into public.data_change_notifications (topic, payload, created_at)
select 'test450', jsonb_build_object('hours', h), now() - make_interval(hours => h)
  from unnest(array[0, 23, 25, 2400]) h;

-- A fact is as old as its writing: 'late' tells of a day long past, written today.
insert into public.activity_facts
  (player_id, occurred_at, activity_type, metric_key, value_numeric, unit, source_type,
   measurement_type, idempotency_key, created_at)
select '00000000-0000-4000-8000-000000450b01', now() - make_interval(days => o),
       'arena_participation', 'arena_participation', 1, 'boolean', 'arena_entries',
       'observed', 'test:450:' || k, now() - make_interval(days => c)
  from (values ('new', 0, 0), ('13', 13, 13), ('15', 15, 15), ('old', 120, 120), ('late', 120, 0)) f(k, o, c);

insert into public.alliance_contribution_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, server_id, player_id, game_uid,
   contribution_type, score)
values (gen_random_uuid(), 'test', 't', 'test:450:score', now() - interval '120 days',
        '00000000-0000-4000-8000-0000000c0450', 580, 580,
        '00000000-0000-4000-8000-000000450b01', 9450000000000001, 'weekly_donation', 7);

select is((select rows from public.retention_purge() where relation = 'data_change_notifications'),
  2::bigint, 'the count says two signals');
select is((select rows from public.retention_purge() where relation = 'activity_facts'),
  2::bigint, 'and two facts');
select is((select count(*) from public.activity_facts), 5::bigint, 'NEGATIVE: counting removes nothing');

select is(internal.retention_tick(), 4::bigint, 'a tick removes them');
select is((select array_agg((payload ->> 'hours')::int order by created_at desc)
             from public.data_change_notifications where topic = 'test450'),
  array[0, 23], 'a day of signals stays');
select is((select array_agg(idempotency_key order by idempotency_key)
             from public.activity_facts where idempotency_key like 'test:450:%'),
  array['test:450:13', 'test:450:late', 'test:450:new'], 'and two weeks of facts, by when they were written');
select is((select count(*) from public.alliance_contribution_snapshots
            where idempotency_key = 'test:450:score'), 1::bigint, 'the score itself stays');
select is((select count(*) from internal.retention_state
            where relation in ('data_change_notifications', 'activity_facts')
              and pass_finished_at is not null and last_error is null), 2::bigint,
  'both passes finished');

select ok((select pubinsert and pubupdate from pg_publication where pubname = 'supabase_realtime'),
  'the pages still hear of new rows');
select ok((select not pubdelete and not pubtruncate from pg_publication where pubname = 'supabase_realtime'),
  'and nothing is sent for the ones removed');
select is((select count(*) from pg_publication_tables
            where pubname = 'supabase_realtime' and tablename = 'data_change_notifications'),
  1::bigint, 'the signals are still in it');

select * from finish();
rollback;
