-- 0457: one saved hive shape per alliance and name, also when a write spells
-- the alliance out as null. A null alliance and the primary's own uuid are one
-- alliance, so they must not each hold a shape of the same name (0455 is the
-- same for the plans). Unlike the plans, a shape can also be edited directly,
-- so the update is held to it as well as the insert.
begin;
create extension if not exists pgtap with schema extensions;

select plan(15);

-- ---------------------------------------------------------------------------
-- Fixtures: two alliances of ours, Alpha the primary, and an admin, who may
-- view either.

insert into public.alliances (alliance_id, server_id, external_id, current_name, current_code)
values
  ('00000000-0000-4000-8000-0000004570a1', 580, 'ext-457-a', 'Alpha', 'AAA'),
  ('00000000-0000-4000-8000-0000004570a2', 581, 'ext-457-b', 'Bravo', 'BBB');
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_ids": ["00000000-0000-4000-8000-0000004570a1",
                                           "00000000-0000-4000-8000-0000004570a2"]}');
insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-0000004570c1', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'shape-457@test.invalid');
insert into public.app_users (user_id, role) values
  ('00000000-0000-4000-8000-0000004570c1', 'admin');

create function pg_temp.viewing(p_alliance uuid) returns void language sql as $$
  select set_config('request.jwt.claims',
           '{"sub": "00000000-0000-4000-8000-0000004570c1"}', true),
         set_config('request.headers',
           json_build_object('x-alliance-id', p_alliance)::text, true);
$$;

set local role authenticated;
select pg_temp.viewing('00000000-0000-4000-8000-0000004570a1');

-- ---------------------------------------------------------------------------
-- The insert.

insert into public.hive_formation_templates (template_id, name) values
  ('00000000-0000-4000-8000-0000004570d1', 'Left out');
select lives_ok(
  $$ insert into public.hive_formation_templates (template_id, name, alliance_id)
     values ('00000000-0000-4000-8000-0000004570d2', 'Spelled null', null) $$,
  'a planner may insert a shape with the alliance spelled out as null');
select is((select alliance_id from public.hive_formation_templates
            where template_id = '00000000-0000-4000-8000-0000004570d1'),
  '00000000-0000-4000-8000-0000004570a1'::uuid, 'an omitted alliance is the one being viewed');
select is((select alliance_id from public.hive_formation_templates
            where template_id = '00000000-0000-4000-8000-0000004570d2'),
  '00000000-0000-4000-8000-0000004570a1'::uuid, 'and so is an explicit null');

select throws_ok(
  $$ insert into public.hive_formation_templates (name, alliance_id)
     values ('  LEFT out ', null) $$,
  '23505', null, 'a null alliance cannot take a name the alliance already uses');
select throws_ok(
  $$ insert into public.hive_formation_templates (name) values ('spelled NULL') $$,
  '23505', null, 'nor the other way round');

-- ---------------------------------------------------------------------------
-- The update, which a planner also holds on this table.

select lives_ok(
  $$ update public.hive_formation_templates set alliance_id = null, note = 'edited'
      where template_id = '00000000-0000-4000-8000-0000004570d1' $$,
  'an edit may spell the alliance out as null');
select results_eq(
  $$ select alliance_id, note from public.hive_formation_templates
      where template_id = '00000000-0000-4000-8000-0000004570d1' $$,
  $$ values ('00000000-0000-4000-8000-0000004570a1'::uuid, 'edited') $$,
  'and the shape keeps its alliance and takes the rest of the edit');
-- A name nothing above has touched: only a row stored with the uuid holds it.
insert into public.hive_formation_templates (name) values ('Held');
select throws_ok(
  $$ update public.hive_formation_templates set alliance_id = null, name = 'held'
      where template_id = '00000000-0000-4000-8000-0000004570d2' $$,
  '23505', null, 'so a rename with a null alliance cannot take a used name');

-- ---------------------------------------------------------------------------
-- The save button's function finds the shape that was inserted with a null.

select is(
  public.save_hive_formation_template('spelled null', 'saved', '[{"dx": 0, "dy": 0}]'),
  '00000000-0000-4000-8000-0000004570d2'::uuid,
  'saving under that name replaces the shape rather than adding one');
select is((select count(*)::int from public.hive_formation_templates
            where lower(btrim(name)) = 'spelled null'), 1, 'so there is still one of that name');

-- ---------------------------------------------------------------------------
-- The second alliance: a null still means the primary there, and is refused
-- by 0194's guard, not quietly turned into a shape of Bravo's.

select pg_temp.viewing('00000000-0000-4000-8000-0000004570a2');
select throws_ok(
  $$ insert into public.hive_formation_templates (name, alliance_id) values ('Sneaky', null) $$,
  '42501', null, 'viewing Bravo, a null alliance is still refused');
select lives_ok(
  $$ insert into public.hive_formation_templates (template_id, name)
     values ('00000000-0000-4000-8000-0000004570d3', 'Left out') $$,
  'and Bravo may use a name Alpha uses');
select is((select alliance_id from public.hive_formation_templates
            where template_id = '00000000-0000-4000-8000-0000004570d3'),
  '00000000-0000-4000-8000-0000004570a2'::uuid, 'for a shape of its own');
reset role;

-- ---------------------------------------------------------------------------
-- A writer with no session (the service key) gets the primary.

select set_config('request.jwt.claims', '{}', true), set_config('request.headers', '{}', true);
insert into public.hive_formation_templates (template_id, name, alliance_id)
values ('00000000-0000-4000-8000-0000004570d4', 'No session', null);
select is((select alliance_id from public.hive_formation_templates
            where template_id = '00000000-0000-4000-8000-0000004570d4'),
  '00000000-0000-4000-8000-0000004570a1'::uuid, 'with no session a null is the primary');

select is(
  (select count(*)::int from pg_proc
    where oid = to_regprocedure('public.hive_formation_templates_fill_alliance()')
      and not has_function_privilege('authenticated', oid, 'execute')
      and not has_function_privilege('anon', oid, 'execute')),
  1, 'the trigger function exists and is nobody''s to call');

select * from finish();
rollback;
