-- 0298: a candidate column has a kind, and a dropdown has a list of choices.
begin;
create extension if not exists pgtap with schema extensions;

select plan(8);

-- Columns belong to a migration (0384); the first one is given Notes.
insert into public.migration_events (event_id, name, baseline_at) values
  ('00000000-0000-4000-8000-0000000a9e01', 'Kinds migration', '2026-10-01T00:00:00Z');

select is((select kind from public.migration_candidate_columns where label = 'Notes'), 'note',
          'the starting Notes column is a note');
select lives_ok(
  $$ insert into public.migration_candidate_columns (event_id, label) values ('00000000-0000-4000-8000-0000000a9e01', 'Free') $$,
  'a column with no kind is text');
select is((select kind from public.migration_candidate_columns where label = 'Free'), 'text',
          'and says so');
select lives_ok(
  $$ insert into public.migration_candidate_columns (event_id, label, kind, options)
     values ('00000000-0000-4000-8000-0000000a9e01', 'Status', 'dropdown',
             '["Asked", "Accepted"]'::jsonb) $$,
  'a dropdown with choices is accepted');
select throws_ok(
  $$ insert into public.migration_candidate_columns (event_id, label, kind) values ('00000000-0000-4000-8000-0000000a9e01', 'Empty', 'dropdown') $$,
  '23514', null, 'a dropdown with no choices is refused');
select throws_ok(
  $$ insert into public.migration_candidate_columns (event_id, label, kind, options)
     values ('00000000-0000-4000-8000-0000000a9e01', 'Odd', 'text', '["x"]'::jsonb) $$,
  '23514', null, 'and choices on any other kind are');
select throws_ok(
  $$ insert into public.migration_candidate_columns (event_id, label, kind, options)
     values ('00000000-0000-4000-8000-0000000a9e01', 'Mixed', 'dropdown', '["a", 3]'::jsonb) $$,
  '23514', null, 'a choice that is not text is refused');
select throws_ok(
  $$ insert into public.migration_candidate_columns (event_id, label, kind) values ('00000000-0000-4000-8000-0000000a9e01', 'Bad', 'date') $$,
  '23514', null, 'an unknown kind is refused');

select * from finish();
rollback;
