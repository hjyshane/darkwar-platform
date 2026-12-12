-- 0376: a character's run is not started again while it is still going, and
-- its claims are never planned twice.
begin;
create extension if not exists pgtap with schema extensions;

select plan(6);

-- --------------------------------------------------------------- fixtures
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count)
values ('00000000-0000-4000-8000-000000376a01', 580, 'ext-376', 'Once376', false, 1);

-- A made-up key.
insert into public.gift_player_keys (alliance_id, game_uid, player_uuid, store) values
  ('00000000-0000-4000-8000-000000376a01', 9376000000000001, '3b2a1908-fe1d-4c2b-9a39-48576a6b7c01', 'global');
select internal.site_daily_add_player(9376000000000001);
update internal.site_daily_players set claim = true where game_uid = 9376000000000001;

-- No network here.
create or replace function internal.site_daily_http(
  p_endpoint text, p_uid bigint, p_key uuid, p_lang text, p_store text)
returns bigint language sql as $$ select 9376000001::bigint; $$;
create or replace function internal.site_daily_claim_http(
  p_endpoint text, p_uid bigint, p_key uuid, p_lang text, p_store text, p_params jsonb)
returns bigint language sql as $$ select 9376000002::bigint; $$;

-- Two missions ready in the last read; nothing else.
create function pg_temp.read_all(p_run timestamptz) returns void language plpgsql as $$
declare
  r record;
begin
  for r in select step_id, seq from internal.site_daily_steps
            where game_uid = 9376000000000001 and run_at = p_run and seq <= 7 order by step_id
  loop
    perform internal.site_daily_settle(r.step_id, 200,
      case when r.seq = 7 then '[{"id":"login","status":1},{"id":"viewshop","status":1}]'
           else '{"code":0}' end,
      false, null);
  end loop;
end;
$$;

select internal.set_site_daily_running(true);

-- ------------------------------------------------------------ one run at a time
select is(internal.site_daily_run_now(), 8,
  'a run queues the character''s eight reads (seven, and the Value Pass for one that claims, 0396)');
select is(internal.site_daily_run_now(), 0,
  'run again while those are queued, it queues nothing for that character');

select pg_temp.read_all((select max(run_at) from internal.site_daily_steps
                          where game_uid = 9376000000000001));
select is(internal.site_daily_run_now(), 0,
  'nor while its claims are still to go out');
select is(
  (select count(*)::int from internal.site_daily_steps
    where game_uid = 9376000000000001 and seq = 8),
  2, 'so each ready reward is planned once');

-- ------------------------------- a last read from another run, claims still queued
insert into internal.site_daily_steps
  (run_at, alliance_id, game_uid, seq, endpoint, status, done_at, http_status, answer)
values (now() - interval '1 minute', '00000000-0000-4000-8000-000000376a01', 9376000000000001,
        7, 'gettask_new.php', 'done', now(), 200,
        '[{"id":"login","status":1},{"id":"viewshop","status":1}]');
select is(
  internal.site_daily_plan_claims(
    (select step_id from internal.site_daily_steps
      where game_uid = 9376000000000001 and seq = 7 and run_at = now() - interval '1 minute')),
  0, 'another run''s last read plans nothing while claims are queued');

-- ------------------------------------------------------- after the run is over
update internal.site_daily_steps set status = 'done', done_at = now(), http_status = 200
 where game_uid = 9376000000000001 and status in ('pending', 'sent');
select is(internal.site_daily_run_now(), 8, 'once the run is over, a new one can start');

select * from finish();
rollback;
