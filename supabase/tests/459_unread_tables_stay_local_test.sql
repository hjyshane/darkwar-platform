-- 0459: battle reports go a day after they were written, whatever their capture time,
-- and nobody new can read them.
begin;
create extension if not exists pgtap with schema extensions;

select plan(6);

delete from internal.retention_state;
delete from public.battle_report_ingests;

insert into public.collectors (collector_id, name, status, version)
values ('00000000-0000-4000-8000-0000000c0459', 'local only test', 'offline', 'test');

-- 'late' was captured long ago and written today, as a machine catching up does.
insert into public.battle_report_ingests
  (observation_id, source_command, parser_version, idempotency_key, captured_at, collector_id,
   collected_from_server_id, mail_uid, report_kind, created_at)
select gen_random_uuid(), 'mail.read.share', 't', 'test:459:' || k, now() - make_interval(hours => o),
       '00000000-0000-4000-8000-0000000c0459', 580, 'm' || k, 'mail_simple', now() - make_interval(hours => c)
  from (values ('new', 0, 0), ('23h', 23, 23), ('25h', 25, 25), ('old', 2000, 2000), ('late', 2000, 0)) r(k, o, c);

select is((select rows from public.retention_purge() where relation = 'battle_report_ingests'),
  2::bigint, 'the count says two reports');
select is((select count(*) from public.battle_report_ingests), 5::bigint,
  'NEGATIVE: counting removes nothing');
select is(internal.retention_tick(), 2::bigint, 'a tick removes them');
select is((select array_agg(idempotency_key order by idempotency_key) from public.battle_report_ingests),
  array['test:459:23h', 'test:459:late', 'test:459:new'], 'a day of reports stays, by when they were written');
select is((select last_error from internal.retention_state where relation = 'battle_report_ingests'),
  null, 'the pass had no error');
select is((select count(*) from internal.retention_state
            where relation = 'battle_report_ingests' and pass_finished_at is not null), 1::bigint,
  'and it finished');

select * from finish();
rollback;
