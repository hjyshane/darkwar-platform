-- 0465: personal siege and merchant plans. A community account keeps its own;
-- a viewer, an account with no role and a signed-out reader have nothing;
-- nobody reads, changes or deletes another person's; the tag and the owner are
-- the database's to write; a merged account takes its plans along.
begin;
create extension if not exists pgtap with schema extensions;

select plan(32);

insert into auth.users (id, instance_id, aud, role, email)
select v.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v.email
from (values
    ('00000000-0000-4000-8000-000000465a01'::uuid, 'p465-community@test.invalid'),
    ('00000000-0000-4000-8000-000000465a02', 'p465-member@test.invalid'),
    ('00000000-0000-4000-8000-000000465a03', 'p465-viewer@test.invalid'),
    ('00000000-0000-4000-8000-000000465a04', 'p465-norole@test.invalid'),
    ('00000000-0000-4000-8000-000000465a05', 'p465-elsewhere@test.invalid'),
    ('00000000-0000-4000-8000-000000465a06', 'p465-admin@test.invalid')
  ) as v(id, email);

insert into public.players (player_id, server_id, game_uid, current_name) values
  ('00000000-0000-4000-8000-000000465b02', 580, 9465000000000002, 'Emm');
-- Not one of ours (is_own false): a membership in it leaves the account's
-- request role at app_users.role, which is viewer.
insert into public.alliances (alliance_id, server_id, external_id, current_name) values
  ('00000000-0000-4000-8000-000000465c01', 580, 'plans465', 'Plans 465');

insert into public.app_users (user_id, role, display_name, player_id) values
  ('00000000-0000-4000-8000-000000465a01', 'community', 'Cee', null),
  ('00000000-0000-4000-8000-000000465a02', 'member', 'Emm', '00000000-0000-4000-8000-000000465b02'),
  ('00000000-0000-4000-8000-000000465a03', 'viewer', 'Vee', null),
  ('00000000-0000-4000-8000-000000465a05', 'viewer', 'Elle', null),
  ('00000000-0000-4000-8000-000000465a06', 'admin', 'Ann', null);
insert into public.alliance_memberships (user_id, alliance_id, role) values
  ('00000000-0000-4000-8000-000000465a05', '00000000-0000-4000-8000-000000465c01', 'member');

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user)::text, true);
$$;

set local role authenticated;

-- 1-4. A community account saves its own, untagged, and reads it back.
select pg_temp.act_as('00000000-0000-4000-8000-000000465a01');
select lives_ok(
  $$ insert into public.personal_plans (kind, name, body)
     values ('siege', 'My garrison', '{"difficulty": 5}') $$,
  'a community account saves a plan');
select is((select user_id from public.personal_plans where name = 'My garrison'),
  '00000000-0000-4000-8000-000000465a01'::uuid, 'it is stamped with its author');
select is((select account_name || '/' || coalesce(player_id::text, 'none')
             from public.personal_plans where name = 'My garrison'),
  '/none', 'and untagged with no linked character');
select is((select body ->> 'difficulty' from public.personal_plans where name = 'My garrison'),
  '5', 'and reads back');

-- 5-6. Renamed and rewritten by its author.
select lives_ok(
  $$ update public.personal_plans set name = 'Garrison 2', body = '{"difficulty": 6}'
      where name = 'My garrison' $$, 'the author writes over it');
select is((select body ->> 'difficulty' from public.personal_plans where name = 'Garrison 2'),
  '6', 'and the change is kept');

-- 7-13. What a request may not write.
select throws_ok(
  $$ insert into public.personal_plans (kind, name, body, user_id)
     values ('siege', 'planted', '{}', '00000000-0000-4000-8000-000000465a02') $$,
  '42501', null, 'nobody writes a plan as somebody else');
select throws_ok(
  $$ insert into public.personal_plans (kind, name, body, account_name)
     values ('siege', 'tagged', '{}', 'Emm') $$,
  '42501', null, 'nor types whose character made it');
select throws_ok(
  $$ update public.personal_plans set user_id = '00000000-0000-4000-8000-000000465a02' where true $$,
  '42501', null, 'nor hands one to another account');
select throws_ok(
  $$ insert into public.personal_plans (kind, name, body) values ('hive', 'x', '{}') $$,
  '23514', null, 'the kind is siege or merchant');
select throws_ok(
  $$ insert into public.personal_plans (kind, name, body) values ('siege', '   ', '{}') $$,
  '23514', null, 'a plan needs a name');
select throws_ok(
  $$ insert into public.personal_plans (kind, name, body) values ('siege', 'list', '[]') $$,
  '23514', null, 'the body is an object');
select throws_ok(
  $$ insert into public.personal_plans (kind, name, body)
     values ('siege', 'huge', jsonb_build_object('x', repeat('a', 65536))) $$,
  '23514', null, 'of bounded size');

-- 14-15. A member's plan carries the character linked to the account.
select pg_temp.act_as('00000000-0000-4000-8000-000000465a02');
select lives_ok(
  $$ insert into public.personal_plans (kind, name, body) values ('merchant', 'Friday', '{}') $$,
  'a member saves one too');
select is((select account_name || '/' || player_id from public.personal_plans where name = 'Friday'),
  'Emm/00000000-0000-4000-8000-000000465b02', 'tagged with their character');

-- 16-19. Another person's plan is not there to read, change or delete.
select is((select count(*)::int from public.personal_plans where name = 'Garrison 2'), 0,
  'a member does not read another''s plan');
update public.personal_plans set name = 'taken' where name in ('Garrison 2', 'My garrison');
delete from public.personal_plans where name = 'Garrison 2';
select pg_temp.act_as('00000000-0000-4000-8000-000000465a06');
select is((select count(*)::int from public.personal_plans), 0, 'nor does an admin');
select pg_temp.act_as('00000000-0000-4000-8000-000000465a01');
select is((select string_agg(name, ',') from public.personal_plans), 'Garrison 2',
  'and it is neither renamed nor deleted, and the only one its author sees');

-- 19-22. Not let in: nothing.
select pg_temp.act_as('00000000-0000-4000-8000-000000465a03');
select throws_ok(
  $$ insert into public.personal_plans (kind, name, body) values ('siege', 'v', '{}') $$,
  '42501', null, 'a viewer saves nothing');
reset role;
insert into public.personal_plans (user_id, kind, name, body)
  values ('00000000-0000-4000-8000-000000465a03', 'siege', 'from before', '{}');
set local role authenticated;
select is((select count(*)::int from public.personal_plans), 0,
  'and reads nothing, not even a plan from when they were let in');
select pg_temp.act_as('00000000-0000-4000-8000-000000465a04');
select throws_ok(
  $$ insert into public.personal_plans (kind, name, body) values ('siege', 'n', '{}') $$,
  '42501', null, 'an account with no role saves nothing');
select is((select count(*)::int from public.personal_plans), 0, 'and reads nothing');

-- 23. A member whose role reads viewer in the alliance on screen keeps theirs.
select pg_temp.act_as('00000000-0000-4000-8000-000000465a05');
select lives_ok(
  $$ insert into public.personal_plans (kind, name, body) values ('siege', 'elsewhere', '{}') $$,
  'any membership is enough');

-- 24-25. The author deletes.
select pg_temp.act_as('00000000-0000-4000-8000-000000465a02');
select lives_ok($$ delete from public.personal_plans where name = 'Friday' $$, 'an author deletes');
select is((select count(*)::int from public.personal_plans), 0, 'and it is gone');

-- 26. Fifty per account.
insert into public.personal_plans (kind, name, body)
  select 'siege', 'plan ' || n, '{}' from generate_series(1, 50) n;
select throws_ok(
  $$ insert into public.personal_plans (kind, name, body) values ('merchant', 'one more', '{}') $$,
  'DW429', null, 'an account holds at most fifty');
reset role;

-- 27-28. A merge carries them over, dates unchanged.
update public.personal_plans set updated_at = '2026-01-02 03:04:05+00' where name = 'plan 1';
select is((select count(*)::int from public.personal_plans
            where user_id = '00000000-0000-4000-8000-000000465a02'), 50, 'fifty before the merge');
insert into internal.merged_accounts (user_id, merged_into) values
  ('00000000-0000-4000-8000-000000465a02', '00000000-0000-4000-8000-000000465a01');
select is((select count(*)::int from public.personal_plans
            where user_id = '00000000-0000-4000-8000-000000465a01'), 51,
  'a merged account''s plans follow it');
select is((select updated_at from public.personal_plans where name = 'plan 1'),
  '2026-01-02 03:04:05+00'::timestamptz, 'and keep their date');

-- 30-32. Table privileges.
select ok(not has_table_privilege('anon', 'public.personal_plans', 'select')
      and not has_table_privilege('anon', 'public.personal_plans', 'insert'),
  'signed out has nothing');
select ok(not has_table_privilege('authenticated', 'public.personal_plans', 'truncate'),
  'authenticated cannot truncate');
select ok(not has_function_privilege('authenticated', 'internal.stamp_personal_plan()', 'execute')
      and not has_function_privilege('authenticated', 'internal.personal_plans_follow_merge()', 'execute'),
  'the trigger functions are not callable');

select * from finish();
rollback;
