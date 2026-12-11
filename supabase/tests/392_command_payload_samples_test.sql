-- 0392: payload samples are admin-only to read, dedupe on the raw payload's key,
-- and go after 30 days.
begin;
create extension if not exists pgtap with schema extensions;

select plan(11);

insert into auth.users
  (instance_id, id, aud, role, email, encrypted_password,
   email_confirmed_at, created_at, updated_at,
   raw_app_meta_data, raw_user_meta_data,
   is_super_admin, confirmation_token, recovery_token)
select
  '00000000-0000-0000-0000-000000000000', u.id, 'authenticated',
  'authenticated', u.email, '', now(), now(), now(), '{}', '{}',
  false, '', ''
from (values
  ('00000000-0000-4000-8000-0000000392a1'::uuid, 'viewer392@test.local'),
  ('00000000-0000-4000-8000-0000000392a2'::uuid, 'member392@test.local'),
  ('00000000-0000-4000-8000-0000000392a3'::uuid, 'officer392@test.local'),
  ('00000000-0000-4000-8000-0000000392a4'::uuid, 'admin392@test.local')
) as u(id, email);

insert into public.app_users (user_id, role) values
  ('00000000-0000-4000-8000-0000000392a1', 'viewer'),
  ('00000000-0000-4000-8000-0000000392a2', 'member'),
  ('00000000-0000-4000-8000-0000000392a3', 'officer'),
  ('00000000-0000-4000-8000-0000000392a4', 'admin');

-- Fresh, old, and older than the window. Each is a different payload.
insert into public.command_payload_samples
  (observation_id, direction, source_command, bucket, captured_at,
   collected_from_server_id, payload, idempotency_key)
values
  ('00000000-0000-4000-8000-0000000392b1', 'inbound', 'domain.al.his', '',
   now() - interval '1 day', 580, '{"warHis": []}', 'sample:inbound:domain.al.his:k392a'),
  ('00000000-0000-4000-8000-0000000392b2', 'outbound', 'domain.al.war.member.score.his', '',
   now() - interval '29 days', 580, '{"flag": 1765166400000, "_sig": "<masked:str>"}',
   'sample:outbound:domain.al.war.member.score.his:k392b'),
  ('00000000-0000-4000-8000-0000000392b3', 'inbound', 'rank.get', '18',
   now() - interval '31 days', 580, '{"type": 18}', 'sample:inbound:rank.get:k392c');

-- A second delivery of the same sample, as sync sends it: ignore-duplicates.
insert into public.command_payload_samples
  (observation_id, direction, source_command, captured_at, payload, idempotency_key)
values ('00000000-0000-4000-8000-0000000392b1', 'inbound', 'domain.al.his',
        now() - interval '1 day', '{"warHis": []}', 'sample:inbound:domain.al.his:k392a')
on conflict (idempotency_key) do nothing;

select is((select count(*)::int from public.command_payload_samples
            where idempotency_key like 'sample:%:k392_'),
  3, 'a repeat delivery is one row, not two');

select throws_ok(
  $$ insert into public.command_payload_samples
       (observation_id, direction, source_command, captured_at, payload, idempotency_key)
     values ('00000000-0000-4000-8000-0000000392b9', 'sideways', 'x', now(), '{}', 'k392z') $$,
  '23514', null, 'direction is inbound or outbound');

-- ---------------------------------------------------------------------------
-- Who reads it: admins, and nobody else.

set local role anon;
select throws_ok($$ select * from public.command_payload_samples $$, '42501',
  null, 'anon is refused');

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-8000-0000000392a1","role":"authenticated"}', true);
select is_empty($$ select * from public.command_payload_samples $$, 'viewer reads nothing');

select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-8000-0000000392a2","role":"authenticated"}', true);
select is_empty($$ select * from public.command_payload_samples $$, 'member reads nothing');

select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-8000-0000000392a3","role":"authenticated"}', true);
select is_empty($$ select * from public.command_payload_samples $$, 'officer reads nothing');

select throws_ok(
  $$ insert into public.command_payload_samples
       (observation_id, direction, source_command, captured_at, payload, idempotency_key)
     values ('00000000-0000-4000-8000-0000000392b8', 'inbound', 'x', now(), '{}', 'k392y') $$,
  '42501', null, 'officer cannot write one');

select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-8000-0000000392a4","role":"authenticated"}', true);
select is((select count(*)::int from public.command_payload_samples
            where idempotency_key like 'sample:%:k392_'),
  3, 'admin reads the samples');

reset role;

-- ---------------------------------------------------------------------------
-- The cleanup: 30 days on captured_at. The cron.job row is not asserted: the
-- local stub has no cron.job table (258).

select is(internal.purge_command_payload_samples(), 1,
  'the cleanup removes exactly the sample captured more than 30 days ago');
select is(
  (select array_agg(source_command order by source_command)
     from public.command_payload_samples where idempotency_key like 'sample:%:k392_'),
  array['domain.al.his', 'domain.al.war.member.score.his'],
  'the 1-day and 29-day samples stay');

select is(has_function_privilege('authenticated',
  'internal.purge_command_payload_samples()', 'execute'),
  false, 'the cleanup is not callable from the site');

select * from finish();
rollback;
