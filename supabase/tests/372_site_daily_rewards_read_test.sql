-- 0372: the daily reader of the store's reward pages reads only the pages it
-- names, only for players the owner added, keeps every answer without the key,
-- and stops when the store says no.
begin;
create extension if not exists pgtap with schema extensions;

select plan(34);

-- --------------------------------------------------------------- fixtures
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count)
values ('00000000-0000-4000-8000-000000372a01', 580, 'ext-daily', 'DailyTest', false, 3);

-- A: a working global key. B: a VN-store key. C: a global key that expires later.
insert into public.gift_player_keys (alliance_id, game_uid, player_uuid, store) values
  ('00000000-0000-4000-8000-000000372a01', 9372000000000001, '5d0c1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e01', 'global'),
  ('00000000-0000-4000-8000-000000372a01', 9372000000000002, '5d0c1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e02', 'vn'),
  ('00000000-0000-4000-8000-000000372a01', 9372000000000003, '5d0c1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e03', 'global');

create function pg_temp.clear_inflight() returns void language sql as $$
  update internal.site_daily
     set inflight_request = null, inflight_sent_at = null, inflight_step = null
   where singleton;
$$;
create function pg_temp.step(p_seq int, p_status text) returns bigint language sql as $$
  select step_id from internal.site_daily_steps
   where game_uid = 9372000000000001 and seq = p_seq and status = p_status
   order by step_id limit 1;
$$;

-- ------------------------------------------------------------------- who may
select ok(
  not has_table_privilege('anon', 'internal.site_daily_steps', 'select')
  and not has_table_privilege('authenticated', 'internal.site_daily_steps', 'select')
  and not has_table_privilege('authenticated', 'internal.site_daily_players', 'insert')
  and not has_table_privilege('authenticated', 'internal.site_daily', 'update'),
  'nobody signed in reads the answers or changes who is read');
select ok(
  not has_function_privilege('anon', 'internal.site_daily_add_player(bigint)', 'execute')
  and not has_function_privilege('authenticated', 'internal.site_daily_add_player(bigint)', 'execute')
  and not has_function_privilege('authenticated', 'internal.set_site_daily_running(boolean, text)', 'execute')
  and not has_function_privilege('authenticated', 'internal.site_daily_run_now()', 'execute'),
  'nor adds a player, turns it on or starts a run');
select ok((select not enabled from internal.site_daily),
  'it starts off, so no test database asks the real store');

-- ---------------------------------------------------------- only these pages
select throws_ok(
  $$ select internal.site_daily_http('sendvip.php', 9372000000000001,
       '5d0c1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e01', 'en') $$,
  '22023', null, 'a claim cannot be sent from here');
select throws_ok(
  $$ select internal.site_daily_http('sendday7_new.php', 9372000000000001,
       '5d0c1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e01', 'en') $$,
  '22023', null, 'nor a check-in');
select throws_ok(
  $$ select internal.site_daily_http('sendshop.php', 9372000000000001,
       '5d0c1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e01', 'en') $$,
  '22023', null, 'nor a point-shop purchase');

-- --------------------------------------------------------------- who is read
select throws_ok($$ select internal.site_daily_add_player(9372000000000009) $$,
  '22023', null, 'a player with no saved key cannot be added');
select throws_ok($$ select internal.site_daily_add_player(9372000000000002) $$,
  '22023', null, 'nor one whose key is from the VN store');
select is(internal.site_daily_add_player(9372000000000001),
  '00000000-0000-4000-8000-000000372a01'::uuid, 'a player with a global key is added');
select internal.site_daily_add_player(9372000000000003);
update public.gift_player_keys set expired_at = now()
 where game_uid = 9372000000000003;

-- No network here: the request is recorded instead of sent (rolled back).
create or replace function internal.site_daily_http(p_endpoint text, p_uid bigint, p_key uuid, p_lang text)
returns bigint language sql as $$
  select set_config('test.daily_request', p_endpoint || ' ' || p_uid || ' ' || p_key || ' ' || p_lang, true);
  select 3720001::bigint;
$$;

select throws_ok($$ select internal.site_daily_run_now() $$,
  '22023', null, 'a run cannot be started while it is off');

-- --------------------------------------------------------------- the day's run
select internal.set_site_daily_running(true);
update internal.site_daily set start_after_minutes = 0 where singleton;

select is(internal.site_daily_tick(), 1, 'the first tick of the day starts the run and sends');
select is(
  (select array_agg(endpoint order by seq) from internal.site_daily_steps
    where game_uid = 9372000000000001),
  array['gettask_new.php', 'getuser.php', 'getuserhome.php', 'getvip.php', 'getshop.php',
        'getday7_new.php', 'gettask_new.php'],
  'seven reads: the missions, each page, the attendance, the missions again');
select is((select count(*)::int from internal.site_daily_steps where game_uid = 9372000000000003), 0,
  'a player whose key expired is not read');
select is(current_setting('test.daily_request', true),
  'gettask_new.php 9372000000000001 5d0c1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e01 en',
  'the first request is the missions, with the player''s own key');
select is((select last_run_day from internal.site_daily), (now() at time zone 'UTC')::date,
  'today is marked as run');

-- --------------------------------------------------------------- the answers
select internal.site_daily_settle(pg_temp.step(1, 'sent'), 200,
  '{"code":0,"list":[{"id":5,"status":1}],'
  || '"user":{"uuid":"5D0C1E2F-3A4B-4C5D-8E6F-7A8B9C0D1E01","token":9372000000000001,'
  || '"jwttoken":"eyJhbGciOi.x.y","email":"me@example.invalid","name":"me"},'
  || '"echo":"key 5d0c1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e01 here"}',
  false, null);
select is(
  (select answer -> 'user' from internal.site_daily_steps where step_id = pg_temp.step(1, 'done')),
  '{"uuid":"<removed>","token":"<removed>","jwttoken":"<removed>","email":"<removed>","name":"me"}'::jsonb,
  'the key, token and e-mail are cut out of the answer; the rest is kept');
select ok(
  (select answer::text not ilike '%7a8b9c0d1e01%' and answer -> 'list' = '[{"id":5,"status":1}]'::jsonb
     from internal.site_daily_steps where step_id = pg_temp.step(1, 'done')),
  'the key appears nowhere in what is kept, and the missions do');
select ok((select last_ok_at is not null and last_error is null from internal.site_daily),
  'a good answer is a good read');

select pg_temp.clear_inflight();
select is(internal.site_daily_tick(), 1, 'the next tick sends the next read');
select is(current_setting('test.daily_request', true),
  'getuser.php 9372000000000001 5d0c1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e01 en',
  'the signed-in user, second');

select internal.site_daily_settle(pg_temp.step(2, 'sent'), 200, '<html>blocked</html>', false, null);
select is(
  (select coalesce(answer::text, 'none') || '/' || answer_text from internal.site_daily_steps
    where step_id = pg_temp.step(2, 'done')),
  'none/<html>blocked</html>', 'an answer that is not JSON is kept as text');

-- ------------------------------------------------------- the store says no
select pg_temp.clear_inflight();
select internal.site_daily_tick();
select internal.site_daily_settle(pg_temp.step(3, 'sent'), 403, 'Forbidden', false, null);
select ok(
  (select not enabled and halted_reason like '%HTTP 403%' from internal.site_daily),
  'a 403 stops the reader, saying why');
select is(
  (select array_agg(status order by seq) from internal.site_daily_steps
    where game_uid = 9372000000000001),
  array['done', 'done', 'done', 'skipped', 'skipped', 'skipped', 'skipped'],
  'and the rest of the run is not sent');

-- ------------------------------------------------------------ run now, again
select internal.set_site_daily_running(true);
select is(internal.site_daily_run_now(), 7, 'a run can be started again by hand');
select is(internal.site_daily_tick(), 1, 'and goes out');
select is((select count(*)::int from internal.site_daily_steps where game_uid = 9372000000000001), 14,
  'the day''s own run does not start again the same day');

select internal.site_daily_settle(pg_temp.step(1, 'sent'), null, null, true, 'Timeout of 20000 ms reached');
select is(
  (select status || '/' || error from internal.site_daily_steps where step_id = pg_temp.step(1, 'failed')),
  'failed/Timeout of 20000 ms reached', 'no answer is a failed read, with the reason');

-- ------------------------------------------- a key that went, a day that passed
insert into internal.site_daily_steps (run_at, alliance_id, game_uid, seq, endpoint)
values (now() - interval '2 days', '00000000-0000-4000-8000-000000372a01', 9372000000000001, 1,
        'gettask_new.php');
update public.gift_player_keys set expired_at = now()
 where game_uid = 9372000000000001;
select pg_temp.clear_inflight();
select is(internal.site_daily_tick(), 0, 'nothing is sent with a key that expired');
select is(
  (select count(*)::int from internal.site_daily_steps
    where game_uid = 9372000000000001 and status = 'skipped'
      and error = 'the key is gone or expired'),
  6, 'its waiting reads are skipped, saying why');
select is(
  (select status from internal.site_daily_steps where run_at < now() - interval '1 day'),
  'skipped', 'and a read left from an earlier day is never sent late');

-- ----------------------------------------------- taken off the list mid-run
insert into public.gift_player_keys (alliance_id, game_uid, player_uuid, store) values
  ('00000000-0000-4000-8000-000000372a01', 9372000000000004, '5d0c1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e04', 'global');
select internal.site_daily_add_player(9372000000000004);
select is(internal.site_daily_run_now(), 7, 'a run is queued for a second player');
delete from internal.site_daily_players where game_uid = 9372000000000004;
select pg_temp.clear_inflight();
select is(internal.site_daily_tick(), 0, 'nothing is sent for a player taken off the list');
select is(
  (select count(*)::int from internal.site_daily_steps
    where game_uid = 9372000000000004 and status = 'skipped' and error = 'taken off the list'),
  7, 'their queued reads are skipped at once, saying why');

delete from public.gift_player_keys where game_uid = 9372000000000001;
select is((select count(*)::int from internal.site_daily_players where game_uid = 9372000000000001), 0,
  'deleting the key takes the player off the list');

select * from finish();
rollback;
