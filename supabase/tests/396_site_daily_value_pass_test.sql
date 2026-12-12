-- 0396: the store's Value Pass - read for characters that claim, on the global
-- store, and each available free cell claimed as the page claims it. Never the
-- paid tracks, never Claim All.
begin;
create extension if not exists pgtap with schema extensions;

select plan(18);

-- --------------------------------------------------------------- fixtures
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count)
values ('00000000-0000-4000-8000-000000396a01', 580, 'ext-396', 'Pass396', false, 3);

-- Made-up keys: one claims, one only reads, one claims on the VN store.
insert into public.gift_player_keys (alliance_id, game_uid, player_uuid, store) values
  ('00000000-0000-4000-8000-000000396a01', 9396000000000001, '2a190807-ed0c-4b1a-8928-37465a5b6c01', 'global'),
  ('00000000-0000-4000-8000-000000396a01', 9396000000000002, '2a190807-ed0c-4b1a-8928-37465a5b6c02', 'global'),
  ('00000000-0000-4000-8000-000000396a01', 9396000000000003, '2a190807-ed0c-4b1a-8928-37465a5b6c03', 'vn');
select internal.site_daily_add_player(9396000000000001);
select internal.site_daily_add_player(9396000000000002);
select internal.site_daily_add_player(9396000000000003);
update internal.site_daily_players set claim = true
 where game_uid in (9396000000000001, 9396000000000003);

-- ---------------------------------------------------------- only these bodies
create function pg_temp.body(p_params jsonb) returns jsonb language sql as $$
  select internal.site_daily_claim_body('sendwarpass.php', 9396000000000001,
           '2a190807-ed0c-4b1a-8928-37465a5b6c01', 'en', p_params)
         - 'uid' - 'uuid' - 'fromkoc' - 'lang';
$$;

select is(pg_temp.body('{"day":3,"tier":"free"}'), '{"day":3,"tier":"free"}'::jsonb,
  'a pass claim is one free cell: its day and the free tier');
select throws_ok($$ select pg_temp.body('{"day":3,"tier":"adv"}') $$, '22023', null,
  'never a paid track');
select throws_ok($$ select pg_temp.body('{"day":0,"tier":"all"}') $$, '22023', null,
  'never Claim All');
select throws_ok($$ select pg_temp.body('{"day":100,"tier":"free"}') $$, '22023', null,
  'nor a day outside 1-99');
select throws_ok($$ select pg_temp.body('{"day":3,"tier":"free","goodsId":"x"}') $$, '22023', null,
  'nor anything else alongside');
select throws_ok(
  $$ select internal.site_daily_http('sendwarpass.php', 9396000000000001,
       '2a190807-ed0c-4b1a-8928-37465a5b6c01', 'en', 'global') $$,
  '22023', null, 'and the reader cannot send it');

-- No network from here on: each request is recorded instead of sent (rolled back).
create or replace function internal.site_daily_http(
  p_endpoint text, p_uid bigint, p_key uuid, p_lang text, p_store text)
returns bigint language sql as $$ select 9396000001::bigint; $$;
create or replace function internal.site_daily_claim_http(
  p_endpoint text, p_uid bigint, p_key uuid, p_lang text, p_store text, p_params jsonb)
returns bigint language sql as $$ select 9396000002::bigint; $$;

create function pg_temp.reads(p_uid bigint) returns text language sql as $$
  select string_agg(endpoint, ' ' order by step_id)
    from internal.site_daily_steps where game_uid = p_uid and seq <= 7;
$$;
create function pg_temp.queued(p_uid bigint) returns text language sql as $$
  select coalesce(string_agg(endpoint || coalesce(' ' || params::text, ''), '; ' order by step_id), '')
    from internal.site_daily_steps where game_uid = p_uid and seq >= 8;
$$;

-- Every read of the character's run comes back, in order: nothing ready but
-- the pass.
create function pg_temp.read_all(p_uid bigint, p_pass text) returns void language plpgsql as $$
declare
  r record;
begin
  for r in select step_id, endpoint, seq from internal.site_daily_steps
            where game_uid = p_uid and seq <= 7 and status = 'pending' order by step_id
  loop
    perform internal.site_daily_settle(r.step_id, 200,
      case when r.endpoint = 'getwarpass.php' then p_pass
           when r.seq = 7 then '[]'
           else '{"code":0}' end,
      false, null);
  end loop;
end;
$$;

-- ------------------------------------------------------------------ the reads
select internal.set_site_daily_running(true);
select is(internal.site_daily_run_now(), 21, 'eight reads, seven, and six');

select is(pg_temp.reads(9396000000000001),
  'gettask_new.php getuser.php getuserhome.php getvip.php getshop.php getday7_new.php '
  || 'getwarpass.php gettask_new.php',
  'a character that claims has the pass read after the attendance, before the last read');
select is(pg_temp.reads(9396000000000002),
  'gettask_new.php getuser.php getuserhome.php getvip.php getshop.php getday7_new.php gettask_new.php',
  'one that only reads does not');
select is(pg_temp.reads(9396000000000003),
  'gettask_new.php getuser.php getvip.php getshop.php getday7_new.php gettask_new.php',
  'nor one on the VN store, whose pages have no Value Pass');
select is(
  (select max(seq) from internal.site_daily_steps
    where game_uid = 9396000000000001 and endpoint = 'getwarpass.php'),
  6, 'the last read is still seq 7, so it still plans the claims');

-- ----------------------------------------------------------------- the claims
-- Made-up answer: tier 1 claimed, 2 and 3 available (2 with a paid cell
-- available too), 4 locked, the fifth entry calling itself day 9, the sixth
-- with no free cell, the seventh with status "1" as a string (the page's
-- `1 === status` would not light it), the eighth with a null day.
select pg_temp.read_all(9396000000000001,
  '{"code":0,"curDay":8,"advUnlock":0,"supUnlock":0,"reward":['
  || '{"day":1,"free":{"status":2},"adv":{"status":0}},'
  || '{"day":2,"free":{"status":1},"adv":{"status":1}},'
  || '{"day":3,"free":{"status":1},"sup":{"status":1}},'
  || '{"day":4,"free":{"status":0}},'
  || '{"day":9,"free":{"status":1}},'
  || '{"day":6,"adv":{"status":1}},'
  || '{"day":7,"free":{"status":"1"}},'
  || '{"day":null,"free":{"status":1}}]}');

select is(pg_temp.queued(9396000000000001),
  'sendwarpass.php {"day": 2, "tier": "free"}; sendwarpass.php {"day": 3, "tier": "free"}; '
  || 'sendwarpass.php {"day": 8, "tier": "free"}; getwarpass.php',
  'each available free cell once, by position; no paid cell; an entry whose day '
  || 'disagrees with its place, one without a free cell and a status that is not the '
  || 'number 1 are skipped; a null day is its place; then the pass read back - and only '
  || 'the pass, since nothing else was claimed');
select is(
  (select string_agg(
            (internal.site_daily_claim_body(endpoint, 9396000000000001,
               '2a190807-ed0c-4b1a-8928-37465a5b6c01', 'en', params)
             - 'uid' - 'uuid' - 'fromkoc' - 'lang')::text, '; ' order by step_id)
     from internal.site_daily_steps
    where game_uid = 9396000000000001 and endpoint = 'sendwarpass.php'),
  '{"day": 2, "tier": "free"}; {"day": 3, "tier": "free"}; {"day": 8, "tier": "free"}',
  'and what is planned is what the claim body sends');

select pg_temp.read_all(9396000000000002, null);
select is(pg_temp.queued(9396000000000002), '', 'a character that only reads claims nothing');

-- An answer the page would not use plans nothing. (One transaction, one now():
-- each new run is told apart by clearing the last one.)
delete from internal.site_daily_steps where game_uid = 9396000000000001;
select internal.site_daily_run_now();
select pg_temp.read_all(9396000000000001,
  '{"code":1,"reward":[{"day":1,"free":{"status":1}}]}');
select is(pg_temp.queued(9396000000000001), '',
  'a pass answer with a code other than 0 plans nothing');

-- With other claims too, both sets of read-backs.
delete from internal.site_daily_steps where game_uid = 9396000000000001;
select internal.site_daily_run_now();
create or replace function pg_temp.read_all_with_mission(p_uid bigint) returns void
language plpgsql as $$
declare
  r record;
begin
  for r in select step_id, endpoint, seq from internal.site_daily_steps
            where game_uid = p_uid and seq <= 7 and status = 'pending' order by step_id
  loop
    perform internal.site_daily_settle(r.step_id, 200,
      case when r.endpoint = 'getwarpass.php'
             then '{"code":0,"reward":[{"day":1,"free":{"status":1}}]}'
           when r.seq = 7 then '[{"id":"login","status":1}]'
           else '{"code":0}' end,
      false, null);
  end loop;
end;
$$;
select pg_temp.read_all_with_mission(9396000000000001);
select is(pg_temp.queued(9396000000000001),
  'sendtask_new.php {"type": "login"}; sendwarpass.php {"day": 1, "tier": "free"}; '
  || 'gettask_new.php; getday7_new.php; getvip.php; getwarpass.php',
  'the pass after the other claims, and all four read back');

-- ------------------------------------------------------------- going out
select internal.site_daily_settle(
  (select step_id from internal.site_daily_steps
    where game_uid = 9396000000000001 and endpoint = 'sendtask_new.php'),
  200, '{"code":0}', false, null);
select is(
  (select status from internal.site_daily_steps
    where game_uid = 9396000000000001 and endpoint = 'sendwarpass.php'),
  'pending', 'the pass claim waits its turn');
update internal.site_daily_steps set status = 'done', http_status = 200
 where game_uid <> 9396000000000001 and status in ('pending', 'sent');
select internal.site_daily_tick();
select is(
  (select status from internal.site_daily_steps
    where game_uid = 9396000000000001 and endpoint = 'sendwarpass.php'),
  'sent', 'and goes out through the claim sender, one request at a time');

select * from finish();
rollback;
