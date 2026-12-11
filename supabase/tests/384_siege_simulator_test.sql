-- 0384: the siege simulator's inputs, one row per alliance.
--
-- A member reads the alliance's row and cannot write it; an officer
-- (data.enter) writes it; another alliance's row is never seen; anon and a
-- signed-in user without a role read nothing.
begin;
create extension if not exists pgtap with schema extensions;

select plan(11);

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count) values
  ('00000000-0000-4000-8000-0000000f8901', 580, 'ext-sim-own', 'SimOwn', true, 2),
  ('00000000-0000-4000-8000-0000000f8902', 581, 'ext-sim-other', 'SimOther', false, 2);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_id": "00000000-0000-4000-8000-0000000f8901"}');
select public.resolve_own_alliance();

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000f8301', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'sim-member@test.invalid'),
  ('00000000-0000-4000-8000-0000000f8302', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'sim-officer@test.invalid'),
  ('00000000-0000-4000-8000-0000000f8303', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'sim-nobody@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-0000000f8301', 'member', 'sim member'),
  ('00000000-0000-4000-8000-0000000f8302', 'officer', 'sim officer');

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
$$;

-- The other alliance's row, written past RLS as the service would.
insert into public.siege_sim_data (alliance_id, members, source) values
  ('00000000-0000-4000-8000-0000000f8902', '[{"id": "x"}]', 'other');

-- ------------------------------------------------------------- reading

set local role anon;
select throws_ok($$select count(*) from public.siege_sim_data$$, '42501', null,
  'anon cannot read the simulator''s inputs');
reset role;

select pg_temp.act_as('00000000-0000-4000-8000-0000000f8303');
set local role authenticated;
select is((select count(*) from public.siege_sim_data), 0::bigint,
  'a signed-in user with no role reads nothing');
reset role;

-- ------------------------------------------------------------- writing

select pg_temp.act_as('00000000-0000-4000-8000-0000000f8302');
set local role authenticated;
select lives_ok(
  $$insert into public.siege_sim_data (alliance_id, members, source)
    values ('00000000-0000-4000-8000-0000000f8901',
            '[{"id": "m1", "name": "Alpha", "gFull": 2.0, "squads": []}]', 'test import')$$,
  'an officer (data.enter) saves the alliance''s members');
select lives_ok(
  $$update public.siege_sim_data set plan = '{"m1s1": {"A": "m2", "B": null}}'
     where alliance_id = '00000000-0000-4000-8000-0000000f8901'$$,
  'and its plan');
select throws_ok(
  $$insert into public.siege_sim_data (alliance_id) values ('00000000-0000-4000-8000-0000000f8902')$$,
  '42501', null, 'but never another alliance''s row');
select throws_ok(
  $$update public.siege_sim_data set plan = '[]'
     where alliance_id = '00000000-0000-4000-8000-0000000f8901'$$,
  '23514', null, 'and a plan must be an object');
reset role;

select pg_temp.act_as('00000000-0000-4000-8000-0000000f8301');
set local role authenticated;
select is((select count(*) from public.siege_sim_data), 1::bigint,
  'a member reads one row: the alliance on screen''s, not the other''s');
select is((select source from public.siege_sim_data), 'test import',
  'the one the officer saved');
select is((select plan -> 'm1s1' ->> 'A' from public.siege_sim_data), 'm2',
  'with its plan');
update public.siege_sim_data set source = 'member edit';
select is((select source from public.siege_sim_data), 'test import',
  'a member''s update changes nothing (no data.enter)');
select throws_ok(
  $$insert into public.siege_sim_data (alliance_id) values ('00000000-0000-4000-8000-0000000f8901')$$,
  '42501', null, 'nor can a member write a row');

select * from finish();
rollback;
