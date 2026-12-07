-- 0376: site daily rewards - one run per character at a time, so a claim is
-- never planned twice.
--
-- WHY. The first claims (0375, 2026-12-07) all came back code 0 - and then went
-- out a second time. internal.site_daily_run_now() had been run twice while
-- the first run was still going. Each character takes one request at a time,
-- the lowest queued first, so the second run's reads went out BEFORE the first
-- run's claims, still saw every reward ready, and planned the same claims
-- again. The store answered those with HTTP 200 and no JSON - not code 0, so
-- nothing suggests a reward came twice - but it is a second round of requests
-- the store did not need, counted on the dashboard as failed claims.
--
-- WHAT.
--   * internal.site_daily_enqueue (the daily start and run_now) does not queue
--     reads for a character that still has a request queued or in the air.
--   * internal.site_daily_plan_claims also plans nothing while the character
--     has claims from another run still to go out.
-- A run_now still going at 02:10 UTC keeps that character out of the day's run;
-- run it again once it is over.
--
-- Every UPDATE/DELETE has a WHERE (hosted pg_safeupdate, 0253).

-- 0373's, skipping characters whose run is still going.
create or replace function internal.site_daily_enqueue()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_count int;
begin
  delete from internal.site_daily_steps where run_at < v_now - interval '30 days';

  insert into internal.site_daily_steps (run_at, alliance_id, game_uid, seq, endpoint)
  select v_now, p.alliance_id, p.game_uid, s.seq, s.endpoint
    from internal.site_daily_players p
    join public.gift_player_keys k
      on k.alliance_id = p.alliance_id and k.game_uid = p.game_uid
     and k.expired_at is null
   cross join (values (1, 'gettask_new.php'), (2, 'getuser.php'), (3, 'getuserhome.php'),
                      (4, 'getvip.php'), (5, 'getshop.php'), (6, 'getday7_new.php'),
                      (7, 'gettask_new.php')) as s(seq, endpoint)
   where internal.site_daily_url(k.store, s.endpoint) is not null
     and not (k.store = 'vn' and s.endpoint = 'getuserhome.php')
     -- A character whose run is still going is not started again (0376).
     and not exists (select 1 from internal.site_daily_steps x
                      where x.game_uid = p.game_uid and x.status in ('pending', 'sent'))
   order by p.game_uid, s.seq;
  get diagnostics v_count = row_count;

  update internal.site_daily
     set last_run_day = (v_now at time zone 'UTC')::date, updated_at = now()
   where singleton;
  return v_count;
end;
$$;

-- 0375's, and not while the character's earlier claims are still queued.
create or replace function internal.site_daily_plan_claims(p_step_id bigint)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  s internal.site_daily_steps%rowtype;
  v_day7 jsonb;
  v_vip jsonb;
  v_n int;
  v_level int;
  v_count int := 0;
  v_rows int;
begin
  select * into s from internal.site_daily_steps where step_id = p_step_id;
  if s.step_id is null or s.seq <> 7 or s.status <> 'done' or s.http_status is distinct from 200 then
    return 0;
  end if;
  if not exists (select 1 from internal.site_daily_players p
                  where p.alliance_id = s.alliance_id and p.game_uid = s.game_uid and p.claim) then
    return 0;
  end if;
  if exists (select 1 from internal.site_daily_steps x
              where x.run_at = s.run_at and x.game_uid = s.game_uid and x.seq >= 8) then
    return 0;
  end if;
  -- Nor while another run's claims for the character are still to go out
  -- (0376): those answers say what this run would claim again.
  if exists (select 1 from internal.site_daily_steps x
              where x.game_uid = s.game_uid and x.seq = 8 and x.status in ('pending', 'sent')) then
    return 0;
  end if;

  select x.answer into v_day7
    from internal.site_daily_steps x
   where x.run_at = s.run_at and x.game_uid = s.game_uid and x.seq <= 7
     and x.endpoint = 'getday7_new.php' and x.status = 'done' and x.http_status = 200
   order by x.step_id desc limit 1;
  select x.answer into v_vip
    from internal.site_daily_steps x
   where x.run_at = s.run_at and x.game_uid = s.game_uid and x.seq <= 7
     and x.endpoint = 'getvip.php' and x.status = 'done' and x.http_status = 200
   order by x.step_id desc limit 1;

  -- Attendance: today's entry, when it is ready (1). Never another day.
  if jsonb_typeof(v_day7 -> 'reward') = 'array' and coalesce(v_day7 ->> 'n', '') ~ '^[1-7]$' then
    v_n := (v_day7 ->> 'n')::int;
    insert into internal.site_daily_steps (run_at, alliance_id, game_uid, seq, endpoint, params)
    select s.run_at, s.alliance_id, s.game_uid, 8, 'sendday7_new.php',
           jsonb_build_object('day', r -> 'day')
      from jsonb_array_elements(v_day7 -> 'reward') r
     where jsonb_typeof(r) = 'object' and r ->> 'day' = v_n::text and r ->> 'status' = '1'
     limit 1;
    get diagnostics v_rows = row_count;
    v_count := v_count + v_rows;
  end if;

  -- Missions marked ready (1) in the last read.
  insert into internal.site_daily_steps (run_at, alliance_id, game_uid, seq, endpoint, params)
  select s.run_at, s.alliance_id, s.game_uid, 8, 'sendtask_new.php',
         jsonb_build_object('type', t -> 'id')
    from jsonb_array_elements(case when jsonb_typeof(s.answer) = 'array' then s.answer
                                   else '[]'::jsonb end) t
   where jsonb_typeof(t) = 'object'
     and t ->> 'status' = '1'
     and jsonb_typeof(t -> 'id') = 'string'
     and t ->> 'id' ~ '^[A-Za-z0-9_]{1,40}$'
   order by t ->> 'id'
   limit 20;
  get diagnostics v_rows = row_count;
  v_count := v_count + v_rows;

  -- Member center: this week's package of the character's own level, every
  -- member-grade package it has reached, and the weekly gold - each when the
  -- store shows it unclaimed.
  if coalesce(v_vip ->> 'vlevel', '') ~ '^[0-9]{1,2}$' then
    v_level := least((v_vip ->> 'vlevel')::int, 15);

    if v_level >= 1 and exists (
      select 1 from jsonb_array_elements(case when jsonb_typeof(v_vip -> 'rewardWeekConfig') = 'array'
                                              then v_vip -> 'rewardWeekConfig' else '[]'::jsonb end) c
       where jsonb_typeof(c) = 'object' and c ->> 'id' = v_level::text and c ->> 'status' = '0'
    ) then
      insert into internal.site_daily_steps (run_at, alliance_id, game_uid, seq, endpoint, params)
      values (s.run_at, s.alliance_id, s.game_uid, 8, 'sendvip.php',
              jsonb_build_object('vlevel', v_level, 'type', 'week'));
      v_count := v_count + 1;
    end if;

    insert into internal.site_daily_steps (run_at, alliance_id, game_uid, seq, endpoint, params)
    select s.run_at, s.alliance_id, s.game_uid, 8, 'sendvip.php',
           jsonb_build_object('vlevel', (c ->> 'id')::int, 'type', 'forever')
      from jsonb_array_elements(case when jsonb_typeof(v_vip -> 'rewardForeverConfig') = 'array'
                                     then v_vip -> 'rewardForeverConfig' else '[]'::jsonb end) c
     where jsonb_typeof(c) = 'object'
       -- CASE, not AND: a WHERE clause does not promise its order.
       and case when c ->> 'id' ~ '^[0-9]{1,2}$' then (c ->> 'id')::int end
           between 1 and v_level
       and c ->> 'status' = '0'
     order by (c ->> 'id')::int
     limit 15;
    get diagnostics v_rows = row_count;
    v_count := v_count + v_rows;
  end if;

  if v_vip ->> 'getgoldtime' = '0'
     and coalesce(v_vip ->> 'ptgold', '') ~ '^[0-9]+(\.[0-9]+)?$'
     and (v_vip ->> 'ptgold')::numeric > 0 then
    insert into internal.site_daily_steps (run_at, alliance_id, game_uid, seq, endpoint, params)
    values (s.run_at, s.alliance_id, s.game_uid, 8, 'sendptgold.php', '{}'::jsonb);
    v_count := v_count + 1;
  end if;

  -- What the claims did, read back the same way.
  if v_count > 0 then
    insert into internal.site_daily_steps (run_at, alliance_id, game_uid, seq, endpoint)
    select s.run_at, s.alliance_id, s.game_uid, 9, e.endpoint
      from (values (1, 'gettask_new.php'), (2, 'getday7_new.php'), (3, 'getvip.php')) e(o, endpoint)
     order by e.o;
  end if;

  return v_count;
end;
$$;

-- ---------------------------------------------------------------------- grants
revoke execute on function internal.site_daily_enqueue() from public, anon, authenticated;
revoke execute on function internal.site_daily_plan_claims(bigint) from public, anon, authenticated;
