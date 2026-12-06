-- 0373: the store's daily reward reader (0372) on the dashboard - officers turn
-- it on and see what it did on the Gift codes screen, and each member opts their
-- own character in on the account page. Plus two fixes to 0372.
--
-- WHY. 0372 could be run only by SQL, for players the owner added by hand. The
-- owner asked for the switch next to the other gift switches, and for members
-- to choose for themselves: their store key was given for gift codes, so using
-- it to open their store pages every day is theirs to decide, not an officer's.
-- So there is no officer control over WHO is read - only the member's own
-- opt-in (and the owner's internal.site_daily_add_player, unchanged).
--
-- WHAT.
--   * public.site_daily_status(): for officers (giftcodes.manage) - on/off,
--     the last run and its counts, why it stopped, and how many of the alliance
--     on screen opted in. Never anyone's answers: those stay in internal.
--   * public.set_site_daily_enabled(bool): the switch (giftcodes.manage), as
--     the sender's (0252) is.
--   * public.my_site_daily(): your characters, whether each has a key that can
--     be used (a saved key that has not expired) and whether it is opted in.
--   * public.set_my_site_daily(uid, bool): opt your own character in or out.
--     Refuses a character that is not linked to the caller.
--   * VN-store keys (0361) are read too, on the VN store's own host
--     (store-vn.darkwar-survival.com: its bundle, assets_2026-12-4, sends the
--     same calls with the same body to its own origin). It has no home-page
--     call (getuserhome.php), so a VN run is six reads, not seven.
--     internal.site_daily_url gives the address; site_daily_http now takes the
--     store, and the four-argument version is dropped.
--
-- FIXES to 0372 (merged before these were in):
--   * A read queued before a player was taken off the list was still sent
--     (review of #725). The tick now sends only while the player is listed.
--   * 0368 moves a key to another alliance with an UPDATE of its alliance_id,
--     and 0372's foreign key had no ON UPDATE: the move would have failed for
--     any opted-in player. The key's row now carries the opt-in with it.
--
-- Every UPDATE/DELETE has a WHERE (hosted pg_safeupdate, 0253).

-- ----------------------------------------------- the opt-in moves with the key
do $$
declare
  v_name text;
begin
  select c.conname into v_name
    from pg_constraint c
   where c.conrelid = 'internal.site_daily_players'::regclass
     and c.contype = 'f'
     and c.confrelid = 'public.gift_player_keys'::regclass;
  execute format('alter table internal.site_daily_players drop constraint %I', v_name);
end;
$$;
alter table internal.site_daily_players
  add constraint site_daily_players_key_fkey
  foreign key (alliance_id, game_uid)
  references public.gift_player_keys (alliance_id, game_uid)
  on update cascade on delete cascade;

-- ------------------------------------------------------------ the VN store too
-- Where a store's page lives. Only the two stores keys come from (0361).
create function internal.site_daily_url(p_store text, p_endpoint text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_store
           when 'global' then 'https://pay.darkwar-survival.com/'
           when 'vn' then 'https://store-vn.darkwar-survival.com/'
         end || p_endpoint;
$$;

drop function internal.site_daily_http(text, bigint, uuid, text);

-- 0372's, with the store. Still only the read endpoints: no send*.php.
create function internal.site_daily_http(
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
                        'getshop.php', 'getday7_new.php') then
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
    body := v_body,
    headers := v_headers,
    timeout_milliseconds := 20000);
end;
$$;

-- 0372's, with any store's working key, and no home-page read for the VN store.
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
   order by p.game_uid, s.seq;
  get diagnostics v_count = row_count;

  update internal.site_daily
     set last_run_day = (v_now at time zone 'UTC')::date, updated_at = now()
   where singleton;
  return v_count;
end;
$$;

-- 0372's, any store.
create or replace function internal.site_daily_add_player(p_game_uid bigint)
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
   where k.game_uid = p_game_uid and k.expired_at is null
   order by k.updated_at desc
   limit 1;
  if v_alliance is null then
    raise exception 'no working store key saved for player %', p_game_uid
      using errcode = '22023';
  end if;
  insert into internal.site_daily_players (alliance_id, game_uid)
  values (v_alliance, p_game_uid)
  on conflict do nothing;
  return v_alliance;
end;
$$;

-- ------------------------------------------------- tick: only listed players
-- 0372's body; the changes are the `listed` check in the loop and the key's
-- store passed on.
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
  -- went, is skipped: opting out stops the reads at once, not after the run.
  loop
    select s.step_id, s.endpoint, s.game_uid, k.player_uuid, k.expired_at, k.store,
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
                                                     v_step.player_uuid, f.lang, v_step.store),
         inflight_sent_at = now(),
         inflight_step = v_step.step_id
   where singleton;
  return 1;
end;
$$;

-- ------------------------------------------------------------ what officers see
create function public.site_daily_status()
returns table (
  enabled boolean,
  last_run_day date,
  last_ok_at timestamptz,
  last_error text,
  halted_reason text,
  -- Opted in, in the alliance on screen.
  players int,
  -- The latest run, every alliance's players together: when, and how its
  -- reads ended. No answers, no names.
  last_run_at timestamptz,
  last_run_done int,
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
         l.run_at,
         (select count(*)::int from internal.site_daily_steps s
           where s.run_at = l.run_at and s.status = 'done' and s.http_status = 200),
         (select count(*)::int from internal.site_daily_steps s
           where s.run_at = l.run_at
             and (s.status = 'failed' or (s.status = 'done' and s.http_status <> 200))),
         (select count(*)::int from internal.site_daily_steps s
           where s.run_at = l.run_at and s.status in ('pending', 'sent'))
    from internal.site_daily d
    cross join latest l;
end;
$$;

create function public.set_site_daily_enabled(p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.has_permission('giftcodes.manage') then
    raise exception 'not allowed to manage gift codes' using errcode = '42501';
  end if;
  if coalesce(p_enabled, false) then
    perform internal.set_site_daily_running(true);
  else
    perform internal.set_site_daily_running(false, 'turned off by an officer');
  end if;
end;
$$;

-- -------------------------------------------------------- what a member does
-- Your characters: whether each has a key the reader can use, and whether it is
-- opted in. The key is the one gift codes use (0368, internal.gift_key_home).
create function public.my_site_daily()
returns table (
  game_uid bigint,
  name text,
  usable boolean,
  joined boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select p.game_uid,
         p.current_name,
         k.game_uid is not null and k.expired_at is null,
         exists (select 1 from internal.site_daily_players d where d.game_uid = p.game_uid)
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

-- Opt one of your own characters in or out. Returns whether it is in now.
create function public.set_my_site_daily(p_game_uid bigint, p_enabled boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_alliance uuid;
begin
  if not exists (
    select 1 from public.user_players up
      join public.players p on p.player_id = up.player_id
     where up.user_id = auth.uid() and p.game_uid = p_game_uid
  ) then
    raise exception 'that character is not linked to your account' using errcode = '42501';
  end if;

  if not coalesce(p_enabled, false) then
    delete from internal.site_daily_players d where d.game_uid = p_game_uid;
    return false;
  end if;

  select k.alliance_id into v_alliance
    from public.gift_player_keys k
   where k.alliance_id = internal.gift_key_home(p_game_uid, public.active_alliance())
     and k.game_uid = p_game_uid
     and k.expired_at is null;
  if v_alliance is null then
    raise exception 'link a working store key first' using errcode = '22023';
  end if;

  insert into internal.site_daily_players (alliance_id, game_uid)
  values (v_alliance, p_game_uid)
  on conflict do nothing;
  return true;
end;
$$;

-- ---------------------------------------------------------------------- grants
revoke execute on function internal.site_daily_url(text, text) from public, anon, authenticated;
revoke execute on function internal.site_daily_http(text, bigint, uuid, text, text) from public, anon, authenticated;
revoke execute on function internal.site_daily_enqueue() from public, anon, authenticated;
revoke execute on function internal.site_daily_add_player(bigint) from public, anon, authenticated;
revoke execute on function internal.site_daily_tick() from public, anon, authenticated;
revoke all on function public.site_daily_status() from public, anon, authenticated;
revoke all on function public.set_site_daily_enabled(boolean) from public, anon, authenticated;
revoke all on function public.my_site_daily() from public, anon, authenticated;
revoke all on function public.set_my_site_daily(bigint, boolean) from public, anon, authenticated;
grant execute on function public.site_daily_status() to authenticated, service_role;
grant execute on function public.set_site_daily_enabled(boolean) to authenticated, service_role;
grant execute on function public.my_site_daily() to authenticated, service_role;
grant execute on function public.set_my_site_daily(bigint, boolean) to authenticated, service_role;
