-- 0423: kill_day_radar - the duel opponent's bases on the kill day: whom to look
-- for, whose shield is ending or down, and where a base went.
--
-- Owner, 2026-12-23: on the kill day, search the bases of the servers 579 and 580
-- face in the duel, be told when one's shield is about to end or is gone, and see
-- where a base that was hit and thrown stands now. Decided the same day:
--   * each member marks the bases they want; only those are pushed to them;
--   * 10 minutes before the shield ends, and when the base is seen without it;
--   * on screen (a page of its own) and by web push (0418), not to Discord;
--   * the new coordinate, where it stood before, and a push for a marked base.
--
-- WHOM THEY FACE. duel_matchups, from the duel screen's own response
-- (hero.event.info.get, activity 70005): both alliances, their servers and the
-- kill day's hours. One row per SIDE, because the response does not say which
-- side read it. Until an account on 579 or 580 has opened that screen in the
-- week, that server's opponent is unknown and the page says so.
--
-- WHICH BASES. Everything last seen on the opponent's map, and a base of theirs
-- last seen on 579 or 580 since the day began: the kill day lets them jump to
-- us, and a marked base has to be followed there. Bases of an alliance that
-- lives on 579 or 580 are left out: those are ours, over there to hit them.
--
-- WHAT IS REMEMBERED. world_city_newest (0399) holds one row per base and map, so
-- it cannot say that a base moved or HAD a shield. internal.kill_day_bases keeps
-- the last sighting this looked at, one row per base, from an hour before the day
-- until it ends. A minute's work is two maps of about 2,700 rows by primary key;
-- on the other six days the tick finds nothing to do.
--
-- WHEN A SHIELD COUNTS AS DOWN. A broken shield reads as an end in the past, and
-- that, or an end whose hour has come, is believed at once. A tile with no shield
-- field at all while the shield should be running is asked for twice, because the
-- decoder does drop it now and then (0398).
--
-- "MOVED", NEVER "HIT". A base that was thrown and one that teleported look the
-- same on the map.
--
-- NOT HERE: capturing anything (the collector's own job), Discord, other servers'
-- opponents, and any action in the game.
--
-- Every UPDATE and DELETE has a WHERE (hosted pg_safeupdate, 0253).

-- ------------------------------------------------------------- the matchups

create table public.duel_matchups (
  snapshot_id uuid primary key,
  observation_id uuid not null,
  source_command text not null,
  parser_version text not null,
  idempotency_key text not null unique,
  -- The pairing's FIRST reading: the key holds only what a pairing keeps.
  captured_at timestamptz not null,
  collector_id uuid not null references public.collectors (collector_id),
  collected_from_server_id int not null references public.servers (server_id),
  raw jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),

  server_id int not null references public.servers (server_id),
  alliance_external_id text not null,
  alliance_code text,
  alliance_name text,
  -- No foreign key: the other side is a row of its own, which may land later.
  opponent_server_id int not null check (opponent_server_id > 0),
  opponent_external_id text not null,
  opponent_code text,
  opponent_name text,
  fight_starts_at timestamptz not null,
  fight_ends_at timestamptz not null,
  check (fight_ends_at > fight_starts_at),
  check (opponent_server_id <> server_id)
);

create index duel_matchups_server_idx on public.duel_matchups (server_id, fight_ends_at desc);

comment on table public.duel_matchups is
  'Whom each side of the Alliance Duel faces and the kill day''s hours (0423): one row per '
  'side and week, from hero.event.info.get activity 70005.';

alter table public.duel_matchups enable row level security;
-- revoke-then-grant: hosted default privileges give authenticated all (0207).
revoke all on public.duel_matchups from anon, authenticated;
grant select on public.duel_matchups to authenticated;
grant all on public.duel_matchups to service_role;

-- Not community (0282): an account from outside may live on the opponent's side.
create policy member_read on public.duel_matchups
  for select to authenticated
  using ((select public.current_app_role()) in ('member', 'officer', 'admin'));

-- ---------------------------------------------------------- the marked bases

create table public.kill_day_watches (
  user_id uuid not null references auth.users (id) on delete cascade,
  game_uid bigint not null check (game_uid > 0),
  created_at timestamptz not null default now(),
  -- What this member has been pushed already: the end of the shield, and the
  -- sighting of the move.
  told_ending_at timestamptz,
  told_down_at timestamptz,
  told_moved_at timestamptz,
  primary key (user_id, game_uid)
);
create index kill_day_watches_uid_idx on public.kill_day_watches (game_uid);

comment on table public.kill_day_watches is
  'The enemy bases a member marked on the Kill day radar (0423). Theirs alone to read; '
  'written by set_kill_day_watch. Cleared after eight days: the next duel is another server.';

alter table public.kill_day_watches enable row level security;
revoke all on public.kill_day_watches from anon, authenticated;
grant select on public.kill_day_watches to authenticated;
grant all on public.kill_day_watches to service_role;

create policy own_read on public.kill_day_watches
  for select to authenticated
  using (user_id = (select auth.uid()));

-- ------------------------------------------------------- what was last seen

create table internal.kill_day_bases (
  -- The opponent's server, wherever the base stands now.
  server_id int not null,
  game_uid bigint not null,
  fight_starts_at timestamptz not null,
  seen_at timestamptz not null,
  map_server_id int not null,
  x int not null,
  y int not null,
  moved_at timestamptz,
  from_map_server_id int,
  from_x int,
  from_y int,
  -- The last shield it was seen under.
  shield_end_at timestamptz,
  -- The sighting named a shield whose end had passed, rather than no shield.
  says_over boolean not null,
  -- First seen without that shield; null while it has it, or never had one here.
  open_since timestamptz,
  -- The sighting that settled it: later than open_since when it took two.
  open_confirmed_at timestamptz,
  -- Seen once with no shield field while the shield should be running.
  doubt_at timestamptz,
  primary key (server_id, game_uid)
)
with (fillfactor = 70);

comment on table internal.kill_day_bases is
  'The duel opponents'' bases as internal.kill_day_track last saw them, kept for the length '
  'of a kill day (0423): what tells a move and a lost shield from a sighting.';

alter table internal.kill_day_bases enable row level security;
revoke all on internal.kill_day_bases from public, anon, authenticated;

-- ---------------------------------------------------------------- whom, where

-- The two servers this is for (owner, 2026-12-23).
create function internal.kill_day_home_servers()
returns int[]
language sql
immutable
set search_path = ''
as $$ select array[579, 580] $$;

-- The coming or running kill day's opponents, one row per server of ours and
-- opponent. A week whose day is over is not one.
create function internal.kill_day_targets(p_now timestamptz default now())
returns table (
  home_server_id int, server_id int, home_code text, opponent_code text,
  starts_at timestamptz, ends_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct on (m.server_id, m.opponent_server_id, m.alliance_external_id)
         m.server_id, m.opponent_server_id, m.alliance_code, m.opponent_code,
         m.fight_starts_at, m.fight_ends_at
    from public.duel_matchups m
   where m.server_id = any (internal.kill_day_home_servers())
     and m.fight_ends_at > p_now
     and m.fight_starts_at < p_now + interval '7 days'
   order by m.server_id, m.opponent_server_id, m.alliance_external_id, m.captured_at desc
$$;

-- The opponent's bases, each at its newest sighting on any map.
create function internal.kill_day_sightings(p_server_id int, p_starts_at timestamptz)
returns table (
  game_uid bigint, player_id uuid, map_server_id int, x int, y int, name text,
  hq_level int, alliance_code text, captured_at timestamptz, shield_end_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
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
          or a.server_id <> all (internal.kill_day_home_servers()))
$$;

-- ---------------------------------------------------------------- the record

create function internal.kill_day_track(p_now timestamptz default now())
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
     select 1 from internal.kill_day_targets(p_now) t
      where t.server_id = k.server_id and t.starts_at = k.fight_starts_at);

  insert into internal.kill_day_bases as k
    (server_id, game_uid, fight_starts_at, seen_at, map_server_id, x, y, shield_end_at,
     says_over)
  select t.server_id, s.game_uid, t.starts_at, s.captured_at, s.map_server_id, s.x, s.y,
         case when s.shield_end_at > s.captured_at then s.shield_end_at end,
         coalesce(s.shield_end_at <= s.captured_at, false)
    from (select x.server_id, min(x.starts_at) as starts_at
            from internal.kill_day_targets(p_now) x
           where x.starts_at <= p_now + interval '1 hour'
           group by x.server_id) t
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

-- ----------------------------------------------------------------- the pushes

alter table internal.push_messages drop constraint push_messages_kind_check;
alter table internal.push_messages add constraint push_messages_kind_check
  check (kind in ('rally', 'attack', 'shield_ending', 'shield_down', 'test',
                  'gift_key', 'notice', 'guide', 'message', 'news',
                  'enemy_ending', 'enemy_down', 'enemy_moved'));

alter table internal.push_mutes drop constraint push_mutes_topic_check;
alter table internal.push_mutes add constraint push_mutes_topic_check
  check (topic in ('base', 'gift_key', 'posts', 'messages', 'news', 'enemy'));

-- 0419's body, with the enemy's bases a topic of their own.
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
    when p_kind in ('enemy_ending', 'enemy_down', 'enemy_moved') then 'enemy'
  end
$$;

-- One message per marked base and event. What was told is written on the mark, so
-- a shield end that wavers by a few seconds between scans is not told twice.
create function internal.detect_kill_day_pushes(p_now timestamptz default now())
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
           w.user_id, w.game_uid, k.fight_starts_at, w.told_ending_at, w.told_down_at, w.told_moved_at,
           k.seen_at, k.shield_end_at, k.open_since, k.open_confirmed_at, k.doubt_at,
           k.moved_at,
           k.map_server_id, k.x, k.y,
           coalesce('[' || nullif(btrim(n.alliance_code), '') || '] ', '')
             || coalesce(nullif(btrim(n.name), ''), 'UID ' || w.game_uid) as name
      from public.kill_day_watches w
      join internal.kill_day_bases k on k.game_uid = w.game_uid
      join public.world_city_newest n
        on n.map_server_id = k.map_server_id and n.game_uid = k.game_uid
     where k.fight_starts_at <= p_now + interval '10 minutes'
       and exists (select 1 from internal.push_subscriptions s where s.user_id = w.user_id)
       -- Somebody who has left the alliance since is told nothing.
       and (exists (select 1 from public.app_users u
                     where u.user_id = w.user_id and u.role in ('member', 'officer', 'admin'))
            or exists (select 1 from public.alliance_memberships m
                         join public.alliances a on a.alliance_id = m.alliance_id and a.is_own
                        where m.user_id = w.user_id))
     order by w.user_id, w.game_uid, k.seen_at desc
  ),
  due as (
    -- Ten minutes' warning, from a sighting under an hour old.
    select m.*, 'enemy_ending' as kind, m.shield_end_at as at, m.shield_end_at as expires_at
      from marked m
     where m.open_since is null and m.doubt_at is null
       and m.shield_end_at > p_now
       and m.shield_end_at <= p_now + interval '10 minutes'
       and m.seen_at > p_now - interval '1 hour'
       and (m.told_ending_at is null
            or abs(extract(epoch from m.told_ending_at - m.shield_end_at)) > 120)
       and m.shield_end_at >= m.fight_starts_at
    union all
    select m.*, 'enemy_down', m.open_since, p_now + interval '15 minutes'
      from marked m
     -- Fresh by the sighting that settled it: two scans can be further apart than this.
     where m.open_confirmed_at > p_now - interval '15 minutes'
       and m.fight_starts_at <= p_now
       and (m.told_down_at is null
            or abs(extract(epoch from m.told_down_at - m.shield_end_at)) > 120)
    union all
    select m.*, 'enemy_moved', m.moved_at, p_now + interval '15 minutes'
      from marked m
     where m.moved_at > p_now - interval '15 minutes'
       and m.fight_starts_at <= p_now
       and m.told_moved_at is distinct from m.moved_at
  ),
  noted as (
    update public.kill_day_watches w
       set told_ending_at = coalesce(d.ending, w.told_ending_at),
           told_down_at = coalesce(d.down, w.told_down_at),
           told_moved_at = coalesce(d.moved, w.told_moved_at)
      from (select x.user_id, x.game_uid,
                   max(x.shield_end_at) filter (where x.kind = 'enemy_ending') as ending,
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
         d.at, p_now, d.expires_at
    from due d
  on conflict (idempotency_key) do nothing;

  get diagnostics v_written = row_count;
  return v_written;
end;
$$;

create function internal.kill_day_tick()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.kill_day_watches w where w.created_at < now() - interval '8 days';
  perform internal.kill_day_track();
  if internal.detect_kill_day_pushes() > 0 then
    perform internal.push_kick();
  end if;
end;
$$;

-- ----------------------------------------------------------------- the screen

-- Whom we face, when, and how fresh each map is. Null for an account that may
-- not see it.
create function public.kill_day_status()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case when public.current_app_role() in ('member', 'officer', 'admin') then
    jsonb_build_object(
      'home_servers', to_jsonb(internal.kill_day_home_servers()),
      'targets', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'home_server_id', t.home_server_id, 'server_id', t.server_id,
                 'home_code', t.home_code, 'opponent_code', t.opponent_code,
                 'starts_at', t.starts_at, 'ends_at', t.ends_at,
                 'seen_at', (select max(n.captured_at) from public.world_city_newest n
                              where n.map_server_id = t.server_id))
               order by t.home_server_id desc, t.server_id)
          from internal.kill_day_targets() t), '[]'::jsonb))
  end
$$;

-- The opponent's bases as one jsonb (map_atlas's way round the 1,000-row cap),
-- one array per base. Only a server that 579 or 580 faces now; anything else is
-- an empty list.
create function public.kill_day_radar(p_server_id int)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with target as (
    select t.server_id, min(t.starts_at) as starts_at
      from internal.kill_day_targets() t
     where t.server_id = p_server_id
       and public.current_app_role() in ('member', 'officer', 'admin')
     group by t.server_id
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
           w.game_uid is not null)), '[]'::jsonb)
    from target t
    cross join lateral internal.kill_day_sightings(t.server_id, t.starts_at) s
    left join public.players p on p.player_id = s.player_id
    left join internal.kill_day_bases k
      on k.server_id = t.server_id and k.game_uid = s.game_uid and k.fight_starts_at = t.starts_at
    cross join lateral (
      select coalesce(s.captured_at > k.seen_at
                      and (k.map_server_id, k.x, k.y)
                          is distinct from (s.map_server_id, s.x, s.y), false) as fresh) m
    left join public.kill_day_watches w
      on w.game_uid = s.game_uid and w.user_id = (select auth.uid())
$$;

-- Mark or unmark a base. Fifty at a time: more is a list nobody acts on, and each
-- is up to three pushes. The uid is text here as in kill_day_radar.
create function public.set_kill_day_watch(p_game_uid text, p_on boolean)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_base bigint := p_game_uid::bigint;
begin
  if v_uid is null or public.current_app_role() not in ('member', 'officer', 'admin') then
    raise exception 'members only' using errcode = '42501';
  end if;
  if not p_on then
    delete from public.kill_day_watches w where w.user_id = v_uid and w.game_uid = v_base;
    return 'off';
  end if;
  if not exists (
    select 1 from public.world_city_newest n
      join internal.kill_day_targets() t on t.server_id = n.map_server_id
     where n.game_uid = v_base) then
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

comment on function public.kill_day_status() is
  'Whom 579 and 580 face in the duel, when the kill day is, and how fresh each map is (0423).';
comment on function public.kill_day_radar(int) is
  'A duel opponent''s bases with shield, last move and the caller''s marks, as one jsonb (0423).';
comment on function public.set_kill_day_watch(text, boolean) is
  'Marks or unmarks an enemy base for the caller: on, off, full or not_there (0423).';

-- ------------------------------------------------------------------ grants

revoke execute on function internal.kill_day_home_servers() from public, anon, authenticated;
revoke execute on function internal.kill_day_targets(timestamptz) from public, anon, authenticated;
revoke execute on function internal.kill_day_sightings(int, timestamptz)
  from public, anon, authenticated;
revoke execute on function internal.kill_day_track(timestamptz) from public, anon, authenticated;
revoke execute on function internal.detect_kill_day_pushes(timestamptz)
  from public, anon, authenticated;
revoke execute on function internal.kill_day_tick() from public, anon, authenticated;

revoke all on function public.kill_day_status() from public, anon, authenticated;
revoke all on function public.kill_day_radar(int) from public, anon, authenticated;
revoke all on function public.set_kill_day_watch(text, boolean) from public, anon, authenticated;
grant execute on function public.kill_day_status() to authenticated, service_role;
grant execute on function public.kill_day_radar(int) to authenticated, service_role;
grant execute on function public.set_kill_day_watch(text, boolean) to authenticated, service_role;

-- ------------------------------------------------------------------- clock
-- Its own job, as 0418's: an error here must not hold back the alerts for our own.
select cron.schedule('kill-day-radar', '* * * * *', $$ select internal.kill_day_tick(); $$);
