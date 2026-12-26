-- 0446: when each server fights the Oni King. Members read it, nobody outside.
begin;
create extension if not exists pgtap with schema extensions;

select plan(9);

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
$$;
create function pg_temp.fight(key text, starts timestamptz, ends timestamptz)
returns void language sql as $$
  insert into public.oni_king_times
    (snapshot_id, observation_id, source_command, parser_version, idempotency_key,
     captured_at, collector_id, collected_from_server_id, server_id, starts_at, ends_at)
  values (gen_random_uuid(), '00000000-0000-4000-8000-00000000a446',
          'get.ghost.king.activity.info', 'test', 'test:446:' || key, '2026-12-26 03:00Z',
          '00000000-0000-4000-8000-000000000c01', 580, 580, starts, ends);
$$;
grant execute on function pg_temp.act_as(uuid) to authenticated;

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-00000004a201', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'ok-member@test.invalid'),
  ('00000000-0000-4000-8000-00000004a202', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'ok-viewer@test.invalid'),
  ('00000000-0000-4000-8000-00000004a203', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'ok-community@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-00000004a201', 'member', 'ok member'),
  ('00000000-0000-4000-8000-00000004a202', 'viewer', 'ok viewer'),
  ('00000000-0000-4000-8000-00000004a203', 'community', 'ok community');

-- As the collector: a grant it lacks would pass unseen as the owner.
set local role service_role;
select lives_ok(
  $$ select pg_temp.fight('a', '2026-12-27 09:00Z', '2026-12-27 09:30Z') $$,
  'the collector files a fight');
select throws_ok(
  $$ select pg_temp.fight('a', '2026-12-27 09:00Z', '2026-12-27 09:30Z') $$,
  '23505', null, 'the same fight twice is refused');
select throws_ok(
  $$ select pg_temp.fight('b', '2026-12-27 09:00Z', '2026-12-27 09:00Z') $$,
  '23514', null, 'a fight ends after it starts');
reset role;

select pg_temp.act_as('00000000-0000-4000-8000-00000004a201');
set local role authenticated;
select is(
  (select starts_at from public.oni_king_times where idempotency_key = 'test:446:a'),
  '2026-12-27 09:00Z'::timestamptz, 'a member reads the hour');
select throws_ok($$ delete from public.oni_king_times $$, '42501', null,
  'a member cannot remove it');
select throws_ok($$ update public.oni_king_times set ends_at = now() where true $$, '42501', null,
  'nor move it');

select pg_temp.act_as('00000000-0000-4000-8000-00000004a202');
select is((select count(*)::int from public.oni_king_times), 0, 'a viewer reads nothing');
select pg_temp.act_as('00000000-0000-4000-8000-00000004a203');
select is((select count(*)::int from public.oni_king_times), 0,
  'nor does an account from outside the alliance');
reset role;

set local role anon;
select throws_ok($$ select 1 from public.oni_king_times $$, '42501', null,
  'and nobody signed out may ask');
reset role;

select * from finish();
rollback;
