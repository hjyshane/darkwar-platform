-- 0438: a main character signs in with the game by itself only when something
-- other than the member's own pick says it is theirs.
begin;
create extension if not exists pgtap with schema extensions;

select plan(19);

insert into public.players (player_id, server_id, game_uid, current_name, power)
select ('00000000-0000-4000-8000-000000438b0' || i)::uuid, 580, 9437000000000000 + i, 'P' || i, 90
  from generate_series(1, 6) i;
insert into auth.users (id, instance_id, aud, role, email)
select ('00000000-0000-4000-8000-000000438d0' || i)::uuid, '00000000-0000-0000-0000-000000000000',
       'authenticated', 'authenticated', 'confirmed-' || i || '@test.invalid'
  from generate_series(1, 6) i;
-- 1 only picked, 2 linked its key, 3 decided by officer 6, 4 decided by itself,
-- 5 made by the game, 6 an officer.
insert into public.app_users (user_id, role, display_name, player_id)
select ('00000000-0000-4000-8000-000000438d0' || i)::uuid,
       (case when i = 6 then 'officer' else 'member' end)::public.app_role, 'U' || i,
       ('00000000-0000-4000-8000-000000438b0' || i)::uuid
  from generate_series(1, 6) i;
insert into public.alliances (alliance_id, server_id, external_id, current_name)
values ('00000000-0000-4000-8000-000000438a01', 580, 'confirmed-437', 'Confirmed test');
insert into public.gift_player_keys (alliance_id, game_uid, player_uuid, added_by) values
  ('00000000-0000-4000-8000-000000438a01', 9437000000000002, gen_random_uuid(),
   '00000000-0000-4000-8000-000000438d02'),
  -- Somebody else linked this one: it says nothing about account 1.
  ('00000000-0000-4000-8000-000000438a01', 9437000000000001, gen_random_uuid(),
   '00000000-0000-4000-8000-000000438d06');
-- The store took both keys (0453).
insert into public.gift_codes (code, status) values ('CONFIRM438', 'working');
insert into public.gift_code_claims (code_id, alliance_id, game_uid, status, started_at)
select c.code_id, k.alliance_id, k.game_uid, 'done', k.updated_at + interval '1 minute'
  from public.gift_player_keys k cross join public.gift_codes c
 where c.code = 'CONFIRM438' and k.game_uid between 9437000000000001 and 9437000000000006;
insert into public.player_claims (user_id, player_id, status, decided_at, decided_by, alliance_id) values
  ('00000000-0000-4000-8000-000000438d03', '00000000-0000-4000-8000-000000438b03', 'approved', now(),
   '00000000-0000-4000-8000-000000438d06', '00000000-0000-4000-8000-000000438a01'),
  ('00000000-0000-4000-8000-000000438d04', '00000000-0000-4000-8000-000000438b04', 'approved', now(),
   '00000000-0000-4000-8000-000000438d04', '00000000-0000-4000-8000-000000438a01');
-- 1's row is one an earlier scan wrote.
insert into internal.game_logins (game_uid, user_id, made_account) values
  (9437000000000001, '00000000-0000-4000-8000-000000438d01', false),
  (9437000000000005, '00000000-0000-4000-8000-000000438d05', true);

create function pg_temp.act_as(i int) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', '00000000-0000-4000-8000-000000438d0' || i)::text, true);
$$;
create function pg_temp.scan(i int) returns text language plpgsql as $$
declare v_token uuid := gen_random_uuid(); v text;
begin
  perform public.game_login_issue(v_token, 'global');
  select outcome || '/' || coalesce(right(user_id::text, 1), '-') into v
    from public.game_login_resolve(v_token, 9437000000000000 + i, gen_random_uuid());
  return v;
end $$;

select ok(
  not has_function_privilege('anon', 'internal.game_login_confirmed(bigint, uuid)', 'execute')
  and not has_function_privilege('authenticated', 'internal.game_login_confirmed(bigint, uuid)', 'execute'),
  'the check is the definer functions'' alone');

select is(pg_temp.scan(1), 'taken/-', 'NEGATIVE: a character only picked does not sign in, scanned before or not');
select is(pg_temp.scan(4), 'taken/-', 'NEGATIVE: nor one whose request the member decided');
select is((select count(*) from internal.game_logins where game_uid = 9437000000000004), 0::bigint,
  'and nothing is written for it');
select is(pg_temp.scan(2), 'existing/2', 'one whose key the account linked signs in');
select is((select count(*) from public.gift_player_keys
            where game_uid = 9437000000000002 and added_by is not null), 0::bigint,
  'the scan replaced the key and who linked it');
select is(pg_temp.scan(2), 'existing/2', 'and it still signs in');
select is(pg_temp.scan(3), 'existing/3', 'one an officer decided signs in');
select is(pg_temp.scan(5), 'existing/5', 'an account the game made keeps its only way in');
select is(pg_temp.scan(6), 'taken/-', 'an officer still has to turn it on');

set local role authenticated;
select pg_temp.act_as(3);
select is((select enabled from public.my_game_sign_ins()), true, 'a confirmed member sees it on');
select pg_temp.act_as(1);
select is((select enabled from public.my_game_sign_ins()), false, 'one who only picked sees it off');
select throws_ok($$ select public.set_game_sign_in(9437000000000001, true) $$, '55000', null,
  'NEGATIVE: and cannot turn it on (0453)');
reset role;
update public.gift_player_keys set added_by = '00000000-0000-4000-8000-000000438d01'
 where game_uid = 9437000000000001;
set local role authenticated;
select lives_ok($$ select public.set_game_sign_in(9437000000000001, true) $$,
  'until it links the key itself');
select is((select enabled from public.my_game_sign_ins()), true, 'then sees it on');
reset role;
select is(pg_temp.scan(1), 'existing/1', 'and it signs in');

-- What a merge of two accounts does to the row (0404).
update internal.game_logins set made_account = false where game_uid = 9437000000000005;
select is(pg_temp.scan(5), 'existing/5', 'an account made by the game stays confirmed after a merge');

-- A key linked later confirms a row that was not.
delete from public.gift_player_keys where game_uid = 9437000000000004;
insert into internal.game_logins (game_uid, user_id) values
  (9437000000000004, '00000000-0000-4000-8000-000000438d04');
insert into public.gift_player_keys (alliance_id, game_uid, player_uuid, added_by) values
  ('00000000-0000-4000-8000-000000438a01', 9437000000000004, gen_random_uuid(),
   '00000000-0000-4000-8000-000000438d04');
select isnt(pg_temp.scan(4), 'existing/4', 'NEGATIVE: a key linked later says nothing by itself (0453)');
insert into public.gift_codes (code, status) values ('LATER438', 'working');
insert into public.gift_code_claims (code_id, alliance_id, game_uid, status, started_at)
select c.code_id, k.alliance_id, k.game_uid, 'done', k.updated_at + interval '1 minute'
  from public.gift_player_keys k cross join public.gift_codes c
 where c.code = 'LATER438' and k.game_uid = 9437000000000004;
select is(pg_temp.scan(4), 'existing/4', 'and confirms it once a code was claimed with it');

select * from finish();
rollback;
