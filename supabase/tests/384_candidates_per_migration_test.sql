-- 0384: each migration keeps its own candidates and its own columns.
begin;
create extension if not exists pgtap with schema extensions;

select plan(14);

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-000000384f01', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'per-mig-member@test.invalid'),
  ('00000000-0000-4000-8000-000000384f02', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'per-mig-officer@test.invalid');
insert into public.app_users (user_id, role) values
  ('00000000-0000-4000-8000-000000384f01', 'member'),
  ('00000000-0000-4000-8000-000000384f02', 'officer');

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
$$;

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000384f02');

-- The first migration, added by an officer: the trigger writes under their rights.
select lives_ok(
  $$ insert into public.migration_events (event_id, name, baseline_at) values
       ('00000000-0000-4000-8000-000000384e01', 'Autumn', '2026-10-01T00:00:00Z') $$,
  'an officer adds the first migration');
select results_eq(
  $$ select label, kind from public.migration_candidate_columns
      where event_id = '00000000-0000-4000-8000-000000384e01' $$,
  $$ values ('Notes', 'note') $$,
  'and it starts with a Notes column');

insert into public.migration_candidate_columns (event_id, label, sort_order, kind, options)
values ('00000000-0000-4000-8000-000000384e01', 'Status', 20, 'dropdown',
        '["Asked", "Accepted"]'::jsonb);
insert into public.migration_candidates (event_id, query, extra)
select '00000000-0000-4000-8000-000000384e01', 'Alpha',
       jsonb_build_object(column_id::text, 'Asked')
  from public.migration_candidate_columns
 where event_id = '00000000-0000-4000-8000-000000384e01' and label = 'Status';

-- The next one.
select lives_ok(
  $$ insert into public.migration_events (event_id, name, baseline_at) values
       ('00000000-0000-4000-8000-000000384e02', 'Winter', '2026-12-20T00:00:00Z') $$,
  'an officer adds the next migration');
select is_empty(
  $$ select 1 from public.migration_candidates
      where event_id = '00000000-0000-4000-8000-000000384e02' $$,
  'which starts with no candidates');
select results_eq(
  $$ select label, kind, options from public.migration_candidate_columns
      where event_id = '00000000-0000-4000-8000-000000384e02' order by sort_order $$,
  $$ values ('Notes', 'note', '[]'::jsonb),
            ('Status', 'dropdown', '["Asked", "Accepted"]'::jsonb) $$,
  'and the previous one''s columns, choices included');
select is_empty(
  $$ select column_id from public.migration_candidate_columns
      where event_id = '00000000-0000-4000-8000-000000384e02'
     intersect
     select column_id from public.migration_candidate_columns
      where event_id = '00000000-0000-4000-8000-000000384e01' $$,
  'as copies of their own, so renaming one leaves the other alone');

select lives_ok(
  $$ insert into public.migration_candidates (event_id, query) values
       ('00000000-0000-4000-8000-000000384e02', 'alpha') $$,
  'the same player can be lined up again for the next migration');
select throws_ok(
  $$ insert into public.migration_candidates (event_id, query) values
       ('00000000-0000-4000-8000-000000384e02', ' ALPHA ') $$,
  '23505', null, 'but only once within it');
select lives_ok(
  $$ insert into public.migration_candidate_columns (event_id, label) values
       ('00000000-0000-4000-8000-000000384e02', 'Contacted') $$,
  'a column added to one migration');
select is_empty(
  $$ select 1 from public.migration_candidate_columns
      where event_id = '00000000-0000-4000-8000-000000384e01' and label = 'Contacted' $$,
  'is not on the other');
select throws_ok(
  $$ insert into public.migration_candidates (query) values ('Nowhere') $$,
  '23502', null, 'a candidate belongs to some migration');

-- A member sees neither migration's list. The officer's rows above make this a refusal,
-- not an empty table.
select pg_temp.act_as('00000000-0000-4000-8000-000000384f01');
select is_empty($$ select 1 from public.migration_candidates $$,
                'a member sees no migration''s candidates');
select is_empty($$ select 1 from public.migration_candidate_columns $$,
                'nor their columns');

-- Removing a migration removes what was kept for it, and only that.
select pg_temp.act_as('00000000-0000-4000-8000-000000384f02');
delete from public.migration_events where event_id = '00000000-0000-4000-8000-000000384e01';
select results_eq(
  $$ select (select count(*) from public.migration_candidates
              where event_id = '00000000-0000-4000-8000-000000384e01')::int,
            (select count(*) from public.migration_candidates
              where event_id = '00000000-0000-4000-8000-000000384e02')::int $$,
  $$ values (0, 1) $$,
  'deleting a migration deletes its candidates and keeps the other''s');

select * from finish();
rollback;
