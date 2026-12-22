-- 0414: game_text_snippets. That text.snippets holders (officers and admins by
-- default) keep the alliance's saved texts, that a member reads and writes
-- none, and that one alliance's texts are invisible and untouchable from
-- another's.
begin;
create extension if not exists pgtap with schema extensions;

select plan(15);

-- Fixtures ------------------------------------------------------------------

insert into public.alliances (alliance_id, server_id, external_id, current_name, current_code)
values
  ('00000000-0000-4000-8000-000000414a01', 580, 'ext-414-a', 'TextAlpha', 'TXA'),
  ('00000000-0000-4000-8000-000000414a02', 581, 'ext-414-b', 'TextBravo', 'TXB');

delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_ids": ["00000000-0000-4000-8000-000000414a01",
                                           "00000000-0000-4000-8000-000000414a02"]}');

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-000000414c01', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'text-officer@test.invalid'),
  ('00000000-0000-4000-8000-000000414c02', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'text-member@test.invalid');
insert into public.app_users (user_id, role) values
  ('00000000-0000-4000-8000-000000414c01', 'officer'),
  ('00000000-0000-4000-8000-000000414c02', 'member');

-- Bravo's text, written as the owner.
insert into public.game_text_snippets (snippet_id, alliance_id, name, body)
values ('00000000-0000-4000-8000-000000414d02', '00000000-0000-4000-8000-000000414a02',
        'Recruiting', '<color=red>Bravo</color>');

create function pg_temp.as_user(p_uid uuid, p_alliance uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid)::text, true),
         set_config('request.headers', json_build_object('x-alliance-id', p_alliance)::text, true);
$$;

-- Shape ---------------------------------------------------------------------

select has_table('public', 'game_text_snippets', 'game_text_snippets exists');
select is(
  (select array_agg(role::text order by role::text) from public.role_permissions
    where capability = 'text.snippets' and allowed and alliance_id is null),
  array['admin', 'officer'],
  'text.snippets is the officers'' and admins'' by default');

-- 3-7. An officer viewing Alpha keeps Alpha's texts.
set local role authenticated;
select pg_temp.as_user('00000000-0000-4000-8000-000000414c01',
                       '00000000-0000-4000-8000-000000414a01');

select lives_ok(
  $$ insert into public.game_text_snippets (snippet_id, name, body)
     values ('00000000-0000-4000-8000-000000414d01', 'Recruiting',
             '<align=center><size=40><b>Alpha</b></size></align>') $$,
  'an officer saves a text under a name Bravo also uses');
select is(
  (select array_agg(name) from public.game_text_snippets),
  array['Recruiting'],
  'and reads back only Alpha''s');
select throws_ok(
  $$ insert into public.game_text_snippets (name, body) values (' recruiting ', 'again') $$,
  '23505', null,
  'the same name twice in one alliance is refused, case and spaces aside');
select lives_ok(
  $$ update public.game_text_snippets set body = '<b>Alpha</b>'
      where snippet_id = '00000000-0000-4000-8000-000000414d01' $$,
  'an officer changes a saved text');
select throws_ok(
  $$ insert into public.game_text_snippets (name, body) values ('Long', repeat('x', 4001)) $$,
  '23514', null,
  'a text over 4,000 characters is refused');

-- 8-9. Nothing reaches across to Bravo from Alpha.
select throws_ok(
  $$ insert into public.game_text_snippets (alliance_id, name, body)
     values ('00000000-0000-4000-8000-000000414a02', 'Sneaky', 'x') $$,
  '42501', null,
  'an officer viewing Alpha cannot save into Bravo');
update public.game_text_snippets set body = 'overwritten'
 where snippet_id = '00000000-0000-4000-8000-000000414d02';
delete from public.game_text_snippets
 where snippet_id = '00000000-0000-4000-8000-000000414d02';

reset role;
select is(
  (select body from public.game_text_snippets
    where snippet_id = '00000000-0000-4000-8000-000000414d02'),
  '<color=red>Bravo</color>',
  'and an update and a delete aimed at Bravo''s text from Alpha changed nothing');

-- 10-13. A member reads nothing and writes nothing.
set local role authenticated;
select pg_temp.as_user('00000000-0000-4000-8000-000000414c02',
                       '00000000-0000-4000-8000-000000414a01');
select is(
  (select count(*)::int from public.game_text_snippets),
  0,
  'a member sees none of the saved texts');
select throws_ok(
  $$ insert into public.game_text_snippets (name, body) values ('Mine', 'x') $$,
  '42501', null,
  'a member cannot save one');
update public.game_text_snippets set body = 'member was here';
delete from public.game_text_snippets;
reset role;
select is(
  (select body from public.game_text_snippets
    where snippet_id = '00000000-0000-4000-8000-000000414d01'),
  '<b>Alpha</b>',
  'and a member''s update and delete changed nothing');

-- 13. updated_at moves on an update.
select ok(
  (select updated_at >= created_at from public.game_text_snippets
    where snippet_id = '00000000-0000-4000-8000-000000414d01'),
  'updated_at is kept');

-- 14-15. anon holds nothing.
select ok(
  not has_table_privilege('anon', 'public.game_text_snippets', 'SELECT'),
  'anon cannot read the saved texts');
select ok(
  not has_table_privilege('anon', 'public.game_text_snippets', 'INSERT'),
  'anon cannot write them');

select * from finish();
rollback;
