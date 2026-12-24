-- 0425: a member asks for the opponent's map to be scanned now.
--
-- Owner, 2026-12-24: a button that asks for the marked bases to be brought up to
-- date, by scanning that server.
--
-- WHO ANSWERS. The collector's own run, every two minutes, calls
-- take_kill_day_scan_requests with the secret key and scans what it is given. A
-- request names a server and nothing else (ADR-0002: a trigger is named, never
-- free-form), and only one that 579 or 580 faces this week.
--
-- NO COLLECTOR, NO BUTTON. The call above also says that somebody is there. Not
-- heard from in 15 minutes, a request is refused, or it would sit unanswered while
-- the member waits. Between this migration and the collector's half that is always.
--
-- WHEN IT IS DONE. Nobody reports back: the request is answered once a whole scan
-- that began after it is in (0424). Unanswered for 20 minutes it lapses, is shown as
-- missed for two hours, and may be made again.
--
-- WHO IS TOLD. Everybody who asked, by push, with where their marked bases stand now
-- (the owner, the same day). Somebody who taps while another's request is open joins
-- it: their row carries the same time, so the scan under way answers both.
--
-- HOW OFTEN. One open request per server, whoever asks, and none while the latest
-- scan began less than 5 minutes ago: each takes the collector's screen for two to
-- three minutes, and on the kill day the maps are read in turn anyway.

create table internal.kill_day_scan_requests (
  request_id bigint generated always as identity primary key,
  server_id int not null,
  requested_by uuid references auth.users (id) on delete set null,
  requested_at timestamptz not null default now(),
  -- Where the member's marked bases stood when they asked, {uid: "566 10 20"}: what
  -- tells a base that moved from one that is where it was.
  stood jsonb not null default '{}'::jsonb,
  told_at timestamptz
);
create index kill_day_scan_requests_newest
  on internal.kill_day_scan_requests (server_id, requested_at desc);
comment on table internal.kill_day_scan_requests is
  'Members'' requests to scan a duel opponent''s map now. Kept 14 days (0425).';

create table internal.kill_day_scan_listener (
  only_row boolean primary key default true check (only_row),
  heard_at timestamptz not null
);
comment on table internal.kill_day_scan_listener is
  'When a collector last asked what to scan (0425).';

alter table internal.kill_day_scan_requests enable row level security;
alter table internal.kill_day_scan_listener enable row level security;
revoke all on internal.kill_day_scan_requests from public, anon, authenticated;
revoke all on internal.kill_day_scan_listener from public, anon, authenticated;

create function internal.kill_day_scan_heard()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from internal.kill_day_scan_listener l
                  where l.heard_at > now() - interval '15 minutes')
$$;

-- The newest request for a map that no scan has answered: open, or missed.
create function internal.kill_day_scan_ask(p_server_id int)
returns table (asked_at timestamptz, state text)
language sql
stable
security definer
set search_path = ''
as $$
  select r.requested_at,
         case when r.requested_at > now() - interval '20 minutes' then 'open' else 'missed' end
    from (select q.requested_at from internal.kill_day_scan_requests q
           where q.server_id = p_server_id
             and q.requested_at > now() - interval '2 hours'
           order by q.requested_at desc limit 1) r
   where r.requested_at > coalesce(internal.kill_day_scan_from(p_server_id), '-infinity')
$$;

-- This member's marked bases on a map, as last seen.
create function internal.kill_day_marked(p_user_id uuid, p_server_id int)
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
    from (select min(t.starts_at) as starts_at from internal.kill_day_targets() t
           where t.server_id = p_server_id) d
    cross join lateral internal.kill_day_sightings(p_server_id, d.starts_at) s
    join public.kill_day_watches w on w.game_uid = s.game_uid and w.user_id = p_user_id
$$;

create function public.request_kill_day_scan(p_server_id int)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_open timestamptz;
begin
  if v_uid is null
     or public.current_app_role() not in ('member', 'officer', 'admin') then
    raise exception 'members only' using errcode = '42501';
  end if;
  if not exists (select 1 from internal.kill_day_targets() t where t.server_id = p_server_id) then
    return 'not_there';
  end if;
  if not internal.kill_day_scan_heard() then
    return 'off';
  end if;
  -- Two taps at once are one request.
  perform pg_advisory_xact_lock(hashtextextended('kill_day_scan:' || p_server_id, 0));
  select a.asked_at into v_open
    from internal.kill_day_scan_ask(p_server_id) a where a.state = 'open';
  if v_open is null and internal.kill_day_scan_from(p_server_id) > now() - interval '5 minutes' then
    return 'fresh';
  end if;
  if not exists (select 1 from internal.kill_day_scan_requests r
                  where r.server_id = p_server_id and r.requested_by = v_uid
                    and r.requested_at = v_open) then
    insert into internal.kill_day_scan_requests (server_id, requested_by, requested_at, stood)
    select p_server_id, v_uid, coalesce(v_open, now()),
           coalesce(jsonb_object_agg(m.game_uid, concat_ws(' ', m.map_server_id, m.x, m.y)), '{}')
      from internal.kill_day_marked(v_uid, p_server_id) m;
  end if;
  return case when v_open is null then 'asked' else 'waiting' end;
end;
$$;

-- For the collector alone. A request stays on the list until its scan is in, two
-- minutes after the last view: the caller skips one older than a scan it began.
create function public.take_kill_day_scan_requests()
returns table (server_id int, asked_at timestamptz)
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
    select t.server_id, a.asked_at
      from (select distinct k.server_id from internal.kill_day_targets() k) t
      cross join lateral internal.kill_day_scan_ask(t.server_id) a
     where a.state = 'open'
     order by a.asked_at;
end;
$$;

-- ------------------------------------------------------------------ the push

alter table internal.push_messages drop constraint push_messages_kind_check;
alter table internal.push_messages add constraint push_messages_kind_check
  check (kind in ('rally', 'attack', 'shield_ending', 'shield_down', 'test',
                  'gift_key', 'notice', 'guide', 'message', 'news',
                  'enemy_ending', 'enemy_down', 'enemy_moved', 'enemy_scan'));

-- 0423's body with the new kind.
create or replace function internal.push_topic(p_kind text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_kind in ('rally', 'attack', 'shield_ending', 'shield_down') then 'base'
    when p_kind in ('notice', 'guide') then 'posts'
    when p_kind = 'gift_key' then 'gift_key'
    when p_kind = 'message' then 'messages'
    when p_kind = 'news' then 'news'
    when p_kind in ('enemy_ending', 'enemy_down', 'enemy_moved', 'enemy_scan') then 'enemy'
  end
$$;

-- 0423's rule: a phone to tell, and somebody who has left the alliance since is told
-- nothing.
create function internal.kill_day_may_tell(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from internal.push_subscriptions s where s.user_id = p_user_id)
     and (exists (select 1 from public.app_users u
                   where u.user_id = p_user_id and u.role in ('member', 'officer', 'admin'))
          or exists (select 1 from public.alliance_memberships m
                       join public.alliances o on o.alliance_id = m.alliance_id and o.is_own
                      where m.user_id = p_user_id))
$$;

-- One message per request answered: how many of the member's marked bases the scan
-- saw, and a line for each, those that moved first (an arrow), those it did not see
-- last (a question mark). The phone knows the words, not the database, hence signs.
create function internal.detect_kill_day_scans(p_now timestamptz default now())
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_written int := 0;
begin
  with answered as (
    update internal.kill_day_scan_requests r
       set told_at = p_now
      from (select q.server_id, internal.kill_day_scan_from(q.server_id) as began
              from internal.kill_day_scan_requests q
             where q.told_at is null and q.requested_at > p_now - interval '2 hours'
             group by q.server_id) f
     where r.server_id = f.server_id and r.told_at is null
       and r.requested_at > p_now - interval '2 hours'
       and r.requested_at <= f.began
    returning r.request_id, r.server_id, r.requested_by, r.stood, f.began
  ),
  lines as (
    select a.request_id, m.captured_at >= a.began as seen,
           row_number() over (partition by a.request_id
                              order by m.captured_at < a.began, not v.moved, m.name) as nr,
           case when m.captured_at < a.began then '? ' || m.name
                else case when v.moved then '→ ' else '' end || m.name || ' '
                     || internal.alert_coords(m.map_server_id, m.x, m.y) end as line
      from answered a
      cross join lateral internal.kill_day_marked(a.requested_by, a.server_id) m
      cross join lateral (
        select coalesce(a.stood ->> m.game_uid::text
                        <> concat_ws(' ', m.map_server_id, m.x, m.y), false) as moved) v
  )
  insert into internal.push_messages
    (user_id, kind, idempotency_key, data, anchor_at, created_at, expires_at)
  select a.requested_by, 'enemy_scan', 'enemy_scan:' || a.request_id,
         jsonb_build_object(
           'name', '#' || a.server_id, 'count', l.seen,
           'by', concat_ws(E'\n', l.shown, case when l.total > 6 then '+' || l.total - 6 end),
           'url', '#/kill-day'),
         a.began, p_now, p_now + interval '30 minutes'
    from answered a
    cross join lateral (
      select count(*) as total, count(*) filter (where x.seen) as seen,
             string_agg(x.line, E'\n' order by x.nr) filter (where x.nr <= 6) as shown
        from lines x where x.request_id = a.request_id) l
   where internal.kill_day_may_tell(a.requested_by)
  on conflict (idempotency_key) do nothing;

  get diagnostics v_written = row_count;
  return v_written;
end;
$$;

-- 0423's body with the answered requests.
create or replace function internal.kill_day_tick()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.kill_day_watches w where w.created_at < now() - interval '8 days';
  perform internal.kill_day_track();
  if internal.detect_kill_day_pushes() + internal.detect_kill_day_scans() > 0 then
    perform internal.push_kick();
  end if;
end;
$$;

-- ----------------------------------------------------------------- the screen

-- 0423's body with the request of each map, and whether one may be made.
create or replace function public.kill_day_status()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case when public.current_app_role() in ('member', 'officer', 'admin') then
    jsonb_build_object(
      'home_servers', to_jsonb(internal.kill_day_home_servers()),
      'scan_on_request', internal.kill_day_scan_heard(),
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
          left join lateral internal.kill_day_scan_ask(t.server_id) a on true), '[]'::jsonb))
  end
$$;

comment on function public.kill_day_status() is
  'Whom 579 and 580 face in the duel, when the kill day is, how fresh each map is, '
  'and the scan asked for (0425).';
comment on function public.request_kill_day_scan(int) is
  'Asks for a duel opponent''s map to be scanned: asked, waiting, fresh, off or not_there (0425).';
comment on function public.take_kill_day_scan_requests() is
  'The maps members want scanned now, oldest first. Collector only; the call also says it '
  'is listening (0425).';

revoke execute on function internal.kill_day_scan_heard() from public, anon, authenticated;
revoke execute on function internal.kill_day_scan_ask(int) from public, anon, authenticated;
revoke execute on function internal.kill_day_may_tell(uuid) from public, anon, authenticated;
revoke execute on function internal.kill_day_marked(uuid, int) from public, anon, authenticated;
revoke execute on function internal.detect_kill_day_scans(timestamptz)
  from public, anon, authenticated;
revoke all on function public.request_kill_day_scan(int) from public, anon, authenticated;
revoke all on function public.take_kill_day_scan_requests() from public, anon, authenticated;
grant execute on function public.request_kill_day_scan(int) to authenticated, service_role;
grant execute on function public.take_kill_day_scan_requests() to service_role;
