-- 0397: member attack alerts - on the Saturday kill day, when an enemy hits a
-- member's base, the alliance's Discord channel says so and mentions them.
--
-- Owner, 2026-12-12: "토요일 킬데이에 하이브에서 우리 연맹 멤버가 공격 받고
-- 있으면 알람, 공격 받은 멤버가 웹사이트랑 디코 가입되어 있으면 멘션".
--
-- WHERE IT COMES FROM. Every march the map draws names its target by the world
-- object's own id (targetUuid), and a city tile carries the same id
-- (world_city_snapshots.raw "100", world_map parser). The collector
-- (city_attacks 1.0.0, called by world_trucks for both world march pushes)
-- keeps each march aimed at a city in world_attack_marches, one row at its
-- first sighting:
--   (type 0, target 11) attack  - lands a median 6 s after we first see it;
--   (type 4, target 17) scout   - no army;
--   (type 1, target 12) rally   - seen while it gathers, ends_at = sets off.
-- On the 2026-12-05 kill day all 462 such marches named a city we had on the
-- map; WKD of server 585 hit 29 CBFW members 315 times, 259 of them in the
-- first hour. The meanings are inferred (docs/runbooks/capture-sweep.md), not
-- read off a labelled screen.
--
-- WHAT IT SENDS, each minute (alerts-detect), on the kill day only - the game
-- day that starts Saturday 02:00 UTC:
--   * for each alliance of ours with a 'member_attacked' channel, each member
--     on its newest roster whose base we have on the map (the newest sighting
--     carries the city's id);
--   * the marches at that base captured in the last 15 minutes, not ours (not
--     on that roster, not flying that alliance's code), not yet announced;
--   * a message when a new RALLY is among them (the one kind with warning
--     time: it sets off minutes later), or when there are new ATTACKS, the
--     newest under 5 minutes old, and nothing was said about this member in
--     the last 10 minutes. Scouts alone say nothing; they are counted when a
--     message goes. So a member hit 36 times hears about it every 10 minutes
--     with a count, not 36 times;
--   * the member is mentioned when their character is linked to an account
--     with a Discord id (internal.discord_user_id, 0367). Without one the
--     message still goes, naming them: the officers in the channel can act.
--
-- Because an attack lands seconds after it is first seen, and a row reaches
-- the database 30-40 s after capture, an attack message says "being hit",
-- never "about to be". It is only as complete as what the collector's camera
-- sees: the hive must be on screen (docs/runbooks/attack-alerts.md).
--
-- Database-owned (pg_net, 0324): added to database_owned_events and to
-- DATABASE_OWNED in notify/worker.py. An older dw-notify still running would
-- send it a second time, so it is restarted before the switch goes on. Off
-- until an admin picks a channel under Settings › Notifications.
--
-- Not here: alerts outside the kill day, early warning for single attacks
-- (there is none to give), other alliances' members, direct messages, and a
-- per-member opt-out.
--
-- Every UPDATE has a WHERE (hosted pg_safeupdate, 0253); there are none here.

-- ------------------------------------------------------------ the marches

create table public.world_attack_marches (
  snapshot_id uuid primary key,
  observation_id uuid not null,
  source_command text not null,
  parser_version text not null,
  idempotency_key text not null unique,
  -- The march's FIRST sighting: the key holds only what a march keeps for life.
  captured_at timestamptz not null,
  collector_id uuid not null references public.collectors (collector_id),
  collected_from_server_id int not null references public.servers (server_id),
  raw jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),

  -- The TARGET's server: the subject is the city being hit.
  server_id int not null references public.servers (server_id),
  kind text not null check (kind in ('attack', 'scout', 'rally')),
  march_uuid text not null,
  march_type smallint not null,
  march_target smallint not null,
  march_status smallint,
  owner_game_uid bigint not null,
  owner_name text,
  owner_alliance_code text,
  owner_alliance_name text,
  -- Where the owner came from (originServer); no foreign key, it is theirs.
  owner_server_id int,
  -- The city's world object id: world_city_snapshots.raw -> '100' ->> 0.
  target_uuid bigint not null check (target_uuid > 0),
  target_pos int check (target_pos is null or target_pos > 0),
  from_pos int check (from_pos is null or from_pos > 0),
  army_weight bigint check (army_weight is null or army_weight >= 0),
  in_battle boolean,
  started_at timestamptz,
  -- A rally's moment it sets off; a march's arrival or return.
  ends_at timestamptz
);

-- The detector looks a city up by its object id, which is unique across the
-- servers, so the id leads here rather than server_id.
create index world_attack_marches_target_idx
  on public.world_attack_marches (target_uuid, captured_at desc);

comment on table public.world_attack_marches is
  'Marches aimed at a city (0397): attack (type 0, target 11), scout (4, 17) and rally '
  '(1, 12), one row per march at its first sighting, whoever sent it. target_uuid is the '
  'city tile''s object id (world_city_snapshots.raw "100").';

alter table public.world_attack_marches enable row level security;
-- Nothing on the site reads it yet: the detector runs as its owner. Hosted
-- default privileges give authenticated everything (0207), so say it outright.
revoke all on public.world_attack_marches from anon, authenticated;
grant all on public.world_attack_marches to service_role;

-- ------------------------------------------------------- what was announced

create table internal.member_attack_notices (
  player_id uuid not null references public.players (player_id) on delete cascade,
  snapshot_id uuid not null references public.world_attack_marches (snapshot_id) on delete cascade,
  noticed_at timestamptz not null,
  primary key (player_id, snapshot_id)
);

create index member_attack_notices_recent_idx
  on internal.member_attack_notices (player_id, noticed_at desc);

comment on table internal.member_attack_notices is
  'Each march at a member''s base already counted in a Discord message (0397), so none '
  'is counted twice; the newest noticed_at per member is the 10-minute throttle.';

revoke all on internal.member_attack_notices from public, anon, authenticated;
grant all on internal.member_attack_notices to service_role;

-- ---------------------------------------------------------------- helpers

-- The kill day: the game day that starts Saturday 02:00 UTC (the game's day
-- turns at 02:00 UTC, as its week does on Monday).
create function internal.is_kill_day(p_at timestamptz)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select extract(isodow from (p_at at time zone 'UTC') - interval '2 hours') = 6
$$;

-- A city's object id from a map sighting's raw tile, or null.
create function internal.city_object_id(p_raw jsonb)
returns bigint
language sql
immutable
set search_path = ''
as $$
  -- Nested, because AND does not promise an order: the casts only ever see a
  -- JSON number, whose text always casts to numeric.
  select case when jsonb_typeof(p_raw -> '100' -> 0) = 'number' then
    case when (p_raw -> '100' ->> 0) ~ '^[1-9][0-9]{0,18}$'
          and (p_raw -> '100' ->> 0)::numeric <= 9223372036854775807
         then (p_raw -> '100' ->> 0)::numeric::bigint
    end
  end
$$;

create function internal.member_attack_title(p_name text, p_rally boolean)
returns text
language sql
immutable
set search_path = ''
as $$
  select left(
    case when p_rally then 'Rally incoming — ' else 'Under attack — ' end
      || internal.shield_alert_name(p_name), 256)
$$;

-- p_by: up to three attackers, already escaped; p_more: how many others.
create function internal.member_attack_body(
  p_name text, p_map_server int, p_x int, p_y int,
  p_attacks int, p_last_attack timestamptz,
  p_rallies int, p_rally_at timestamptz, p_rally_by text,
  p_scouts int, p_by text, p_more int)
returns text
language sql
immutable
set search_path = ''
as $$
  select concat_ws(chr(10),
    case when p_attacks > 0 then
      internal.shield_alert_name(p_name) || ' was attacked ' || p_attacks
        || case when p_attacks = 1 then ' time' else ' times' end
        || ', last <t:' || extract(epoch from p_last_attack)::bigint || ':R>.'
    end,
    case when p_rallies > 0 then
      case when p_rallies = 1 then 'A rally' else p_rallies || ' rallies' end
        || ' on ' || internal.shield_alert_name(p_name)
        || coalesce(case when p_rallies = 1 then ' by ' else ', the first by ' end || p_rally_by, '')
        || coalesce(' sets off <t:' || extract(epoch from p_rally_at)::bigint || ':R>.',
                    ' is gathering.')
    end,
    case when p_scouts > 0 then
      'Scouted ' || p_scouts || case when p_scouts = 1 then ' time.' else ' times.' end
    end,
    case when p_by is not null then
      'By: ' || p_by || case when p_more > 0 then ' and ' || p_more || ' more' else '' end || '.'
    end,
    case when p_x is not null and p_y is not null then
      'Base: ' || coalesce('#' || p_map_server || ' ', '') || 'X:' || p_x || ' Y:' || p_y
    end)
$$;

-- One attacker as the message names them: "Raider [ENM] #585".
create function internal.member_attack_owner(p_name text, p_uid bigint, p_code text, p_server int)
returns text
language sql
immutable
set search_path = ''
as $$
  select internal.shield_alert_name(coalesce(nullif(btrim(p_name), ''), 'UID ' || p_uid))
    || coalesce(' [' || internal.shield_alert_name(nullif(btrim(p_code), '')) || ']', '')
    || coalesce(' #' || p_server, '')
$$;

-- -------------------------------------------------------------- the detector

-- p_now is the clock, so the kill day and every window can be tested on any
-- day; the cron passes nothing.
create function internal.detect_member_attacks(p_now timestamptz default now())
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_written int := 0;
begin
  if not internal.is_kill_day(p_now) then
    return 0;
  end if;

  with routed as materialized (
    select a.alliance_id, a.current_code,
           internal.alert_channel('member_attacked', a.alliance_id) as channel
      from public.alliances a
     where a.is_own
  ),
  members as materialized (
    -- One alliance per player, the primary first (as shield_alert_alliance).
    select distinct on (r.player_id)
           r.alliance_id, ro.current_code as alliance_code, ro.channel,
           r.player_id, r.game_uid, r.name
      from routed ro
      join public.alliance_roster_latest r on r.alliance_id = ro.alliance_id
     where ro.channel is not null
       and r.player_id is not null
     order by r.player_id, (r.alliance_id = public.primary_own_alliance()) desc,
              r.captured_at desc
  ),
  cities as materialized (
    -- The base as the map last saw it: its object id and where it stands.
    select m.*, c.city_uuid, c.map_server, c.x, c.y
      from members m
      cross join lateral (
        select internal.city_object_id(w.raw) as city_uuid,
               coalesce(w.map_server_id, w.server_id) as map_server, w.x, w.y
          from public.world_city_snapshots w
         where w.game_uid = m.game_uid
         order by w.captured_at desc
         limit 1
      ) c
     where c.city_uuid is not null
  ),
  legs as materialized (
    select c.player_id, w.snapshot_id, w.kind, w.captured_at, w.ends_at,
           w.owner_game_uid, w.owner_name, w.owner_alliance_code, w.owner_server_id
      from cities c
      join public.world_attack_marches w
        on w.target_uuid = c.city_uuid
       and w.captured_at > p_now - interval '15 minutes'
       and w.captured_at <= p_now
     -- Not ours: a drill or a misclick by a member is not an attack.
     where w.owner_alliance_code is distinct from c.alliance_code
       and not exists (
         select 1 from members x
          where x.alliance_id = c.alliance_id and x.game_uid = w.owner_game_uid)
       and not exists (
         select 1 from internal.member_attack_notices n
          where n.player_id = c.player_id and n.snapshot_id = w.snapshot_id)
  ),
  per_member as materialized (
    select c.player_id, c.channel, c.name, c.map_server, c.x, c.y,
           count(*) filter (where l.kind = 'attack')::int as attacks,
           count(*) filter (where l.kind = 'scout')::int as scouts,
           count(*) filter (where l.kind = 'rally')::int as rallies,
           max(l.captured_at) filter (where l.kind = 'attack') as last_attack,
           max(l.captured_at) as newest_at,
           (array_agg(l.snapshot_id order by l.captured_at desc, l.snapshot_id))[1] as newest_id,
           (array_agg(l.ends_at order by l.ends_at nulls last, l.captured_at)
              filter (where l.kind = 'rally'))[1] as rally_at,
           (array_agg(internal.member_attack_owner(l.owner_name, l.owner_game_uid,
                                                   l.owner_alliance_code, l.owner_server_id)
                      order by l.ends_at nulls last, l.captured_at)
              filter (where l.kind = 'rally'))[1] as rally_by,
           count(distinct l.owner_game_uid) filter (where l.kind <> 'scout')::int as hitters
      from cities c
      join legs l on l.player_id = c.player_id
     group by c.player_id, c.channel, c.name, c.map_server, c.x, c.y
  ),
  ready as materialized (
    select p.*
      from per_member p
      left join lateral (
        select max(n.noticed_at) as last_at
          from internal.member_attack_notices n
         where n.player_id = p.player_id
      ) said on true
     where p.rallies > 0
        or (p.attacks > 0
            and p.last_attack > p_now - interval '5 minutes'
            and (said.last_at is null or said.last_at <= p_now - interval '10 minutes'))
  ),
  noted as (
    insert into internal.member_attack_notices (player_id, snapshot_id, noticed_at)
    select l.player_id, l.snapshot_id, p_now
      from legs l
      join ready r on r.player_id = l.player_id
    on conflict do nothing
  )
  insert into public.notification_outbox
    (channel, event, idempotency_key, title, body, ping_user_id, player_id,
     anchor_at, expires_at)
  select r.channel,
         'member_attacked',
         'member_attacked:' || r.player_id || ':' || r.newest_id,
         internal.member_attack_title(r.name, r.rallies > 0),
         internal.member_attack_body(
           r.name, r.map_server, r.x, r.y,
           r.attacks, r.last_attack,
           r.rallies, r.rally_at, r.rally_by,
           r.scouts,
           (select string_agg(t.line, ', ' order by t.n desc, t.line)
              from (select internal.member_attack_owner(l.owner_name, l.owner_game_uid,
                                                        l.owner_alliance_code, l.owner_server_id)
                             || case when count(*) > 1 then ' ×' || count(*) else '' end as line,
                           count(*) as n
                      from legs l
                     where l.player_id = r.player_id and l.kind <> 'scout'
                     group by l.owner_game_uid, l.owner_name, l.owner_alliance_code,
                              l.owner_server_id
                     order by count(*) desc, l.owner_name
                     limit 3) t),
           greatest(r.hitters - 3, 0)),
         internal.discord_user_id(up.user_id),
         r.player_id,
         r.newest_at,
         -- "Being hit" is noise ten minutes on; the next message says more.
         p_now + interval '10 minutes'
    from ready r
    left join public.user_players up on up.player_id = r.player_id
  on conflict (idempotency_key) do nothing;

  get diagnostics v_written = row_count;
  return v_written;
end;
$$;

comment on function internal.detect_member_attacks(timestamptz) is
  'Kill day only (0397): tells each alliance of ours, in its member_attacked channel, which '
  'members enemies are hitting - a new rally at once, attacks at most every 10 minutes per '
  'member with a count - mentioning them when Discord is linked.';

-- ------------------------------------------------------------- the deliverer

-- 0379's list, one longer. The same list as DATABASE_OWNED in
-- services/collector/.../notify/worker.py.
create or replace function internal.database_owned_events()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['sync_stalled', 'player_claim', 'new_signup', 'schedule_reminder',
               'disk_high', 'shield_alert', 'gift_key_expired',
               'gift_key_expired_officers', 'member_attacked']::text[]
$$;

-- ------------------------------------------------------------------ grants

revoke execute on function internal.is_kill_day(timestamptz) from public, anon, authenticated;
revoke execute on function internal.city_object_id(jsonb) from public, anon, authenticated;
revoke execute on function internal.member_attack_title(text, boolean) from public, anon, authenticated;
revoke execute on function internal.member_attack_body(
  text, int, int, int, int, timestamptz, int, timestamptz, text, int, text, int)
  from public, anon, authenticated;
revoke execute on function internal.member_attack_owner(text, bigint, text, int)
  from public, anon, authenticated;
revoke execute on function internal.detect_member_attacks(timestamptz)
  from public, anon, authenticated;

-- ------------------------------------------------------------------- clock
-- 0379's minute tick, one detector longer, delivery still last so a row queued
-- this tick leaves this tick.
select cron.unschedule('alerts-detect');

select cron.schedule(
  'alerts-detect',
  '* * * * *',
  $$ select internal.detect_sync_stalled(),
            internal.detect_player_claims(),
            internal.detect_new_signups(),
            internal.detect_schedule_reminders(),
            internal.detect_shield_alerts(),
            internal.detect_gift_key_expiry(),
            internal.detect_member_attacks(),
            internal.deliver_owned_alerts(); $$);
