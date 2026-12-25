-- 0436: data.enter and members.manage reach the players of the alliance on
-- screen only; game sign-in is limited per caller; heartbeats are pruned daily.
begin;
create extension if not exists pgtap with schema extensions;

select plan(21);

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own) values
  ('00000000-0000-4000-8000-000000436a01', 580, 'own-436-1', 'First', true),
  ('00000000-0000-4000-8000-000000436a02', 580, 'own-436-2', 'Second', true);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value) values ('own_alliance',
  '{"alliance_id": "00000000-0000-4000-8000-000000436a01",
    "alliance_ids": ["00000000-0000-4000-8000-000000436a01", "00000000-0000-4000-8000-000000436a02"]}');
update public.alliances set is_own = true where external_id like 'own-436-%';

insert into public.players (player_id, server_id, game_uid, current_name) values
  ('00000000-0000-4000-8000-000000436b01', 580, 9436000000000001, 'Ours'),
  ('00000000-0000-4000-8000-000000436b02', 580, 9436000000000002, 'Theirs'),
  ('00000000-0000-4000-8000-000000436b03', 580, 9436000000000003, 'Left');
insert into public.collectors (collector_id, name)
values ('00000000-0000-4000-8000-000000436c01', 'probe-436');
-- 3 was on the first alliance's roster a month ago and is not on the newest one.
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id, game_uid, name,
   presence_redacted)
select gen_random_uuid(), 'al.rank', 'test', 'test:436:' || v.i || ':' || v.age,
       date_trunc('hour', now()) - v.age, '00000000-0000-4000-8000-000000436c01', 580,
       ('00000000-0000-4000-8000-000000436a0' || v.a)::uuid, 580,
       ('00000000-0000-4000-8000-000000436b0' || v.i)::uuid, 9436000000000000 + v.i, 'P' || v.i, true
from (values (1, 1, interval '1 day'), (2, 2, interval '1 day'), (3, 1, interval '30 days'))
  as v(i, a, age);

insert into auth.users (id, instance_id, aud, role, email)
select ('00000000-0000-4000-8000-000000436d0' || i)::uuid, '00000000-0000-0000-0000-000000000000',
       'authenticated', 'authenticated', 'scope-436-' || i || '@test.invalid'
  from generate_series(1, 4) i;
-- 1 officer of the first, 2 officer of the second, 3 admin, 4 a member of the second.
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-000000436d01', 'viewer', 'One'),
  ('00000000-0000-4000-8000-000000436d02', 'viewer', 'Two'),
  ('00000000-0000-4000-8000-000000436d03', 'admin', 'Admin'),
  ('00000000-0000-4000-8000-000000436d04', 'viewer', 'Four');
insert into public.alliance_memberships (user_id, alliance_id, role) values
  ('00000000-0000-4000-8000-000000436d01', '00000000-0000-4000-8000-000000436a01', 'officer'),
  ('00000000-0000-4000-8000-000000436d02', '00000000-0000-4000-8000-000000436a02', 'officer'),
  ('00000000-0000-4000-8000-000000436d04', '00000000-0000-4000-8000-000000436a02', 'member')
on conflict (user_id, alliance_id) do update set role = excluded.role;
insert into public.role_permissions (role, capability, allowed, alliance_id)
select 'officer', c, true, a.alliance_id
  from unnest(array['data.enter', 'members.manage']) c
  cross join public.alliances a where a.external_id like 'own-436-%'
on conflict do nothing;
update public.role_permissions set allowed = true
 where role = 'officer' and capability in ('data.enter', 'members.manage');
insert into public.player_claims (user_id, player_id, status, alliance_id) values
  ('00000000-0000-4000-8000-000000436d04', '00000000-0000-4000-8000-000000436b02', 'pending',
   '00000000-0000-4000-8000-000000436a02');

create function pg_temp.act_as(i int) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', '00000000-0000-4000-8000-000000436d0' || i)::text, true);
$$;
create function pg_temp.type_in(i int) returns int language sql as $$
  select public.enter_weekly_scores(public.reset_week_start(now()) - interval '7 days',
    jsonb_build_array(jsonb_build_object(
      'player_id', '00000000-0000-4000-8000-000000436b0' || i, 'duel', 5)));
$$;

select ok(
  not has_function_privilege('anon', 'internal.alliance_has_known(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'internal.alliance_has_known(uuid)', 'execute'),
  'the roster question is the definer functions'' alone');

select pg_temp.act_as(1);
set local role authenticated;
select is(public.active_alliance(), '00000000-0000-4000-8000-000000436a01'::uuid,
  'officer 1 works in the first alliance');
select ok(public.has_permission('data.enter') and public.has_permission('members.manage'),
  'and holds both permissions there');
select is(pg_temp.type_in(1), 1, 'an officer types in a score for their own member');
select is(pg_temp.type_in(3), 1, 'and for one who has left since');
select throws_ok('select pg_temp.type_in(2)', '42501', null,
  'not for a player of the other alliance');
select ok(public.can_enter_account('00000000-0000-4000-8000-000000436b01'),
  'planner state of their own member is open');
select ok(not public.can_enter_account('00000000-0000-4000-8000-000000436b02'),
  'that of the other alliance''s is not');
select throws_ok(
  $$ insert into public.account_state_manual (player_id)
     values ('00000000-0000-4000-8000-000000436b02') $$,
  '42501', null, 'and cannot be written');
select throws_ok(
  $$ select public.approve_player_claim('00000000-0000-4000-8000-000000436d04') $$,
  'P0002', null, 'a claim in the other alliance is not theirs to approve');
select throws_ok(
  $$ select public.reject_player_claim('00000000-0000-4000-8000-000000436d04') $$,
  'P0002', null, 'nor to reject');
reset role;

select is((select status::text from public.player_claims
            where user_id = '00000000-0000-4000-8000-000000436d04'), 'pending',
  'the claim is untouched');

select pg_temp.act_as(2);
set local role authenticated;
select is((public.reject_player_claim('00000000-0000-4000-8000-000000436d04')).status::text,
  'rejected', 'its own officer decides it');
reset role;

select pg_temp.act_as(3);
set local role authenticated;
select is(pg_temp.type_in(2), 1, 'an admin is not held to one alliance');
reset role;

-- The sign-in limit.
select ok(
  not has_function_privilege('anon', 'public.game_login_issue(uuid, text, text)', 'execute')
  and not has_function_privilege('authenticated', 'public.game_login_issue(uuid, text, text)', 'execute'),
  'only the service role issues tickets');
select lives_ok(
  $$ select public.game_login_issue(gen_random_uuid(), 'global', 'loop') from generate_series(1, 10) $$,
  'ten QRs a minute for one caller');
select throws_ok(
  $$ select public.game_login_issue(gen_random_uuid(), 'global', 'loop') $$,
  '54000', null, 'the eleventh is refused');
select lives_ok(
  $$ select public.game_login_issue(gen_random_uuid(), 'global', 'somebody else') $$,
  'and nobody else is held up by it');

-- The heartbeats.
-- The cron.job row is not asserted: the local stub's schedule() writes none (258).
select is((select count(*) from pg_publication_tables where tablename = 'collector_heartbeats'),
  0::bigint, 'the pruner''s deletes are not published');

-- The deploy job asks signed out, and learns one number.
set local role anon;
select lives_ok('select public.applied_migration()', 'anyone may ask which migration is applied');
select throws_ok('select count(*) from supabase_migrations.schema_migrations', null, null,
  'and may not read the list');
reset role;

select * from finish();
rollback;
