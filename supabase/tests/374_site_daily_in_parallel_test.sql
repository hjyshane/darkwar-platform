-- 0374: the daily reader reads several characters at once, one request at a
-- time per character, every 15 seconds, and starts after the store's 02:00 UTC
-- day turns.
begin;
create extension if not exists pgtap with schema extensions;

select plan(20);

-- --------------------------------------------------------------- fixtures
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count)
values ('00000000-0000-4000-8000-000000374a01', 580, 'ext-374', 'Parallel374', false, 4);

-- Three global keys and a VN one (made up).
insert into public.gift_player_keys (alliance_id, game_uid, player_uuid, store) values
  ('00000000-0000-4000-8000-000000374a01', 9374000000000001, '7f2e3a4b-5c6d-4e7f-8a9b-0c1d2e3f4a01', 'global'),
  ('00000000-0000-4000-8000-000000374a01', 9374000000000002, '7f2e3a4b-5c6d-4e7f-8a9b-0c1d2e3f4a02', 'global'),
  ('00000000-0000-4000-8000-000000374a01', 9374000000000003, '7f2e3a4b-5c6d-4e7f-8a9b-0c1d2e3f4a03', 'global'),
  ('00000000-0000-4000-8000-000000374a01', 9374000000000004, '7f2e3a4b-5c6d-4e7f-8a9b-0c1d2e3f4a04', 'vn');
select internal.site_daily_add_player(9374000000000001);
select internal.site_daily_add_player(9374000000000002);
select internal.site_daily_add_player(9374000000000003);
select internal.site_daily_add_player(9374000000000004);

-- No network here: each request is recorded instead of sent (rolled back), and
-- its id is the character's, so a test can tell which step holds which.
create or replace function internal.site_daily_http(
  p_endpoint text, p_uid bigint, p_key uuid, p_lang text, p_store text)
returns bigint language sql as $$
  select set_config('test.daily_requests',
                    coalesce(current_setting('test.daily_requests', true), '')
                      || p_endpoint || ' ' || p_uid || ' ' || p_store || ';',
                    true);
  select 9374000000 + p_uid % 1000;
$$;
create function pg_temp.requests() returns text language sql as $$
  select coalesce(current_setting('test.daily_requests', true), '');
$$;
create function pg_temp.forget() returns void language sql as $$
  select set_config('test.daily_requests', '', true);
$$;

-- pg_net's answer table, where the harness has no pg_net. Nothing answers here:
-- answers are settled by hand, and an unanswered request times out.
do $$
begin
  if to_regclass('net._http_response') is null then
    create table net._http_response (id bigint, status_code int, content text,
                                     timed_out boolean, error_msg text);
  end if;
end;
$$;

-- ------------------------------------------------------------------- the shape
select hasnt_column('internal', 'site_daily', 'inflight_request',
  'there is no one request in the air for the whole site any more');
select has_column('internal', 'site_daily_steps', 'request_id',
  'each step keeps its own request');
select is((select start_after_minutes from internal.site_daily), 130,
  'the day''s run starts at 02:10 UTC, after the store''s day turns');
select ok(
  (select prosrc like '%''15 seconds''%' from pg_proc
    where oid = 'internal.set_site_daily_running(boolean, text)'::regprocedure),
  'turned on, it ticks every 15 seconds');
select ok(not has_function_privilege('authenticated', 'internal.site_daily_tick()', 'execute'),
  'nobody signed in runs a tick');

-- ------------------------------------------------------------- several at once
select internal.set_site_daily_running(true);
update internal.site_daily set start_after_minutes = 0, max_parallel = 3 where singleton;

select is(internal.site_daily_tick(), 3, 'three characters are read at once (max_parallel 3)');
select is(pg_temp.requests(),
  'gettask_new.php 9374000000000001 global;gettask_new.php 9374000000000002 global;'
  || 'gettask_new.php 9374000000000003 global;',
  'each one''s first read, the longest waiting first');
select is(
  (select count(*)::int from internal.site_daily_steps
    where status = 'sent' and request_id = 9374000000 + game_uid % 1000),
  3, 'each request id is kept on its own step');

select pg_temp.forget();
select is(internal.site_daily_tick(), 0, 'nothing more while three are in the air');

-- ------------------------------------------------ one at a time per character
select internal.site_daily_settle(
  (select step_id from internal.site_daily_steps
    where game_uid = 9374000000000001 and status = 'sent'),
  200, '{"code":0}', false, null);
select is(internal.site_daily_tick(), 1, 'an answer frees a place');
select is(pg_temp.requests(), 'getuser.php 9374000000000001 global;',
  'and the character that has waited longest sends its next read');
select is(
  (select max(c)::int from (select count(*) as c from internal.site_daily_steps
                             where status = 'sent' group by game_uid) x),
  1, 'no character ever has two requests in the air');

select pg_temp.forget();
update internal.site_daily set max_parallel = 10 where singleton;
select is(internal.site_daily_tick(), 1, 'with room, the fourth character starts');
select is(pg_temp.requests(), 'gettask_new.php 9374000000000004 vn;',
  'on its own store');

-- ----------------------------------------------------- no answer for 3 minutes
select pg_temp.forget();
update internal.site_daily_steps
   set sent_at = now() - interval '4 minutes'
 where game_uid = 9374000000000002 and status = 'sent';
select is(internal.site_daily_tick(), 1, 'a request nobody answered gives up after 3 minutes');
select is(
  (select status || '/' || error from internal.site_daily_steps
    where game_uid = 9374000000000002 and seq = 1),
  'failed/no answer recorded by pg_net', 'as a failed read, saying why');
select is(pg_temp.requests(), 'getuser.php 9374000000000002 global;',
  'and that character goes on to its next read');

-- ----------------------------------------------------- taken off mid-run
delete from internal.site_daily_players where game_uid = 9374000000000003;
select internal.site_daily_tick();
select is(
  (select count(*)::int from internal.site_daily_steps
    where game_uid = 9374000000000003 and status = 'skipped' and error = 'taken off the list'),
  6, 'a character taken off the list has the rest of its run skipped at once');

-- ----------------------------------------------------------- the store says no
select internal.site_daily_settle(
  (select step_id from internal.site_daily_steps
    where game_uid = 9374000000000004 and status = 'sent'),
  403, 'Forbidden', false, null);
select ok(
  (select not enabled from internal.site_daily)
  and not exists (select 1 from internal.site_daily_steps where status in ('pending', 'sent')),
  'a 403 for one character stops everyone''s reads');
select is(internal.site_daily_tick(), 0, 'and nothing goes out after');

select * from finish();
rollback;
