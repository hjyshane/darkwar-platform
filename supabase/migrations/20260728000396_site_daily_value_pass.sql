-- 0396: site daily rewards - also claim the store's Value Pass free track, for
-- characters that already claim (0375).
--
-- WHY. The official store (pay.darkwar-survival.com) added a "Value Pass" page
-- in bundle assets_v2026-12-11: a free track that unlocks one tier a day
-- ("Unlock 1 tier of rewards at 00:00 Doomsday Time daily"), two paid tracks
-- on top, and a Claim All button. The owner claims it by hand every day and
-- asked for it with the other store rewards (2026-12-11).
--
-- WHAT THE PAGE DOES (read in a browser window from that bundle, chunk
-- index-zww2kp9b.js; no answer of ours has been seen yet):
--   * read: getwarpass.php {uid, uuid, fromkoc} - no lang - and only code 0 is
--     used. reward[] is one entry per tier, each with free / adv / sup tracks
--     of {status, unlock, goods}. The cell classes say 0 locked, 1 available,
--     2 claimed.
--   * claim: sendwarpass.php {day, tier, uid, uuid, fromkoc, lang}. A free cell
--     sends tier "free" only when its status is 1, and day = the cell's
--     position (the cells are drawn for 1..N and read reward[day - 1]). Claim
--     All sends {day: 0, tier: "all"}; adv and sup are the paid tracks. Buying
--     is a different button (emit "buy", the payment pages), not this call.
-- So we send exactly what tapping each available free cell sends: tier "free",
-- one day at a time. Never "all", never a paid track, never day 0.
--
-- WHO. Only characters with claiming on (0375's per-character choice), and
-- only on the global store: the VN bundle of the same day declares
-- getwarpass/sendwarpass but no page uses them. Read-only characters are not
-- read either - nothing would use the answer.
--
-- HOW. The run's reads gain getwarpass.php, after the attendance read and
-- before the last missions read (seq 6 again, so seq 7 still ends the reads and
-- plans the claims). From its answer, plan_claims queues one sendwarpass per
-- available free cell (seq 8) and reads the pass again afterwards (seq 9).
-- An entry whose own `day` disagrees with its position is skipped rather than
-- guessed at. The three 0375 read-backs now follow only the 0375 claims.
--
-- NOT KNOWN YET: a real getwarpass answer (the first run will show it in
-- internal.site_daily_steps), and what a second claim of the same day answers
-- (0376 saw HTTP 200 without JSON for the other claims; counted as failed).
--
-- Every UPDATE/DELETE has a WHERE (hosted pg_safeupdate, 0253).

-- ----------------------------------------------------------------- the reads
-- 0373's, with the Value Pass read. Still no send*.php.
create or replace function internal.site_daily_http(
  p_endpoint text, p_uid bigint, p_key uuid, p_lang text, p_store text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text := internal.site_daily_url(p_store, p_endpoint);
  v_body jsonb := jsonb_build_object('uid', p_uid::text, 'uuid', p_key::text,
                                     'fromkoc', '', 'lang', p_lang);
  v_headers jsonb := jsonb_build_object('Usertoken', p_uid::text, 'User-Agent', 'Mozilla/5.0',
                                        'Content-Type', 'application/json');
begin
  if p_endpoint not in ('gettask_new.php', 'getuser.php', 'getuserhome.php', 'getvip.php',
                        'getshop.php', 'getday7_new.php', 'getwarpass.php') then
    raise exception 'not a page the daily reader reads: %', p_endpoint using errcode = '22023';
  end if;
  if v_url is null then
    raise exception 'not a store the daily reader knows: %', p_store using errcode = '22023';
  end if;
  if p_endpoint = 'getuser.php' then
    return net.http_get(
      url := v_url,
      params := v_body - 'lang',
      headers := v_headers - 'Content-Type',
      timeout_milliseconds := 20000);
  end if;
  return net.http_post(
    url := v_url,
    -- The pass page sends no lang with its read.
    body := case when p_endpoint = 'getwarpass.php' then v_body - 'lang' else v_body end,
    headers := v_headers,
    timeout_milliseconds := 20000);
end;
$$;

-- 0376's, with the Value Pass read for characters that claim on the global store.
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
   cross join (values (1, 1, 'gettask_new.php'), (2, 2, 'getuser.php'), (3, 3, 'getuserhome.php'),
                      (4, 4, 'getvip.php'), (5, 5, 'getshop.php'), (6, 6, 'getday7_new.php'),
                      (7, 6, 'getwarpass.php'), (8, 7, 'gettask_new.php'))
        as s(o, seq, endpoint)
   where internal.site_daily_url(k.store, s.endpoint) is not null
     and not (k.store = 'vn' and s.endpoint = 'getuserhome.php')
     -- The pass only where the store shows it, and only for a character that claims (0396).
     and (s.endpoint <> 'getwarpass.php' or (k.store = 'global' and p.claim))
     -- A character whose run is still going is not started again (0376).
     and not exists (select 1 from internal.site_daily_steps x
                      where x.game_uid = p.game_uid and x.status in ('pending', 'sent'))
   order by p.game_uid, s.o;
  get diagnostics v_count = row_count;

  update internal.site_daily
     set last_run_day = (v_now at time zone 'UTC')::date, updated_at = now()
   where singleton;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------- the claims
-- 0375's, plus the Value Pass free cells: {day 1-99, tier "free"} and nothing else.
create or replace function internal.site_daily_claim_body(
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
  elsif p_endpoint = 'sendwarpass.php' then
    -- One free cell. Never "all" (day 0) and never a paid track (adv, sup).
    if coalesce(v_p ->> 'day', '') !~ '^[1-9][0-9]?$'
       or v_p ->> 'tier' is distinct from 'free'
       or (v_p - 'day' - 'tier') <> '{}'::jsonb then
      raise exception 'a Value Pass claim takes a day 1-99 and the free tier, nothing else'
        using errcode = '22023';
    end if;
    return v_body || jsonb_build_object('day', (v_p ->> 'day')::int, 'tier', 'free');
  end if;
  raise exception 'not a claim the daily reader makes: %', p_endpoint using errcode = '22023';
end;
$$;

-- 0376's, plus the Value Pass. The 0375 read-backs follow only 0375's claims;
-- the pass is read back after its own.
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
  v_pass jsonb;
  v_n int;
  v_level int;
  v_count int := 0;
  v_pass_claims int := 0;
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
  select x.answer into v_pass
    from internal.site_daily_steps x
   where x.run_at = s.run_at and x.game_uid = s.game_uid and x.seq <= 7
     and x.endpoint = 'getwarpass.php' and x.status = 'done' and x.http_status = 200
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

  -- Value Pass: every free cell the page would let you tap (status 1), as the
  -- page sends it - the cell's position as the day. An entry whose own day
  -- says otherwise is left alone.
  if v_pass ->> 'code' = '0' and jsonb_typeof(v_pass -> 'reward') = 'array' then
    insert into internal.site_daily_steps (run_at, alliance_id, game_uid, seq, endpoint, params)
    select s.run_at, s.alliance_id, s.game_uid, 8, 'sendwarpass.php',
           jsonb_build_object('day', r.pos::int, 'tier', 'free')
      from jsonb_array_elements(v_pass -> 'reward') with ordinality as r(cell, pos)
     where r.pos <= 99
       and jsonb_typeof(r.cell) = 'object'
       and jsonb_typeof(r.cell -> 'free') = 'object'
       -- The number 1, as the page's `1 === status`; not the string "1".
       and r.cell -> 'free' -> 'status' = '1'::jsonb
       -- A missing or null day is the position itself.
       and coalesce(r.cell ->> 'day', r.pos::text) = r.pos::text
     order by r.pos
     limit 60;
    get diagnostics v_pass_claims = row_count;
  end if;

  -- What the claims did, read back the same way.
  insert into internal.site_daily_steps (run_at, alliance_id, game_uid, seq, endpoint)
  select s.run_at, s.alliance_id, s.game_uid, 9, e.endpoint
    from (values (1, 'gettask_new.php', false), (2, 'getday7_new.php', false),
                 (3, 'getvip.php', false), (4, 'getwarpass.php', true)) e(o, endpoint, pass)
   where case when e.pass then v_pass_claims > 0 else v_count > 0 end
   order by e.o;

  return v_count + v_pass_claims;
end;
$$;

-- ---------------------------------------------------------------------- grants
revoke execute on function internal.site_daily_http(text, bigint, uuid, text, text)
  from public, anon, authenticated;
revoke execute on function internal.site_daily_enqueue() from public, anon, authenticated;
revoke execute on function internal.site_daily_claim_body(text, bigint, uuid, text, jsonb)
  from public, anon, authenticated;
revoke execute on function internal.site_daily_plan_claims(bigint) from public, anon, authenticated;
