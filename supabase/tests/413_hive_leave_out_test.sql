-- 0413: hive_leave_out. That a planner (hive.plan) can keep the list and a
-- member cannot read or write it, and that one alliance's list is invisible
-- and untouchable from another's.
begin;
create extension if not exists pgtap with schema extensions;

select plan(14);

-- Fixtures ------------------------------------------------------------------

insert into public.alliances (alliance_id, server_id, external_id, current_name, current_code)
values
  ('00000000-0000-4000-8000-000000413a01', 580, 'ext-413-a', 'LeaveAlpha', 'LOA'),
  ('00000000-0000-4000-8000-000000413a02', 581, 'ext-413-b', 'LeaveBravo', 'LOB');

delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_ids": ["00000000-0000-4000-8000-000000413a01",
                                           "00000000-0000-4000-8000-000000413a02"]}');

insert into public.players (player_id, server_id, game_uid, current_name, power) values
  ('00000000-0000-4000-8000-000000413b01', 580, 9413000000000001, 'Alt account', 100),
  ('00000000-0000-4000-8000-000000413b02', 580, 9413000000000002, 'Away a month', 200),
  ('00000000-0000-4000-8000-000000413b03', 581, 9413000000000003, 'Bravo farm', 300);

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-000000413c01', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'leave-officer@test.invalid'),
  ('00000000-0000-4000-8000-000000413c02', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'leave-member@test.invalid');
insert into public.app_users (user_id, role) values
  ('00000000-0000-4000-8000-000000413c01', 'officer'),
  ('00000000-0000-4000-8000-000000413c02', 'member');

-- Bravo's list, written as the owner.
insert into public.hive_leave_out (alliance_id, player_id)
values ('00000000-0000-4000-8000-000000413a02', '00000000-0000-4000-8000-000000413b03');

create function pg_temp.as_user(p_uid uuid, p_alliance uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid)::text, true),
         set_config('request.headers', json_build_object('x-alliance-id', p_alliance)::text, true);
$$;

-- Shape ---------------------------------------------------------------------

select has_table('public', 'hive_leave_out', 'hive_leave_out exists');
select col_is_pk('public', 'hive_leave_out', array['alliance_id', 'player_id'],
  'one row per player per alliance');

-- 3-6. An officer viewing Alpha keeps Alpha's list.
set local role authenticated;
select pg_temp.as_user('00000000-0000-4000-8000-000000413c01',
                       '00000000-0000-4000-8000-000000413a01');

select lives_ok(
  $$ insert into public.hive_leave_out (player_id)
     values ('00000000-0000-4000-8000-000000413b01'),
            ('00000000-0000-4000-8000-000000413b02') $$,
  'a planner adds two players to the list of the alliance on screen');
select is(
  (select array_agg(player_id order by player_id) from public.hive_leave_out),
  array['00000000-0000-4000-8000-000000413b01'::uuid,
        '00000000-0000-4000-8000-000000413b02'::uuid],
  'and reads back exactly those two: Bravo''s row is not visible from Alpha');
select throws_ok(
  $$ insert into public.hive_leave_out (player_id)
     values ('00000000-0000-4000-8000-000000413b01') $$,
  '23505', null,
  'the same player cannot be listed twice');
select lives_ok(
  $$ delete from public.hive_leave_out
      where player_id = '00000000-0000-4000-8000-000000413b02' $$,
  'a planner takes a player off the list');

-- 7-8. Nothing reaches across to Bravo from Alpha.
select throws_ok(
  $$ insert into public.hive_leave_out (alliance_id, player_id)
     values ('00000000-0000-4000-8000-000000413a02',
             '00000000-0000-4000-8000-000000413b01') $$,
  '42501', null,
  'a planner viewing Alpha cannot write into Bravo''s list');
delete from public.hive_leave_out
 where player_id = '00000000-0000-4000-8000-000000413b03';

reset role;
select is(
  (select count(*)::int from public.hive_leave_out
    where alliance_id = '00000000-0000-4000-8000-000000413a02'),
  1,
  'and a delete aimed at Bravo''s row from Alpha removed nothing');
select is(
  (select array_agg(player_id order by player_id) from public.hive_leave_out
    where alliance_id = '00000000-0000-4000-8000-000000413a01'),
  array['00000000-0000-4000-8000-000000413b01'::uuid],
  'Alpha''s list holds the one player left on it');

-- 10-12. A member reads nothing and writes nothing.
set local role authenticated;
select pg_temp.as_user('00000000-0000-4000-8000-000000413c02',
                       '00000000-0000-4000-8000-000000413a01');
select is(
  (select count(*)::int from public.hive_leave_out),
  0,
  'a member sees none of the list');
select throws_ok(
  $$ insert into public.hive_leave_out (player_id)
     values ('00000000-0000-4000-8000-000000413b02') $$,
  '42501', null,
  'a member cannot add to it');
delete from public.hive_leave_out;
reset role;
select is(
  (select count(*)::int from public.hive_leave_out
    where alliance_id = '00000000-0000-4000-8000-000000413a01'),
  1,
  'and a member''s delete removed nothing');

-- 13. No update grant: a row is there or it is not.
select ok(
  not has_table_privilege('authenticated', 'public.hive_leave_out', 'UPDATE'),
  'authenticated holds no update on the list');

-- 14. anon holds nothing.
select ok(
  not has_table_privilege('anon', 'public.hive_leave_out', 'SELECT'),
  'anon cannot read the list');

select * from finish();
rollback;
