-- 0463: kill_day_any_server - the Kill day radar for any opponent, by request.
--
-- Owner, 2026-12-28: the site opens to players of 580 who are in neither CBFW nor ACE
-- (role `community`), and their duel is against a server of their own. They name it and
-- ask for a scan; from then to the end of the kill day its bases, marks and shield
-- alarms work as for the servers 579 and 580 face (0423-0428, 0444).
-- Design: docs/superpowers/specs/2026-12-28-kill-day-any-server-design.md.
--
-- WHICH SERVERS. internal.kill_day_servers(): the tracked group (0264, kept by an admin
-- in Settings, 0347), not merged away, and never 579 or 580. A request is checked
-- against it, so a trigger still names one of a known list (ADR-0002).
--
-- HOW MUCH. All of it is decided here, under one lock, and every refusal is an answer
-- with a time to come back, not an error:
--   * another server only while the kill day runs; a community account never else;
--   * one open request per server, which anybody joins for nothing;
--   * no scan within 15 minutes of the last (a member on our own opponents: 5, as before);
--   * a community account 1 scan in 30 minutes, all of them together 4 in an hour;
--   * a member on another server 1 in 15 minutes, all of them together 2 in an hour;
--   * a map the collector could not read is not tried again for an hour.
-- Six maps an hour is what the collector has over while it reads our own two opponents
-- every ten minutes. Those are always given to it first.
--
-- WHAT STAYS CLOSED. duel_matchups, and so whom 579 and 580 face, before the day begins;
-- everything here for a viewer and the signed-out; and bases of the alliances living on
-- 579 or 580, wherever they stand: every way to a base goes through kill_day_sightings,
-- which leaves them out.
--
-- THE OLD NAME. request_kill_day_scan(int) stays for pages open since before this, and
-- take_kill_day_scan_requests gains a column an older collector does not read.

-- ------------------------------------------------------------- which, and when

-- Servers that may be named beside our own opponents.
create function internal.kill_day_servers()
returns setof int
language sql
stable
security definer
set search_path = ''
as $$
  select s.server_id
    from public.servers s
   where s.is_tracked
     and s.merged_into_server_id is null
     and s.server_id <> all (internal.kill_day_home_servers())
$$;

-- The running kill day, or the next: Saturday 02:00 to Sunday 02:00 UTC, the hours the
-- duel screen gives (0423) and is_kill_day's (0397).
create function internal.kill_day_hours(p_now timestamptz default now())
returns table (starts_at timestamptz, ends_at timestamptz)
language sql
stable
set search_path = ''
as $$
  select (d.saturday + interval '2 hours') at time zone 'UTC',
         (d.saturday + interval '26 hours') at time zone 'UTC'
    -- 22 hours on, Sunday 02:00 is Monday 00:00, where Postgres begins a week.
    from (select date_trunc('week', (p_now at time zone 'UTC') + interval '22 hours')
                 + interval '5 days' as saturday) d
$$;

alter table internal.kill_day_scan_requests
  -- Under which limit it was made: a member on our own opponents, a member on another
  -- server, or a community account.
  add column rule text not null default 'ours' check (rule in ('ours', 'member', 'community')),
  -- False for one that cost no scan: it joined an open request, or the map was fresh.
  add column opened boolean not null default true,
  -- When this account asked. requested_at is the request it joined.
  add column made_at timestamptz,
  add column failed_at timestamptz;
update internal.kill_day_scan_requests set made_at = requested_at where made_at is null;
alter table internal.kill_day_scan_requests
  alter column made_at set default now(),
  alter column made_at set not null;
comment on column internal.kill_day_scan_requests.failed_at is
  'When the collector gave the map up (0463). Never for a server 579 or 580 faces.';

-- Every server the radar works for now: whom 579 and 580 face, and, while the kill day
-- runs, any other that was asked for since it began.
create function internal.kill_day_opponents(p_now timestamptz default now())
returns table (server_id int, starts_at timestamptz, ends_at timestamptz, ours boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with ours as materialized (
    select t.server_id, min(t.starts_at) as starts_at, max(t.ends_at) as ends_at
      from internal.kill_day_targets(p_now) t
     -- Should 579 and 580 ever face each other, that is not for a community account.
     where public.current_app_role() is distinct from 'community'
        or t.server_id <> all (internal.kill_day_home_servers())
     group by t.server_id
  )
  select o.server_id, o.starts_at, o.ends_at, true from ours o
  union all
  select k.server_id, h.starts_at, h.ends_at, false
    from internal.kill_day_hours(p_now) h
    cross join internal.kill_day_servers() k(server_id)
   where h.starts_at <= p_now and p_now < h.ends_at
     and not exists (select 1 from ours o where o.server_id = k.server_id)
     and exists (select 1 from internal.kill_day_scan_requests r
                  where r.server_id = k.server_id and r.made_at >= h.starts_at)
$$;

-- ------------------------------------------------------------------- who

create function internal.kill_day_may_ask()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(public.current_app_role() in ('member', 'community', 'officer', 'admin'), false)
$$;

-- A community account sees no opponent before the day begins: whom we face is ours.
create function internal.kill_day_may_see()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case when public.current_app_role() = 'community'
              then exists (select 1 from internal.kill_day_hours() h where h.starts_at <= now())
              else internal.kill_day_may_ask() end
$$;

-- 0425's, with the community accounts.
create or replace function internal.kill_day_may_tell(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from internal.push_subscriptions s where s.user_id = p_user_id)
     and (exists (select 1 from public.app_users u
                   where u.user_id = p_user_id and u.role in ('member', 'community', 'officer', 'admin'))
          or exists (select 1 from public.alliance_memberships m
                       join public.alliances o on o.alliance_id = m.alliance_id and o.is_own
                      where m.user_id = p_user_id))
$$;

-- ------------------------------------------------------------------ the bases

-- 0423's, for some bases only when p_uids names them. The plan is made for each call, or
-- one base would cost the whole map.
drop function internal.kill_day_sightings(int, timestamptz);
create function internal.kill_day_sightings(p_server_id int, p_starts_at timestamptz, p_uids bigint[] default null)
returns table (
  game_uid bigint, player_id uuid, map_server_id int, x int, y int, name text,
  hq_level int, alliance_code text, captured_at timestamptz, shield_end_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
#variable_conflict use_column
begin
  return query
  select h.game_uid, n.player_id, n.map_server_id, n.x, n.y, n.name, n.hq_level,
         case when n.in_alliance is false then null else n.alliance_code end,
         n.captured_at, n.shield_end_at
    from public.world_city_newest h
    cross join lateral (
      select o.*
        from public.world_city_newest o
       where o.game_uid = h.game_uid
       order by o.captured_at desc
       limit 1
    ) n
    left join public.players p on p.player_id = h.player_id
    left join public.alliances a on a.alliance_id = n.alliance_id
   where h.map_server_id = p_server_id
     and (p_uids is null or h.game_uid = any (p_uids))
     -- map_atlas's rule (0321) for a row that never named its map.
     and (h.map_named or p.server_id is null or p.server_id = p_server_id)
     and (n.map_server_id = p_server_id
          -- Jumped to us since the day began. An older row over there is
          -- somebody who moved house.
          or (n.map_server_id = any (internal.kill_day_home_servers())
              and n.captured_at >= p_starts_at
              and h.captured_at > p_starts_at - interval '7 days'))
     -- Ours, over there.
     and (a.server_id is null
          or a.server_id = p_server_id
          or a.server_id <> all (internal.kill_day_home_servers()));
end;
$$;

-- 0426's: a base of the servers above where it was last seen, by uid.
create or replace function internal.kill_day_find(p_game_uid bigint)
returns table (name text, map_server_id int, x int, y int, captured_at timestamptz,
               shield_end_at timestamptz, fight_ends_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce('[' || nullif(btrim(s.alliance_code), '') || '] ', '')
           || coalesce(nullif(btrim(s.name), ''), 'UID ' || s.game_uid),
         s.map_server_id, s.x, s.y, s.captured_at, s.shield_end_at, t.ends_at
    from internal.kill_day_opponents() t
    join public.world_city_newest h
      on h.map_server_id = t.server_id and h.game_uid = p_game_uid
    cross join lateral internal.kill_day_sightings(
      t.server_id, t.starts_at, array[p_game_uid]) s
   order by s.captured_at desc, t.ends_at desc
   limit 1
$$;

-- 0423's body over the servers above.
create or replace function internal.kill_day_track(p_now timestamptz default now())
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rows int;
begin
  delete from internal.kill_day_bases k
   where not exists (
     select 1 from internal.kill_day_opponents(p_now) t
      where t.server_id = k.server_id and t.starts_at = k.fight_starts_at);

  insert into internal.kill_day_bases as k
    (server_id, game_uid, fight_starts_at, seen_at, map_server_id, x, y, shield_end_at,
     says_over)
  select t.server_id, s.game_uid, t.starts_at, s.captured_at, s.map_server_id, s.x, s.y,
         case when s.shield_end_at > s.captured_at then s.shield_end_at end,
         coalesce(s.shield_end_at <= s.captured_at, false)
    from (select x.server_id, x.starts_at
            from internal.kill_day_opponents(p_now) x
           where x.starts_at <= p_now + interval '1 hour') t
    cross join lateral internal.kill_day_sightings(t.server_id, t.starts_at) s
  on conflict (server_id, game_uid) do update set
    seen_at = excluded.seen_at,
    map_server_id = excluded.map_server_id,
    x = excluded.x,
    y = excluded.y,
    moved_at = case when (k.map_server_id, k.x, k.y)
                         is distinct from (excluded.map_server_id, excluded.x, excluded.y)
                    then excluded.seen_at else k.moved_at end,
    from_map_server_id = case when (k.map_server_id, k.x, k.y)
                                   is distinct from (excluded.map_server_id, excluded.x, excluded.y)
                              then k.map_server_id else k.from_map_server_id end,
    from_x = case when (k.map_server_id, k.x, k.y)
                       is distinct from (excluded.map_server_id, excluded.x, excluded.y)
                  then k.x else k.from_x end,
    from_y = case when (k.map_server_id, k.x, k.y)
                       is distinct from (excluded.map_server_id, excluded.x, excluded.y)
                  then k.y else k.from_y end,
    -- excluded.shield_end_at is null unless the shield was up at the sighting.
    shield_end_at = coalesce(excluded.shield_end_at, k.shield_end_at),
    says_over = excluded.says_over,
    open_since = case
      when excluded.shield_end_at is not null or k.shield_end_at is null then null
      when k.open_since is not null then k.open_since
      when excluded.says_over or k.shield_end_at <= excluded.seen_at then excluded.seen_at
      -- The second in a row: open since the first. Null while it is the first.
      else k.doubt_at
    end,
    open_confirmed_at = case
      when excluded.shield_end_at is not null or k.shield_end_at is null then null
      when k.open_since is not null then k.open_confirmed_at
      when excluded.says_over or k.shield_end_at <= excluded.seen_at or k.doubt_at is not null
      then excluded.seen_at
    end,
    doubt_at = case
      when excluded.shield_end_at is not null or k.shield_end_at is null then null
      else coalesce(k.doubt_at, excluded.seen_at)
    end
  where excluded.seen_at > k.seen_at;
  get diagnostics v_rows = row_count;
  return v_rows;
end;
$$;

-- 0444's body, asking kill_day_may_tell.
create or replace function internal.detect_kill_day_pushes(p_now timestamptz default now())
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_written int := 0;
begin
  with marked as materialized (
    -- A uid can have a row under each opponent; the newer says where it is.
    select distinct on (w.user_id, w.game_uid)
           w.user_id, w.game_uid, k.fight_starts_at, w.told_down_at, w.told_moved_at,
           k.seen_at, k.shield_end_at, k.open_since, k.open_confirmed_at, k.moved_at,
           k.map_server_id, k.x, k.y,
           coalesce('[' || nullif(btrim(n.alliance_code), '') || '] ', '')
             || coalesce(nullif(btrim(n.name), ''), 'UID ' || w.game_uid) as name
      from public.kill_day_watches w
      join internal.kill_day_bases k on k.game_uid = w.game_uid
      join public.world_city_newest n
        on n.map_server_id = k.map_server_id and n.game_uid = k.game_uid
     where k.fight_starts_at <= p_now
       and internal.kill_day_may_tell(w.user_id)
     order by w.user_id, w.game_uid, k.seen_at desc
  ),
  due as (
    select m.*, 'enemy_down' as kind, m.open_since as at
      from marked m
     -- Fresh by the sighting that settled it: two scans can be further apart than this.
     where m.open_confirmed_at > p_now - interval '15 minutes'
       and (m.told_down_at is null
            or abs(extract(epoch from m.told_down_at - m.shield_end_at)) > 120)
    union all
    select m.*, 'enemy_moved', m.moved_at
      from marked m
     where m.moved_at > p_now - interval '15 minutes'
       and m.told_moved_at is distinct from m.moved_at
  ),
  noted as (
    update public.kill_day_watches w
       set told_down_at = coalesce(d.down, w.told_down_at),
           told_moved_at = coalesce(d.moved, w.told_moved_at)
      from (select x.user_id, x.game_uid,
                   max(x.shield_end_at) filter (where x.kind = 'enemy_down') as down,
                   max(x.moved_at) filter (where x.kind = 'enemy_moved') as moved
              from due x group by x.user_id, x.game_uid) d
     where w.user_id = d.user_id and w.game_uid = d.game_uid
  )
  insert into internal.push_messages
    (user_id, kind, idempotency_key, data, anchor_at, created_at, expires_at)
  select d.user_id, d.kind,
         d.kind || ':' || d.user_id || ':' || d.game_uid || ':'
           || extract(epoch from d.at)::bigint,
         jsonb_build_object(
           'name', d.name, 'at', extract(epoch from d.at)::bigint,
           'by', internal.alert_coords(d.map_server_id, d.x, d.y), 'url', '#/kill-day'),
         d.at, p_now, p_now + interval '15 minutes'
    from due d
  on conflict (idempotency_key) do nothing;

  get diagnostics v_written = row_count;
  return v_written;
end;
$$;

-- ---------------------------------------------------------------- the requests

-- 0444's body, and the end of the community accounts' alarms.
create or replace function internal.detect_kill_day_alarms(p_now timestamptz default now())
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_written int := 0;
begin
  -- As the marks (0423): this week's opponents are not next week's.
  delete from internal.kill_day_shield_alarms a where a.created_at < p_now - interval '8 days';
  -- A community account's end with the day: one ringing later in the week would tell
  -- whom we face.
  delete from internal.kill_day_shield_alarms a using public.app_users u
   where u.user_id = a.user_id and u.role = 'community'
     and not exists (select 1 from internal.kill_day_hours(p_now) h where h.starts_at <= p_now);

  update internal.kill_day_shield_alarms a
     set seen_at = f.captured_at,
         shield_end_at = case when v.up then f.shield_end_at else a.shield_end_at end,
         doubt_at = case when not v.up then coalesce(a.doubt_at, f.captured_at) end,
         open_since = case
           when v.up then null
           when f.shield_end_at is not null then f.captured_at
           else a.doubt_at end
    from internal.kill_day_shield_alarms b
    cross join lateral internal.kill_day_find(b.game_uid) f
    cross join lateral (
      select coalesce(f.shield_end_at > f.captured_at, false) as up) v
   where a.user_id = b.user_id and a.game_uid = b.game_uid
     and f.captured_at > a.seen_at;

  with rung as (
    delete from internal.kill_day_shield_alarms a
     where a.open_since is not null
    returning a.user_id, a.game_uid, a.open_since
  )
  insert into internal.push_messages
    (user_id, kind, idempotency_key, data, anchor_at, created_at, expires_at)
  select r.user_id, 'enemy_down',
         'enemy_down:' || r.user_id || ':' || r.game_uid || ':'
           || extract(epoch from r.open_since)::bigint,
         jsonb_build_object(
           'name', f.name, 'at', extract(epoch from r.open_since)::bigint,
           'by', internal.alert_coords(f.map_server_id, f.x, f.y), 'url', '#/kill-day'),
         r.open_since, p_now, p_now + interval '15 minutes'
    from rung r
    cross join lateral internal.kill_day_find(r.game_uid) f
   where internal.kill_day_may_tell(r.user_id)
  on conflict (idempotency_key) do nothing;

  get diagnostics v_written = row_count;
  return v_written;
end;
$$;

-- 0425's, with a map the collector gave up, and longer for a server that waits its turn.
drop function internal.kill_day_scan_ask(int);
create function internal.kill_day_scan_ask(p_server_id int)
returns table (asked_at timestamptz, state text, failed_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select r.requested_at,
         case when r.failed_at is not null then 'failed'
              when r.requested_at > now() - case
                     when exists (select 1 from internal.kill_day_targets() t
                                   where t.server_id = p_server_id)
                     then interval '20 minutes' else interval '1 hour' end then 'open'
              else 'missed' end,
         r.failed_at
    from (select q.requested_at, q.failed_at from internal.kill_day_scan_requests q
           where q.server_id = p_server_id
             and q.requested_at > now() - interval '2 hours'
           order by q.requested_at desc limit 1) r
   where r.requested_at > coalesce(internal.kill_day_scan_from(p_server_id), '-infinity')
$$;

create or replace function internal.kill_day_marked(p_user_id uuid, p_server_id int)
returns table (game_uid bigint, name text, map_server_id int, x int, y int, captured_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select s.game_uid,
         coalesce('[' || nullif(btrim(s.alliance_code), '') || '] ', '')
           || coalesce(nullif(btrim(s.name), ''), 'UID ' || s.game_uid),
         s.map_server_id, s.x, s.y, s.captured_at
    from internal.kill_day_opponents() t
    cross join lateral internal.kill_day_sightings(
      t.server_id, t.starts_at,
      array(select w.game_uid from public.kill_day_watches w where w.user_id = p_user_id)) s
   where t.server_id = p_server_id
$$;

-- Asks for a scan. {answer, retry_at}: asked, waiting (joined the open one), not_there,
-- closed (not the kill day), off (no collector), fresh, failed, too_soon (this account),
-- busy (everybody's). retry_at only where waiting helps.
create function public.ask_kill_day_scan(p_server_id int)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_role public.app_role := public.current_app_role();
  v_ours boolean;
  v_rule text;
  v_hours record;
  v_ask record;
  v_open timestamptz;
  v_retry timestamptz;
begin
  if v_uid is null or not internal.kill_day_may_ask() then
    raise exception 'members only' using errcode = '42501';
  end if;
  v_ours := exists (select 1 from internal.kill_day_targets() t where t.server_id = p_server_id);
  v_rule := case when v_role = 'community' then 'community'
                 when v_ours then 'ours' else 'member' end;
  -- A community account is not told by the answer that a server is our opponent.
  if not exists (select 1 from internal.kill_day_servers() k(id) where k.id = p_server_id)
     and (not v_ours or v_rule = 'community') then
    return jsonb_build_object('answer', 'not_there', 'retry_at', null);
  end if;
  select h.starts_at, h.ends_at into v_hours from internal.kill_day_hours() h;
  if v_rule <> 'ours' and v_hours.starts_at > now() then
    return jsonb_build_object('answer', 'closed', 'retry_at', v_hours.starts_at);
  end if;
  if not internal.kill_day_scan_heard() then
    return jsonb_build_object('answer', 'off', 'retry_at', null);
  end if;

  -- One at a time: the limits below count everybody's requests.
  perform pg_advisory_xact_lock(hashtextextended('kill_day_scan', 0));
  select a.asked_at, a.state, a.failed_at into v_ask
    from internal.kill_day_scan_ask(p_server_id) a;
  v_open := case when v_ask.state = 'open' then v_ask.asked_at end;

  if v_open is null then
    v_retry := internal.kill_day_scan_from(p_server_id)
               + case when v_rule = 'ours' then interval '5 minutes' else interval '15 minutes' end;
    if v_retry > now() then
      -- The scan is there already. Naming the server is still what puts it on the radar:
      -- a row that this very scan answers, with nothing left to tell.
      if not exists (select 1 from internal.kill_day_opponents() o
                      where o.server_id = p_server_id) then
        insert into internal.kill_day_scan_requests
          (server_id, requested_by, requested_at, rule, opened, told_at)
        values (p_server_id, v_uid, internal.kill_day_scan_from(p_server_id), v_rule, false, now());
      end if;
      return jsonb_build_object('answer', 'fresh', 'retry_at', v_retry);
    end if;
    if v_rule <> 'ours' then
      v_retry := v_ask.failed_at + interval '1 hour';
      if v_retry > now() then
        return jsonb_build_object('answer', 'failed', 'retry_at', v_retry);
      end if;
      select max(r.requested_at) + case when v_rule = 'community' then interval '30 minutes'
                                        else interval '15 minutes' end
        into v_retry
        from internal.kill_day_scan_requests r
       where r.requested_by = v_uid and r.rule = v_rule and r.opened;
      if v_retry > now() then
        return jsonb_build_object('answer', 'too_soon', 'retry_at', v_retry);
      end if;
      -- The hour's last place is free an hour after the scan that took the first.
      select r.requested_at + interval '1 hour' into v_retry
        from internal.kill_day_scan_requests r
       where r.rule = v_rule and r.opened and r.requested_at > now() - interval '1 hour'
       order by r.requested_at desc
      offset case when v_rule = 'community' then 3 else 1 end limit 1;
      if v_retry > now() then
        return jsonb_build_object('answer', 'busy', 'retry_at', v_retry);
      end if;
    end if;
  end if;

  if not exists (select 1 from internal.kill_day_scan_requests r
                  where r.server_id = p_server_id and r.requested_by = v_uid
                    and r.requested_at = v_open) then
    insert into internal.kill_day_scan_requests
      (server_id, requested_by, requested_at, rule, opened, stood)
    select p_server_id, v_uid, coalesce(v_open, now()), v_rule, v_open is null,
           coalesce(jsonb_object_agg(m.game_uid, concat_ws(' ', m.map_server_id, m.x, m.y)), '{}')
      from internal.kill_day_marked(v_uid, p_server_id) m;
  end if;
  return jsonb_build_object(
    'answer', case when v_open is null then 'asked' else 'waiting' end, 'retry_at', null);
end;
$$;

-- 0425's name and answers, for a page open since before this.
create or replace function public.request_kill_day_scan(p_server_id int)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not internal.kill_day_may_ask() then
    raise exception 'members only' using errcode = '42501';
  end if;
  return public.ask_kill_day_scan(p_server_id) ->> 'answer';
end;
$$;

-- 0425's over the servers above, our own opponents first.
drop function public.take_kill_day_scan_requests();
create function public.take_kill_day_scan_requests()
returns table (server_id int, asked_at timestamptz, ours boolean)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  insert into internal.kill_day_scan_listener (only_row, heard_at) values (true, now())
  on conflict (only_row) do update set heard_at = excluded.heard_at;
  delete from internal.kill_day_scan_requests q
   where q.requested_at < now() - interval '14 days';
  return query
    select t.server_id, a.asked_at, t.ours
      from internal.kill_day_opponents() t
      cross join lateral internal.kill_day_scan_ask(t.server_id) a
     where a.state = 'open'
     order by t.ours desc, a.asked_at;
end;
$$;

-- The collector could not read a map: the request ends there, so that nobody waits for it
-- and it is not tried again and again. Our own opponents' are read every ten minutes
-- anyway and lapse as before. False when there was nothing to end.
create function public.fail_kill_day_scan(p_server_id int, p_asked_at timestamptz)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update internal.kill_day_scan_requests r
     set failed_at = now()
   where r.server_id = p_server_id
     and r.failed_at is null
     and r.requested_at > now() - interval '2 hours'
     -- The collector holds the time as a float, which rounds the microseconds.
     and r.requested_at <= p_asked_at + interval '1 millisecond'
     and not exists (select 1 from internal.kill_day_targets() t where t.server_id = p_server_id);
  return found;
end;
$$;

-- ----------------------------------------------------------------- the screen

-- 0425's with the servers that may be named and the kill day's hours. A community account
-- gets those alone: whom 579 and 580 face is not theirs to read.
create or replace function public.kill_day_status()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case when internal.kill_day_may_ask() then
    jsonb_build_object(
      'home_servers', case when public.current_app_role() = 'community' then '[]'::jsonb
                           else to_jsonb(internal.kill_day_home_servers()) end,
      'scan_on_request', internal.kill_day_scan_heard(),
      'servers', coalesce((
        select jsonb_agg(k.id order by k.id)
          from internal.kill_day_servers() k(id)
         where public.current_app_role() = 'community'
            or not exists (select 1 from internal.kill_day_targets() t where t.server_id = k.id)),
        '[]'::jsonb),
      'starts_at', h.starts_at,
      'ends_at', h.ends_at,
      'targets', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'home_server_id', t.home_server_id, 'server_id', t.server_id,
                 'home_code', t.home_code, 'opponent_code', t.opponent_code,
                 'starts_at', t.starts_at, 'ends_at', t.ends_at,
                 'seen_at', (select max(n.captured_at) from public.world_city_newest n
                              where n.map_server_id = t.server_id),
                 'scan_asked_at', a.asked_at, 'scan_state', a.state,
                 'scan_mine', exists (
                   select 1 from internal.kill_day_scan_requests r
                    where r.server_id = t.server_id and r.requested_at = a.asked_at
                      and r.requested_by = (select auth.uid())))
               order by t.home_server_id desc, t.server_id)
          from internal.kill_day_targets() t
          left join lateral internal.kill_day_scan_ask(t.server_id) a on true
         where public.current_app_role() <> 'community'), '[]'::jsonb))
  end
  from internal.kill_day_hours() h
$$;

-- One server somebody picked: whether it is on the radar, how fresh its map is, and the
-- scan asked for. Null for a server that may not be named.
create function public.kill_day_server(p_server_id int)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
           'server_id', k.id,
           'asked', o.server_id is not null,
           'seen_at', (select max(n.captured_at) from public.world_city_newest n
                        where n.map_server_id = k.id),
           'scan_asked_at', a.asked_at,
           'scan_state', a.state,
           'scan_retry_at', a.failed_at + interval '1 hour',
           'scan_mine', exists (
             select 1 from internal.kill_day_scan_requests r
              where r.server_id = k.id and r.requested_at = a.asked_at
                and r.requested_by = (select auth.uid())))
    from internal.kill_day_servers() k(id)
    left join internal.kill_day_opponents() o
      on o.server_id = k.id and internal.kill_day_may_see()
    -- Of a server not on the radar nothing is said, not even that it was asked for.
    left join lateral internal.kill_day_scan_ask(o.server_id) a on true
   where k.id = p_server_id
     and internal.kill_day_may_ask()
$$;

create or replace function public.kill_day_radar(p_server_id int)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with target as (
    select t.server_id, t.starts_at
      from internal.kill_day_opponents() t
     where t.server_id = p_server_id
       and internal.kill_day_may_see()
  ), scan as materialized (
    -- The opponent's map, and ours for a base that has jumped to us.
    select m.id as map_server_id, internal.kill_day_scan_from(m.id) as began
      from target t
      cross join lateral (
        select t.server_id as id union select unnest(internal.kill_day_home_servers())) m
  )
  select coalesce(jsonb_agg(jsonb_build_array(
           -- Text: these uids are past what a JavaScript number holds exactly.
           s.game_uid::text, s.map_server_id, s.x, s.y, s.name, s.hq_level, s.alliance_code, p.power,
           extract(epoch from s.captured_at)::bigint,
           -- One tile without the field is not yet a shield gone.
           extract(epoch from case
             when s.shield_end_at is null and k.open_since is null
                  and k.shield_end_at > s.captured_at
             then k.shield_end_at else s.shield_end_at end)::bigint,
           extract(epoch from k.open_since)::bigint,
           -- A sighting the minute's tick has not looked at yet moves it at once.
           extract(epoch from case when m.fresh then s.captured_at else k.moved_at end)::bigint,
           case when m.fresh then k.map_server_id else k.from_map_server_id end,
           case when m.fresh then k.x else k.from_x end,
           case when m.fresh then k.y else k.from_y end,
           w.game_uid is not null,
           p.player_id,
           l.in_scan,
           d.skin_id, extract(epoch from d.skin_end_at)::bigint)), '[]'::jsonb)
    from target t
    cross join lateral internal.kill_day_sightings(t.server_id, t.starts_at) s
    join scan c on c.map_server_id = s.map_server_id
    -- The sighting's own row, by its key: what the base wore there.
    left join public.world_city_newest d
      on d.map_server_id = s.map_server_id and d.game_uid = s.game_uid
    left join public.players p on p.player_id = s.player_id
    left join internal.kill_day_bases k
      on k.server_id = t.server_id and k.game_uid = s.game_uid and k.fight_starts_at = t.starts_at
    cross join lateral (
      select coalesce(s.captured_at > k.seen_at
                      and (k.map_server_id, k.x, k.y)
                          is distinct from (s.map_server_id, s.x, s.y), false) as fresh) m
    left join public.kill_day_watches w
      on w.game_uid = s.game_uid and w.user_id = (select auth.uid())
    cross join lateral (
      select c.began is null
             or (s.captured_at >= c.began
                 and not exists (
                   select 1 from public.world_viewport_snapshots v
                    where v.server_id = s.map_server_id
                      and v.captured_at > s.captured_at
                      and v.view_lvl = 1
                      and v.object_count > 0
                      and v.center_x between s.x - 25 and s.x + 25
                      and v.center_y between s.y - 50 and s.y + 50)) as in_scan) l
   where w.game_uid is not null
      or exists (
        select 1 from internal.kill_day_shield_alarms a
         where a.game_uid = s.game_uid and a.user_id = (select auth.uid()))
      or (s.alliance_code is not null and l.in_scan)
$$;

create or replace function public.set_kill_day_watch(p_game_uid text, p_on boolean)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_base bigint := p_game_uid::bigint;
begin
  if v_uid is null or not internal.kill_day_may_ask() then
    raise exception 'members only' using errcode = '42501';
  end if;
  if not p_on then
    delete from public.kill_day_watches w where w.user_id = v_uid and w.game_uid = v_base;
    return 'off';
  end if;
  if not internal.kill_day_may_see()
     or not exists (select 1 from internal.kill_day_find(v_base)) then
    return 'not_there';
  end if;
  -- Two taps at once must not both find room.
  perform pg_advisory_xact_lock(hashtextextended('kill_day_watch:' || v_uid, 0));
  if (select count(*) from public.kill_day_watches w
       where w.user_id = v_uid and w.game_uid <> v_base) >= 50 then
    return 'full';
  end if;
  insert into public.kill_day_watches (user_id, game_uid) values (v_uid, v_base)
  on conflict do nothing;
  return 'on';
end;
$$;

create or replace function public.set_kill_day_alarm(
  p_game_uid text, p_on boolean, p_late boolean default false)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_base bigint := p_game_uid::bigint;
  v_end timestamptz;
  v_seen timestamptz;
begin
  if v_uid is null or not internal.kill_day_may_ask() then
    raise exception 'members only' using errcode = '42501';
  end if;
  if not p_on then
    delete from internal.kill_day_shield_alarms a where a.user_id = v_uid and a.game_uid = v_base;
    return 'off';
  end if;
  select f.shield_end_at, f.captured_at into v_end, v_seen
    from internal.kill_day_find(v_base) f;
  if v_seen is null or not internal.kill_day_may_see() then
    return 'not_there';
  end if;
  if v_end is null or v_end <= v_seen then
    return 'no_shield';
  end if;
  -- Two taps at once must not both find room.
  perform pg_advisory_xact_lock(hashtextextended('kill_day_alarm:' || v_uid, 0));
  if (select count(*) from internal.kill_day_shield_alarms a
       where a.user_id = v_uid and a.game_uid <> v_base) >= 50 then
    return 'full';
  end if;
  insert into internal.kill_day_shield_alarms (user_id, game_uid, shield_end_at, seen_at)
  values (v_uid, v_base, v_end, v_seen)
  on conflict do nothing;
  return 'on';
end;
$$;

create or replace function public.kill_day_alarms()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(a.game_uid::text order by a.shield_end_at), '[]'::jsonb)
    from internal.kill_day_shield_alarms a
   where a.user_id = (select auth.uid())
     and internal.kill_day_may_see()
$$;

-- ------------------------------------------------------------------- comments

comment on table internal.kill_day_scan_requests is
  'Requests to scan a duel opponent''s map now, with the limit each came under. Kept 14 days '
  '(0425, 0463).';
comment on function public.ask_kill_day_scan(int) is
  'Asks for an opponent''s map to be scanned: {answer, retry_at}, the answer one of asked, waiting, '
  'not_there, closed, off, fresh, failed, too_soon, busy (0463).';
comment on function public.request_kill_day_scan(int) is
  'ask_kill_day_scan''s answer alone, for pages open since before 0463 (0425).';
comment on function public.take_kill_day_scan_requests() is
  'The maps wanted scanned now, those 579 or 580 face first, then the oldest. Collector only; '
  'the call also says it is listening (0425, 0463).';
comment on function public.fail_kill_day_scan(int, timestamptz) is
  'Ends the requests for a map the collector could not read. Collector only (0463).';
comment on function public.kill_day_status() is
  'Whom 579 and 580 face, when the kill day is, how fresh each map is, the scan asked for, and '
  'the other servers that may be named (0425, 0463).';
comment on function public.kill_day_server(int) is
  'One server that may be named on the Kill day radar: asked for or not, how fresh, its scan (0463).';

-- ---------------------------------------------------------------- the grants

revoke execute on function internal.kill_day_servers() from public, anon, authenticated;
revoke execute on function internal.kill_day_hours(timestamptz) from public, anon, authenticated;
revoke execute on function internal.kill_day_opponents(timestamptz) from public, anon, authenticated;
revoke execute on function internal.kill_day_may_ask() from public, anon, authenticated;
revoke execute on function internal.kill_day_may_see() from public, anon, authenticated;
revoke execute on function internal.kill_day_sightings(int, timestamptz, bigint[])
  from public, anon, authenticated;
revoke execute on function internal.kill_day_scan_ask(int) from public, anon, authenticated;
revoke all on function public.ask_kill_day_scan(int) from public, anon, authenticated;
revoke all on function public.kill_day_server(int) from public, anon, authenticated;
revoke all on function public.take_kill_day_scan_requests() from public, anon, authenticated;
revoke all on function public.fail_kill_day_scan(int, timestamptz) from public, anon, authenticated;
grant execute on function public.ask_kill_day_scan(int) to authenticated, service_role;
grant execute on function public.kill_day_server(int) to authenticated, service_role;
grant execute on function public.take_kill_day_scan_requests() to service_role;
grant execute on function public.fail_kill_day_scan(int, timestamptz) to service_role;
