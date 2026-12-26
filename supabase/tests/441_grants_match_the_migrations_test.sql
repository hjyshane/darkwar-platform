-- 0441: authenticated holds what a migration gave it, and the join codes
-- screen works from a grant of its own rather than from a default.
--
-- The stack this runs on never had the hosted project's extra grants, so here
-- only the join codes grant fails without the migration (7 and 11, and the
-- refused insert then aborts the file). The rest is kept for what comes next:
-- a migration that grants one of these by mistake fails here. With production's
-- grants loaded first, 12 of 20 fail without 0441 and none with it (checked by
-- hand, 2026-12-25).
begin;
create extension if not exists pgtap with schema extensions;

select plan(20);

-- 1-3. The classes, over every relation in public.
select is_empty(
  $$ select c.relname, a.privilege_type
       from pg_class c, lateral aclexplode(c.relacl) a
      where c.relnamespace = 'public'::regnamespace
        and c.relkind in ('r', 'p', 'v', 'm')
        and a.grantee in ('anon'::regrole, 'authenticated'::regrole)
        and a.privilege_type in ('TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN') $$,
  'no client role can truncate, reference, trigger or maintain anything');
select is_empty(
  $$ select c.relname
       from pg_class c, lateral aclexplode(c.relacl) a
      where c.relnamespace = 'public'::regnamespace and c.relkind = 'S'
        and a.grantee in ('anon'::regrole, 'authenticated'::regrole) $$,
  'and holds nothing on any sequence');
select is_empty(
  $$ select d.defaclobjtype, a.grantee::regrole
       from pg_default_acl d, lateral aclexplode(d.defaclacl) a
      where d.defaclnamespace = 'public'::regnamespace
        and d.defaclrole = (select relowner from pg_class where oid = 'public.players'::regclass)
        and a.grantee in ('anon'::regrole, 'authenticated'::regrole) $$,
  'and what a migration creates next starts with no client grant');

-- 4-6. One of each kind the lists name: a snapshot, a view, a throttle.
select ok(not has_table_privilege('authenticated', 'public.player_snapshots', 'insert, update, delete'),
  'a signed-in user cannot write a snapshot table');
select ok(not has_table_privilege('authenticated', 'public.alliance_roster_latest', 'insert, update, delete'),
  'nor through a view');
select ok(not has_table_privilege('authenticated', 'public.join_code_attempts',
                                  'select, insert, update, delete'),
  'nor see or reset the wrong-code counter');

-- 7-10. The join codes grant, column by column.
select ok(has_table_privilege('authenticated', 'public.join_codes', 'select'),
  'the join codes screen may read (RLS decides who)');
select ok(not has_table_privilege('authenticated', 'public.join_codes', 'delete'),
  'a code is revoked, never deleted');
select ok(not has_column_privilege('authenticated', 'public.join_codes', 'used_count', 'insert, update'),
  'nobody writes the use count by hand');
select ok(not has_column_privilege('authenticated', 'public.join_codes', 'grants_role', 'update'),
  'nor changes what an issued code grants');

-- Fixtures ------------------------------------------------------------------

insert into public.alliances (alliance_id, server_id, external_id, current_name, current_code)
values ('00000000-0000-4000-8000-000000441001', 580, 'ext-gm-a', 'Grants', 'GMA');
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_ids": ["00000000-0000-4000-8000-000000441001"]}');

insert into auth.users (id, instance_id, aud, role, email)
values
  ('00000000-0000-4000-8000-000000441011', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'gm-admin@test.invalid'),
  ('00000000-0000-4000-8000-000000441012', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'gm-officer@test.invalid');
insert into public.app_users (user_id, role) values
  ('00000000-0000-4000-8000-000000441011', 'admin'),
  ('00000000-0000-4000-8000-000000441012', 'officer');

create function pg_temp.as_user(p_uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid)::text, true),
         set_config('request.headers', '{}', true);
$$;

set local role authenticated;

-- 11-15. The admin, with the statements JoinCodesSetting.tsx sends.
select pg_temp.as_user('00000000-0000-4000-8000-000000441011');
select lives_ok(
  $$ insert into public.join_codes (code, grants_role, max_uses, expires_at, note)
     values ('GM-CODE-01', 'member', 3, now() + interval '30 days', 'gm') $$,
  'an admin issues a code');
select is(
  (select count(*)::int from public.join_codes where code = 'GM-CODE-01'), 1,
  'and sees it listed');
select lives_ok(
  $$ update public.join_codes set revoked_at = now() where code = 'GM-CODE-01' $$,
  'and revokes it');
select isnt(
  (select revoked_at from public.join_codes where code = 'GM-CODE-01'), null,
  'which sticks');
select throws_ok(
  $$ update public.join_codes set used_count = 0 where code = 'GM-CODE-01' $$,
  '42501', null, 'but cannot reset its use count');

-- 16-18. Everyone else is still refused by the policy, grant or no grant.
select pg_temp.as_user('00000000-0000-4000-8000-000000441012');
select is(
  (select count(*)::int from public.join_codes where code = 'GM-CODE-01'), 0,
  'an officer reads no codes');
select throws_ok(
  $$ insert into public.join_codes (code, grants_role) values ('GM-CODE-02', 'officer') $$,
  '42501', null, 'and issues none');
select throws_ok(
  $$ truncate public.players $$,
  '42501', null, 'and truncates nothing');

-- 19. A signed-out visitor gets no table at all.
set local role anon;
select throws_ok(
  $$ select code from public.join_codes $$,
  '42501', null, 'a signed-out visitor cannot read join codes');
reset role;

-- 20. Functions meant for signed-in users, or for no caller.
select is_empty(
  $$ select f from unnest(array[
       'public.approve_player_claim(uuid)', 'public.build_rank_period(timestamptz)',
       'public.leave_alliance()', 'public.linked_player_id()',
       'public.redeem_join_code(text)', 'public.reject_player_claim(uuid)',
       'public.remove_member(uuid)', 'public.costs_are_valid(jsonb)']) f
      where has_function_privilege('anon', f, 'execute') $$,
  'and calls none of the signed-in functions');

select * from finish();
rollback;
