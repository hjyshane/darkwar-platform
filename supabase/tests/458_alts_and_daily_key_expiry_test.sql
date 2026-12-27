-- 0458: a daily run that the store refuses marks the key, once both of its answers
-- to a dead login are in; and a member adds their own scanned character to the
-- account they are signed in to, from our rosters only.
begin;
create extension if not exists pgtap with schema extensions;

select plan(47);

update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count)
values
  ('00000000-0000-4000-8000-000000458a01', 580, 'ext-458-p', 'AltPrimary', true, 6),
  ('00000000-0000-4000-8000-000000458a02', 580, 'ext-458-o', 'AltOther', false, 1);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_id": "00000000-0000-4000-8000-000000458a01"}');
select public.resolve_own_alliance();

-- 1 a member's main, 2 their alt, 3 somebody else's, 4 with a game-made account of
-- its own, 5 on another alliance's roster, 6 a free one, 7 that left us.
insert into public.players (player_id, server_id, game_uid, current_name, power, current_alliance_id)
select ('00000000-0000-4000-8000-000000458b0' || i)::uuid, 580, 9458000000000000 + i, 'Alt' || i, 90,
       case when i <> 5 then '00000000-0000-4000-8000-000000458a01'::uuid end
  from generate_series(1, 7) i;
insert into public.collectors (collector_id, name)
values ('00000000-0000-4000-8000-000000458c01', 'alts probe');
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, member_rank, hq_level, power, presence_redacted)
select '00000000-0000-4000-8000-000000458c02', 'al.rank', 'test', 'test:458:roster:' || i,
       '2026-12-01T10:00:00Z', '00000000-0000-4000-8000-000000458c01', 580,
       case when i = 5 then '00000000-0000-4000-8000-000000458a02'::uuid
            else '00000000-0000-4000-8000-000000458a01'::uuid end,
       580, ('00000000-0000-4000-8000-000000458b0' || i)::uuid, 9458000000000000 + i, 'Alt' || i,
       1, 30, 10, false
  from generate_series(1, 6) i;

-- 1 the member, 2 another member, 3 made by the game for character 4, 4 a viewer,
-- 5 an admin, 6 a member with no character yet, 7 a community account.
insert into auth.users (id, instance_id, aud, role, email)
select ('00000000-0000-4000-8000-000000458d0' || i)::uuid, '00000000-0000-0000-0000-000000000000',
       'authenticated', 'authenticated', 'alts-' || i || '@test.invalid'
  from generate_series(1, 7) i;
insert into public.app_users (user_id, role, display_name, player_id)
select ('00000000-0000-4000-8000-000000458d0' || i)::uuid,
       (case i when 4 then 'viewer' when 5 then 'admin' when 7 then 'community'
               else 'member' end)::public.app_role,
       'U' || i,
       case i when 1 then '00000000-0000-4000-8000-000000458b01'::uuid
              when 2 then '00000000-0000-4000-8000-000000458b03'::uuid end
  from generate_series(1, 7) i;
insert into internal.game_logins (game_uid, user_id, made_account)
values (9458000000000004, '00000000-0000-4000-8000-000000458d03', true);

-- ---------------------------------------------------------------- the add
create function pg_temp.add(p_char int, p_user int) returns text language plpgsql as $$
declare v_token uuid := gen_random_uuid(); v text;
begin
  perform public.game_login_issue(v_token, 'global');
  select outcome || '/' || coalesce(name, '-') into v
    from public.game_login_add(v_token, 9458000000000000 + p_char, gen_random_uuid(),
                               ('00000000-0000-4000-8000-000000458d0' || p_user)::uuid);
  return v;
end $$;
create function pg_temp.owner(p_char int) returns text language sql as $$
  select right(user_id::text, 1) from public.user_players
   where player_id = ('00000000-0000-4000-8000-000000458b0' || p_char)::uuid;
$$;

select ok(
  not has_function_privilege('anon', 'public.game_login_add(uuid, bigint, uuid, uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.game_login_add(uuid, bigint, uuid, uuid)', 'execute')
  and has_function_privilege('service_role', 'public.game_login_add(uuid, bigint, uuid, uuid)', 'execute'),
  'NEGATIVE: only the Edge Function adds: it is who checks whose session asks');
select ok(not has_function_privilege('authenticated', 'internal.site_daily_mark_dead_key(bigint)', 'execute'),
  'NEGATIVE: nobody signed in marks a key');

select is(
  (select outcome from public.game_login_add(gen_random_uuid(), 9458000000000002, gen_random_uuid(),
     '00000000-0000-4000-8000-000000458d01')),
  'expired', 'NEGATIVE: a token the function never got from the store adds nothing');
select is(pg_temp.add(2, 1), 'added/Alt2', 'a member adds an alt on our roster');
select is(pg_temp.owner(2), '1', 'it is on their account');
select is((select player_id from public.app_users where user_id = '00000000-0000-4000-8000-000000458d01'),
  '00000000-0000-4000-8000-000000458b01'::uuid, 'their main character stays');
select is((select count(*) from public.gift_player_keys
            where game_uid = 9458000000000002 and alliance_id = '00000000-0000-4000-8000-000000458a01'
              and expired_at is null), 1::bigint, 'and the scan is its Gift Center key');
select is(pg_temp.add(2, 1), 'already/Alt2', 'a second scan says it is there already');

create function pg_temp.scan(i int) returns text language plpgsql as $$
declare v_token uuid := gen_random_uuid(); v text;
begin
  perform public.game_login_issue(v_token, 'global');
  select outcome into v
    from public.game_login_resolve(v_token, 9458000000000000 + i, gen_random_uuid());
  return v;
end $$;
select is(pg_temp.scan(2), 'taken', 'NEGATIVE: an added character does not sign in to the account');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000458d01"}', true);
set local role authenticated;
select lives_ok($$ select public.set_game_sign_in(9458000000000002, true) $$,
  'until its owner turns that on: the scan was the confirmation');
reset role;
select set_config('request.jwt.claims', '{}', true);
select is(pg_temp.scan(2), 'existing', 'and then it does');

select is(pg_temp.add(3, 1), 'taken/Alt3', 'NEGATIVE: not one another account has');
select is(pg_temp.owner(3), '2', 'which keeps it');
select is(pg_temp.add(4, 1), 'taken/Alt4', 'NEGATIVE: nor one with a game-made account of its own');
select is(pg_temp.owner(4), null, 'and nothing is linked');
select is((select user_id from internal.game_logins where game_uid = 9458000000000004),
  '00000000-0000-4000-8000-000000458d03'::uuid, 'its account keeps its way in');
select is(pg_temp.add(5, 1), 'not_on_roster/Alt5', 'NEGATIVE: a member adds nobody from another alliance');
select is(pg_temp.add(7, 1), 'not_on_roster/Alt7',
  'NEGATIVE: nor one that left us, whatever its last known alliance says');
select is(pg_temp.add(9, 1), 'not_on_roster/-', 'NEGATIVE: nor one never seen');
select is(pg_temp.add(6, 4), 'not_member/Alt6', 'NEGATIVE: a viewer adds nothing');
select is(pg_temp.add(6, 7), 'not_member/Alt6', 'NEGATIVE: nor a community account');
select is((select count(*) from public.user_players
            where player_id in ('00000000-0000-4000-8000-000000458b05', '00000000-0000-4000-8000-000000458b06',
                                '00000000-0000-4000-8000-000000458b07')), 0::bigint,
  'none of those left a link');
select is((select count(*) from public.gift_player_keys
            where game_uid in (9458000000000005, 9458000000000006, 9458000000000007)), 0::bigint,
  'nor a key');
select is(pg_temp.add(5, 5), 'added/Alt5', 'an admin adds their own from anywhere');
select is((select count(*) from public.gift_player_keys k
             join public.gift_extra_players e using (alliance_id, game_uid)
            where k.game_uid = 9458000000000005 and k.alliance_id = '00000000-0000-4000-8000-000000458a01'),
  1::bigint, 'and its key is kept with a saved ID, being on no roster of ours');
select is(pg_temp.add(6, 6), 'added/Alt6', 'a member with no character adds their first');
select is((select player_id from public.app_users where user_id = '00000000-0000-4000-8000-000000458d06'),
  '00000000-0000-4000-8000-000000458b06'::uuid, 'which is then their main');
select is(pg_temp.scan(6), 'existing', 'and signs in, as a main character does');

-- Account 2's main is confirmed only by a code its own key claimed.
insert into public.gift_player_keys (alliance_id, game_uid, player_uuid, added_by)
values ('00000000-0000-4000-8000-000000458a01', 9458000000000003, gen_random_uuid(),
        '00000000-0000-4000-8000-000000458d02');
insert into public.gift_codes (code, status) values ('CONFIRM458', 'working');
insert into public.gift_code_claims (code_id, alliance_id, game_uid, status, started_at)
select c.code_id, k.alliance_id, k.game_uid, 'done', k.updated_at + interval '1 minute'
  from public.gift_player_keys k cross join public.gift_codes c
 where c.code = 'CONFIRM458' and k.game_uid = 9458000000000003;
select is(pg_temp.add(3, 2), 'already/Alt3', 'scanning your own main renews its key');
select is(pg_temp.scan(3), 'existing', 'and does not lose the proof it signs in by');

select is((select string_agg(role::text, ',' order by user_id) from public.app_users
            where user_id in ('00000000-0000-4000-8000-000000458d01', '00000000-0000-4000-8000-000000458d04')),
  'member,viewer', 'nobody''s role changed');

do $$
declare v_token uuid := '00000000-0000-4000-8000-000000458e01';
begin
  perform public.game_login_issue(v_token, 'global');
  perform public.game_login_add(v_token, 9458000000000005, gen_random_uuid(),
                                '00000000-0000-4000-8000-000000458d01');
end $$;
select is((select outcome from public.game_login_add('00000000-0000-4000-8000-000000458e01',
             9458000000000001, gen_random_uuid(), '00000000-0000-4000-8000-000000458d01')),
  'expired', 'NEGATIVE: a ticket is used once, refused or not');

-- ------------------------------------------------------------ the daily run
delete from public.gift_player_keys where alliance_id = '00000000-0000-4000-8000-000000458a01';
insert into public.gift_player_keys (alliance_id, game_uid, player_uuid, store)
select '00000000-0000-4000-8000-000000458a01', 9458000000000000 + i, gen_random_uuid(), 'global'
  from generate_series(1, 4) i;
delete from internal.site_daily_steps where true;
delete from internal.site_daily_players where true;
select internal.site_daily_add_player(9458000000000000 + i) from generate_series(1, 4) i;
update internal.site_daily_players set claim = true where true;
create or replace function internal.site_daily_http(
  p_endpoint text, p_uid bigint, p_key uuid, p_lang text, p_store text)
returns bigint language sql as $$ select 9458000001::bigint; $$;
select internal.set_site_daily_running(true);
select internal.site_daily_run_now();

create function pg_temp.settle(p_char int, p_endpoint text, p_body text) returns void language sql as $$
  select internal.site_daily_settle(
    (select min(step_id) from internal.site_daily_steps
      where game_uid = 9458000000000000 + p_char and endpoint = p_endpoint
        and status in ('pending', 'sent')),
    200, p_body, false, null);
$$;
create function pg_temp.dead(p_char int) returns boolean language sql as $$
  select expired_at is not null from public.gift_player_keys
   where alliance_id = '00000000-0000-4000-8000-000000458a01' and game_uid = 9458000000000000 + p_char;
$$;

update internal.site_daily set last_ok_at = null, last_error = null where singleton;
select pg_temp.settle(1, 'gettask_new.php', '{"code":10006,"message":"system fail"}');
select is((select status || ': ' || error from internal.site_daily_steps
            where game_uid = 9458000000000001 and http_status = 200),
  'failed: the store refused this login (10006)', 'a refusal is a failed request, HTTP 200 or not');
select ok((select last_ok_at is null and last_error like 'the store refused%' from internal.site_daily),
  'and the run does not call it a success');
select is(pg_temp.dead(1), false, 'one refusal alone does not cost anybody their key');
select pg_temp.settle(1, 'getuser.php', '{"code":-1}');
select is(pg_temp.dead(1), true, 'with the scan lookup saying so too, the key is expired');
select is(internal.site_daily_tick() > 0, true, 'the next tick sends the others''');
select is((select string_agg(distinct status || ':' || error, ',') from internal.site_daily_steps
            where game_uid = 9458000000000001 and http_status is null),
  'skipped:the key is gone or expired', 'and skips the rest of this one''s');

select pg_temp.settle(2, 'getuser.php', '{"code":0}');
select pg_temp.settle(2, 'getshop.php', '{"code":10006}');
select pg_temp.settle(2, 'getday7_new.php', '{"code":10006}');
select is(pg_temp.dead(2), false, 'a store in trouble, the login still good: no key is marked');

select pg_temp.settle(4, 'gettask_new.php', '[{"id":"login","status":1}]');
select pg_temp.settle(4, 'getuser.php', '{"code":0,"result":{"level":3}}');
select pg_temp.settle(4, 'getday7_new.php', '{"n":3,"reward":[{"day":3,"status":1}]}');
select pg_temp.settle(4, 'gettask_new.php', '{"code":10006}');
select is((select string_agg(endpoint, ' ' order by step_id) from internal.site_daily_steps
            where game_uid = 9458000000000004 and seq = 8), 'sendday7_new.php',
  'only the last read refused: what the others found ready is still claimed');
select is((select status from internal.site_daily_steps
            where game_uid = 9458000000000004 and seq = 7 and endpoint = 'gettask_new.php'),
  'failed', 'and that read is a failure');

select pg_temp.settle(3, 'gettask_new.php', '{"code":10006}');
update public.gift_player_keys set player_uuid = gen_random_uuid(), updated_at = now() + interval '1 second'
 where game_uid = 9458000000000003;
select pg_temp.settle(3, 'getuser.php', '{"code":-1}');
select is(pg_temp.dead(3), false, 'NEGATIVE: a key linked again since was not the one refused');

select pg_temp.settle(4, 'getshop.php', '{"code":0}');
select is((select count(*) from internal.site_daily_steps
            where game_uid = 9458000000000004 and status = 'done' and error is null), 4::bigint,
  'ordinary answers are done as before');
select ok((select last_ok_at is not null and last_error is null from internal.site_daily),
  'and are the run''s last success');
select is((select count(*) from internal.site_daily_steps where answer ->> 'code' = '-1'
             and endpoint = 'getuser.php' and status = 'failed'), 2::bigint,
  'both lookups that found no login count as failed');
select is((select count(*) from internal.gift_expired_keys_unannounced()
            where game_uid = 9458000000000001), 1::bigint,
  'and the Discord alert picks the dead key up the same day');
select is(pg_temp.dead(4), false, 'nobody else''s key was touched');

select * from finish();
rollback;
