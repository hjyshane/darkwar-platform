-- 0428: base skins on the map.
--
-- A player's base is drawn in the game as its HQ tower, or as the skin it wears.
-- The city tile says which (3.23, world_map parser 1.9.0): the client's `decoration`
-- id and when it runs out. Until now the map and the Kill day radar drew every base
-- as its tower. About one base in eight wears a skin.
--
--   * world_city_snapshots and world_city_newest carry skin_id and skin_end_at.
--   * map_atlas and kill_day_radar answer with both, at the END of each base's array,
--     so a dashboard from before this migration reads what it always did.
--   * game_base_skins names each skin; its picture is a members-only game_icons row
--     of the new kind 'skin'. `dw-collector game-skins` writes all three.
--
-- NOT BACKFILLED. The tile is in `raw`, but decoding protobuf in SQL to dress bases
-- that the next sweep reads again is not worth it: a base shows its tower until its
-- server is next scanned by a collector running the new parser.
--
-- PUSH BEFORE RESTARTING THE COLLECTORS: the new parser sends columns that do not
-- exist until this has run, and sync would be refused.

alter table public.world_city_snapshots
  add column skin_id int,
  add column skin_end_at timestamptz;
comment on column public.world_city_snapshots.skin_id is
  'The base skin it wore, the client''s decoration id (3.23, 0428). Null: none, or read before parser 1.9.0.';
comment on column public.world_city_snapshots.skin_end_at is
  'When that skin runs out. Null with a skin_id: never. Kept after it has: compare it with now.';

alter table public.world_city_newest
  add column skin_id int,
  add column skin_end_at timestamptz;
comment on column public.world_city_newest.skin_id is
  'The base skin it wore at that sighting, the client''s decoration id (0428). Null: none, or not read.';
comment on column public.world_city_newest.skin_end_at is
  'When that skin runs out. Null with a skin_id: never.';

-- ---------------------------------------------------------------------------
-- 0399's two writers, with the two columns.

create or replace function internal.world_city_newest_on_insert()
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
     shield_end_at, in_alliance, alliance_id, alliance_code, skin_id, skin_end_at)
  select distinct on (coalesce(n.map_server_id, n.server_id), n.game_uid)
         coalesce(n.map_server_id, n.server_id), n.game_uid, n.map_server_id is not null,
         n.captured_at, n.player_id, n.x, n.y, n.hq_level, n.name,
         n.shield_end_at, n.in_alliance, n.alliance_id, n.alliance_code, n.skin_id, n.skin_end_at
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
    alliance_code = excluded.alliance_code,
    skin_id       = excluded.skin_id,
    skin_end_at   = excluded.skin_end_at
  where excluded.captured_at > t.captured_at;
  return null;
end;
$$;

create or replace function internal.world_city_newest_rebuild()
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
     shield_end_at, in_alliance, alliance_id, alliance_code, skin_id, skin_end_at)
  select distinct on (coalesce(w.map_server_id, w.server_id), w.game_uid)
         coalesce(w.map_server_id, w.server_id), w.game_uid, w.map_server_id is not null,
         w.captured_at, w.player_id, w.x, w.y, w.hq_level, w.name,
         w.shield_end_at, w.in_alliance, w.alliance_id, w.alliance_code, w.skin_id, w.skin_end_at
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
    alliance_code = excluded.alliance_code,
    skin_id       = excluded.skin_id,
    skin_end_at   = excluded.skin_end_at
  where excluded.captured_at > t.captured_at;
  get diagnostics v_rows = row_count;
  return v_rows;
end;
$$;

-- ---------------------------------------------------------------------------
-- What each skin is called. Written by `dw-collector game-skins`.

create table public.game_base_skins (
  skin_id int primary key,
  name text,
  name_ko text,
  updated_at timestamptz not null default now()
);
comment on table public.game_base_skins is
  'The skins a base can wear on the world map (0428): the client''s decoration rows of type 1, by name. Pictures are game_icon_refs of kind ''skin''.';

create trigger game_base_skins_set_updated_at
  before update on public.game_base_skins
  for each row execute function public.set_updated_at();

alter table public.game_base_skins enable row level security;
-- revoke-then-grant: hosted default privileges give authenticated all (0207).
revoke all on public.game_base_skins from anon, authenticated;
grant select on public.game_base_skins to authenticated;
grant all on public.game_base_skins to service_role;

-- The audience of the map itself (0399).
create policy member_read on public.game_base_skins
  for select to authenticated
  using ((select public.current_app_role()) in ('member', 'community', 'officer', 'admin'));

alter table public.game_icon_refs drop constraint game_icon_refs_kind_check;
alter table public.game_icon_refs
  add constraint game_icon_refs_kind_check
  check (kind in ('hero', 'exclusive', 'gear', 'item', 'resource', 'ui', 'pet', 'tower', 'truck',
                  'skin'));

-- ---------------------------------------------------------------------------
-- 0399's map_atlas, with the skin after the shield.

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
           n.captured_at, n.shield_end_at, n.skin_id, n.skin_end_at, n.map_named,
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
           w.skin_id, w.skin_end_at,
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
           s.skin_id, s.skin_end_at,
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
               extract(epoch from b.shield_end_at)::bigint,
               b.skin_id, extract(epoch from b.skin_end_at)::bigint))
        from b left join ranked r on r.alliance_id = b.alliance_id), '[]'::jsonb)
  );
$$;

comment on function public.map_atlas(int) is
  'A server''s swept bases with the alliance each belongs to NOW, plus the alliance ranking, as one jsonb (0260; shield 0262; current members only 0266; a base follows the map it was seen on 0318; a player known to live on another server is not on this map unless seen here 0321; the alliance is the one the map drew the base in 0334; read from world_city_newest, one row per base, 0399; the skin it wears 0428).';

-- ---------------------------------------------------------------------------
-- 0427's kill_day_radar, with the skin at the end.

create or replace function public.kill_day_radar(p_server_id int)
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

comment on function public.kill_day_radar(int) is
  'A duel opponent''s bases that are in an alliance and in the latest scan, with shield, last move, '
  'player, the caller''s marks and skin, as one jsonb; one marked or with an alarm always '
  '(0424, 0427, 0428).';
