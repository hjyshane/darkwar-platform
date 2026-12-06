-- 0374: site daily rewards - read several characters at once, every 15 seconds,
-- and start after the store's own reset (02:00 UTC).
--
-- WHY. 0372 sent ONE request a minute for the whole site, one character after
-- another: a run took as many minutes as it had reads. Four characters were 27
-- minutes on the first day (2026-12-06), fifty members would be six hours, and
-- the claims still to come add requests to every character. Nothing about the
-- store needs that: it answers in about a second, and the pace that matters is
-- per ACCOUNT - one request at a time, at about the speed of a person clicking
-- through the store's pages.
--
-- WHAT.
--   * Each character has at most one request in the air; up to max_parallel
--     (10) characters are in the air at once. The request id moves from the
--     one-row internal.site_daily onto the step it belongs to
--     (site_daily_steps.request_id), so each step is settled on its own.
--   * The tick runs every 15 seconds instead of every minute (pg_cron takes
--     second schedules; the gift sender has run on '5 seconds' since 0252). A
--     character's next read goes out on the tick after its answer is settled,
--     so one account sees a request every ~15 seconds: seven reads in about
--     two minutes, and a run of four characters in about two minutes too.
--   * The day's run starts at 02:10 UTC, not 00:10. The store's day turns at
--     02:00 UTC - the point shop's month runs from 02:00 on the 1st, the VIP
--     weekly gold unlocks Monday 02:00 - so 00:10 read the day before. The
--     owner already set 130 by hand on 2026-12-06; this makes it the default
--     and sets it where the old default (10) is still in place.
--   * Characters waiting longest go first (lowest queued step): with more than
--     max_parallel characters, the first ten finish before the next start.
--
-- NOT CHANGED. What is read, the scrubbing of answers, the 403/429 halt, the
-- 3-minute give-up on a request pg_net never answered, opting out stopping a
-- run at once (0373), and the skip of what an earlier day left unsent.
--
-- Every UPDATE/DELETE has a WHERE (hosted pg_safeupdate, 0253).

-- ------------------------------------------------- the request id per step
alter table internal.site_daily_steps add column request_id bigint;

create index site_daily_steps_sent on internal.site_daily_steps (game_uid)
  where status = 'sent';

alter table internal.site_daily
  add column max_parallel int not null default 10 check (max_parallel between 1 and 50);

comment on column internal.site_daily.max_parallel is
  'How many characters may have a request in the air at once (0374). Each character '
  'has one at most.';

-- What was in the air when this ran keeps its answer: its id moves onto its step.
update internal.site_daily_steps s
   set request_id = d.inflight_request
  from internal.site_daily d
 where d.singleton
   and d.inflight_request is not null
   and s.step_id = d.inflight_step
   and s.status = 'sent';

alter table internal.site_daily
  drop column inflight_request,
  drop column inflight_sent_at,
  drop column inflight_step;

-- ------------------------------------------------------- after the store's day
alter table internal.site_daily alter column start_after_minutes set default 130;
update internal.site_daily set start_after_minutes = 130
 where singleton and start_after_minutes = 10;

comment on column internal.site_daily.start_after_minutes is
  'Minutes after 00:00 UTC before the day''s run starts. The store''s day turns at '
  '02:00 UTC, so 130 (0374).';

-- ---------------------------------------------------------------- on and off
-- 0372's, every 15 seconds, and with no one-row request to clear.
create or replace function internal.set_site_daily_running(p_enabled boolean, p_reason text default null)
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
    perform cron.schedule('site-daily', '15 seconds', $job$ select internal.site_daily_tick(); $job$);
  else
    update internal.site_daily
       set enabled = false, halted_reason = p_reason, updated_at = now()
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

-- ---------------------------------------------------------------------- tick
-- Every 15 seconds while on: keep the answers that came back, start the day's
-- run when it is due, skip what can no longer be sent, and send the next read
-- of every character with nothing in the air, up to max_parallel of them.
-- Returns how many requests went out.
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

  -- Reads that can no longer go: the player was taken off the list (opting
  -- out stops a run at once, 0373), or the key went or expired.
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

  -- The next read of each character with nothing in the air, the longest
  -- waiting first, while fewer than max_parallel characters are in the air.
  select count(distinct s.game_uid)::int into v_busy
    from internal.site_daily_steps s
   where s.status = 'sent';

  for r in
    select n.step_id, n.endpoint, n.game_uid, n.player_uuid, n.store
      from (
        select distinct on (s.game_uid)
               s.step_id, s.endpoint, s.game_uid, k.player_uuid, k.store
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
           request_id = internal.site_daily_http(r.endpoint, r.game_uid, r.player_uuid,
                                                 f.lang, r.store)
     where step_id = r.step_id;
    v_sent := v_sent + 1;
  end loop;

  return v_sent;
end;
$$;

-- Already on: move the running job to the new schedule now, not at the next
-- switch. (cron.schedule replaces a job of the same name.)
do $$
begin
  if (select enabled from internal.site_daily where singleton) then
    perform cron.schedule('site-daily', '15 seconds', $job$ select internal.site_daily_tick(); $job$);
  end if;
end;
$$;

-- ---------------------------------------------------------------------- grants
-- create or replace keeps both functions' grants; restated so this file says so.
revoke execute on function internal.set_site_daily_running(boolean, text) from public, anon, authenticated;
revoke execute on function internal.site_daily_tick() from public, anon, authenticated;
