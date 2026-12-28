-- 0449: an account opened with the game says so to its owner and to nobody else:
-- in its messages, and on its devices even with everything muted. A refused scan
-- and an account the game has just made say nothing.
begin;
create extension if not exists pgtap with schema extensions;

select plan(19);

insert into public.players (player_id, server_id, game_uid, current_name, power)
select ('00000000-0000-4000-8000-000000449b0' || i)::uuid, 580, 9449000000000000 + i, 'P' || i, 90
  from generate_series(1, 3) i;
insert into auth.users (id, instance_id, aud, role, email)
select ('00000000-0000-4000-8000-000000449d0' || i)::uuid, '00000000-0000-0000-0000-000000000000',
       'authenticated', 'authenticated', 'notice-' || i || '@test.invalid'
  from generate_series(1, 3) i;
-- 1 signs in with the game and has a device on, 2 does and has none, 3 only
-- picked its character (0438), so its scan is refused.
insert into public.app_users (user_id, role, display_name, player_id)
select ('00000000-0000-4000-8000-000000449d0' || i)::uuid, 'member', 'U' || i,
       ('00000000-0000-4000-8000-000000449b0' || i)::uuid
  from generate_series(1, 3) i;
insert into internal.game_logins (game_uid, user_id, made_account)
select 9449000000000000 + i, ('00000000-0000-4000-8000-000000449d0' || i)::uuid, true
  from generate_series(1, 2) i;
insert into internal.push_subscriptions (user_id, endpoint, p256dh, auth) values
  ('00000000-0000-4000-8000-000000449d01', 'https://push.test.invalid/449', 'k', 'a'),
  ('00000000-0000-4000-8000-000000449d03', 'https://push.test.invalid/449-3', 'k', 'a');
insert into internal.push_mutes (user_id, topic)
select '00000000-0000-4000-8000-000000449d01', x
  from unnest(array['base', 'gift_key', 'posts', 'messages', 'news', 'enemy']) x;

create function pg_temp.scan(p_uid bigint) returns text language plpgsql as $$
declare v_token uuid := gen_random_uuid(); v text;
begin
  perform public.game_login_issue(v_token, 'global');
  select outcome into v from public.game_login_resolve(v_token, p_uid, gen_random_uuid(), 580);
  return v;
end $$;
create function pg_temp.told(i int) returns bigint language sql as $$
  select count(*) from internal.message_recipients r
    join internal.messages m on m.message_id = r.message_id
   where m.audience = 'sign_in'
     and r.user_id = ('00000000-0000-4000-8000-000000449d0' || i)::uuid;
$$;
create function pg_temp.act_as(i int) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', '00000000-0000-4000-8000-000000449d0' || i)::text, true);
$$;

select ok(
  not has_function_privilege('anon', 'internal.game_login_notice()', 'execute')
  and not has_function_privilege('authenticated', 'internal.game_login_notice()', 'execute'),
  'NEGATIVE: nobody signed in calls the notice');

-- As the Edge Function does it.
set local role service_role;
select is(pg_temp.scan(9449000000000001), 'existing', 'a scan opens account 1');
select is(pg_temp.scan(9449000000000002), 'existing', 'and one account 2');
select is(pg_temp.scan(9449000000000003), 'taken', 'and is refused for account 3');
select is(pg_temp.scan(9449000000000009), 'new', 'a character with no account is a new one');
reset role;

select is(pg_temp.told(1), 1::bigint, 'account 1 has one message');
select is(pg_temp.told(2), 1::bigint, 'account 2 has one, with no device on');
select is(pg_temp.told(3), 0::bigint, 'NEGATIVE: a refused scan says nothing');
select is((select count(*) from internal.messages where audience = 'sign_in'), 2::bigint,
  'nor does a new account');
select is((select count(*) from internal.push_messages where kind = 'sign_in'), 1::bigint,
  'one push, for the account with a device');
select is(
  (select m.data ->> 'name' from internal.push_messages m
    where m.kind = 'sign_in' and m.user_id = '00000000-0000-4000-8000-000000449d01'),
  'P1', 'it goes out with every topic muted, and names the character');
select is(
  (select count(*) from internal.push_deliveries d
     join internal.push_messages m on m.message_id = d.message_id where m.kind = 'sign_in'),
  1::bigint, 'to its one device');
select is(
  (select count(*) from internal.push_messages m join internal.game_login_tickets t
      on m.data::text like '%' || t.token || '%' or m.idempotency_key like '%' || t.token || '%'),
  0::bigint, 'the ticket is not in it');

set local role authenticated;
select pg_temp.act_as(1);
select is((select count(*) from public.my_messages('in') where audience = 'sign_in'), 1::bigint,
  'the owner reads it');
select is((select sender_name || ' ' || link || ' ' || may_reply from public.my_messages('in')),
  'P1 #/account/sign-in false', 'with the character, where to turn it off, and no reply');
select pg_temp.act_as(3);
select is((select count(*) from public.my_messages('in')), 0::bigint, 'NEGATIVE: another account does not');
reset role;

select is(pg_temp.scan(9449000000000001), 'existing', 'a second sign-in');
select is(pg_temp.told(1), 2::bigint, 'is a second message');
select is((select count(*) from internal.push_messages where kind = 'sign_in'), 2::bigint,
  'and a second push');

select * from finish();
rollback;
