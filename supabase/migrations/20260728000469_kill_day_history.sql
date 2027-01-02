-- 0469. Our server 580 alliance on the last twelve kill days. The opponent radar stays
-- separate: historical presence belongs to officers of the active alliance (0381).
--
-- World tiles age out in a day outside Capital Clash (0459). Retain only
-- observations of our own bases on Saturdays, no raw tile or coordinates.
-- An attack is never sufficient evidence of a fire. An officer can independently
-- record a fire they saw, even on a day the map did not reach the hive.

create table internal.kill_day_scans (
  alliance_id uuid not null references public.alliances on delete cascade,
  game_uid bigint not null,
  seen_at timestamptz not null,
  name text,
  -- Null only for two conflicting tile states at one instant.
  shielded boolean,
  city bigint,
  hp_time bigint,
  hp_value bigint,
  timer_end bigint,
  primary key (alliance_id, seen_at, game_uid)
);
create index kill_day_scans_age on internal.kill_day_scans (seen_at);

create table internal.kill_day_fires (
  alliance_id uuid not null references public.alliances on delete cascade,
  game_uid bigint not null,
  seen_at timestamptz not null,
  recorded_by uuid not null references auth.users on delete cascade,
  created_at timestamptz not null default now(),
  primary key (alliance_id, seen_at, game_uid),
  constraint kill_day_fires_during check (internal.is_kill_day(seen_at))
);
alter table internal.kill_day_scans enable row level security;
alter table internal.kill_day_fires enable row level security;
revoke all on internal.kill_day_scans, internal.kill_day_fires from public, anon, authenticated;

-- Only the HP value and two epoch-second counters in the BuildInfo submessage. The
-- collector stores its wire bytes as hex (protocol/worldmap.py, tile 3).
-- Skip unrelated fields by wire type and never let a bad tile fail sync.
create function internal.kill_day_counters(tile jsonb)
returns bigint[]
language plpgsql immutable strict
set search_path = ''
as $$
declare
  hex_value text := tile #>> '{3,0}';
  bytes bytea;
  pos int := 0;
  size int;
  tag int := 0;
  b int;
  shift int;
  v bigint;
  hp bigint;
  durability bigint;
  ending bigint;
begin
  if hex_value is null or length(hex_value) not between 2 and 16384
      or length(hex_value) % 2 <> 0 or hex_value !~ '^[0-9a-fA-F]+$' then
    return null;
  end if;
  bytes := decode(hex_value, 'hex');
  size := length(bytes);
  while pos < size loop
    -- A varint is a tag, a value or the byte count of a nested field.
    -- Large unrelated uint64 values need only be skipped.
    shift := 0;
    v := 0;
    loop
      if pos >= size or shift > 63 then return null; end if;
      b := get_byte(bytes, pos);
      pos := pos + 1;
      if shift < 56 then
        v := v | ((b & 127)::bigint << shift);
      else
        v := -1;
      end if;
      exit when b < 128;
      shift := shift + 7;
    end loop;
    if tag = 0 then
      if v not between 8 and 2147483647 then return null; end if;
      case v & 7
        when 0, 2 then tag := v;
        when 1 then pos := pos + 8;
        when 5 then pos := pos + 4;
        else return null;
      end case;
    else
      if (tag & 7) = 2 then
        if v not between 0 and size - pos then return null; end if;
        pos := pos + v::int;
      elsif v between 1 and 4294967295 then
        if tag = 10 * 8 then hp := v; end if;
        if tag = 13 * 8 then durability := v; end if;
        if tag = 24 * 8 then ending := v; end if;
      end if;
      tag := 0;
    end if;
  end loop;
  if tag <> 0 or pos <> size then return null; end if;
  return array[hp, durability, ending];
end;
$$;
revoke all on function internal.kill_day_counters(jsonb) from public, anon, authenticated;

-- Preserve the same meaning as 0444: only whether the shield was up at
-- capture. Never compare that end time with the clock.
create function internal.keep_kill_day_scans()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  with observations as materialized (
    select distinct on (w.alliance_id, w.captured_at, w.game_uid)
           w.alliance_id, w.game_uid, w.captured_at, w.name,
           case when bool_and(coalesce(w.shield_end_at > w.captured_at,false)) over sighting then true
                when not bool_or(coalesce(w.shield_end_at > w.captured_at,false)) over sighting then false
           end as shielded,
           internal.city_object_id(w.raw) as city, internal.kill_day_counters(w.raw) as counters
      from new_rows w
      join public.alliances a on a.alliance_id = w.alliance_id and a.is_own and a.server_id = 580
     where coalesce(w.map_server_id,w.server_id) = 580
       and w.captured_at >= now() - interval '84 days'
       and internal.is_kill_day(w.captured_at)
    window sighting as (partition by w.alliance_id,w.captured_at,w.game_uid)
     order by w.alliance_id, w.captured_at, w.game_uid
  )
  insert into internal.kill_day_scans as s
    (alliance_id, game_uid, seen_at, name, shielded, city, hp_time, hp_value, timer_end)
  select alliance_id, game_uid, captured_at, name, shielded, city, counters[1], counters[2], counters[3]
    from observations
  on conflict (alliance_id, seen_at, game_uid) do update
    set shielded = null where s.shielded is not null and s.shielded is distinct from excluded.shielded;
  if found then
    delete from internal.kill_day_scans where seen_at < now() - interval '84 days';
    delete from internal.kill_day_fires where seen_at < now() - interval '84 days';
  end if;
  return null;
end;
$$;
revoke all on function internal.keep_kill_day_scans() from public, anon, authenticated;

-- Install before taking the historical snapshot so no concurrent insert
-- can fall between the snapshot and the trigger.
create trigger keep_kill_day_scans
after insert on public.world_city_snapshots
referencing new table as new_rows for each statement
execute function internal.keep_kill_day_scans();

-- The game clock never has DST. Include a running day, never the next one.
create function internal.kill_day_windows()
returns table (starts timestamptz, ends timestamptz)
language sql stable rows 12 set search_path = ''
as $$
  select h.starts_at - i * interval '168 hours', h.ends_at - i * interval '168 hours'
    from internal.kill_day_hours() h cross join generate_series(0, 12) i
   where h.starts_at - i * interval '168 hours' <= now()
   order by 1 desc limit 12
$$;
revoke all on function internal.kill_day_windows() from public, anon, authenticated;

-- Prior to parser 1.7 the map did not read alliance membership. Only for
-- those old tiles, require one team and one roster server for that uid on
-- that game day. Match the map the player lives on, not just the server
-- encoded in the uid before a transfer (0318). Older tiles with no map
-- server fall back to the home server.
-- Bound the roster and uid lookups by game-day start/end so they can use
-- the captured_at indexes. This runs once, never on the request path.
create function internal.backfill_kill_day_scans()
returns void language sql set search_path = ''
as $$
  with roster as materialized (
    select d.starts, d.ends, r.game_uid, min(r.server_id) as server_id,
           min(r.alliance_id::text)::uuid as alliance_id
      from internal.kill_day_windows() d
      join public.alliance_member_snapshots r
        on r.captured_at >= d.starts and r.captured_at < d.ends
     group by d.starts, d.ends, r.game_uid
    having count(distinct r.alliance_id) = 1 and count(distinct r.server_id) = 1
  ),
  tiles as (
    select a.alliance_id,w.game_uid,w.captured_at,w.name,w.shield_end_at,w.raw
      from public.world_city_snapshots w
      join public.alliances a on a.alliance_id = w.alliance_id and a.is_own and a.server_id = 580
     where coalesce(w.map_server_id,w.server_id) = 580
       and w.captured_at >= now() - interval '84 days' and internal.is_kill_day(w.captured_at)
    union all
    select r.alliance_id,w.game_uid,w.captured_at,w.name,w.shield_end_at,w.raw
      from roster r
      join public.alliances a on a.alliance_id = r.alliance_id and a.is_own
       and a.server_id = r.server_id and a.server_id = 580
      join public.world_city_snapshots w on w.game_uid = r.game_uid
       and coalesce(w.map_server_id,w.server_id) = 580
       and w.captured_at >= r.starts and w.captured_at < r.ends
     where w.in_alliance is null and w.alliance_id is null and w.parser_version ~ '^1[.][0-6][.]'
  ),
  observations as materialized (
    select w.alliance_id, w.game_uid, w.captured_at, w.name,
           case when bool_and(coalesce(w.shield_end_at > w.captured_at,false)) over sighting then true
                when not bool_or(coalesce(w.shield_end_at > w.captured_at,false)) over sighting then false
           end as shielded,
           internal.city_object_id(w.raw) as city, internal.kill_day_counters(w.raw) as counters
      from tiles w
    window sighting as (partition by w.alliance_id,w.captured_at,w.game_uid)
  )
  insert into internal.kill_day_scans
    (alliance_id, game_uid, seen_at, name, shielded, city, hp_time, hp_value, timer_end)
  select distinct on (alliance_id, captured_at, game_uid)
         alliance_id, game_uid, captured_at, name, shielded, city, counters[1], counters[2], counters[3]
    from observations order by alliance_id, captured_at, game_uid, shielded desc
  on conflict do nothing
$$;
revoke all on function internal.backfill_kill_day_scans() from public, anon, authenticated;
select internal.backfill_kill_day_scans();

-- current_app_role() can fall back to a legacy role on accounts without
-- membership (0193). Historical presence needs an explicit team officer
-- or a global administrator. The same gate applies to corrections.
create function internal.kill_day_alliance()
returns uuid language sql stable set search_path = ''
as $$
  select a.alliance_id
    from public.alliances a
   where a.alliance_id = public.active_alliance() and a.is_own and a.server_id = 580
     and auth.uid() is not null
     and (public.current_app_role() = 'admin'
       or (public.current_app_role() = 'officer' and exists (
         select 1 from public.alliance_memberships m
          where m.user_id = auth.uid() and m.alliance_id = a.alliance_id and m.role = 'officer'
       )))
$$;
revoke all on function internal.kill_day_alliance() from public, anon, authenticated;

-- One delivered alert, whatever the number of translated channels (0468).
-- The original is authoritative for the player and detector variables.
-- A translated delivery can still prove that the alert went out when the
-- original delivery failed. Both channels must belong to the selected team.
-- 0412 added vars. The older detectors wrote the same values into fixed
-- templates (0397, 0398). No display-name, attacker or coordinate matching
-- is ever used for player identity. The shield's anchor_at is the old
-- shield expiry, NOT the sighting. It may be several days wrong (0444).
create function internal.kill_day_discord(p_team uuid)
returns table (
  starts timestamptz, player_id uuid, kind text, sent_at timestamptz, seen_at timestamptz,
  attacks int, scouts int, rallies int)
language sql stable set search_path = ''
as $$
  with channels as materialized (
    select c.channel from public.notification_channels c
     where coalesce(c.alliance_id, public.primary_own_alliance()) = p_team
  ),
  deliveries as (
    select case
             when m.language is null then m.idempotency_key
             when starts_with(m.idempotency_key, 'lang:' || m.language || ':' || p_team || ':')
               then split_part(m.idempotency_key, 'lang:' || m.language || ':' || p_team || ':', 2)
           end as source_key,
           min(m.delivered_at) as sent_at
      from public.notification_outbox m join channels c using (channel)
     where m.event in ('member_attacked','shield_alert')
       and m.created_at >= now() - interval '84 days' and m.delivered_at <= now()
     group by 1
  ),
  messages as (
    select d.starts, o.player_id, o.event, e.sent_at, o.created_at, o.vars, o.body
      from deliveries e
      join public.notification_outbox o on o.idempotency_key = e.source_key
      join channels c on c.channel = o.channel
      join internal.kill_day_windows() d on o.created_at >= d.starts and o.created_at < d.ends
     where o.language is null and o.created_at <= now()
       and (o.event = 'member_attacked' or (o.event = 'shield_alert' and o.alarm_step = 'down'))
       and coalesce(o.vars ->> 'coords',
             substring(o.body from '(?:^|\n)Base: (#[0-9]+ X:[0-9]+ Y:[0-9]+)')) like '#580 X:%'
  ),
  parsed as (
    select m.starts, m.player_id, m.sent_at, m.created_at,
           case when m.event = 'member_attacked' then 'attack' else 'shield' end as kind,
           to_timestamp(case when m.event = 'shield_alert' then coalesce(
               substring(m.vars ->> 'seen' from '^<t:([0-9]{10}):R>$'),
               substring(m.body from 'was seen without (?:a|its) shield <t:([0-9]{10}):R>'))
             else coalesce(
               substring(m.vars ->> 'last_attack' from '^<t:([0-9]{10}):R>$'),
               substring(m.body from 'was attacked [0-9]+ times?, last <t:([0-9]{10}):R>'))
             end::bigint) as seen_at,
           coalesce(substring(m.vars ->> 'attacks' from '^[0-9]{1,8}$'),
             substring(m.body from 'was attacked ([0-9]{1,8}) times?, last'), '0')::int as attacks,
           coalesce(substring(m.vars ->> 'scouts' from '^[0-9]{1,8}$'),
             substring(m.body from '(?:^|\n)Scouted ([0-9]{1,8}) times?\.'), '0')::int as scouts,
           coalesce(substring(m.vars ->> 'rallies' from '^[0-9]{1,8}$'),
             substring(m.body from '(?:^|\n)([0-9]{1,8}) rallies on '),
             case when m.body ~ '(?:^|\n)A rally on ' then '1' else '0' end)::int as rallies
      from messages m
  )
  select p.starts, p.player_id, p.kind, p.sent_at,
         -- The detector rounds epoch seconds. Keep a legitimate pre-reset
         -- sighting visible, but never count it as an in-day observation.
         case when p.seen_at between p.created_at - interval '7 days'
                      and p.created_at + interval '1 second' then p.seen_at end,
         p.attacks, p.scouts, p.rallies
    from parsed p
$$;
revoke all on function internal.kill_day_discord(uuid) from public, anon, authenticated;

-- The SQL-standard wrappers bind the internal helpers at creation. No
-- authenticated user gets USAGE on the private schema or direct table access.
create function internal.kill_day_history()
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  team uuid := internal.kill_day_alliance();
  reader uuid := auth.uid();
  tag text;
begin
  if reader is null or team is null then
    return null;
  end if;
  select coalesce(a.current_code, a.current_name) into tag
    from public.alliances a where a.alliance_id = team and a.is_own;
  if not found then return null; end if;

  return (
    with days as materialized (select * from internal.kill_day_windows()),
    -- Historical membership, not the current roster applied retroactively.
    roster as materialized (
      select distinct on (d.starts, r.game_uid)
             d.starts, r.game_uid, r.name
        from days d
        join public.alliance_member_snapshots r
          on r.alliance_id = team and r.captured_at >= d.starts
         and r.captured_at < d.ends and r.captured_at <= now()
       order by d.starts, r.game_uid, r.captured_at desc
    ),
    scans as materialized (
      select d.starts, d.ends, s.*,
             lag(s.hp_value) over (partition by d.starts,s.game_uid order by s.seen_at) as prev_hp,
             lead(s.shielded) over (partition by d.starts,s.game_uid order by s.seen_at) as next_up,
             lead(s.seen_at) over (partition by d.starts,s.game_uid order by s.seen_at) as next_seen
        from days d
        join internal.kill_day_scans s on s.alliance_id = team
         and s.seen_at >= d.starts and s.seen_at < d.ends and s.seen_at <= now()
    ),
    shield as (
      select starts, game_uid, (array_agg(name order by seen_at desc))[1] as name,
             min(seen_at) as first_seen, max(seen_at) as last_seen,
             -- As in 0398, one missing shield field is inconclusive.
             min(seen_at) filter (where not shielded and next_up is false) as first_open,
             min(next_seen) filter (where not shielded and next_up is false) as confirmed_at,
             min(seen_at) filter (where shielded) as first_up,
             min(seen_at) filter (where shielded is distinct from false) as first_not_open,
             min(seen_at) filter (where not shielded) as first_missing
        from scans group by starts,game_uid
    ),
    members as materialized (
      select starts, game_uid, coalesce(r.name,s.name,game_uid::text) as name,
             s.first_seen, s.last_seen, s.first_open, s.first_missing,
             s.confirmed_at, s.first_up, s.first_not_open
        from roster r full join shield s using (starts,game_uid)
    ),
    -- Only the UID ↔ player_id identity comes from players (0002).
    -- The team's membership still has to be proved on the day itself.
    identities as materialized (
      select m.starts, m.game_uid, p.player_id
        from members m join public.players p using (game_uid)
    ),
    messages as materialized (
      select n.*, i.game_uid
        from internal.kill_day_discord(team) n
        left join identities i using (starts,player_id)
    ),
    alerts_by_day as (
      select d.starts, min(n.sent_at) as first_sent, max(n.sent_at) as last_sent,
             count(*) filter (where n.kind='attack') as attack,
             count(*) filter (where n.kind='shield') as shield,
             count(*) filter (where n.sent_at is not null and n.game_uid is null) as unmatched
        from days d left join messages n using (starts)
       group by d.starts
    ),
    -- Camera reads show the collector was working. They do not say which
    -- bases were in view. The server/captured_at index is sufficient.
    coverage as (
      select d.starts, count(v.captured_at) as viewports,
             min(v.captured_at) as viewport_first,max(v.captured_at) as viewport_last
        from days d
        left join public.world_viewport_snapshots v
          on v.server_id = 580 and v.captured_at >= d.starts
         and v.captured_at < d.ends and v.captured_at <= now()
       group by d.starts
    ),
    alerts_by_member as (
      select starts, game_uid,
             min(seen_at) filter (where kind='shield' and seen_at >= starts
                  and seen_at < starts + interval '24 hours') as shield_alert,
             jsonb_agg(jsonb_build_object(
               'kind',kind,'sent',sent_at,'at',seen_at,
               'beforeReset',coalesce(seen_at < starts,false),
               'attacks',attacks,'scouts',scouts,'rallies',rallies
             ) order by sent_at desc, kind) as alerts
        from messages where game_uid is not null
       group by starts, game_uid
    ),
    -- A notice identifies the target even after its tiles were pruned.
    -- Discord (0397) and push (0418) throttle repeat alerts. Include the
    -- other marches at the same city during this game day, without using
    -- another day's city/owner association or counting any leg twice.
    notices as (
      select i.starts, i.game_uid, n.snapshot_id
        from identities i join internal.member_attack_notices n using (player_id)
       where n.noticed_at >= i.starts and n.noticed_at < i.starts + interval '24 hours'
      union
      select i.starts, i.game_uid, n.snapshot_id
        from identities i join internal.push_attack_notices n using (player_id)
       where n.noticed_at >= i.starts and n.noticed_at < i.starts + interval '24 hours'
    ),
    cities as (
      select starts, city, min(game_uid) as game_uid
        from (
          select distinct starts, game_uid, city from scans where city is not null
          union all
          select n.starts, n.game_uid, w.target_uuid
            from notices n join public.world_attack_marches w using (snapshot_id)
           where w.server_id = 580 and w.captured_at >= n.starts
             and w.captured_at < n.starts + interval '24 hours' and w.captured_at <= now()
        ) seen
       group by starts, city
      having count(distinct game_uid) = 1
    ),
    hits as materialized (
      select t.starts, t.game_uid, w.captured_at, w.ends_at
        from cities t
        join public.world_attack_marches w on w.target_uuid = t.city
         and w.captured_at >= t.starts and w.captured_at < t.starts + interval '24 hours'
       where w.kind = 'attack' and w.server_id = 580 and w.captured_at <= now()
         and w.owner_alliance_code is distinct from tag
         and not exists (select 1 from members m where m.starts=t.starts and m.game_uid=w.owner_game_uid)
    ),
    -- Opening is a question about the first evidence after reset. Evaluate
    -- each half-open window separately. A second open tile at 00:05 cannot
    -- confirm the first five minutes. An old alarm, an afternoon tile and
    -- the fact of being attacked do not imply any opening shield status.
    opening_windows as (
      select m.*, w.minutes, m.starts + make_interval(mins => w.minutes) as cutoff,
             n.shield_alert, least(m.first_seen,n.shield_alert) as earliest
        from members m left join alerts_by_member n using (starts,game_uid)
        cross join (values (5),(10),(15)) w(minutes)
    ),
    opening_status as (
      select starts,game_uid,minutes,cutoff,
             case when earliest < cutoff then earliest end as observed,
             case
               when earliest is null or earliest >= cutoff then 'unknown'
               -- Discord timestamps round to the second. A simultaneous
               -- down alert and shielded or disputed tile prove neither.
               when first_seen < cutoff and shield_alert < cutoff
                and first_seen is distinct from first_missing
                and extract(epoch from first_seen)::bigint = extract(epoch from shield_alert)::bigint
                 then 'unknown'
               when shield_alert < cutoff and (first_seen is null or shield_alert < first_seen)
                 then 'down'
               when first_up = first_seen then 'up'
               when first_open = first_seen and confirmed_at < cutoff then 'down'
               -- A verified loss can confirm a single missing field, but
               -- never reach back through an intervening shield or conflict.
               when first_missing = first_seen and shield_alert < cutoff
                and (first_not_open is null or
                     extract(epoch from shield_alert)::bigint < extract(epoch from first_not_open)::bigint)
                 then 'down'
               else 'unknown'
             end as status
        from opening_windows
    ),
    opening_hits as (
      select o.starts,o.game_uid,o.minutes,o.status,o.observed,
             min(h.captured_at) filter (where h.captured_at < o.cutoff) as hit,
             min(h.captured_at) filter (where h.captured_at >= o.cutoff) as later
        from opening_status o
        left join hits h on o.status = 'down' and h.starts=o.starts and h.game_uid=o.game_uid
         and h.captured_at >= o.observed
       group by o.starts,o.game_uid,o.minutes,o.status,o.observed
    ),
    opening as (
      select starts,game_uid,
             jsonb_agg(jsonb_build_object(
               'minutes',minutes,'status',status,'at',observed,'hit',hit,'later',later
             ) order by minutes) as details
        from opening_hits group by starts,game_uid
    ),
    observations as (
      select d.starts, f.game_uid, f.seen_at as at_time, f.seen_at as until_time, 'reported'::text as kind, f.recorded_by = reader as mine
        from days d join internal.kill_day_fires f
          on f.alliance_id = team and f.seen_at >= d.starts and f.seen_at < d.ends
      union all
      -- Estimate only. Counter 3.24 minus 30 minutes sometimes aligns
      -- with a hit, sometimes spans several. Require a same-day HP clock,
      -- plausible timer AND a city HP drop or a matching direct attack.
      -- Collapse timer extensions under that one HP clock. Allow 15s of
      -- capture skew, but never carry a timer over a reset.
      select s.starts, s.game_uid, to_timestamp(s.hp_time), max(to_timestamp(s.timer_end - 1800)),
             'estimated', false
        from scans s
       where s.hp_time >= extract(epoch from s.starts)
         and s.hp_time <= s.timer_end - 1800
         and s.timer_end - 1800 < extract(epoch from s.ends)
         and s.timer_end - 1800 <= extract(epoch from least(now(),s.seen_at + interval '15 seconds'))
       group by s.starts,s.game_uid,s.hp_time
       having bool_or(s.hp_value < s.prev_hp) or exists (
          select 1 from hits h where h.starts=s.starts and h.game_uid=s.game_uid
             and coalesce(h.ends_at,h.captured_at) between to_timestamp(s.hp_time)-interval '15 seconds'
                 and max(to_timestamp(s.timer_end - 1800))+interval '15 seconds'
       )
      union all
      -- A direct march is a separate observation, never a fire. Cover
      -- first sighting through the recorded arrival when present.
      select h.starts, h.game_uid, h.captured_at, greatest(h.captured_at,h.ends_at),
             'attack', false
        from hits h
    ),
    presence as (
      select f.*,
             case when p.online_state='offline' and p.offline_since <= f.at_time then true
                  when p.online_state='online' and p.captured_at = f.at_time and f.kind = 'reported' then false
             end as offline
        from observations f
        left join lateral (
          -- A later roster can certify a continuous period offline. A
          -- stale earlier row, a redacted reading, or a later login cannot.
          select a.captured_at, a.online_state, a.offline_since
            from public.alliance_member_snapshots a
           where a.alliance_id = team and a.game_uid = f.game_uid
             and a.captured_at >= f.until_time
             and a.captured_at <= least(now(), f.until_time + interval '24 hours')
             and not a.presence_redacted and a.online_state is not null
           order by a.captured_at limit 1
        ) p on true
    ),
    incidents as (
      select starts, game_uid,
             min(at_time) filter (where kind = 'attack') as first_hit,
             count(*) filter (where kind = 'attack') as hits,
             min(at_time) filter (where kind = 'attack' and offline) as first_offline_hit,
             count(*) filter (where kind = 'attack' and offline) as offline_hits,
             jsonb_agg(jsonb_build_object(
               'at',at_time,'until',until_time,'estimated',kind = 'estimated','mine',mine,'offline',offline
             ) order by at_time desc, kind) filter (where kind <> 'attack') as fires
        from presence group by starts,game_uid
    )
    select jsonb_build_object(
      'server',580,'alliance',team,'code',coalesce(tag,''),'canLog',public.has_permission('data.enter'),
      'days',(select jsonb_agg((starts at time zone 'UTC')::date order by starts desc) from days),
      'alerts',(select jsonb_agg(jsonb_build_object(
          'day',(starts at time zone 'UTC')::date,'first',first_sent,'last',last_sent,
          'attack',attack,'shield',shield,'unmatched',unmatched,
          'viewports',viewports,'viewportFirst',viewport_first,'viewportLast',viewport_last
        ) order by starts desc) from alerts_by_day join coverage using (starts)),
      'records',coalesce(jsonb_agg(jsonb_build_object(
        'day',(m.starts at time zone 'UTC')::date,'uid',m.game_uid::text,'name',m.name,
        'opening',o.details,'first',m.first_seen,'last',m.last_seen,'open',m.first_open,
        'single',m.first_missing,'attacked',a.first_hit,'attacks',coalesce(a.hits,0),
        'offlineAttacks',coalesce(a.offline_hits,0),'firstOfflineAttack',a.first_offline_hit,
        'shieldAlert',n.shield_alert,'alerts',coalesce(n.alerts,'[]'::jsonb),
        'fires',coalesce(a.fires,'[]'::jsonb)
      ) order by m.starts desc, m.game_uid),'[]'::jsonb)
    )
    from members m left join incidents a using (starts,game_uid)
    left join alerts_by_member n using (starts,game_uid)
    join opening o using (starts,game_uid)
  );
end;
$$;

create function public.kill_day_history()
returns jsonb language sql stable security invoker set search_path = ''
return internal.kill_day_history();

revoke execute on function internal.kill_day_history(), public.kill_day_history() from public, anon;
grant execute on function internal.kill_day_history(), public.kill_day_history() to authenticated;


create function internal.record_kill_day_fire(
  p_alliance uuid, p_game_uid text, p_seen_at timestamptz, p_remove boolean)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  reader uuid := auth.uid();
  member_uid bigint;
  start_at timestamptz;
begin
  if reader is null or p_alliance is null or p_alliance is distinct from internal.kill_day_alliance()
     or public.has_permission('data.enter') is not true
     or p_game_uid is null or p_game_uid !~ '^[1-9][0-9]{0,17}$'
     or p_remove is null or p_seen_at is null or p_seen_at > now()
     or p_seen_at <> date_trunc('second', p_seen_at) then
    return false;
  end if;
  member_uid := p_game_uid::bigint;
  select starts into start_at from internal.kill_day_windows()
   where starts <= p_seen_at and p_seen_at < ends;
  if not found then return false; end if;

  if p_remove then
    delete from internal.kill_day_fires
     where alliance_id = p_alliance and game_uid = member_uid
       and seen_at = p_seen_at and recorded_by = reader;
    return found;
  end if;
  if not exists (
    select 1 from public.alliance_member_snapshots r
     where r.alliance_id = p_alliance and r.game_uid = member_uid
       and r.captured_at >= start_at and r.captured_at < start_at + interval '24 hours'
       and r.captured_at <= now()
  ) and not exists (
    select 1 from internal.kill_day_scans s
     where s.alliance_id = p_alliance and s.game_uid = member_uid
       and s.seen_at >= start_at and s.seen_at < start_at + interval '24 hours'
       and s.seen_at <= now()
  ) then return false; end if;
  insert into internal.kill_day_fires (alliance_id,game_uid,seen_at,recorded_by)
    values (p_alliance,member_uid,p_seen_at,reader)
    on conflict do nothing;
  return found;
end;
$$;

create function public.record_kill_day_fire(
  p_alliance uuid, p_game_uid text, p_seen_at timestamptz, p_remove boolean)
returns boolean language sql security invoker set search_path = ''
return internal.record_kill_day_fire(p_alliance,p_game_uid,p_seen_at,p_remove);

revoke execute on function internal.record_kill_day_fire(uuid,text,timestamptz,boolean),
 public.record_kill_day_fire(uuid,text,timestamptz,boolean) from public, anon;
grant execute on function internal.record_kill_day_fire(uuid,text,timestamptz,boolean),
 public.record_kill_day_fire(uuid,text,timestamptz,boolean) to authenticated;
