-- 0462: the server guide - every admitted role reads what is published, officers
-- and admins write it, and nothing of an alliance's own board comes with it.
--
-- Each "cannot" sits beside a "can" on the same rows, so a policy that hid or
-- refused everything would not pass.
begin;
create extension if not exists pgtap with schema extensions;

select plan(48);

-- Fixtures ------------------------------------------------------------------

insert into public.alliances (alliance_id, server_id, external_id, current_name, current_code)
values
  ('00000000-0000-4000-8000-000000462a01', 580, 'ext-462-a', 'Alpha 462', 'A46'),
  ('00000000-0000-4000-8000-000000462a02', 579, 'ext-462-b', 'Bravo 462', 'B46');
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_ids": ["00000000-0000-4000-8000-000000462a01",
                                           "00000000-0000-4000-8000-000000462a02"]}');

-- 1 admin, 2 officer, 3 member, 4 community, 5 viewer, 6 signed in with no row,
-- 7 officer of the second alliance.
insert into auth.users (id, instance_id, aud, role, email)
select ('00000000-0000-4000-8000-000000462b0' || i)::uuid, '00000000-0000-0000-0000-000000000000',
       'authenticated', 'authenticated', 'sg-' || i || '@test.invalid'
  from generate_series(1, 7) i;
insert into public.app_users (user_id, role) values
  ('00000000-0000-4000-8000-000000462b01', 'admin'),
  ('00000000-0000-4000-8000-000000462b02', 'officer'),
  ('00000000-0000-4000-8000-000000462b03', 'member'),
  ('00000000-0000-4000-8000-000000462b04', 'community'),
  ('00000000-0000-4000-8000-000000462b05', 'viewer'),
  ('00000000-0000-4000-8000-000000462b07', 'viewer');
insert into public.alliance_memberships (user_id, alliance_id, role)
values ('00000000-0000-4000-8000-000000462b07', '00000000-0000-4000-8000-000000462a02', 'officer');

insert into public.server_guides (server_guide_id, title, body, published_at, archived_at) values
  ('00000000-0000-4000-8000-000000462c01', 'Rules', 'Say hello. ![a](https://x.test/post-images/462-live.png)', now(), null),
  ('00000000-0000-4000-8000-000000462c02', 'Not yet', '![b](https://x.test/post-images/462-draft.png)', null, null),
  ('00000000-0000-4000-8000-000000462c03', 'Last season', '', now(), now());
insert into public.guides (title, body, published_at, alliance_id) values
  ('Alliance only', '![c](https://x.test/post-images/462-alliance.png)', now(),
   '00000000-0000-4000-8000-000000462a01');
insert into public.announcements (title, body, published_at, alliance_id) values
  ('Alliance notice', '', now(), '00000000-0000-4000-8000-000000462a01');
insert into storage.objects (bucket_id, name) values
  ('post-images', '462-live.png'), ('post-images', '462-draft.png'),
  ('post-images', '462-alliance.png');

create function pg_temp.act_as(i int) returns void language sql as $$
  select set_config('request.jwt.claims',
           json_build_object('sub', '00000000-0000-4000-8000-000000462b0' || i)::text, true),
         set_config('request.headers', '{}', true);
$$;
create function pg_temp.titles() returns text language sql as $$
  select coalesce(string_agg(title, ',' order by title), '') from public.server_guides;
$$;
create function pg_temp.pictures() returns text language sql as $$
  select coalesce(string_agg(name, ',' order by name), '')
    from storage.objects where bucket_id = 'post-images' and name like '462-%';
$$;
create function pg_temp.renamed() returns int language plpgsql as $$
declare n int;
begin
  update public.server_guides set title = 'Changed'
   where server_guide_id = '00000000-0000-4000-8000-000000462c03';
  get diagnostics n = row_count;
  return n;
end;
$$;
create function pg_temp.deleted() returns int language plpgsql as $$
declare n int;
begin
  delete from public.server_guides
   where server_guide_id = '00000000-0000-4000-8000-000000462c03';
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Reading -------------------------------------------------------------------

set local role authenticated;

select pg_temp.act_as(4);
select is(pg_temp.titles(), 'Last season,Rules', 'community reads what is published, and no draft');
select is((select count(*)::int from public.guides), 0, 'NEGATIVE: community reads no alliance guide');
select is((select count(*)::int from public.announcements), 0, 'NEGATIVE: nor a notice');
select is(pg_temp.pictures(), '462-live.png',
  'community reads the picture of a published server guide, not a draft''s or an alliance guide''s');

select pg_temp.act_as(3);
select is(pg_temp.titles(), 'Last season,Rules', 'a member reads what is published, and no draft');
select is((select count(*)::int from public.guides where title = 'Alliance only'), 1,
  'and still its own alliance''s guides');

select pg_temp.act_as(2);
select is(pg_temp.titles(), 'Last season,Not yet,Rules', 'an officer reads the drafts too');
select pg_temp.act_as(1);
select is(pg_temp.titles(), 'Last season,Not yet,Rules', 'and so does an admin');
select pg_temp.act_as(7);
select is(pg_temp.titles(), 'Last season,Not yet,Rules', 'and an officer of our other alliance');

select pg_temp.act_as(5);
select is(pg_temp.titles(), '', 'NEGATIVE: a viewer reads nothing');
select is(pg_temp.pictures(), '', 'NEGATIVE: nor any picture');
select pg_temp.act_as(6);
select is(pg_temp.titles(), '', 'NEGATIVE: nor an account with no role');
select set_config('request.jwt.claims', '{}', true);
select is(pg_temp.titles(), '', 'NEGATIVE: nor a request that names no account');
reset role;

set local role anon;
select throws_ok($$ select count(*) from public.server_guides $$, '42501', null,
  'NEGATIVE: signed out is refused outright');
reset role;
select ok(not has_table_privilege('authenticated', 'public.server_guides', 'truncate'),
  'NEGATIVE: a signed-in account cannot truncate it');

-- Writing -------------------------------------------------------------------

-- An alliance may hand guide writing to other roles (0078). Not this page's.
insert into public.role_permissions (role, capability, allowed, alliance_id)
select r.role::public.app_role, c.capability, true, a.id
  from (values ('member'), ('community')) as r(role)
  cross join (values ('guide.write'), ('guide.edit'), ('guide.delete')) as c(capability)
  cross join (values (null::uuid), ('00000000-0000-4000-8000-000000462a01'::uuid)) as a(id)
on conflict (role, capability, alliance_id) do update set allowed = true;

set local role authenticated;
select pg_temp.act_as(4);
select throws_ok($$ insert into public.server_guides (title) values ('x') $$, '42501', null,
  'NEGATIVE: community cannot write one, whatever the grid says');
select is(pg_temp.renamed(), 0, 'NEGATIVE: nor edit one');
select is(pg_temp.deleted(), 0, 'NEGATIVE: nor delete one');

select pg_temp.act_as(3);
select ok(public.has_permission('guide.write'), 'this member may write alliance guides');
select throws_ok($$ insert into public.server_guides (title) values ('x') $$, '42501', null,
  'NEGATIVE: and cannot write a server guide');
select is(pg_temp.renamed(), 0, 'NEGATIVE: nor edit one');
select is(pg_temp.deleted(), 0, 'NEGATIVE: nor delete one');

select pg_temp.act_as(5);
select throws_ok($$ insert into public.server_guides (title) values ('x') $$, '42501', null,
  'NEGATIVE: a viewer cannot write one');

select pg_temp.act_as(2);
select lives_ok(
  $$ insert into public.server_guides (server_guide_id, title, created_by, created_at)
     values ('00000000-0000-4000-8000-000000462c04', 'By an officer',
             '00000000-0000-4000-8000-000000462b01', '2020-01-01T00:00:00Z') $$,
  'an officer writes one');
select is(
  (select created_by from public.server_guides
    where server_guide_id = '00000000-0000-4000-8000-000000462c04'),
  '00000000-0000-4000-8000-000000462b02'::uuid,
  'and is its author, whoever the row named');
select is(
  (select created_at from public.server_guides
    where server_guide_id = '00000000-0000-4000-8000-000000462c04'), now(),
  'dated by the server');
select is((select published_at from public.server_guides
            where server_guide_id = '00000000-0000-4000-8000-000000462c04'), null,
  'and it starts as a draft');
select is(pg_temp.renamed(), 1, 'an officer edits any of them');
select is(pg_temp.deleted(), 0, 'NEGATIVE: deleting for good is not an officer''s');
select throws_ok($$ insert into public.server_guides (title) values ('   ') $$, '23514', null,
  'NEGATIVE: a blank title is refused');

select pg_temp.act_as(7);
select lives_ok($$ insert into public.server_guides (title) values ('From the other alliance') $$,
  'an officer of our other alliance writes one too');

select pg_temp.act_as(1);
select is(pg_temp.deleted(), 1, 'an admin deletes');
reset role;

-- What a save changes ---------------------------------------------------------

alter table public.server_guides disable trigger server_guides_stamp;
update public.server_guides
   set created_at = '2026-01-01T00:00:00Z', updated_at = '2026-01-01T00:00:00Z'
 where server_guide_id = '00000000-0000-4000-8000-000000462c04';
alter table public.server_guides enable trigger server_guides_stamp;

set local role authenticated;
select pg_temp.act_as(1);
update public.server_guides
   set pinned = true, published_at = now(), archived_at = now(), created_at = now()
 where server_guide_id = '00000000-0000-4000-8000-000000462c04';
select is((select updated_at from public.server_guides
            where server_guide_id = '00000000-0000-4000-8000-000000462c04'),
  '2026-01-01T00:00:00Z'::timestamptz, 'filing one is not an edit');
select is((select created_at from public.server_guides
            where server_guide_id = '00000000-0000-4000-8000-000000462c04'),
  '2026-01-01T00:00:00Z'::timestamptz, 'and does not re-date it');
update public.server_guides set body = 'New words', created_by = '00000000-0000-4000-8000-000000462b01'
 where server_guide_id = '00000000-0000-4000-8000-000000462c04';
select is((select updated_at from public.server_guides
            where server_guide_id = '00000000-0000-4000-8000-000000462c04'), now(),
  'changing the words is');
select is((select created_by from public.server_guides
            where server_guide_id = '00000000-0000-4000-8000-000000462c04'),
  '00000000-0000-4000-8000-000000462b02'::uuid, 'and does not change whose it is');
reset role;

-- Pictures --------------------------------------------------------------------

-- With guide.write taken from everybody, only this page's own policy is left.
update public.role_permissions set allowed = false where capability = 'guide.write';
create function pg_temp.upload(folder int, bucket text default 'post-images') returns void
language sql as $$
  insert into storage.objects (bucket_id, name)
  values (bucket, '00000000-0000-4000-8000-000000462b0' || folder || '/462.png');
$$;
set local role authenticated;
select pg_temp.act_as(2);
select ok(not public.has_permission('guide.write'), 'this officer may not write alliance guides');
select lives_ok($$ select pg_temp.upload(2) $$, 'and still adds a picture for a server guide');
select throws_ok($$ select pg_temp.upload(1) $$, '42501', null,
  'NEGATIVE: but not in somebody else''s folder');
select throws_ok($$ select pg_temp.upload(2, 'elsewhere') $$, '42501', null,
  'NEGATIVE: nor in another bucket');
select pg_temp.act_as(3);
select throws_ok($$ select pg_temp.upload(3) $$, '42501', null, 'NEGATIVE: a member adds none');
select pg_temp.act_as(4);
select throws_ok($$ select pg_temp.upload(4) $$, '42501', null, 'NEGATIVE: nor community');
select pg_temp.act_as(5);
select throws_ok($$ select pg_temp.upload(5) $$, '42501', null, 'NEGATIVE: nor a viewer');
reset role;

-- It stays apart --------------------------------------------------------------

select is((select count(*)::int from pg_trigger
            where tgrelid = 'public.server_guides'::regclass and not tgisinternal), 1,
  'nothing is announced from it: its only trigger is the stamp');
select is((select count(*)::int from public.guides
            where title in ('Rules', 'By an officer', 'From the other alliance')), 0,
  'a server guide is not a row of the alliance board');
select ok('server_guides' in (select public.backup_tables()), 'the weekly backup holds it');

-- Deleting the author's account leaves the guide.
delete from public.app_users where user_id = '00000000-0000-4000-8000-000000462b02';
select lives_ok(
  $$ delete from auth.users where id = '00000000-0000-4000-8000-000000462b02' $$,
  'its author''s account can be deleted');
select is(
  (select title || ':' || coalesce(created_by::text, 'nobody') from public.server_guides
    where server_guide_id = '00000000-0000-4000-8000-000000462c04'),
  'By an officer:nobody', 'and the guide stays, without an author');

select * from finish();
rollback;
