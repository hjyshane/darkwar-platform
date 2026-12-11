-- 0394: player_march_speeds - how fast each squad walks, for the siege simulator.
--
-- WHY. The Zombie Siege simulator now plays the siege wave by wave: a
-- reinforcement wears down, and a squad beaten or called home has to walk
-- back and out again before the next wave, 90 s after the last. Whether it
-- makes it depends on the walk, and the walk on the squad. On 2026-12-10 a
-- reinforcement's own speed ran 0.47-1.18 tiles a second across CBFW
-- (median 0.71) and one player's squads differed by about 2x. The pace the
-- simulator had (0386: rally joins) hardly varies between members and runs
-- about twice as fast, because a march leaving home on its own is slower.
--
-- WHAT. Every world march the map draws carries its owner, its squad slot
-- (ownerFormationUuid), its kind, whether it is walking, its leg and its
-- speed. The collector (march_speeds 1.0.0, called by world_trucks for both
-- world march pushes) keeps a march of kind 0 (the owner's own) or 1 (joining
-- a rally) while it walks: one row per leg, however often it is redrawn.
--
-- A rally join is kept only for its uuid: the alliance rally list names the
-- same march with its five heroes (alliance_march_snapshots.march_uuid,
-- 0386), so a squad slot gets a lineup, and the slot's kind-0 legs with it.
--
-- WHAT IT DOES NOT DO. It does not decide which legs are reinforcements. A
-- leg toward the owner's city is a squad walking home, and a beaten one
-- walks at a flat 0.9 tiles a second (12-10: 93 of 95). The reader returns
-- legs with their ends; the simulator, which knows each member's city and
-- everyone else's, keeps those that leave home for a member's city. Whether
-- a squad walks at the same speed outside a siege is not checked yet.

create table public.player_march_speeds (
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

  -- The owner's server (the uid's last six digits), not the collector's.
  server_id int not null references public.servers (server_id),
  player_id uuid references public.players (player_id),
  game_uid bigint not null,
  march_uuid text not null,
  -- The squad slot (ownerFormationUuid); null when the march names none.
  formation_uuid text,
  -- 0: the owner's own march; 1: joining a rally.
  march_type smallint not null check (march_type in (0, 1)),
  -- 1: walking. Nothing else is kept.
  march_status smallint not null check (march_status = 1),
  -- Tiles a second.
  speed real not null check (speed > 0),
  from_pos int check (from_pos is null or from_pos > 0),
  to_pos int check (to_pos is null or to_pos > 0),
  started_at timestamptz
);

-- server_id leads: the group grows to 12/16/32/64 servers.
create index player_march_speeds_player_idx
  on public.player_march_speeds (server_id, game_uid, captured_at desc);

comment on table public.player_march_speeds is
  'How fast a squad walks (0394): a world march of the owner''s own (type 0) '
  'or joining a rally (type 1) while it walks, one row per leg. A beaten squad '
  'walks home at 0.9 tiles a second whatever it is; read legs that leave home.';

alter table public.player_march_speeds enable row level security;
-- revoke-then-grant: hosted default privileges give authenticated all (0207).
revoke all on public.player_march_speeds from anon, authenticated;
grant select on public.player_march_speeds to authenticated;
grant all on public.player_march_speeds to service_role;

-- Members, as alliance_march_snapshots (0386): the 'community' role (0283) is
-- not on the list. This is the alliance's own strength, not reference data.
create policy member_read on public.player_march_speeds
  for select to authenticated
  using ((select public.current_app_role()) in ('member', 'officer', 'admin'));

-- ---------------------------------------------------------------------------
-- The simulator's read: per current member of the alliance being viewed,
-- where their city was last seen on the map, the newest legs of their own
-- marches, and the heroes each squad slot was seen with. One row per member
-- (the simulator joins it to siege_member_lineups by game_uid); the detail is
-- folded (0144).
--
-- The city comes from world_city_snapshots (0137), newest first by its
-- (game_uid, captured_at) index, one lookup a member: officers split the
-- alliance into teams by where cities stand, and a map sweep is newer than
-- the rally a city was last inferred from (0386). world_cities_in_box, the
-- hive editor's read, answers by area and ran past the 8 s limit for this.
-- ---------------------------------------------------------------------------
create or replace function public.siege_member_walks(p_since interval default interval '90 days')
returns table (
  game_uid bigint,
  city jsonb,
  legs jsonb,
  formations jsonb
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
    select r.game_uid
      from public.alliance_roster_latest r
      join alliance a on a.alliance_id = r.alliance_id
  ),
  city as (
    select m.game_uid,
           jsonb_build_object('pos', c.point_id, 'seen_at', c.captured_at) as city
      from members m
      cross join lateral (
        select w.point_id, w.captured_at
          from public.world_city_snapshots w
         where w.game_uid = m.game_uid
           and w.server_id = (select a.server_id from alliance a)
         order by w.captured_at desc
         limit 1
      ) c
  ),
  seen as (
    -- One leg once, its newest reading. A leg is the march and its ends and
    -- start, as the parser keys it: the same march walking out and back is
    -- two legs, and only the one out of home is a speed the simulator uses.
    select distinct on (s.march_uuid, s.from_pos, s.to_pos, s.started_at)
           s.game_uid, s.march_uuid, s.formation_uuid, s.march_type, s.speed,
           s.from_pos, s.to_pos, s.captured_at
      from public.player_march_speeds s
      join members m on m.game_uid = s.game_uid
     where s.server_id = (select a.server_id from alliance a)
       and s.captured_at >= now() - p_since
     order by s.march_uuid, s.from_pos, s.to_pos, s.started_at, s.captured_at desc
  ),
  legs as (
    select k.game_uid,
           jsonb_agg(
             jsonb_build_object(
               'formation', k.formation_uuid,
               'speed', k.speed,
               'from_pos', k.from_pos,
               'to_pos', k.to_pos,
               'seen_at', k.captured_at
             )
             order by k.captured_at desc
           ) as legs
      from (
        select x.*, row_number() over (partition by x.game_uid order by x.captured_at desc) as n
          from seen x
         where x.march_type = 0
      ) k
     where k.n <= 40
     group by k.game_uid
  ),
  formations as (
    -- A rally join's uuid is the march the rally list shows with its heroes.
    select f.game_uid,
           jsonb_agg(
             jsonb_build_object('formation', f.formation_uuid, 'heroes', f.heroes,
                                'seen_at', f.captured_at)
             order by f.captured_at desc
           ) as formations
      from (
        select distinct on (x.game_uid, x.formation_uuid)
               x.game_uid, x.formation_uuid, a.heroes, a.captured_at
          from seen x
          join public.alliance_march_snapshots a
            on a.march_uuid = x.march_uuid
           and a.game_uid = x.game_uid
           and a.server_id = (select al.server_id from alliance al)
         where x.march_type = 1
           and x.formation_uuid is not null
           and jsonb_array_length(a.heroes) > 0
         order by x.game_uid, x.formation_uuid, a.captured_at desc
      ) f
     group by f.game_uid
  )
  select m.game_uid,
         c.city,
         coalesce(l.legs, '[]'::jsonb),
         coalesce(f.formations, '[]'::jsonb)
    from members m
    left join city c on c.game_uid = m.game_uid
    left join legs l on l.game_uid = m.game_uid
    left join formations f on f.game_uid = m.game_uid
$$;

revoke all on function public.siege_member_walks(interval) from public, anon;
grant execute on function public.siege_member_walks(interval) to authenticated;

comment on function public.siege_member_walks(interval) is
  'The siege simulator''s walks (0394): per current member of the alliance being '
  'viewed, the city''s newest map sighting, the newest 40 legs of their own marches '
  '(speed, ends, squad slot) and the heroes each squad slot was seen with in a '
  'rally. Member read (RLS).';
