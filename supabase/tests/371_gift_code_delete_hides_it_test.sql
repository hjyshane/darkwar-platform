-- 0371: Delete takes a code off this alliance's list even while another
-- alliance's claims keep the row, it is not auto-claimed here again, adding it
-- again brings it back, and another alliance's claims are still never touched.
begin;
create extension if not exists pgtap with schema extensions;

select plan(16);

-- --------------------------------------------------------------- fixtures
update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count)
values
  ('00000000-0000-4000-8000-000000371a01', 580, 'ext-hide', 'HideTest', true, 1),
  ('00000000-0000-4000-8000-000000371a02', 580, 'ext-hide2', 'OtherHide', false, 1);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_id": "00000000-0000-4000-8000-000000371a01"}');
select public.resolve_own_alliance();

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-000000371d01', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'hide-member@test.invalid'),
  ('00000000-0000-4000-8000-000000371d02', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'hide-officer@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-000000371d01', 'member', 'hide member'),
  ('00000000-0000-4000-8000-000000371d02', 'officer', 'hide officer');
create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
$$;
create function pg_temp.listed(c text) returns boolean language sql as $$
  select exists (select 1 from public.gift_code_progress() p where p.code = c);
$$;

-- Codes go in before auto-claim is on, so the insert trigger queues nothing.
insert into public.gift_codes (code_id, code, status) values
  ('00000000-0000-4000-8000-000000371e01', 'DEADSHARED', 'expired'),
  ('00000000-0000-4000-8000-000000371e02', 'LIVEOTHER', 'working');
insert into public.gift_code_claims (code_id, alliance_id, game_uid, status) values
  ('00000000-0000-4000-8000-000000371e01', '00000000-0000-4000-8000-000000371a01', 9371000000000001, 'done'),
  ('00000000-0000-4000-8000-000000371e01', '00000000-0000-4000-8000-000000371a02', 9371000000000002, 'done'),
  ('00000000-0000-4000-8000-000000371e02', '00000000-0000-4000-8000-000000371a02', 9371000000000002, 'done');

-- ------------------------------------------------------------------- who may
select ok(
  not has_table_privilege('anon', 'public.gift_code_hidden', 'select')
  and not has_table_privilege('authenticated', 'public.gift_code_hidden', 'insert')
  and not has_table_privilege('authenticated', 'public.gift_code_hidden', 'delete'),
  'anon cannot read what was deleted, and nobody signed in writes it except through Delete');

-- ------------------------------------------------- deleting a shared dead code
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000371d02');
select ok(pg_temp.listed('DEADSHARED'), 'the shared dead code is on the list to begin with');
select is(public.delete_gift_code('00000000-0000-4000-8000-000000371e01'), 1,
  'Delete removes this alliance''s claim');
select ok(not pg_temp.listed('DEADSHARED'),
  'and the code leaves this alliance''s list, though another alliance''s claim keeps the row');
reset role;

select ok(
  exists (select 1 from public.gift_codes where code_id = '00000000-0000-4000-8000-000000371e01')
  and exists (select 1 from public.gift_code_claims
               where code_id = '00000000-0000-4000-8000-000000371e01'
                 and alliance_id = '00000000-0000-4000-8000-000000371a02'),
  'the other alliance''s claim and the code row are untouched');
select is(
  (select count(*)::int from public.gift_code_hidden
    where alliance_id = '00000000-0000-4000-8000-000000371a01'
      and code_id = '00000000-0000-4000-8000-000000371e01'),
  1, 'the deletion is remembered for this alliance');

-- ----------------------------------- a live code only another alliance has used
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000371d02');
select is(public.delete_gift_code('00000000-0000-4000-8000-000000371e02'), 0,
  'deleting a code this alliance never claimed removes nothing of anyone''s');
select ok(not pg_temp.listed('LIVEOTHER'), 'and takes it off this alliance''s list');
select is(public.delete_gift_code('00000000-0000-4000-8000-000000371fff'), 0,
  'an unknown id is still not an error');

select pg_temp.act_as('00000000-0000-4000-8000-000000371d01');
select is((select count(*)::int from public.gift_code_hidden), 0,
  'a member reads none of what was deleted');
reset role;

-- --------------------------------------------- auto-claim skips a deleted code
insert into public.gift_extra_players (alliance_id, game_uid)
values ('00000000-0000-4000-8000-000000371a01', 9371000000000001);
insert into public.gift_player_keys (alliance_id, game_uid, player_uuid)
values ('00000000-0000-4000-8000-000000371a01', 9371000000000001, '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a71');
insert into public.gift_auto_claim (alliance_id, enabled)
values ('00000000-0000-4000-8000-000000371a01', true);
select internal.gift_auto_enqueue();
select is(
  (select count(*)::int from public.gift_code_claims
    where code_id = '00000000-0000-4000-8000-000000371e02' and game_uid = 9371000000000001),
  0, 'auto-claim does not queue a live code this alliance deleted');

-- ---------------------------------------------------- adding it again undoes it
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000371d02');
select is(public.add_gift_code('LIVEOTHER'), '00000000-0000-4000-8000-000000371e02'::uuid,
  'adding the deleted code again hands back the same code');
select ok(pg_temp.listed('LIVEOTHER'), 'and it is back on the list');
select ok(not pg_temp.listed('DEADSHARED'), 'while the other deleted code stays off it');
reset role;

select is(
  (select status from public.gift_code_claims
    where code_id = '00000000-0000-4000-8000-000000371e02' and game_uid = 9371000000000001
      and alliance_id = '00000000-0000-4000-8000-000000371a01'),
  'queued', 'and it is queued for auto-claim like a new code');
select is(
  (select count(*)::int from public.gift_code_hidden
    where code_id = '00000000-0000-4000-8000-000000371e02'),
  0, 'the deletion is forgotten');

select * from finish();
rollback;
