-- 0399: the map reads one row per base, kept as sightings arrive, not every sighting at read time.
--
-- WHAT THE MAP SAID. On 2026-12-14 `#/map` on cbfw.us showed "The map took too
-- long to load" every time. The default server was 578; `rpc/map_atlas`
-- answered 500 after 8.1 s on four tries in a row. Read from the page with the
-- browser's Resource Timing, two calls per server (the dashboard retries once):
--
--   579   8,100 ms 500, then 1,073 ms 200
--   580   8,149 ms 500, then 7,454 ms 200
--   578   8,099 ms 500, then 8,109 ms 500
--
-- So it was never 578 alone. Every server's first call timed out and the retry
-- answered from pages the first one had pulled into memory: I/O-bound, a
-- working set larger than the micro instance's memory. 580 got through on the
-- retry with half a second to spare; 578 needs more pages than fit.
--
-- WHY. `latest` (0318, kept by 0334) finds a base's newest sighting on the map
-- with `where game_uid = u and coalesce(map_server_id, server_id) = p order by
-- captured_at desc limit 1`. The coalesce is not indexable and, under the
-- member's RLS qual, the planner estimates one row, so it chooses a Bitmap Heap
-- Scan that fetches EVERY stored sighting of the uid from the heap and sorts
-- them to keep one. Reproduced locally on a production-shaped table (19 maps x
-- 3,000 bases, 580 watched every 15 minutes, 150 players born on 578 living on
-- 580), as a member, all of it in cache:
--
--   a day of sightings + newest + clash windows (0395's rule, caught up)
--     579 32k buffers / 580 34k / 578 44k
--   the same plus 14 days the purge had not reached (3.87M rows)
--     579 165k buffers / 580 1.46M (935 ms in RAM) / 578 286k
--   the 580 plan: Bitmap Heap Scan on world_city_snapshots, rows=452 loops=3150,
--     1.44M of the 1.46M buffers
--
-- The cost is the sightings the map's bases have, not the bases. On
-- 2026-12-11 the hosted table held 11.6 million rows in 15 GB because the
-- daily purge had fallen behind (0395), so every base carried weeks of
-- sightings. 578 pays once more: its players who moved to 580 are seen there
-- all day by the collector, and their newest 578 row sits under all of it.
--
-- 0346 fixed one walk of this function and said "not measured on production".
-- This is the second time the same body has outgrown the table under it, and
-- db-performance.md rule 4 already says what the cure is: compute when the
-- data arrives and read a small, indexed table (0106, 0107, 0154). As 0154
-- put it, rather than diagnose a plan we cannot see, remove the planner's
-- choice.
--
-- WHAT THIS DOES
--
-- 1. world_city_newest: one row per (map, base) - the newest sighting of that
--    base on that map, with exactly the columns map_atlas reads. The map of a
--    row is its map_server_id, or its server_id when it has none (a row from
--    before 0318, read as its home server, as map_atlas always did).
--    `map_named` keeps which of the two it was, for 0321's rule.
--
-- 2. A statement trigger on world_city_snapshots upserts the newest of each
--    insert batch. An older sighting never replaces a newer one, so a replayed
--    or out-of-order capture changes nothing (0154's rule).
--
-- 3. map_atlas reads that table. "Gone" - the same uid seen on another map
--    after this sighting - is a probe of the same table by uid. Everything from
--    `seen` down is 0334's text unchanged.
--
-- THE ANSWER IS THE SAME, deletions included. world_city_snapshots is
-- insert-only; only retention deletes, and it never deletes a uid's newest row
-- (0302/0395 delete a sighting only when a newer one of the same uid exists).
-- So a base that is drawn on map p today - its newest sighting anywhere is on
-- p - has that row both here and in the snapshots. A row kept here that
-- retention has removed from the snapshots belongs to a base seen on another
-- map since, and that later sighting is here too, so "gone" hides it exactly
-- as the snapshots did. pgTAP 399 compares the two on a fixture.
--
-- THE BACKFILL AND ITS LOCK. internal.world_city_newest_rebuild() reads the
-- whole of world_city_snapshots once (a scan and a sort; on 11.6M rows,
-- minutes). The trigger is created first, so its SHARE ROW EXCLUSIVE lock
-- keeps sync inserts waiting until this migration commits - nothing can land
-- between the backfill's snapshot and the trigger. A sync batch that waits
-- past the service role's 8 s timeout fails and the outbox sends it again.
-- Reads are not blocked. Push at a quiet time; after the cleanup in
-- runbooks/retention.md (0395) the scan is much shorter.
--
-- NOT HERE. 0346's partial index is no longer read by map_atlas; dropping it
-- would take an ACCESS EXCLUSIVE lock for the length of this migration, so it
-- stays until a migration that has nothing else to do. swept_servers names
-- HOME servers (0141), which is why the default map was 578: six servers
-- shared 580's newest capture to the microsecond and the tie fell to 578 - a
-- dashboard question, left alone here.

create table public.world_city_newest (
  map_server_id int not null,
  game_uid bigint not null,
  -- true: the sighting named its map (0318). false: a row from before, read as
  -- its home server.
  map_named boolean not null,
  captured_at timestamptz not null,
  player_id uuid,
  x int not null,
  y int not null,
  hq_level int,
  name text,
  shield_end_at timestamptz,
  in_alliance boolean,
  alliance_id uuid,
  alliance_code text,
  primary key (map_server_id, game_uid)
)
-- Every sweep rewrites every row of its map. Room on the page lets the update
-- stay HOT: no indexed column changes, so no index entry is written.
with (fillfactor = 70);

-- "Seen on another map since": every map a uid has been seen on, a handful.
create index world_city_newest_uid_idx on public.world_city_newest (game_uid);

comment on table public.world_city_newest is
  'The newest sighting of each base on each map (0399): what map_atlas reads. Written only by the insert trigger on world_city_snapshots; internal.world_city_newest_rebuild() fills it from the snapshots.';
comment on column public.world_city_newest.map_server_id is
  'The map: the sighting''s map_server_id, or its server_id for a row from before 0318.';
comment on column public.world_city_newest.map_named is
  'Whether the sighting named its map (0318). false: a pre-0318 row, read as its home server.';

alter table public.world_city_newest enable row level security;

-- The audience of world_city_snapshots itself (0137, 0179, 0283): nothing here
-- is anything a member or a community reader cannot already read there.
create policy member_read on public.world_city_newest
  for select to authenticated
  using ((select public.current_app_role()) in ('member', 'community', 'officer', 'admin'));

grant select on public.world_city_newest to authenticated;
grant all on public.world_city_newest to service_role;

-- No write policy and no write grant: only the trigger writes, as its owner.

-- ---------------------------------------------------------------------------
-- 2. Kept as sightings arrive.

create function internal.world_city_newest_on_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- One row per (map, uid) out of the batch, so ON CONFLICT never meets a key
  -- twice; sorted, so two collectors' batches take row locks in one order.
  insert into public.world_city_newest as t
    (map_server_id, game_uid, map_named, captured_at, player_id, x, y, hq_level, name,
     shield_end_at, in_alliance, alliance_id, alliance_code)
  select distinct on (coalesce(n.map_server_id, n.server_id), n.game_uid)
         coalesce(n.map_server_id, n.server_id), n.game_uid, n.map_server_id is not null,
         n.captured_at, n.player_id, n.x, n.y, n.hq_level, n.name,
         n.shield_end_at, n.in_alliance, n.alliance_id, n.alliance_code
    from new_rows n
   order by coalesce(n.map_server_id, n.server_id), n.game_uid, n.captured_at desc
  on conflict (map_server_id, game_uid) do update set
    map_named     = excluded.map_named,
    captured_at   = excluded.captured_at,
    player_id     = excluded.player_id,
    x             = excluded.x,
    y             = excluded.y,
    hq_level      = excluded.hq_level,
    name          = excluded.name,
    shield_end_at = excluded.shield_end_at,
    in_alliance   = excluded.in_alliance,
    alliance_id   = excluded.alliance_id,
    alliance_code = excluded.alliance_code
  where excluded.captured_at > t.captured_at;
  return null;
end;
$$;

revoke all on function internal.world_city_newest_on_insert()
  from public, anon, authenticated;

-- The same upsert over every sighting there is. Run once below; safe to run
-- again (it only ever moves a row forward), which makes it the repair if the
-- table is ever suspected of missing something.
create function internal.world_city_newest_rebuild()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rows bigint;
begin
  insert into public.world_city_newest as t
    (map_server_id, game_uid, map_named, captured_at, player_id, x, y, hq_level, name,
     shield_end_at, in_alliance, alliance_id, alliance_code)
  select distinct on (coalesce(w.map_server_id, w.server_id), w.game_uid)
         coalesce(w.map_server_id, w.server_id), w.game_uid, w.map_server_id is not null,
         w.captured_at, w.player_id, w.x, w.y, w.hq_level, w.name,
         w.shield_end_at, w.in_alliance, w.alliance_id, w.alliance_code
    from public.world_city_snapshots w
   order by coalesce(w.map_server_id, w.server_id), w.game_uid, w.captured_at desc
  on conflict (map_server_id, game_uid) do update set
    map_named     = excluded.map_named,
    captured_at   = excluded.captured_at,
    player_id     = excluded.player_id,
    x             = excluded.x,
    y             = excluded.y,
    hq_level      = excluded.hq_level,
    name          = excluded.name,
    shield_end_at = excluded.shield_end_at,
    in_alliance   = excluded.in_alliance,
    alliance_id   = excluded.alliance_id,
    alliance_code = excluded.alliance_code
  where excluded.captured_at > t.captured_at;
  get diagnostics v_rows = row_count;
  return v_rows;
end;
$$;

revoke all on function internal.world_city_newest_rebuild()
  from public, anon, authenticated;

comment on function internal.world_city_newest_rebuild() is
  'Upserts the newest sighting of every (map, base) in world_city_snapshots into world_city_newest (0399). Never moves a row backwards; returns the rows written.';

-- Trigger first, then the backfill: see THE BACKFILL AND ITS LOCK above.
create trigger world_city_newest_insert
  after insert on public.world_city_snapshots
  referencing new table as new_rows
  for each statement execute function internal.world_city_newest_on_insert();

-- The sort is the whole table; give it memory rather than a disk spill.
set work_mem = '128MB';
select internal.world_city_newest_rebuild();
reset work_mem;

analyze public.world_city_newest;

-- ---------------------------------------------------------------------------
-- 3. map_atlas

create or replace function public.map_atlas(p_server_id int)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with
  -- The newest sighting of each base on this map (0399), unless the same uid
  -- has been seen on a different map since: they moved.
  latest as materialized (
    select n.game_uid, n.player_id, n.x, n.y, n.hq_level, n.name,
           n.captured_at, n.shield_end_at, n.map_named,
           n.in_alliance, n.alliance_id as map_alliance_id, n.alliance_code as map_code
      from public.world_city_newest n
     where n.map_server_id = p_server_id
       and not exists (
         select 1 from public.world_city_newest o
          where o.game_uid = n.game_uid
            and o.map_server_id <> p_server_id
            and o.captured_at > n.captured_at)
  ),
  seen as (
    select w.game_uid, w.x, w.y, w.hq_level, w.name, w.captured_at, w.shield_end_at,
           w.in_alliance, w.map_alliance_id, w.map_code,
           p.power, p.current_alliance_id as last_alliance_id
      from latest w
      left join public.players p on p.player_id = w.player_id
     -- a player the collector has read on ANOTHER server has moved: their base
     -- here is the one they left. Unknown (no player row, no server) stays.
     where w.map_named or p.server_id is null or p.server_id = p_server_id
  ),
  -- 0266's roster check, for the rows that predate the map's own answer.
  roster as (
    select r.alliance_id, r.game_uid
      from public.alliance_roster_latest r
     where r.alliance_id in (select last_alliance_id from seen
                              where in_alliance is null and last_alliance_id is not null)
       and (r.snapshot_complete
            or r.observed_members >= floor(r.expected_members * 0.95))
  ),
  rostered as (select distinct alliance_id from roster),
  b as (
    select s.game_uid, s.x, s.y, s.hq_level, s.name, s.captured_at, s.shield_end_at, s.power,
           s.map_code,
           case
             -- the map drew it in no alliance, or in this one (0334)
             when s.in_alliance is false then null
             when s.in_alliance and s.map_alliance_id is not null then s.map_alliance_id
             -- an older row: the last alliance the player was seen in, while
             -- a complete roster of it still has them
             when s.last_alliance_id is null then null
             when not exists (select 1 from rostered x where x.alliance_id = s.last_alliance_id)
               then s.last_alliance_id
             when exists (select 1 from roster r
                           where r.alliance_id = s.last_alliance_id and r.game_uid = s.game_uid)
               then s.last_alliance_id
             else null
           end as alliance_id
      from seen s
  ),
  a as (
    select al.alliance_id,
           -- the tag on the map is as fresh as the sweep; the alliance row's
           -- code is whatever the first board or tile that named it said
           coalesce((select b2.map_code from b b2
                      where b2.alliance_id = al.alliance_id and b2.map_code is not null
                      order by b2.captured_at desc limit 1),
                    al.current_code) as current_code,
           al.current_name,
           count(*) as bases,
           coalesce(sum(b.power), 0) as power
      from b
      join public.alliances al on al.alliance_id = b.alliance_id
     group by al.alliance_id, al.current_code, al.current_name
  ),
  ranked as (
    select a.*, row_number() over (order by a.bases desc, a.current_code) - 1 as ord
      from a
  )
  select jsonb_build_object(
    'alliances', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', r.alliance_id, 'code', r.current_code, 'name', r.current_name,
               'bases', r.bases, 'power', r.power) order by r.ord)
        from ranked r), '[]'::jsonb),
    'bases', coalesce((
      select jsonb_agg(jsonb_build_array(
               b.game_uid, b.x, b.y, b.hq_level, b.power, coalesce(r.ord, -1),
               extract(epoch from b.captured_at)::bigint, b.name,
               extract(epoch from b.shield_end_at)::bigint))
        from b left join ranked r on r.alliance_id = b.alliance_id), '[]'::jsonb)
  );
$$;

comment on function public.map_atlas(int) is
  'A server''s swept bases with the alliance each belongs to NOW, plus the alliance ranking, as one jsonb (0260; shield 0262; current members only 0266; a base follows the map it was seen on 0318; a player known to live on another server is not on this map unless seen here 0321; the alliance is the one the map drew the base in 0334; read from world_city_newest, one row per base, 0399).';
