-- 0386: alliance_march_snapshots - rally marches, and the siege simulator's
-- member read built on them.
--
-- Asked for on 2026-12-10: the siege simulator (0385) should fill its members
-- itself instead of waiting for an officer to import a file. A member there is
-- a garrison, up to four squads with their heroes and CP, a city and a march
-- pace. The only place other players' squads arrive with their heroes is a
-- march: `push.alliance.march.create` / `.refresh` carry every rally and every
-- march joining it, each with its army (arena format: five heroes, stars),
-- its battle units and per-troop factor, where it left from and when it
-- arrives. Over six weeks the iPhone journal saw all 91 CBFW members' squads
-- this way, 489 distinct lineups.
--
-- ONE ROW PER MARCH STATE. A joining march is pushed while it travels
-- (status 1: its owner's city, start and arrival times) and again once it has
-- arrived (status 7: the leader's city, no end). Only the travelling state
-- says where the member lives and how fast they march, which is why status is
-- a column and the read below is careful about which rows it takes a city
-- from. A rally is re-pushed every time somebody joins and repeats every
-- march unchanged; the parser's key collapses those, so a march is a row per
-- state it was seen in, not per push.
--
-- `server_id` is the server the rally is on, where the owner plays: players
-- who migrated keep another server in their uid (CLAUDE.md).
--
-- NOT HERE: the squad CP. A march carries battle units and a per-troop factor,
-- not the arena's CP; the simulator converts the factor with a fit it keeps
-- as a parameter (CP ~ e^8.30 * factor^1.82, from 2026-12-10), so a refit
-- needs no migration.

create table public.alliance_march_snapshots (
  snapshot_id uuid primary key,
  observation_id uuid not null,
  source_command text not null,
  parser_version text not null,
  idempotency_key text not null unique,
  captured_at timestamptz not null,
  collector_id uuid not null references public.collectors (collector_id),
  collected_from_server_id int not null references public.servers (server_id),
  raw jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),

  server_id int not null references public.servers (server_id),
  player_id uuid references public.players (player_id),
  game_uid bigint not null,
  player_name text,
  alliance_tag text,
  -- Text: the game's uuids are 19-digit numbers, past what a JSON reader keeps.
  rally_uuid text not null,
  march_uuid text not null,
  is_leader boolean not null,
  -- 6 = joining a rally; 7, 104, 96 = what the rally itself marches on.
  march_target smallint,
  -- 0 waiting, 1 travelling, 6 setting off, 7 arrived (5 seen, unknown).
  march_status smallint,
  -- Map point ids: x = pos % 1000 - 1, y = pos / 1000 (protocol/worldmap.py).
  from_pos int check (from_pos is null or from_pos > 0),
  to_pos int check (to_pos is null or to_pos > 0),
  started_at timestamptz,
  arrives_at timestamptz,
  -- Battle units (troops x per-troop factor) and the factor itself.
  units bigint check (units is null or units >= 0),
  troop_factor double precision check (troop_factor is null or troop_factor > 0),
  -- [{hero_id, star, level, power}], in the army's order.
  heroes jsonb not null default '[]'::jsonb check (jsonb_typeof(heroes) = 'array'),
  -- The monthly pass (a fourth march out at once): when it ends, if bought.
  month_card_until timestamptz
);

-- server_id leads: the group grows to 12/16/32/64 servers.
create index alliance_march_snapshots_player_idx
  on public.alliance_march_snapshots (server_id, game_uid, captured_at desc);

comment on table public.alliance_march_snapshots is
  'Rally marches (push.alliance.march.create/refresh, 0386): one row per state '
  'a march was seen in, with its lineup (heroes, units, per-troop factor), '
  'route and times. Read by siege_member_lineups for the siege simulator.';

alter table public.alliance_march_snapshots enable row level security;
-- revoke-then-grant: hosted default privileges give authenticated all (0207).
revoke all on public.alliance_march_snapshots from anon, authenticated;
grant select on public.alliance_march_snapshots to authenticated;
grant all on public.alliance_march_snapshots to service_role;

-- Members only: the 'community' role (0283) is not on the list. This is the
-- alliance's own strength, not reference data.
create policy member_read on public.alliance_march_snapshots
  for select to authenticated
  using ((select public.current_app_role()) in ('member', 'officer', 'admin'));

-- ---------------------------------------------------------------------------
-- The simulator's read: every current member of the alliance being viewed,
-- with what the game has shown of them. One row per member (a screen that
-- counts people must get one row per person, 0144): the detail is folded.
--
--   city_pos        their city, from their newest march that left from it
--                   (a leader's march, or a joining march still travelling);
--   join_pace       seconds per tile on their joining marches, the median —
--                   0.81-0.86 for nearly everyone in 2026-11/12. A
--                   reinforcement walks about 1.35 times slower; the
--                   simulator applies that, not this read;
--   month_card_until  the newest reading;
--   garrison        the newest arena defence deck: its power (the arena's
--                   CP, which matched the home garrison in the siege) and
--                   heroes;
--   lineups         distinct hero sets they marched with, newest first, up
--                   to eight, each with its newest units, factor and stars.
--
-- p_since bounds the marches read (90 days by default): an old lineup is
-- likely a weaker one, and the simulator shows each reading's date.

create function public.siege_member_lineups(p_since interval default interval '90 days')
returns table (
  player_id uuid,
  game_uid bigint,
  current_name text,
  city_pos int,
  city_seen_at timestamptz,
  join_pace real,
  join_legs int,
  month_card_until timestamptz,
  garrison jsonb,
  lineups jsonb
)
language sql
stable
security invoker
set search_path = ''
as $$
  with alliance as (
    select a.alliance_id, a.server_id
      from public.alliances a
     where a.alliance_id = (select public.active_alliance())
  ),
  members as (
    select r.player_id, r.game_uid
      from public.alliance_roster_latest r
      join alliance a on a.alliance_id = r.alliance_id
  ),
  marches as (
    select s.game_uid, s.is_leader, s.march_target, s.march_status, s.from_pos,
           s.to_pos, s.started_at, s.arrives_at, s.units, s.troop_factor,
           s.heroes, s.month_card_until, s.captured_at
      from public.alliance_march_snapshots s
      join members m on m.game_uid = s.game_uid
     where s.server_id = (select a.server_id from alliance a)
       and s.captured_at >= now() - p_since
  ),
  city as (
    -- An arrived joining march starts at the LEADER's city: never a home.
    select distinct on (mc.game_uid) mc.game_uid, mc.from_pos, mc.captured_at
      from marches mc
     where mc.from_pos is not null
       and (mc.is_leader or mc.march_status = 1)
     order by mc.game_uid, mc.captured_at desc
  ),
  legs as (
    select l.game_uid,
           extract(epoch from (l.arrives_at - l.started_at))
             / sqrt(l.dx * l.dx + l.dy * l.dy) as pace
      from (
        select mc.game_uid, mc.started_at, mc.arrives_at,
               ((mc.from_pos % 1000) - (mc.to_pos % 1000))::float8 as dx,
               ((mc.from_pos / 1000) - (mc.to_pos / 1000))::float8 as dy
          from marches mc
         where not mc.is_leader
           and mc.march_target = 6
           and mc.march_status = 1
           and mc.from_pos is not null
           and mc.to_pos is not null
           and mc.arrives_at > mc.started_at
      ) l
     where l.dx <> 0 or l.dy <> 0
  ),
  pace as (
    select g.game_uid,
           percentile_cont(0.5) within group (order by g.pace)::real as pace,
           count(*)::int as legs
      from legs g
     group by g.game_uid
  ),
  pass as (
    select distinct on (mc.game_uid) mc.game_uid, mc.month_card_until
      from marches mc
     order by mc.game_uid, mc.captured_at desc
  ),
  sets as (
    select distinct on (x.game_uid, x.hero_key)
           x.game_uid, x.heroes, x.units, x.troop_factor, x.captured_at
      from (
        select mc.*,
               (select string_agg(h ->> 'hero_id', '.' order by (h ->> 'hero_id')::int)
                  from jsonb_array_elements(mc.heroes) h) as hero_key
          from marches mc
         where jsonb_array_length(mc.heroes) >= 4
      ) x
     order by x.game_uid, x.hero_key, x.captured_at desc
  ),
  lineups as (
    select k.game_uid,
           jsonb_agg(
             jsonb_build_object(
               'heroes', k.heroes,
               'units', k.units,
               'troop_factor', k.troop_factor,
               'seen_at', k.captured_at
             )
             order by k.captured_at desc
           ) as lineups
      from (
        select st.*, row_number() over (partition by st.game_uid order by st.captured_at desc) as n
          from sets st
      ) k
     where k.n <= 8
     group by k.game_uid
  ),
  arena as (
    select distinct on (e.player_id) e.player_id, e.snapshot_id, e.defense_power, e.captured_at
      from public.arena_entries e
      join members m on m.player_id = e.player_id
     where e.defense_power is not null
     order by e.player_id, e.captured_at desc
  ),
  garrison as (
    select a.player_id,
           jsonb_build_object(
             'power', a.defense_power,
             'seen_at', a.captured_at,
             'heroes', coalesce(
               (select jsonb_agg(
                         jsonb_build_object('hero_id', h.hero_id, 'star', h.star)
                         order by h.slot nulls last, h.hero_id)
                  from public.arena_entry_heroes h
                 where h.arena_entry_id = a.snapshot_id),
               '[]'::jsonb)
           ) as garrison
      from arena a
  )
  select m.player_id, m.game_uid, p.current_name,
         c.from_pos, c.captured_at,
         pc.pace, coalesce(pc.legs, 0),
         ps.month_card_until,
         g.garrison,
         coalesce(l.lineups, '[]'::jsonb)
    from members m
    join public.players p on p.player_id = m.player_id
    left join city c on c.game_uid = m.game_uid
    left join pace pc on pc.game_uid = m.game_uid
    left join pass ps on ps.game_uid = m.game_uid
    left join garrison g on g.player_id = m.player_id
    left join lineups l on l.game_uid = m.game_uid
   order by p.current_name;
$$;

comment on function public.siege_member_lineups(interval) is
  'The siege simulator''s member read (0386): per current member of the alliance '
  'being viewed, their city and march pace, monthly pass, arena defence deck and '
  'the distinct lineups they marched with. One row per member.';

revoke all on function public.siege_member_lineups(interval) from public, anon;
grant execute on function public.siege_member_lineups(interval) to authenticated;
