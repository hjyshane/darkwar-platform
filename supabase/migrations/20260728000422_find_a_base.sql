-- 0422: find_bases and recent_map_scans - where is this player, on any map.
--
-- WHY. Finding one base used to mean copying a capture file to the Windows PC
-- and opening it in the operator console (console/find.py). Every sighting now
-- reaches this database by itself, so the question can be asked here: type a
-- name or a UID, on no particular server.
--
-- find_bases ANSWERS FROM world_city_newest (0399), one row per (map, base).
-- A uid seen on several maps is ONE row, the newest sighting: the older ones
-- are where the base used to stand. A name matches the name on that newest
-- sighting only, so a base that was renamed is not found by its old name (Ctrl K,
-- 0366, knows past names). A UID is matched WHOLE, as console/find.py does: part
-- of one would match every player of a server through its last six digits.
--
-- HOW SHORT A QUERY MAY BE: 0366's rule. Three characters, or two when one is
-- outside ASCII. LIKE's own characters are matched literally.
--
-- recent_map_scans SAYS WHICH GROUND WAS READ, because "not found" alone reads
-- as "they moved" when the truth may be that nobody looked. One row per server
-- scanned in the window; `cells` (the ground, for drawing) only for the server
-- asked about, so the answer stays small.
--
-- 25-TILE CELLS, not world_sweep_coverage's 50. That view was written for
-- sweeps at zoom 1. A phone is panned at zoom 0 too, whose window is 25 x 41
-- tiles: on 50-tile cells most of those would cover no cell centre and a
-- scanned map would read as unscanned. The windows are fixed: 1,516 responses at
-- zoom 1 reached 35 x 70 tiles from the centre and 1,884 at zoom 0 reached
-- 12 x 20 (iPhone journal, 2026-12-22, median and p90 alike). Zoom 2 returns
-- no objects and counts for nothing.
--
-- BOTH ARE SECURITY INVOKER: the member_read policies of world_city_newest and
-- world_viewport_snapshots decide, so this adds no access anywhere.

create function public.find_bases(p_query text, p_limit integer default 20)
returns table (
  game_uid bigint,
  map_server_id integer,
  x integer,
  y integer,
  name text,
  hq_level integer,
  alliance_code text,
  power bigint,
  captured_at timestamptz,
  shield_end_at timestamptz
)
language sql
stable
security invoker
set search_path = ''
as $$
  with q as (
    select
      needle,
      case when char_length(needle) >= 3 or octet_length(needle) > char_length(needle)
           then safe end as part,
      -- The numeric test sits in its own arm: a 19-digit number past bigint's
      -- top finds nobody instead of raising.
      case
        when needle !~ '^[0-9]{1,19}$' then null
        when needle::numeric <= 9223372036854775807 then needle::bigint
      end as uid
    from (
      select
        lower(btrim(p_query)) as needle,
        replace(replace(replace(lower(btrim(p_query)), '\', '\\'), '%', '\%'), '_', '\_') as safe
    ) typed
    where char_length(needle) >= 2
  ),
  hits as (
    select n.game_uid from public.world_city_newest n
     where n.game_uid = (select uid from q)
    union
    select n.game_uid from public.world_city_newest n
     where n.name ilike '%' || (select part from q) || '%'
  ),
  newest as (
    select distinct on (n.game_uid) n.*
      from public.world_city_newest n
      join hits h on h.game_uid = n.game_uid
     order by n.game_uid, n.captured_at desc
  )
  select w.game_uid, w.map_server_id, w.x, w.y, w.name, w.hq_level,
         case when w.in_alliance is false then null else w.alliance_code end,
         p.power, w.captured_at, w.shield_end_at
    from newest w
    cross join q
    left join public.players p on p.player_id = w.player_id
   -- The newest sighting itself has to answer: an old name on an old map is not
   -- what this base is called now.
   where (w.game_uid = q.uid or w.name ilike '%' || q.part || '%')
     -- map_atlas's rule (0321): a row that never named its map gives way to a
     -- player now known on another server - that is the base they left.
     and (w.map_named or p.server_id is null or p.server_id = w.map_server_id)
   order by (w.game_uid = q.uid) desc nulls last,
            (lower(w.name) = q.needle) desc nulls last,
            (lower(w.name) like q.part || '%') desc nulls last,
            w.captured_at desc, w.game_uid
   limit least(greatest(coalesce(p_limit, 20), 1), 50);
$$;

comment on function public.find_bases(text, integer) is
  'Bases by name or whole UID on every swept map, one row per base at its newest sighting (0422). Capped at 50.';

create function public.recent_map_scans(p_server_id integer default null, p_hours integer default 24)
returns table (
  server_id integer,
  last_scan_at timestamptz,
  cells_seen integer,
  cells_total integer,
  cells smallint[]
)
language sql
stable
security invoker
set search_path = ''
as $$
  with seen as (
    select v.server_id, v.captured_at, v.center_x, v.center_y,
           case v.view_lvl when 1 then 35 when 0 then 12 end as half_x,
           case v.view_lvl when 1 then 70 when 0 then 20 end as half_y
      from public.world_viewport_snapshots v
     where v.object_count > 0
       and v.view_lvl in (0, 1)
       and v.captured_at > now() - make_interval(hours => least(greatest(coalesce(p_hours, 24), 1), 72))
  ),
  -- A cell counts as read when a window covered its CENTRE (0148's rule).
  covered as (
    select distinct s.server_id, (gy.i * 40 + gx.i)::smallint as cell
      from seen s
      cross join lateral generate_series(
        greatest(ceil((s.center_x - s.half_x - 12.5) / 25)::int, 0),
        least(floor((s.center_x + s.half_x - 12.5) / 25)::int, 39)) as gx (i)
      cross join lateral generate_series(
        greatest(ceil((s.center_y - s.half_y - 12.5) / 25)::int, 0),
        least(floor((s.center_y + s.half_y - 12.5) / 25)::int, 39)) as gy (i)
  ),
  ground as (
    select c.server_id, count(*)::int as cells_seen,
           case when c.server_id = p_server_id then array_agg(c.cell order by c.cell) end as cells
      from covered c
     group by c.server_id
  ),
  latest as (
    select s.server_id, max(s.captured_at) as last_scan_at from seen s group by s.server_id
  )
  select l.server_id, l.last_scan_at, coalesce(g.cells_seen, 0), 1600, g.cells
    from latest l
    left join ground g on g.server_id = l.server_id
   order by l.last_scan_at desc, l.server_id;
$$;

comment on function public.recent_map_scans(integer, integer) is
  'Which maps were scanned in the last p_hours (1-72) and how much of each: 25-tile cells, id = row * 40 + column from the map''s (0, 0). cells is filled only for p_server_id (0422).';

revoke all on function public.find_bases(text, integer) from public, anon;
revoke all on function public.recent_map_scans(integer, integer) from public, anon;
grant execute on function public.find_bases(text, integer) to authenticated, service_role;
grant execute on function public.recent_map_scans(integer, integer) to authenticated, service_role;
