-- 0375: after the day's reads, claim what the store says is ready, for the
-- characters whose owners chose that - and nothing that spends.
begin;
create extension if not exists pgtap with schema extensions;

select plan(26);

-- --------------------------------------------------------------- fixtures
update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count)
values ('00000000-0000-4000-8000-000000375a01', 580, 'ext-375', 'Claims375', true, 5);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_id": "00000000-0000-4000-8000-000000375a01"}');
select public.resolve_own_alliance();

insert into public.players (player_id, server_id, game_uid, current_name, power, hq_level) values
  ('00000000-0000-4000-8000-000000375b01', 580, 9375000000000001, 'ClaimA', 90, 30),
  ('00000000-0000-4000-8000-000000375b02', 580, 9375000000000002, 'ReadB', 80, 29),
  ('00000000-0000-4000-8000-000000375b03', 580, 9375000000000003, 'StopC', 70, 28),
  ('00000000-0000-4000-8000-000000375b04', 580, 9375000000000004, 'NotInD', 60, 27),
  ('00000000-0000-4000-8000-000000375b05', 580, 9375000000000005, 'TheirsE', 50, 26);

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-000000375d01', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'claims-member@test.invalid'),
  ('00000000-0000-4000-8000-000000375d02', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'claims-officer@test.invalid');
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-000000375d01', 'member', 'claims member'),
  ('00000000-0000-4000-8000-000000375d02', 'officer', 'claims officer');
insert into public.user_players (player_id, user_id) values
  ('00000000-0000-4000-8000-000000375b01', '00000000-0000-4000-8000-000000375d01'),
  ('00000000-0000-4000-8000-000000375b02', '00000000-0000-4000-8000-000000375d01'),
  ('00000000-0000-4000-8000-000000375b03', '00000000-0000-4000-8000-000000375d01'),
  ('00000000-0000-4000-8000-000000375b04', '00000000-0000-4000-8000-000000375d01'),
  ('00000000-0000-4000-8000-000000375b05', '00000000-0000-4000-8000-000000375d02');

-- Made-up keys.
insert into public.gift_player_keys (alliance_id, game_uid, player_uuid, store) values
  ('00000000-0000-4000-8000-000000375a01', 9375000000000001, '4c3b2a19-0f1e-4d2c-8b3a-49586a7b8c01', 'global'),
  ('00000000-0000-4000-8000-000000375a01', 9375000000000002, '4c3b2a19-0f1e-4d2c-8b3a-49586a7b8c02', 'global'),
  ('00000000-0000-4000-8000-000000375a01', 9375000000000003, '4c3b2a19-0f1e-4d2c-8b3a-49586a7b8c03', 'global'),
  ('00000000-0000-4000-8000-000000375a01', 9375000000000004, '4c3b2a19-0f1e-4d2c-8b3a-49586a7b8c04', 'global'),
  ('00000000-0000-4000-8000-000000375a01', 9375000000000005, '4c3b2a19-0f1e-4d2c-8b3a-49586a7b8c05', 'global');

create function pg_temp.act_as(who uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
$$;

-- No network here: each request is recorded instead of sent (rolled back).
create or replace function internal.site_daily_http(
  p_endpoint text, p_uid bigint, p_key uuid, p_lang text, p_store text)
returns bigint language sql as $$
  select set_config('test.daily_requests',
                    coalesce(current_setting('test.daily_requests', true), '')
                      || p_endpoint || ';', true);
  select 9375000000 + p_uid % 1000;
$$;
create or replace function internal.site_daily_claim_http(
  p_endpoint text, p_uid bigint, p_key uuid, p_lang text, p_store text, p_params jsonb)
returns bigint language sql as $$
  select set_config('test.daily_requests',
                    coalesce(current_setting('test.daily_requests', true), '')
                      || p_endpoint || ' ' || p_params::text || ';', true);
  select 9375000000 + p_uid % 1000;
$$;
create function pg_temp.requests() returns text language sql as $$
  select coalesce(current_setting('test.daily_requests', true), '');
$$;
create function pg_temp.forget() returns void language sql as $$
  select set_config('test.daily_requests', '', true);
$$;

-- The store's answers, shaped like the reads of 2026-12-07 (values made up):
-- today is day 3 and ready, day 2 was missed; level 8, its weekly package and
-- member grades 5 and 8 unclaimed, 9 not reached; weekly gold waiting; two
-- missions ready, one not done, one claimed, one with an id we never send.
create function pg_temp.answer(p_endpoint text, p_seq int) returns text language sql as $$
  select case
    when p_endpoint = 'getday7_new.php' then
      '{"n":3,"reward":[{"day":1,"status":2},{"day":2,"status":-1},{"day":3,"status":1},'
      || '{"day":4,"status":0}]}'
    when p_endpoint = 'getvip.php' then
      '{"vlevel":8,"getgoldtime":0,"ptgold":120,'
      || '"rewardWeekConfig":[{"id":7,"status":0},{"id":8,"status":0},{"id":9,"status":0}],'
      || '"rewardForeverConfig":[{"id":4,"status":1},{"id":5,"status":0},{"id":8,"status":0},'
      || '{"id":9,"status":0}]}'
    when p_endpoint = 'gettask_new.php' and p_seq = 7 then
      '[{"id":"login","status":1},{"id":"viewshop","status":1},{"id":"buy1000","status":0},'
      || '{"id":"first2000","status":2},{"id":"bad id","status":1}]'
    else '{"code":0}'
  end;
$$;

-- Every read of a character's run comes back, in order.
create function pg_temp.read_all(p_uid bigint) returns void language plpgsql as $$
declare
  r record;
begin
  for r in select step_id, endpoint, seq from internal.site_daily_steps
            where game_uid = p_uid and seq <= 7 order by step_id
  loop
    perform internal.site_daily_settle(r.step_id, 200, pg_temp.answer(r.endpoint, r.seq),
                                       false, null);
  end loop;
end;
$$;

create function pg_temp.queued(p_uid bigint) returns text language sql as $$
  select coalesce(string_agg(endpoint || coalesce(' ' || params::text, ''), '; ' order by step_id), '')
    from internal.site_daily_steps where game_uid = p_uid and seq >= 8;
$$;

-- ------------------------------------------------------------------- the shape
select has_column('internal', 'site_daily_players', 'claim',
  'each character has its own choice to claim');
select ok(
  not has_function_privilege('authenticated',
        'internal.site_daily_claim_http(text, bigint, uuid, text, text, jsonb)', 'execute')
  and not has_function_privilege('authenticated',
        'internal.site_daily_claim_body(text, bigint, uuid, text, jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'internal.site_daily_plan_claims(bigint)', 'execute'),
  'nobody signed in sends or plans a claim');
select ok(not has_function_privilege('anon', 'public.set_my_site_daily_claim(bigint, boolean)', 'execute'),
  'nobody signed out turns claiming on');

-- --------------------------------------------------------- only these claims
create function pg_temp.body(p_endpoint text, p_params jsonb) returns jsonb language sql as $$
  select internal.site_daily_claim_body(p_endpoint, 9375000000000001,
           '4c3b2a19-0f1e-4d2c-8b3a-49586a7b8c01', 'en', p_params)
         - 'uid' - 'uuid' - 'fromkoc' - 'lang';
$$;

select is(pg_temp.body('sendday7_new.php', '{"day":3}'), '{"day":3,"dtype":0}'::jsonb,
  'a check-in is today''s day with dtype 0');
select throws_ok($$ select pg_temp.body('sendday7_new.php', '{"day":2,"dtype":1}') $$, '22023', null,
  'never dtype 1, which makes a missed day up with points');
select throws_ok($$ select pg_temp.body('sendday7_new.php', '{"day":8}') $$, '22023', null,
  'nor a day outside 1-7');
select is(pg_temp.body('sendtask_new.php', '{"type":"login"}'), '{"type":"login"}'::jsonb,
  'a mission claim is its id');
select throws_ok($$ select pg_temp.body('sendtask_new.php', '{"type":"x\"; drop"}') $$, '22023', null,
  'and only an id of letters, digits and underscores');
select is(pg_temp.body('sendvip.php', '{"vlevel":8,"type":"week"}'),
  '{"vlevel":8,"type":"week"}'::jsonb, 'a member-center claim is a level and week or forever');
select throws_ok($$ select pg_temp.body('sendvip.php', '{"vlevel":16,"type":"week"}') $$, '22023', null,
  'not a level above 15');
select throws_ok($$ select pg_temp.body('sendvip.php', '{"vlevel":4,"type":"month"}') $$, '22023', null,
  'nor another kind of package');
select is(pg_temp.body('sendptgold.php', '{}'), '{}'::jsonb, 'the weekly gold takes nothing more');
select throws_ok($$ select pg_temp.body('sendshop.php', '{}') $$, '22023', null,
  'and nothing that buys can be sent');

-- ------------------------------------------------------- the member's choice
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000375d01');
select public.set_my_site_daily(9375000000000001, true);
select public.set_my_site_daily(9375000000000002, true);
select public.set_my_site_daily(9375000000000003, true);

select is(
  (select string_agg(name || ':' || joined || ':' || claim, ' ' order by name) from public.my_site_daily()),
  'ClaimA:true:false NotInD:false:false ReadB:true:false StopC:true:false',
  'opting in reads only: claiming is off until the member turns it on');
select throws_ok($$ select public.set_my_site_daily_claim(9375000000000005, true) $$, '42501', null,
  'not for a character linked to someone else');
select throws_ok($$ select public.set_my_site_daily_claim(9375000000000004, true) $$, '22023', null,
  'not for a character that is not opted in to the reads');
select public.set_my_site_daily_claim(9375000000000001, true);
select public.set_my_site_daily_claim(9375000000000003, true);
select is((select claim from public.my_site_daily() where game_uid = 9375000000000001), true,
  'the member turns claiming on for one character');
reset role;

-- --------------------------------------------------------------- the run
select internal.set_site_daily_running(true);
select internal.site_daily_run_now();
select pg_temp.read_all(9375000000000001);
select pg_temp.read_all(9375000000000002);
select pg_temp.read_all(9375000000000003);

select is(pg_temp.queued(9375000000000002), '',
  'a character that only reads gets no claims');
select is(pg_temp.queued(9375000000000001),
  'sendday7_new.php {"day": 3}; sendtask_new.php {"type": "login"}; '
  || 'sendtask_new.php {"type": "viewshop"}; sendvip.php {"type": "week", "vlevel": 8}; '
  || 'sendvip.php {"type": "forever", "vlevel": 5}; sendvip.php {"type": "forever", "vlevel": 8}; '
  || 'sendptgold.php {}; gettask_new.php; getday7_new.php; getvip.php',
  'after its last read: today''s check-in, the ready missions, its week, the grades it reached, '
  || 'the gold, then three reads to show what they did');
select is(
  internal.site_daily_plan_claims(
    (select step_id from internal.site_daily_steps where game_uid = 9375000000000001 and seq = 7)),
  0, 'planned once a run');

-- ------------------------------------------------- the owner changes their mind
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000375d01');
select public.set_my_site_daily_claim(9375000000000003, false);
reset role;

select pg_temp.forget();
select is(internal.site_daily_tick(), 1, 'one claim goes out');
select is(
  (select count(*)::int from internal.site_daily_steps
    where game_uid = 9375000000000003 and seq >= 8
      and status = 'skipped' and error = 'claiming turned off'),
  10, 'turning claiming off skips the character''s queued claims and the reads after them');
select is(pg_temp.requests(), 'sendday7_new.php {"day": 3};',
  'the check-in first, through the claim sender');

select internal.site_daily_settle(
  (select step_id from internal.site_daily_steps where game_uid = 9375000000000001 and status = 'sent'),
  200, '{"code":0}', false, null);
select pg_temp.forget();
select internal.site_daily_tick();
select is(pg_temp.requests(), 'sendtask_new.php {"type": "login"};',
  'then the next claim, one at a time');
select internal.site_daily_settle(
  (select step_id from internal.site_daily_steps where game_uid = 9375000000000001 and status = 'sent'),
  200, '{"code":1,"message":"already claimed"}', false, null);

-- ----------------------------------------------------------- what officers see
set local role authenticated;
select pg_temp.act_as('00000000-0000-4000-8000-000000375d02');
select is(
  (select players || '/' || claimers from public.site_daily_status()),
  '3/1', 'officers see how many opted in and how many of them claim');
select is(
  (select last_run_done || ' read, ' || last_run_claimed || ' claimed, '
          || last_run_failed || ' failed, ' || last_run_waiting || ' waiting'
     from public.site_daily_status()),
  '23 read, 1 claimed, 1 failed, 8 waiting',
  'and the run in numbers: a claim the store refused counts as failed '
  || '(the two that claim also read the Value Pass, 0396)');
reset role;

select * from finish();
rollback;
