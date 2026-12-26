-- 0453: five checks, each with the read or write it refuses.
begin;
create extension if not exists pgtap with schema extensions;

select plan(40);

-- 1 an admin, 2 an officer of the primary alliance, 3 an officer of the other
-- one, 4 a member of the primary, 5 a member of the other.
insert into public.alliances (alliance_id, server_id, external_id, current_name, current_code, is_own)
values ('00000000-0000-4000-8000-000000453a01', 580, 'narrow-1', 'First', 'NAR1', true),
       ('00000000-0000-4000-8000-000000453a02', 579, 'narrow-2', 'Second', 'NAR2', true);
insert into auth.users (id, instance_id, aud, role, email)
select ('00000000-0000-4000-8000-000000453d0' || i)::uuid, '00000000-0000-0000-0000-000000000000',
       'authenticated', 'authenticated', 'narrow-' || i || '@test.invalid'
  from generate_series(1, 5) i;
insert into public.players (player_id, server_id, game_uid, current_name, power)
select ('00000000-0000-4000-8000-000000453b0' || i)::uuid, 580, 9453000000000000 + i, 'N' || i, 90
  from generate_series(4, 5) i;
insert into public.app_users (user_id, role, display_name, player_id) values
  ('00000000-0000-4000-8000-000000453d01', 'admin', 'A', null),
  ('00000000-0000-4000-8000-000000453d02', 'viewer', 'O1', null),
  ('00000000-0000-4000-8000-000000453d03', 'viewer', 'O2', null),
  ('00000000-0000-4000-8000-000000453d04', 'viewer', 'M1', '00000000-0000-4000-8000-000000453b04'),
  ('00000000-0000-4000-8000-000000453d05', 'viewer', 'M2', '00000000-0000-4000-8000-000000453b05');
delete from public.alliance_memberships where user_id::text like '%453d0_';

-- Whichever own alliance the database calls primary is "first" here.
create temp table side as
select a.alliance_id, a.alliance_id is not distinct from public.primary_own_alliance() as is_primary
  from public.alliances a where a.alliance_id::text like '%453a0_';
create temp table home as
select coalesce(public.primary_own_alliance(), '00000000-0000-4000-8000-000000453a01'::uuid) as first,
       (select s.alliance_id from side s where not s.is_primary order by 1 limit 1) as second;
grant select on home to authenticated;

insert into public.alliance_memberships (user_id, alliance_id, role)
select ('00000000-0000-4000-8000-000000453d0' || m.i)::uuid,
       case when m.i in (2, 4) then h.first else h.second end, m.role::public.app_role
  from home h cross join (values (2, 'officer'), (3, 'officer'), (4, 'member'), (5, 'member')) as m(i, role);
insert into public.role_permissions (role, capability, allowed, alliance_id)
select r.role::public.app_role, c.capability, r.role = 'officer', a.id
  from home h
  cross join lateral (values (h.first), (h.second)) as a(id)
  cross join (values ('officer'), ('member')) as r(role)
  cross join (values ('members.manage'), ('giftcodes.manage'), ('guide.write')) as c(capability)
on conflict (role, capability, alliance_id) do update set allowed = excluded.allowed;

create function pg_temp.act_as(i int) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', '00000000-0000-4000-8000-000000453d0' || i)::text, true);
$$;
create function pg_temp.grid(p_role text, p_capability text, p_allowed boolean) returns int
language plpgsql as $$
declare n int;
begin
  update public.role_permissions set allowed = p_allowed
   where role = p_role::public.app_role and capability = p_capability
     and alliance_id = public.active_alliance();
  get diagnostics n = row_count;
  return n;
end $$;

-- ------------------------------------------------------------------- 1. grid
set local role authenticated;
select pg_temp.act_as(2);
select is(public.has_permission('members.manage'), true, 'the officer manages members');
select is(pg_temp.grid('officer', 'giftcodes.manage', true), 0,
  'NEGATIVE: and cannot change the grid for its own role');
select is(pg_temp.grid('member', 'guide.write', true), 0, 'NEGATIVE: nor for members');
select throws_ok(
  $$ insert into public.role_permissions (role, capability, allowed, alliance_id)
     values ('viewer', 'members.manage', true, public.active_alliance()) $$,
  '42501', null, 'NEGATIVE: nor add a row to it');
select isnt_empty($$ select 1 from public.role_permissions $$, 'it still reads the grid');
reset role;
select pg_temp.act_as(1);
set local role authenticated;
select is(pg_temp.grid('member', 'guide.write', true), 1, 'an admin changes it');
select is(pg_temp.grid('member', 'guide.write', false), 1, 'and changes it back');
reset role;

-- ----------------------------------------------------------- 2. game sign-in
insert into public.user_players (user_id, player_id)
values ('00000000-0000-4000-8000-000000453d04', '00000000-0000-4000-8000-000000453b04')
on conflict do nothing;
select pg_temp.act_as(4);
set local role authenticated;
select throws_ok($$ select public.set_game_sign_in(9453000000000004, true) $$,
  '55000', null, 'NEGATIVE: a character only picked cannot be turned on');
reset role;
select is((select count(*) from internal.game_logins where game_uid = 9453000000000004), 0::bigint,
  'and nothing is written for it');
insert into internal.game_logins (game_uid, user_id, opted_in)
values (9453000000000004, '00000000-0000-4000-8000-000000453d04', true);
select is((select confirmed from internal.game_logins where game_uid = 9453000000000004), false,
  'turning it on is no longer the confirmation');
delete from internal.game_logins where game_uid = 9453000000000004;
insert into public.gift_player_keys (alliance_id, game_uid, player_uuid, added_by)
select first, 9453000000000004, gen_random_uuid(), '00000000-0000-4000-8000-000000453d04' from home;
set local role authenticated;
select throws_ok($$ select public.set_game_sign_in(9453000000000004, true) $$,
  '55000', null, 'NEGATIVE: nor one with a key nobody has tried');
select throws_ok($$
  select public.save_my_gift_key(9453000000000004, gen_random_uuid());
  select public.set_game_sign_in(9453000000000004, true) $$,
  '55000', null, 'NEGATIVE: nor after saving another over it');
reset role;
-- An earlier claim was sent with an earlier key.
insert into public.gift_codes (code, status) values ('NARROW453', 'working');
insert into public.gift_code_claims (code_id, alliance_id, game_uid, status, started_at)
select c.code_id, k.alliance_id, k.game_uid, 'done', k.updated_at - interval '1 minute'
  from public.gift_player_keys k cross join public.gift_codes c
 where c.code = 'NARROW453' and k.game_uid = 9453000000000004;
set local role authenticated;
select throws_ok($$ select public.set_game_sign_in(9453000000000004, true) $$,
  '55000', null, 'NEGATIVE: nor by a code claimed before this key was saved');
reset role;
update public.gift_code_claims set started_at = started_at + interval '2 minutes'
 where game_uid = 9453000000000004;
set local role authenticated;
select lives_ok($$ select public.set_game_sign_in(9453000000000004, true) $$,
  'one whose key the store has taken can be');
select is((select enabled from public.my_game_sign_ins()), true, 'and reads as on');
select lives_ok($$ select public.set_game_sign_in(9453000000000004, false) $$, 'and off again');
reset role;
-- What a scan does: the key it brings replaces the one that proved the character.
update public.gift_player_keys set added_by = null where game_uid = 9453000000000004;
set local role authenticated;
select lives_ok($$ select public.set_game_sign_in(9453000000000004, false) $$, 'off twice');
select lives_ok($$ select public.set_game_sign_in(9453000000000004, true) $$,
  'and on again without the key: off remembers it was confirmed');
reset role;
insert into internal.game_logins (game_uid, user_id, made_account)
values (9453000000000005, '00000000-0000-4000-8000-000000453d05', true);
select is((select confirmed from internal.game_logins where game_uid = 9453000000000005), true,
  'an account the game made is confirmed as before');

-- ------------------------------------------------------------ 3. gift switches
select pg_temp.act_as(3);
set local role authenticated;
select is(public.has_permission('giftcodes.manage'), true,
  'the other alliance''s officer manages its gift codes');
select throws_ok($$ select public.set_gift_runner_enabled(false) $$, '42501', null,
  'NEGATIVE: but not the sender everybody shares');
select throws_ok($$ select public.set_gift_site_feed_enabled(false) $$, '42501', null,
  'NEGATIVE: nor the site feed');
select throws_ok($$ select public.set_gift_discord_feed_enabled(false) $$, '42501', null,
  'NEGATIVE: nor the Discord feed');
select throws_ok($$ select public.set_site_daily_enabled(false) $$, '42501', null,
  'NEGATIVE: nor the store rewards');
select pg_temp.act_as(2);
select lives_ok($$ select public.set_gift_runner_enabled(false) $$, 'the primary''s officer does');
select lives_ok($$ select public.set_gift_site_feed_enabled(false) $$, 'and the site feed');
select lives_ok($$ select public.set_gift_discord_feed_enabled(false) $$, 'and the Discord feed');
select lives_ok($$ select public.set_site_daily_enabled(false) $$, 'and the store rewards');
select pg_temp.act_as(4);
select throws_ok($$ select public.set_gift_runner_enabled(false) $$, '42501', null,
  'NEGATIVE: a member of the primary does not');
reset role;

-- ----------------------------------------------------------------- 4. pictures
insert into storage.objects (bucket_id, name, owner)
select 'post-images', '00000000-0000-4000-8000-000000453d02/' || f || '.png',
       '00000000-0000-4000-8000-000000453d02'
  from unnest(array['shown', 'draft', 'unused']) f;
insert into public.guides (title, body, published_at, alliance_id, created_by)
select g.title, '![x](https://x.test/post-images/00000000-0000-4000-8000-000000453d02/' || g.f || '.png)',
       g.at, h.first, '00000000-0000-4000-8000-000000453d02'
  from home h cross join (values ('Out', 'shown', now()), ('Not yet', 'draft', null)) as g(title, f, at);
create function pg_temp.pictures() returns text language sql as $$
  select coalesce(string_agg(split_part(split_part(name, '/', 2), '.', 1), ',' order by name), '')
    from storage.objects where bucket_id = 'post-images' and name like '%453d02/%';
$$;
set local role authenticated;
select pg_temp.act_as(4);
select is(pg_temp.pictures(), 'shown', 'a member reads the pictures of posts it can read');
select pg_temp.act_as(5);
select is(pg_temp.pictures(), '', 'NEGATIVE: the other alliance''s member reads none');
select pg_temp.act_as(3);
select is(pg_temp.pictures(), '', 'NEGATIVE: nor its officer');
select pg_temp.act_as(2);
select is(pg_temp.pictures(), 'draft,shown,unused', 'who uploaded them reads them all');
select pg_temp.act_as(1);
select is(pg_temp.pictures(), 'draft,shown,unused', 'and so does an admin');
reset role;

-- ------------------------------------------------------------ 5. sign-in limit
select ok(
  not has_function_privilege('anon', 'public.game_login_admit(text)', 'execute')
  and not has_function_privilege('authenticated', 'public.game_login_admit(text)', 'execute'),
  'NEGATIVE: a browser cannot call the limit itself');
set local role service_role;
select is((select count(*) from generate_series(1, 10) i where public.game_login_admit('caller-a')),
  10::bigint, 'ten a minute from one caller');
select is(public.game_login_admit('caller-a'), false, 'NEGATIVE: not an eleventh');
select is(public.game_login_admit('caller-b'), true, 'another caller has its own ten');
reset role;
insert into internal.game_login_starts (source) select null from generate_series(1, 300);
select is(public.game_login_admit('caller-c'), false, 'NEGATIVE: and 300 is the limit for all');
update internal.game_login_starts set created_at = now() - interval '2 minutes' where start_id > 0;
select is(public.game_login_admit('caller-a'), true, 'a minute later it may again');

select * from finish();
rollback;
