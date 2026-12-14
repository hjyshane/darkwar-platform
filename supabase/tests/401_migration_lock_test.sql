-- 0401: a locked migration keeps its name, times and candidate list until it is unlocked.
begin;
create extension if not exists pgtap with schema extensions;

select plan(24);

insert into public.alliances (alliance_id, server_id, external_id, current_name) values
  ('00000000-0000-4000-8000-000000401a01', 580, 'ext-lock-ours', 'OursLock');

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-000000401f01', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'lock-member@test.invalid'),
  ('00000000-0000-4000-8000-000000401f02', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'lock-officer@test.invalid');
insert into public.app_users (user_id, role) values
  ('00000000-0000-4000-8000-000000401f01', 'member'),
  ('00000000-0000-4000-8000-000000401f02', 'officer');

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
$$;

set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000401f02');

insert into public.migration_events (event_id, name, baseline_at, settled_at) values
  ('00000000-0000-4000-8000-000000401e01', 'Done', '2026-10-26T02:00:00Z',
   '2026-11-06T01:59:00Z');
insert into public.migration_candidates (candidate_id, event_id, query, desired_alliance_id)
values ('00000000-0000-4000-8000-000000401c01', '00000000-0000-4000-8000-000000401e01',
        'Alpha', '00000000-0000-4000-8000-000000401a01');

-- A member cannot lock it: the policy hides the row, so the update touches nothing.
select pg_temp.act_as('00000000-0000-4000-8000-000000401f01');
update public.migration_events set locked_at = now()
 where event_id = '00000000-0000-4000-8000-000000401e01';
select pg_temp.act_as('00000000-0000-4000-8000-000000401f02');
select is((select locked_at from public.migration_events
            where event_id = '00000000-0000-4000-8000-000000401e01'), null,
          'a member cannot lock a migration');
select is((select count(*)::int from public.migration_events
            where event_id = '00000000-0000-4000-8000-000000401e01'), 1,
          'and the row that says so is there');

-- An officer locks it. The stamp is the server's, whatever the request sent.
select lives_ok(
  $$ update public.migration_events set locked_at = '2000-01-01T00:00:00Z'
      where event_id = '00000000-0000-4000-8000-000000401e01' $$,
  'an officer locks a concluded migration');
select ok((select locked_at > '2001-01-01'::timestamptz from public.migration_events
            where event_id = '00000000-0000-4000-8000-000000401e01'),
          'locked_at is the server''s clock, not the client''s');
select is((select locked_by from public.migration_events
            where event_id = '00000000-0000-4000-8000-000000401e01'),
          '00000000-0000-4000-8000-000000401f02'::uuid,
          'locked_by is the officer who locked it');

-- The record holds.
select throws_like(
  $$ update public.migration_events set name = 'Renamed'
      where event_id = '00000000-0000-4000-8000-000000401e01' $$,
  '%is locked%', 'a locked migration cannot be renamed');
select throws_like(
  $$ update public.migration_events set baseline_at = '2026-10-27T00:00:00Z'
      where event_id = '00000000-0000-4000-8000-000000401e01' $$,
  '%is locked%', 'nor its baseline moved');
select throws_like(
  $$ update public.migration_events set settled_at = null
      where event_id = '00000000-0000-4000-8000-000000401e01' $$,
  '%is locked%', 'nor its settled time cleared');
select throws_like(
  $$ update public.migration_events set locked_at = null, name = 'Renamed'
      where event_id = '00000000-0000-4000-8000-000000401e01' $$,
  '%is locked%', 'nor renamed in the same request that unlocks it');
select throws_like(
  $$ delete from public.migration_events
      where event_id = '00000000-0000-4000-8000-000000401e01' $$,
  '%is locked%', 'a locked migration cannot be deleted');

-- Its list holds too.
select throws_like(
  $$ insert into public.migration_candidates (event_id, query)
     values ('00000000-0000-4000-8000-000000401e01', 'Beta') $$,
  '%is locked%', 'no candidate can be added to it');
select throws_like(
  $$ update public.migration_candidates set extra = '{"x": "y"}'::jsonb
      where candidate_id = '00000000-0000-4000-8000-000000401c01' $$,
  '%is locked%', 'nor a candidate''s cells changed');
select throws_like(
  $$ delete from public.migration_candidates
      where candidate_id = '00000000-0000-4000-8000-000000401c01' $$,
  '%is locked%', 'nor a candidate removed');
select throws_like(
  $$ insert into public.migration_candidate_columns (event_id, label)
     values ('00000000-0000-4000-8000-000000401e01', 'Extra') $$,
  '%is locked%', 'nor a column added');
select throws_like(
  $$ delete from public.migration_candidate_columns
      where event_id = '00000000-0000-4000-8000-000000401e01' $$,
  '%is locked%', 'nor a column removed');
select is((select count(*)::int from public.migration_candidates
            where event_id = '00000000-0000-4000-8000-000000401e01'), 1,
          'and its list is still read');

-- The next migration is not held by the last one's lock: it still starts with a copy of
-- its columns (a write made by 0384's trigger), and its own list takes writes.
select lives_ok(
  $$ insert into public.migration_events (event_id, name, baseline_at) values
       ('00000000-0000-4000-8000-000000401e02', 'Next', '2027-02-01T00:00:00Z') $$,
  'a new migration can be added while the last is locked');
select is((select count(*)::int from public.migration_candidate_columns
            where event_id = '00000000-0000-4000-8000-000000401e02'), 1,
          'and it copies the locked one''s columns');
select lives_ok(
  $$ insert into public.migration_candidates (event_id, query)
     values ('00000000-0000-4000-8000-000000401e02', 'Alpha') $$,
  'and lines people up on its own list');

-- An alliance that goes away still clears the cell pointing at it: the foreign-key
-- action is not an edit of the record.
reset role;
select lives_ok(
  $$ delete from public.alliances where alliance_id = '00000000-0000-4000-8000-000000401a01' $$,
  'an alliance wished for on a locked list can still be deleted');
select is((select count(*)::int from public.migration_candidates
            where candidate_id = '00000000-0000-4000-8000-000000401c01'
              and desired_alliance_id is null), 1,
          'and the cell that named it is cleared');
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000401f02');

-- Unlocked, it is open again.
select lives_ok(
  $$ update public.migration_events set locked_at = null
      where event_id = '00000000-0000-4000-8000-000000401e01' $$,
  'an officer unlocks it');
select is((select count(*)::int from public.migration_events
            where event_id = '00000000-0000-4000-8000-000000401e01'
              and locked_at is null and locked_by is null), 1,
          'which clears who locked it');
select lives_ok(
  $$ update public.migration_events set name = 'Renamed'
      where event_id = '00000000-0000-4000-8000-000000401e01' $$,
  'and it can be renamed again');

select * from finish();
rollback;
