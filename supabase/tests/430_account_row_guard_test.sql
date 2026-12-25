-- 0430: somebody who manages members does not write an admin's account row, and
-- no account row changes hands. What they could do before, they still can.
begin;
create extension if not exists pgtap with schema extensions;

select plan(22);

insert into auth.users (id, instance_id, aud, role, email)
select ('00000000-0000-4000-8000-0000004300' || n)::uuid,
       '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       'guard-' || n || '@test.invalid'
from unnest(array['01', '02', '03', '04', '05', '06']) n;

insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-000000430001', 'admin', 'guard admin'),
  ('00000000-0000-4000-8000-000000430002', 'officer', 'guard officer'),
  ('00000000-0000-4000-8000-000000430003', 'member', 'guard member'),
  ('00000000-0000-4000-8000-000000430004', 'collector_service', 'guard service'),
  ('00000000-0000-4000-8000-000000430005', 'member', 'guard leaver');
-- ...06 has a login and no account row.

insert into public.players (player_id, game_uid, server_id, current_name) values
  ('00000000-0000-4000-8000-0000004300a1', 9430000001, 580, 'guard char one'),
  ('00000000-0000-4000-8000-0000004300a2', 9430000002, 580, 'guard char two');

update public.role_permissions set allowed = true
 where role = 'officer' and capability = 'members.manage';

create function pg_temp.act_as(who text) returns void language sql as $$
  select set_config('request.jwt.claims',
                    json_build_object('sub', '00000000-0000-4000-8000-0000004300' || who)::text, true),
         set_config('request.headers', '{}', true);
$$;

select pg_temp.act_as('02');
set local role authenticated;

select throws_ok($$ delete from public.app_users
                     where user_id = '00000000-0000-4000-8000-000000430005' $$,
  '42501', 'permission denied for table app_users', 'nobody signed in deletes account rows directly');

-- The hosted project hands out privileges the migrations do not, so the trigger
-- has to hold on its own as well.
reset role;
grant select, insert, update, delete on public.app_users to authenticated;
set local role authenticated;

-- The officer really holds the capability and really sees the admin's row, so
-- a refusal below is the guard's and not an empty UPDATE.
select ok(public.has_permission('members.manage'), 'the officer manages members');
select is((select count(*) from public.app_users
            where user_id = '00000000-0000-4000-8000-000000430001'),
  1::bigint, 'and has the admin''s row in view');

select throws_ok($$ update public.app_users set player_id = '00000000-0000-4000-8000-0000004300a1'
                     where user_id = '00000000-0000-4000-8000-000000430001' $$,
  '42501', 'only an admin changes an admin', 'an admin''s character is not theirs to set');
select throws_ok($$ update public.app_users set display_name = 'x'
                     where user_id = '00000000-0000-4000-8000-000000430001' $$,
  '42501', 'only an admin changes an admin', 'nor any other column');
select throws_ok($$ update public.app_users set user_id = '00000000-0000-4000-8000-000000430006'
                     where user_id = '00000000-0000-4000-8000-000000430001' $$,
  '42501', 'an account row keeps its login', 'nor the login it belongs to');
select throws_ok($$ delete from public.app_users
                     where user_id = '00000000-0000-4000-8000-000000430001' $$,
  '42501', 'only an admin changes an admin', 'an admin''s row is not theirs to delete');
select throws_ok($$ delete from public.app_users
                     where user_id = '00000000-0000-4000-8000-000000430004' $$,
  '42501', 'only an admin changes an admin', 'nor a service account''s');
select throws_ok($$ insert into public.app_users (user_id, role, player_id)
                    values ('00000000-0000-4000-8000-000000430001', 'member',
                            '00000000-0000-4000-8000-0000004300a1')
                    on conflict (user_id) do update set player_id = excluded.player_id $$,
  '42501', 'only an admin changes an admin', 'an upsert is not a way round it');
select throws_ok($$ update public.app_users set user_id = '00000000-0000-4000-8000-000000430006'
                     where user_id = '00000000-0000-4000-8000-000000430003' $$,
  '42501', 'an account row keeps its login', 'a member''s row keeps its login too');
select throws_ok($$ update public.app_users set user_id = '00000000-0000-4000-8000-000000430006'
                     where user_id = '00000000-0000-4000-8000-000000430002' $$,
  '42501', 'an account row keeps its login', 'and so does the officer''s own');

-- What managing members is for.
select lives_ok($$ update public.app_users
                      set player_id = '00000000-0000-4000-8000-0000004300a2', game_rank = 'R3',
                          display_name = 'renamed'
                    where user_id = '00000000-0000-4000-8000-000000430003' $$,
  'an officer still links, ranks and renames a member');
select lives_ok($$ select public.remove_member('00000000-0000-4000-8000-000000430005') $$,
  'and still removes one');
select throws_ok($$ select public.remove_member('00000000-0000-4000-8000-000000430004') $$,
  '42501', 'only an admin changes an admin', 'but not a service account');
select lives_ok($$ select public.claim_player('00000000-0000-4000-8000-0000004300a1') $$,
  'and claims their own character');

reset role;
select results_eq(
  $$ select role::text, display_name, player_id from public.app_users
      where user_id = '00000000-0000-4000-8000-000000430001' $$,
  $$ values ('admin', 'guard admin', null::uuid) $$, 'the admin''s row is as it was');
select is((select player_id from public.app_users
            where user_id = '00000000-0000-4000-8000-000000430003'),
  '00000000-0000-4000-8000-0000004300a2'::uuid, 'the member''s link was written');
select is((select count(*) from public.app_users
            where user_id = '00000000-0000-4000-8000-000000430005'),
  0::bigint, 'the removed member is gone');

-- An admin is not judged.
select pg_temp.act_as('01');
set local role authenticated;
select lives_ok($$ update public.app_users set player_id = null, display_name = 'by admin'
                    where user_id = '00000000-0000-4000-8000-000000430004' $$,
  'an admin writes any row');
reset role;
select is((select display_name from public.app_users
            where user_id = '00000000-0000-4000-8000-000000430004'),
  'by admin', 'and it is written');

-- Leaving is still your own to do.
select pg_temp.act_as('03');
set local role authenticated;
select lives_ok($$ select public.leave_alliance() $$, 'a member still leaves');
reset role;
select is((select count(*) from public.app_users
            where user_id = '00000000-0000-4000-8000-000000430003'),
  0::bigint, 'and their row is gone');

select * from finish();
rollback;
