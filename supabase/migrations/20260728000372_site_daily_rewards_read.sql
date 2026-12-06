-- 0372: site daily rewards, step one - READ the official store's reward pages
-- once a day for chosen players, and keep what they say. Claims nothing.
--
-- WHY. The official store (darkwar-survival.com, signed in) hands out rewards
-- every day and week: a 7-day attendance check-in, missions ("browse the member
-- center", "check in 6 times this week"...) and, in the member center, a weekly
-- privilege package and a member-grade package. Each one is a tap on the store
-- page after every reset. The store's public bundle (assets_v2026-12-4) shows
-- every one of those taps is a plain POST to pay.darkwar-survival.com with the
-- player's UID in a `Usertoken` header and the player's store key (`uuid`) in
-- the body: the same key the Gift Center takes (0272, 0357), with no signing
-- and no captcha. So Postgres can make them, as it already sends gift codes.
--
-- But claiming blind would mean guessing what each answer means: the bundle
-- names the fields (status 0/1/2, -1 = a missed day) and not every value, and
-- whether the "browse a page" missions count when the page's data is read is
-- only a guess. And whether pay.darkwar-survival.com answers Supabase's
-- addresses at all is unknown (the Gift Center does; the news reader, 0370,
-- had not been switched on yet). So this step only READS, for players the
-- owner names, and keeps every answer; the claims come in a later migration,
-- written against real answers.
--
-- Each run, for each player, one request a minute, in this order:
--   1 gettask_new.php    the missions and their status, before
--   2 getuser.php (GET)  the signed-in user, as the page does at sign-in
--   3 getuserhome.php    the home page's data ("browse the homepage")
--   4 getvip.php         the member center (weekly / member-grade packages)
--   5 getshop.php        the point shop ("browse the point shop")
--   6 getday7_new.php    the 7-day attendance
--   7 gettask_new.php    the missions again: did 2-5 complete any?
-- Only those five endpoints can be sent: internal.site_daily_http refuses any
-- other name, so no claim (send*.php), shop purchase (sendshop.php) or payment
-- can go out from here.
--
--   * internal.site_daily: one row - on/off, the day last run, what is in the
--     air. Starts OFF; the owner turns it on by SQL. On, every database this
--     reached (CI's, a local stack) would ask the real store.
--   * internal.site_daily_players: who is read. A row needs a saved global
--     store key (0272/0361); deleting the key deletes the row. Added only by
--     internal.site_daily_add_player(uid) - the owner, by SQL. The keys were
--     given for gift codes; using one for this is the owner's choice for the
--     owner's own account, not something to switch on for members from here.
--   * internal.site_daily_steps: every request and its answer, 30 days. The
--     key is never stored: it is cut out of every answer, and so is any field
--     named like a token, uuid, password, signature, e-mail or phone.
--   * A run starts on the first tick after 00:10 UTC each day (the store's
--     missions renew at 00:00 server time; the game's codes run on UTC), or at
--     once through internal.site_daily_run_now().
--   * HTTP 403 or 429 stops everything at once, with the reason, as 0370 does.
--
-- Every UPDATE/DELETE has a WHERE (hosted pg_safeupdate, 0253).

-- ------------------------------------------------------------------ tables
create table internal.site_daily (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  lang text not null default 'en' check (lang ~ '^[a-z]{2}(-[a-z]{2})?$'),
  -- Minutes after 00:00 UTC before the day's run starts.
  start_after_minutes int not null default 10 check (start_after_minutes between 0 and 1380),
  -- The UTC day the last run started.
  last_run_day date,
  inflight_request bigint,
  inflight_sent_at timestamptz,
  inflight_step bigint,
  last_ok_at timestamptz,
  last_error text,
  halted_reason text,
  updated_at timestamptz not null default now()
);
insert into internal.site_daily (singleton) values (true);

revoke all on internal.site_daily from public, anon, authenticated;
alter table internal.site_daily enable row level security;

comment on table internal.site_daily is
  'One row: the daily reader of the official store''s reward pages (0372). Reads only.';

create table internal.site_daily_players (
  alliance_id uuid not null,
  game_uid bigint not null,
  added_at timestamptz not null default now(),
  primary key (alliance_id, game_uid),
  foreign key (alliance_id, game_uid)
    references public.gift_player_keys (alliance_id, game_uid) on delete cascade
);

revoke all on internal.site_daily_players from public, anon, authenticated;
alter table internal.site_daily_players enable row level security;

comment on table internal.site_daily_players is
  'Players whose store reward pages are read every day (0372). Added by the owner '
  'only, through internal.site_daily_add_player.';

create table internal.site_daily_steps (
  step_id bigint generated always as identity primary key,
  run_at timestamptz not null,
  alliance_id uuid not null,
  game_uid bigint not null,
  seq int not null check (seq between 1 and 7),
  endpoint text not null,
  status text not null default 'pending'
    check (status in ('pending', 'sent', 'done', 'failed', 'skipped')),
  sent_at timestamptz,
  done_at timestamptz,
  http_status int,
  -- The store's answer with the key and token-like fields cut out; JSON when it
  -- was JSON, else the first 2,000 characters in answer_text.
  answer jsonb,
  answer_text text,
  error text
);
create index site_daily_steps_pending on internal.site_daily_steps (step_id)
  where status = 'pending';

revoke all on internal.site_daily_steps from public, anon, authenticated;
alter table internal.site_daily_steps enable row level security;

comment on table internal.site_daily_steps is
  'Every request the daily reader made and the store''s answer, 30 days (0372). '
  'Keys and token-like fields are removed from answers before they are kept.';

-- ----------------------------------------------------------------- who is read
-- The owner names a player by game UID; the player's saved global-store key
-- decides the alliance. Returns the alliance.
create function internal.site_daily_add_player(p_game_uid bigint)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_alliance uuid;
begin
  select k.alliance_id into v_alliance
    from public.gift_player_keys k
   where k.game_uid = p_game_uid and k.store = 'global' and k.expired_at is null
   order by k.updated_at desc
   limit 1;
  if v_alliance is null then
    raise exception 'no working global-store key saved for player %', p_game_uid
      using errcode = '22023';
  end if;
  insert into internal.site_daily_players (alliance_id, game_uid)
  values (v_alliance, p_game_uid)
  on conflict do nothing;
  return v_alliance;
end;
$$;

-- --------------------------------------------------------------- on and off
create function internal.set_site_daily_running(p_enabled boolean, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_enabled then
    update internal.site_daily
       set enabled = true, halted_reason = null, last_error = null, updated_at = now()
     where singleton;
    perform cron.schedule('site-daily', '* * * * *', $job$ select internal.site_daily_tick(); $job$);
  else
    update internal.site_daily
       set enabled = false, halted_reason = p_reason,
           inflight_request = null, inflight_sent_at = null, inflight_step = null,
           updated_at = now()
     where singleton;
    update internal.site_daily_steps
       set status = 'skipped'
     where status in ('pending', 'sent');
    begin
      perform cron.unschedule('site-daily');
    exception when others then
      null;  -- not scheduled: already off
    end;
  end if;
end;
$$;

-- -------------------------------------------------------------- starting a run
-- Queues the seven reads for every named player whose key still works.
-- Returns how many requests were queued.
create function internal.site_daily_enqueue()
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
     and k.store = 'global' and k.expired_at is null
   cross join (values (1, 'gettask_new.php'), (2, 'getuser.php'), (3, 'getuserhome.php'),
                      (4, 'getvip.php'), (5, 'getshop.php'), (6, 'getday7_new.php'),
                      (7, 'gettask_new.php')) as s(seq, endpoint)
   order by p.game_uid, s.seq;
  get diagnostics v_count = row_count;

  update internal.site_daily
     set last_run_day = (v_now at time zone 'UTC')::date, updated_at = now()
   where singleton;
  return v_count;
end;
$$;

-- Start a run now, whatever the time; the next day's run still comes.
create function internal.site_daily_run_now()
returns int
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select enabled from internal.site_daily) then
    raise exception 'the daily reader is off: select internal.set_site_daily_running(true) first'
      using errcode = '22023';
  end if;
  return internal.site_daily_enqueue();
end;
$$;

-- ---------------------------------------------------------------- the answer
-- The answer with the player's key (in any case) and anything token-like cut
-- out. A key is hex and hyphens, so it is safe as a pattern.
create function internal.site_daily_scrub(p_content text, p_key uuid)
returns text
language sql
immutable
set search_path = ''
as $$
  select regexp_replace(
           case when p_key is null then coalesce(p_content, '')
                else regexp_replace(coalesce(p_content, ''), p_key::text, '<removed>', 'gi') end,
           '("[A-Za-z0-9_]*(token|uuid|sign|pass|mail|phone|jwt)[A-Za-z0-9_]*"\s*:\s*)'
             || '("(?:[^"\\]|\\.)*"|-?[0-9][0-9.eE+-]*)',
           '\1"<removed>"', 'gi');
$$;

-- One answer back: keep it. HTTP 403/429 stops everything.
create function internal.site_daily_settle(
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
  else
    update internal.site_daily
       set last_error = 'the store answered HTTP ' || p_status, updated_at = now()
     where singleton;
  end if;
end;
$$;

-- ------------------------------------------------------------------- sending
-- The only requests this reader can make. No send*.php: nothing is claimed,
-- bought or paid from here.
create function internal.site_daily_http(p_endpoint text, p_uid bigint, p_key uuid, p_lang text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_body jsonb := jsonb_build_object('uid', p_uid::text, 'uuid', p_key::text,
                                     'fromkoc', '', 'lang', p_lang);
  v_headers jsonb := jsonb_build_object('Usertoken', p_uid::text, 'User-Agent', 'Mozilla/5.0',
                                        'Content-Type', 'application/json');
begin
  if p_endpoint not in ('gettask_new.php', 'getuser.php', 'getuserhome.php', 'getvip.php',
                        'getshop.php', 'getday7_new.php') then
    raise exception 'not a page the daily reader reads: %', p_endpoint using errcode = '22023';
  end if;
  -- plpgsql so the body is not resolved at creation (the pgTAP harness has no
  -- pg_net). The store's pages send the same: getuser.php as GET parameters,
  -- the rest as a JSON body.
  if p_endpoint = 'getuser.php' then
    return net.http_get(
      url := 'https://pay.darkwar-survival.com/' || p_endpoint,
      params := v_body - 'lang',
      headers := v_headers - 'Content-Type',
      timeout_milliseconds := 20000);
  end if;
  return net.http_post(
    url := 'https://pay.darkwar-survival.com/' || p_endpoint,
    body := v_body,
    headers := v_headers,
    timeout_milliseconds := 20000);
end;
$$;

-- Every minute while on: keep the answer that came back, start the day's run
-- when it is due, and send the next request.
create function internal.site_daily_tick()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  f internal.site_daily%rowtype;
  r record;
  v_today date := (now() at time zone 'UTC')::date;
  v_step record;
begin
  select * into f from internal.site_daily for update;

  if f.inflight_request is not null then
    select status_code, content, timed_out, error_msg into r
      from net._http_response where id = f.inflight_request;
    if found then
      update internal.site_daily
         set inflight_request = null, inflight_sent_at = null, inflight_step = null
       where singleton;
      perform internal.site_daily_settle(f.inflight_step, r.status_code, r.content,
                                         r.timed_out, r.error_msg);
    elsif f.inflight_sent_at < now() - interval '3 minutes' then
      update internal.site_daily
         set inflight_request = null, inflight_sent_at = null, inflight_step = null
       where singleton;
      perform internal.site_daily_settle(f.inflight_step, null, null, true,
                                         'no answer recorded by pg_net');
    else
      return 0;
    end if;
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

  -- The next request for a player still on the list whose key still works. A
  -- read queued before the player was taken off the list, or before the key
  -- went, is skipped: removing a player stops their reads at once, not after
  -- the run.
  loop
    select s.step_id, s.endpoint, s.game_uid, k.player_uuid, k.expired_at,
           (p.game_uid is not null) as listed
      into v_step
      from internal.site_daily_steps s
      left join internal.site_daily_players p
        on p.alliance_id = s.alliance_id and p.game_uid = s.game_uid
      left join public.gift_player_keys k
        on k.alliance_id = s.alliance_id and k.game_uid = s.game_uid
     where s.status = 'pending'
     order by s.step_id
     limit 1;
    exit when v_step.step_id is null;
    exit when v_step.listed and v_step.player_uuid is not null and v_step.expired_at is null;
    update internal.site_daily_steps
       set status = 'skipped',
           error = case when v_step.listed then 'the key is gone or expired'
                        else 'taken off the list' end
     where step_id = v_step.step_id;
  end loop;

  if v_step.step_id is null then
    return 0;
  end if;

  update internal.site_daily_steps
     set status = 'sent', sent_at = now()
   where step_id = v_step.step_id;
  update internal.site_daily
     set inflight_request = internal.site_daily_http(v_step.endpoint, v_step.game_uid,
                                                     v_step.player_uuid, f.lang),
         inflight_sent_at = now(),
         inflight_step = v_step.step_id
   where singleton;
  return 1;
end;
$$;

-- ---------------------------------------------------------------------- grants
revoke execute on function internal.site_daily_add_player(bigint) from public, anon, authenticated;
revoke execute on function internal.set_site_daily_running(boolean, text) from public, anon, authenticated;
revoke execute on function internal.site_daily_enqueue() from public, anon, authenticated;
revoke execute on function internal.site_daily_run_now() from public, anon, authenticated;
revoke execute on function internal.site_daily_scrub(text, uuid) from public, anon, authenticated;
revoke execute on function internal.site_daily_settle(bigint, int, text, boolean, text) from public, anon, authenticated;
revoke execute on function internal.site_daily_http(text, bigint, uuid, text) from public, anon, authenticated;
revoke execute on function internal.site_daily_tick() from public, anon, authenticated;
