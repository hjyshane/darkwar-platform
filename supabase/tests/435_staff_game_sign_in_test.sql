-- 0435: an officer's or admin's character signs in with the game only once its
-- owner turned it on; a member's main character still does by itself (0403).
begin;
create extension if not exists pgtap with schema extensions;

select plan(18);

insert into public.players (player_id, server_id, game_uid, current_name, power)
select ('00000000-0000-4000-8000-000000435b0' || i)::uuid, 580, 9435000000000000 + i, 'P' || i, 90
  from generate_series(1, 5) i;
insert into auth.users (id, instance_id, aud, role, email)
select ('00000000-0000-4000-8000-000000435d0' || i)::uuid, '00000000-0000-0000-0000-000000000000',
       'authenticated', 'authenticated', 'staff-' || i || '@test.invalid'
  from generate_series(1, 5) i;
-- 1 admin, 2 officer by account, 3 officer by membership only, 4 member, 5 game-made officer.
insert into public.app_users (user_id, role, display_name, player_id) values
  ('00000000-0000-4000-8000-000000435d01', 'admin', 'A', '00000000-0000-4000-8000-000000435b01'),
  ('00000000-0000-4000-8000-000000435d02', 'officer', 'O', '00000000-0000-4000-8000-000000435b02'),
  ('00000000-0000-4000-8000-000000435d03', 'member', 'Q', '00000000-0000-4000-8000-000000435b03'),
  ('00000000-0000-4000-8000-000000435d04', 'member', 'M', '00000000-0000-4000-8000-000000435b04'),
  ('00000000-0000-4000-8000-000000435d05', 'officer', 'G', '00000000-0000-4000-8000-000000435b05');
insert into public.alliances (alliance_id, server_id, external_id, current_name)
values ('00000000-0000-4000-8000-000000435a01', 580, 'staff-435', 'Staff test');
insert into public.alliance_memberships (user_id, alliance_id, role)
values ('00000000-0000-4000-8000-000000435d03', '00000000-0000-4000-8000-000000435a01', 'officer')
on conflict (user_id, alliance_id) do update set role = excluded.role;
-- 1, 2 and 4 linked their own keys and claimed with them: a picked character alone is not enough, to
-- sign in by itself (0438) or to be turned on (0453).
insert into public.gift_player_keys (alliance_id, game_uid, player_uuid, added_by)
select '00000000-0000-4000-8000-000000435a01', 9435000000000000 + i, gen_random_uuid(),
       ('00000000-0000-4000-8000-000000435d0' || i)::uuid
  from unnest(array[1, 2, 4]) i;
insert into public.gift_codes (code, status) values ('KEYS435', 'working');
insert into public.gift_code_claims (code_id, alliance_id, game_uid, status, started_at)
select c.code_id, k.alliance_id, k.game_uid, 'done', k.updated_at + interval '1 minute'
  from public.gift_player_keys k cross join public.gift_codes c
 where c.code = 'KEYS435' and k.alliance_id = '00000000-0000-4000-8000-000000435a01';
-- Written by scans before this migration; 5's account was made by the game.
insert into internal.game_logins (game_uid, user_id, made_account) values
  (9435000000000001, '00000000-0000-4000-8000-000000435d01', false),
  (9435000000000005, '00000000-0000-4000-8000-000000435d05', true);

create function pg_temp.act_as(i int) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', '00000000-0000-4000-8000-000000435d0' || i)::text, true);
$$;
create function pg_temp.scan(i int) returns text language plpgsql as $$
declare v_token uuid := gen_random_uuid(); v text;
begin
  perform public.game_login_issue(v_token, 'global');
  select outcome || '/' || coalesce(right(user_id::text, 1), '-') into v
    from public.game_login_resolve(v_token, 9435000000000000 + i, gen_random_uuid());
  return v;
end $$;

select ok(
  not has_function_privilege('anon', 'internal.game_login_needs_switch(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'internal.game_login_needs_switch(uuid)', 'execute'),
  'the role check is the definer functions'' alone');

select is(pg_temp.scan(1), 'taken/-', 'an admin''s earlier scan does not count as turning it on');
select is(pg_temp.scan(2), 'taken/-', 'an officer''s main character is refused');
select is(pg_temp.scan(3), 'taken/-', 'so is that of an officer of one alliance only');
select is((select count(*) from internal.game_logins where game_uid in (9435000000000002, 9435000000000003)),
  0::bigint, 'and a refused scan writes nothing');
select is(pg_temp.scan(4), 'existing/4', 'a member''s main character still signs in');
select is(pg_temp.scan(5), 'existing/5', 'an account the game made keeps its only way in');

set local role authenticated;
select pg_temp.act_as(1);
select is((select enabled from public.my_game_sign_ins()), false, 'the admin sees it off');
select lives_ok($$ select public.set_game_sign_in(9435000000000001, true) $$, 'and turns it on');
select is((select enabled from public.my_game_sign_ins()), true, 'then sees it on');
select pg_temp.act_as(2);
select is((select enabled from public.my_game_sign_ins()), false, 'the officer sees it off');
select lives_ok($$ select public.set_game_sign_in(9435000000000002, true) $$, 'and turns it on');
select throws_ok($$ select public.set_game_sign_in(9435000000000003, true) $$, '42501', null,
  'but not for somebody else''s character');
reset role;

select is(pg_temp.scan(1), 'existing/1', 'the admin''s character now signs in');
select is(pg_temp.scan(2), 'existing/2', 'and the officer''s');

set local role authenticated;
select pg_temp.act_as(2);
select public.set_game_sign_in(9435000000000002, false);
reset role;
select is(pg_temp.scan(2), 'taken/-', 'turned off again, it is refused');

update public.app_users set role = 'officer' where user_id = '00000000-0000-4000-8000-000000435d04';
select is(pg_temp.scan(4), 'taken/-', 'a member made an officer needs the switch from then on');
select is((select opted_in from internal.game_logins where game_uid = 9435000000000004), false,
  'since the scan''s own row never counted');

select * from finish();
rollback;
