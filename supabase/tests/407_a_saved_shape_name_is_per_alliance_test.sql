-- 0407: saving a hive shape looks its name up in the alliance being viewed.
-- Before it, a name another alliance had used found THEIR shape, and 0194's
-- guard refused the save with 42501.
--
-- Each "it works now" is paired with "and the other alliance's shape is just
-- as it was", because the guard alone would make the first one fail loudly
-- and a lookup that crossed over quietly would pass it.
begin;
create extension if not exists pgtap with schema extensions;

select plan(10);

-- Fixtures ------------------------------------------------------------------

insert into public.alliances (alliance_id, server_id, external_id, current_name, current_code)
values
  ('00000000-0000-4000-8000-000000407a01', 580, 'ext-407-a', 'Alpha', 'AAA'),
  ('00000000-0000-4000-8000-000000407a02', 581, 'ext-407-b', 'Bravo', 'BBB');

delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_ids": ["00000000-0000-4000-8000-000000407a01",
                                           "00000000-0000-4000-8000-000000407a02"]}');

insert into auth.users (id, instance_id, aud, role, email)
values
  ('00000000-0000-4000-8000-000000407b01', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'shape-admin@test.invalid'),
  ('00000000-0000-4000-8000-000000407b02', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'shape-member@test.invalid');
insert into public.app_users (user_id, role) values
  ('00000000-0000-4000-8000-000000407b01', 'admin'),
  ('00000000-0000-4000-8000-000000407b02', 'member');

-- Alpha's shape, one tile at the anchor. Written as the owner.
insert into public.hive_formation_templates (template_id, name, alliance_id)
values ('00000000-0000-4000-8000-000000407c01', 'Bear rally',
        '00000000-0000-4000-8000-000000407a01');
insert into public.hive_formation_template_slots (template_id, dx, dy)
values ('00000000-0000-4000-8000-000000407c01', 0, 0);

create function pg_temp.as_user(p_uid uuid, p_alliance uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid)::text, true),
         set_config('request.headers',
           case when p_alliance is null then '{}'
                else json_build_object('x-alliance-id', p_alliance)::text end, true);
$$;

create function pg_temp.alpha_slots() returns text language sql as $$
  select string_agg(dx || ',' || dy, ' ' order by dx, dy)
    from public.hive_formation_template_slots
   where template_id = '00000000-0000-4000-8000-000000407c01';
$$;

-- 1. THE BUG: an officer viewing Bravo saves a shape under a name Alpha uses.
set local role authenticated;
select pg_temp.as_user('00000000-0000-4000-8000-000000407b01',
                       '00000000-0000-4000-8000-000000407a02');
select lives_ok(
  $$ select public.save_hive_formation_template(' bear RALLY ', 'east gate',
       '[{"dx": 3, "dy": 3}, {"dx": 6, "dy": 3}]') $$,
  'a name another alliance already uses can be saved while viewing Bravo');

reset role;

-- 2-3. It made Bravo a shape of its own, two tiles.
select is(
  (select count(*)::int from public.hive_formation_templates
    where alliance_id = '00000000-0000-4000-8000-000000407a02'
      and lower(btrim(name)) = 'bear rally'),
  1,
  'Bravo now has its own shape by that name');
select is(
  (select count(*)::int from public.hive_formation_template_slots s
     join public.hive_formation_templates t using (template_id)
    where t.alliance_id = '00000000-0000-4000-8000-000000407a02'
      and lower(btrim(t.name)) = 'bear rally'),
  2,
  'holding the two tiles drawn');

-- 4-5. NEGATIVE: Alpha's shape is untouched, tiles and note.
select is(pg_temp.alpha_slots(), '0,0',
  'Alpha''s shape keeps its one tile at the anchor');
select is(
  (select note from public.hive_formation_templates
    where template_id = '00000000-0000-4000-8000-000000407c01'),
  '',
  'and its note');

-- 6-7. Saving the same name again while viewing Bravo replaces Bravo's shape:
-- still one row, now one tile. The upsert by name still works at home.
set local role authenticated;
select pg_temp.as_user('00000000-0000-4000-8000-000000407b01',
                       '00000000-0000-4000-8000-000000407a02');
select public.save_hive_formation_template('Bear rally', null, '[{"dx": 9, "dy": 9}]');
reset role;
select is(
  (select count(*)::int from public.hive_formation_templates
    where alliance_id = '00000000-0000-4000-8000-000000407a02'
      and lower(btrim(name)) = 'bear rally'),
  1,
  'saving it again in Bravo replaces Bravo''s shape rather than adding one');
select is(
  (select string_agg(s.dx || ',' || s.dy, ' ')
     from public.hive_formation_template_slots s
     join public.hive_formation_templates t using (template_id)
    where t.alliance_id = '00000000-0000-4000-8000-000000407a02'),
  '9,9',
  'with the new drawing');

-- 8-9. And viewing Alpha, the same name finds Alpha's shape.
set local role authenticated;
select pg_temp.as_user('00000000-0000-4000-8000-000000407b01',
                       '00000000-0000-4000-8000-000000407a01');
select is(
  public.save_hive_formation_template('BEAR RALLY', null, '[{"dx": -3, "dy": 0}]'),
  '00000000-0000-4000-8000-000000407c01'::uuid,
  'viewing Alpha, the name is Alpha''s shape');
reset role;
select is(pg_temp.alpha_slots(), '-3,0', 'and Alpha''s shape is the one redrawn');

-- 10. NEGATIVE: the permission check is unchanged — a plain member still may
-- not save a shape at all.
set local role authenticated;
select pg_temp.as_user('00000000-0000-4000-8000-000000407b02', null);
select throws_ok(
  $$ select public.save_hive_formation_template('Member shape', null,
       '[{"dx": 0, "dy": 0}]') $$,
  '42501', null,
  'a member without hive.plan still cannot save a shape');
reset role;

select * from finish();
rollback;
