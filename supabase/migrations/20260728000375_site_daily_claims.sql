-- 0375: site daily rewards, step two - CLAIM what the store says is ready, for
-- characters whose owners chose that, right after the day's reads.
--
-- WHY. 0372-0374 only read the store's reward pages. The first read after a
-- reset (Monday 2026-12-07, 02:10 UTC, four characters, nothing claimed by
-- hand) gave the values that were missing, and the store's own bundle
-- (assets_v2026-12-4, read in a browser window for 0372) says what each one
-- means:
--   * missions (gettask_new): 0 not done, 1 READY, 2 claimed. The page maps
--     {1: "can", 2: "done", 0: "undo"} and sends sendtask_new {type: id} only
--     for 1. "Browse the point shop" / "browse the member center" turned 0 -> 1
--     between the first and the last read of the run, so the reads complete
--     them.
--   * attendance (getday7_new): n = today's day of 7; today's entry 1 READY,
--     2 claimed, -1 missed. The page sends sendday7_new {day, dtype}, dtype 1
--     only for a missed day - that one makes the day up with the player's
--     points. Only today's entry, only when it is 1, only dtype 0.
--   * member center (getvip): a package is claimable when its status is 0 -
--     the page enables the button on `status === 0` and sets 1 after a claim
--     (the owner saw 1 = "already claimed" on 2026-12-06). Weekly: the
--     character's own level only (every week entry read 0 on Monday, and the
--     page marks rewardWeekConfig[level]). Member grade (rewardForeverConfig,
--     levels 4-15): every level the character has reached. The call is
--     sendvip {vlevel, type: 'week' | 'forever'}.
--   * weekly gold (getvip.getgoldtime / ptgold): the page enables the button
--     on getgoldtime === 0 and sends sendptgold with no arguments. Claimed
--     only then, and only when there is gold (ptgold > 0).
-- Every one of those is a claim of something given away. Nothing here buys,
-- spends points or pays: sendshop.php, payment pages and dtype 1 cannot be sent.
--
-- WHO. Claiming is a second choice per character, off for everyone: members
-- opted in (0373) to a reader whose page said "nothing is claimed yet", and a
-- claim acts on their account, so it is theirs to turn on - on the account
-- page, next to the opt-in. Officers still have only the one switch, which
-- stops reads and claims together.
--
-- HOW. When a character's last read of the day (seq 7, the missions again)
-- comes back, its claims are planned from that run's answers and queued after
-- it (seq 8), with three reads after them (seq 9: missions, attendance, member
-- center) that show what the claims did. Claims go out like reads: one request
-- at a time per character, every 15 seconds (0374). Planned once per run.
-- A claim the store refuses (HTTP 200 with code <> 0) counts as failed.
--
-- internal.site_daily_http stays reads-only. Claims go through
-- internal.site_daily_claim_http, whose body internal.site_daily_claim_body
-- builds from checked values (a day 1-7, a mission id of letters and digits,
-- a level 0-15 and 'week' or 'forever'); any other endpoint is refused.
--
-- Every UPDATE/DELETE has a WHERE (hosted pg_safeupdate, 0253).

-- ---------------------------------------------------------------- the tables
alter table internal.site_daily_players
  add column claim boolean not null default false;

comment on column internal.site_daily_players.claim is
  'Also claim what the store says is ready after the day''s reads (0375). Off until the '
  'member turns it on.';

alter table internal.site_daily_steps add column params jsonb;

comment on column internal.site_daily_steps.params is
  'A claim''s arguments as the store''s answer gave them (0375): {day}, {type}, '
  '{vlevel, type} or {}. Null for reads.';

-- seq 8 = a claim, seq 9 = a read after the claims.
alter table internal.site_daily_steps drop constraint site_daily_steps_seq_check;
alter table internal.site_daily_steps
  add constraint site_daily_steps_seq_check check (seq between 1 and 9);

-- ------------------------------------------------------------------ sending
-- The body of a claim, built here from checked values. Only these four claims:
-- no sendshop, no payment, no dtype 1. Split from the sending so a test can
-- see each body without a network.
create function internal.site_daily_claim_body(
  p_endpoint text, p_uid bigint, p_key uuid, p_lang text, p_params jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_p jsonb := coalesce(p_params, '{}'::jsonb);
  v_body jsonb := jsonb_build_object('uid', p_uid::text, 'uuid', p_key::text,
                                     'fromkoc', '', 'lang', p_lang);
begin
  if jsonb_typeof(v_p) <> 'object' then
    raise exception 'a claim''s arguments are an object' using errcode = '22023';
  end if;

  if p_endpoint = 'sendday7_new.php' then
    if coalesce(v_p ->> 'day', '') !~ '^[1-7]$' or (v_p - 'day') <> '{}'::jsonb then
      raise exception 'an attendance claim takes a day 1-7 and nothing else' using errcode = '22023';
    end if;
    -- dtype 0 always: 1 makes a missed day up with the player's points.
    return v_body || jsonb_build_object('day', v_p -> 'day', 'dtype', 0);
  elsif p_endpoint = 'sendtask_new.php' then
    if coalesce(jsonb_typeof(v_p -> 'type'), '') <> 'string'
       or (v_p ->> 'type') !~ '^[A-Za-z0-9_]{1,40}$'
       or (v_p - 'type') <> '{}'::jsonb then
      raise exception 'a mission claim takes a mission id and nothing else' using errcode = '22023';
    end if;
    return v_body || jsonb_build_object('type', v_p -> 'type');
  elsif p_endpoint = 'sendvip.php' then
    if coalesce(v_p ->> 'type', '') not in ('week', 'forever')
       or coalesce(case when (v_p ->> 'vlevel') ~ '^[0-9]{1,2}$'
                        then (v_p ->> 'vlevel')::int end, 99) > 15
       or (v_p - 'type' - 'vlevel') <> '{}'::jsonb then
      raise exception 'a member-center claim takes a level 0-15 and week or forever'
        using errcode = '22023';
    end if;
    return v_body || jsonb_build_object('vlevel', (v_p ->> 'vlevel')::int,
                                        'type', v_p ->> 'type');
  elsif p_endpoint = 'sendptgold.php' then
    if v_p <> '{}'::jsonb then
      raise exception 'the weekly gold claim takes no arguments' using errcode = '22023';
    end if;
    return v_body;
  end if;
  raise exception 'not a claim the daily reader makes: %', p_endpoint using errcode = '22023';
end;
$$;

-- Send one claim. internal.site_daily_http stays reads-only.
create function internal.site_daily_claim_http(
  p_endpoint text, p_uid bigint, p_key uuid, p_lang text, p_store text, p_params jsonb)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text := internal.site_daily_url(p_store, p_endpoint);
  v_body jsonb := internal.site_daily_claim_body(p_endpoint, p_uid, p_key, p_lang, p_params);
begin
  if v_url is null then
    raise exception 'not a store the daily reader knows: %', p_store using errcode = '22023';
  end if;
  return net.http_post(
    url := v_url,
    body := v_body,
    headers := jsonb_build_object('Usertoken', p_uid::text, 'User-Agent', 'Mozilla/5.0',
                                  'Content-Type', 'application/json'),
    timeout_milliseconds := 20000);
end;
$$;

-- ------------------------------------------------------------ what to claim
-- From one finished last read (seq 7) of a character that claims: queue what
-- the run's answers say is ready, then three reads to show the result.
-- Returns how many claims were queued. Planned once per run and character.
create function internal.site_daily_plan_claims(p_step_id bigint)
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

-- --------------------------------------------------------------- the answer
-- 0372's, and a finished last read plans the character's claims.
create or replace function internal.site_daily_settle(
  p_step_id bigint, p_status int, p_content text, p_timed_out boolean, p_error text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key uuid;
  v_text text;
  v_json jsonb;
begin
  select k.player_uuid into v_key
    from internal.site_daily_steps s
    join public.gift_player_keys k on k.alliance_id = s.alliance_id and k.game_uid = s.game_uid
   where s.step_id = p_step_id;

  if p_timed_out or p_status is null then
    update internal.site_daily_steps
       set status = 'failed', done_at = now(),
           error = coalesce(p_error, 'no answer from the store')
     where step_id = p_step_id;
    update internal.site_daily
       set last_error = coalesce(p_error, 'no answer from the store'), updated_at = now()
     where singleton;
    return;
  end if;

  v_text := internal.site_daily_scrub(p_content, v_key);
  begin
    v_json := v_text::jsonb;
  exception when others then
    v_json := null;
  end;

  update internal.site_daily_steps
     set status = 'done', done_at = now(), http_status = p_status,
         answer = v_json,
         answer_text = case when v_json is null then left(v_text, 2000) end
   where step_id = p_step_id;

  if p_status in (403, 429) then
    perform internal.set_site_daily_running(false,
      'The store refused us (HTTP ' || p_status || '). Check that the store opens in a '
      || 'browser before turning this on again.');
  elsif p_status = 200 then
    update internal.site_daily
       set last_ok_at = now(), last_error = null, updated_at = now()
     where singleton;
    perform internal.site_daily_plan_claims(p_step_id);
  else
    update internal.site_daily
       set last_error = 'the store answered HTTP ' || p_status, updated_at = now()
     where singleton;
  end if;
end;
$$;

-- ---------------------------------------------------------------------- tick
-- 0374's, with claims: a claim goes through site_daily_claim_http, and a queued
-- claim of a character whose owner turned claiming off is not sent.
create or replace function internal.site_daily_tick()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  f internal.site_daily%rowtype;
  r record;
  v_today date := (now() at time zone 'UTC')::date;
  v_busy int;
  v_sent int := 0;
begin
  -- One tick at a time: a slow tick and the next must not both send.
  select * into f from internal.site_daily for update;

  -- Answers. Only looked up while something is in the air, so a database
  -- without pg_net (the pgTAP harness) never reads net._http_response.
  if exists (select 1 from internal.site_daily_steps where status = 'sent') then
    for r in
      select s.step_id, s.sent_at, h.status_code, h.content, h.timed_out, h.error_msg,
             (h.id is not null) as answered
        from internal.site_daily_steps s
        left join net._http_response h on h.id = s.request_id
       where s.status = 'sent'
       order by s.step_id
    loop
      if r.answered then
        perform internal.site_daily_settle(r.step_id, r.status_code, r.content,
                                           r.timed_out, r.error_msg);
      elsif r.sent_at < now() - interval '3 minutes' then
        perform internal.site_daily_settle(r.step_id, null, null, true,
                                           'no answer recorded by pg_net');
      end if;
    end loop;
    -- A 403/429 above turned it off.
    select * into f from internal.site_daily;
  end if;

  if not f.enabled then
    return 0;
  end if;

  -- What an earlier day left unsent is not sent late.
  update internal.site_daily_steps
     set status = 'skipped'
   where status = 'pending' and run_at < v_today::timestamp at time zone 'UTC';

  if (f.last_run_day is null or f.last_run_day < v_today)
     and now() >= v_today::timestamp at time zone 'UTC'
                  + make_interval(mins => f.start_after_minutes) then
    perform internal.site_daily_enqueue();
  end if;

  -- Requests that can no longer go: the player was taken off the list (opting
  -- out stops a run at once, 0373), the key went or expired, or - for claims
  -- and the reads after them - the owner turned claiming off.
  update internal.site_daily_steps s
     set status = 'skipped', error = 'taken off the list'
   where s.status = 'pending'
     and not exists (select 1 from internal.site_daily_players p
                      where p.alliance_id = s.alliance_id and p.game_uid = s.game_uid);
  update internal.site_daily_steps s
     set status = 'skipped', error = 'the key is gone or expired'
   where s.status = 'pending'
     and not exists (select 1 from public.gift_player_keys k
                      where k.alliance_id = s.alliance_id and k.game_uid = s.game_uid
                        and k.expired_at is null);
  update internal.site_daily_steps s
     set status = 'skipped', error = 'claiming turned off'
   where s.status = 'pending' and s.seq >= 8
     and not exists (select 1 from internal.site_daily_players p
                      where p.alliance_id = s.alliance_id and p.game_uid = s.game_uid
                        and p.claim);

  -- The next request of each character with nothing in the air, the longest
  -- waiting first, while fewer than max_parallel characters are in the air.
  select count(distinct s.game_uid)::int into v_busy
    from internal.site_daily_steps s
   where s.status = 'sent';

  for r in
    select n.step_id, n.endpoint, n.params, n.game_uid, n.player_uuid, n.store
      from (
        select distinct on (s.game_uid)
               s.step_id, s.endpoint, s.params, s.game_uid, k.player_uuid, k.store
          from internal.site_daily_steps s
          join public.gift_player_keys k
            on k.alliance_id = s.alliance_id and k.game_uid = s.game_uid
         where s.status = 'pending'
           and not exists (select 1 from internal.site_daily_steps x
                            where x.game_uid = s.game_uid and x.status = 'sent')
         order by s.game_uid, s.step_id
      ) n
     order by n.step_id
     limit greatest(f.max_parallel - v_busy, 0)
  loop
    update internal.site_daily_steps
       set status = 'sent', sent_at = now(),
           request_id = case
             when r.endpoint like 'send%' then
               internal.site_daily_claim_http(r.endpoint, r.game_uid, r.player_uuid,
                                              f.lang, r.store, r.params)
             else
               internal.site_daily_http(r.endpoint, r.game_uid, r.player_uuid, f.lang, r.store)
           end
     where step_id = r.step_id;
    v_sent := v_sent + 1;
  end loop;

  return v_sent;
end;
$$;

-- ------------------------------------------------------------ what officers see
-- 0373's, with how many characters also claim and how many claims the latest
-- run made. A claim the store refused (code <> 0) counts as failed; "done"
-- counts reads only.
drop function public.site_daily_status();
create function public.site_daily_status()
returns table (
  enabled boolean,
  last_run_day date,
  last_ok_at timestamptz,
  last_error text,
  halted_reason text,
  -- Opted in, in the alliance on screen, and of those how many also claim.
  players int,
  claimers int,
  -- The latest run, every alliance's players together: when, and how its
  -- requests ended. No answers, no names.
  last_run_at timestamptz,
  last_run_done int,
  last_run_claimed int,
  last_run_failed int,
  last_run_waiting int
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.has_permission('giftcodes.manage') then
    raise exception 'not allowed to manage gift codes' using errcode = '42501';
  end if;
  return query
  with latest as (
    select max(s.run_at) as run_at from internal.site_daily_steps s
  )
  select d.enabled,
         d.last_run_day,
         d.last_ok_at,
         d.last_error,
         d.halted_reason,
         (select count(*)::int from internal.site_daily_players p
           where p.alliance_id = public.active_alliance()),
         (select count(*)::int from internal.site_daily_players p
           where p.alliance_id = public.active_alliance() and p.claim),
         l.run_at,
         (select count(*)::int from internal.site_daily_steps s
           where s.run_at = l.run_at and s.seq <> 8
             and s.status = 'done' and s.http_status = 200),
         (select count(*)::int from internal.site_daily_steps s
           where s.run_at = l.run_at and s.seq = 8
             and s.status = 'done' and s.http_status = 200 and s.answer ->> 'code' = '0'),
         (select count(*)::int from internal.site_daily_steps s
           where s.run_at = l.run_at
             and (s.status = 'failed'
                  or (s.status = 'done' and s.http_status <> 200)
                  or (s.seq = 8 and s.status = 'done' and s.http_status = 200
                      and (s.answer ->> 'code') is distinct from '0'))),
         (select count(*)::int from internal.site_daily_steps s
           where s.run_at = l.run_at and s.status in ('pending', 'sent'))
    from internal.site_daily d
    cross join latest l;
end;
$$;

-- -------------------------------------------------------- what a member does
-- 0373's, with whether each character also claims.
drop function public.my_site_daily();
create function public.my_site_daily()
returns table (
  game_uid bigint,
  name text,
  usable boolean,
  joined boolean,
  claim boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select p.game_uid,
         p.current_name,
         k.game_uid is not null and k.expired_at is null,
         exists (select 1 from internal.site_daily_players d where d.game_uid = p.game_uid),
         exists (select 1 from internal.site_daily_players d
                  where d.game_uid = p.game_uid and d.claim)
    from public.user_players up
    join public.players p on p.player_id = up.player_id
    cross join (select public.active_alliance() as alliance_id) s
    cross join lateral (
      select internal.gift_key_home(p.game_uid, s.alliance_id) as alliance_id
    ) h
    left join public.gift_player_keys k
           on k.alliance_id = h.alliance_id and k.game_uid = p.game_uid
   where up.user_id = auth.uid()
   order by p.current_name;
$$;

-- Turn claiming on or off for one of your own characters. On needs the
-- character opted in first; off is always allowed. Returns whether it claims now.
create function public.set_my_site_daily_claim(p_game_uid bigint, p_claim boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.user_players up
      join public.players p on p.player_id = up.player_id
     where up.user_id = auth.uid() and p.game_uid = p_game_uid
  ) then
    raise exception 'that character is not linked to your account' using errcode = '42501';
  end if;

  if not coalesce(p_claim, false) then
    update internal.site_daily_players d set claim = false where d.game_uid = p_game_uid;
    return false;
  end if;

  if not exists (select 1 from internal.site_daily_players d where d.game_uid = p_game_uid) then
    raise exception 'opt this character in to the daily reads first' using errcode = '22023';
  end if;
  update internal.site_daily_players d set claim = true where d.game_uid = p_game_uid;
  return true;
end;
$$;

-- ---------------------------------------------------------------------- grants
revoke execute on function internal.site_daily_claim_body(text, bigint, uuid, text, jsonb)
  from public, anon, authenticated;
revoke execute on function internal.site_daily_claim_http(text, bigint, uuid, text, text, jsonb)
  from public, anon, authenticated;
revoke execute on function internal.site_daily_plan_claims(bigint) from public, anon, authenticated;
revoke execute on function internal.site_daily_settle(bigint, int, text, boolean, text)
  from public, anon, authenticated;
revoke execute on function internal.site_daily_tick() from public, anon, authenticated;
revoke all on function public.site_daily_status() from public, anon, authenticated;
revoke all on function public.my_site_daily() from public, anon, authenticated;
revoke all on function public.set_my_site_daily_claim(bigint, boolean) from public, anon, authenticated;
grant execute on function public.site_daily_status() to authenticated, service_role;
grant execute on function public.my_site_daily() to authenticated, service_role;
grant execute on function public.set_my_site_daily_claim(bigint, boolean) to authenticated, service_role;
