-- 0424: kill_day_radar shows what the latest scan saw, and links to the player.
--
-- Owner, 2026-12-24, on the first real list of 566 and 583: show only the bases
-- the most recent scan saw, leave out those in no alliance, open the player from
-- a row. On that day the list held 3,809 and 3,020 bases, 30% of them last seen a
-- day to three months before, and 7 in 8 of the rest in no alliance.
--
-- THE LATEST SCAN. A scan is a run of zoom-1 views of one map with no gap over a
-- minute that stopped at 60 places or more: 27 whole ones on 2026-12-23/24 made
-- 70 to 76 stops in 87 to 186 seconds, the two that were cut short 16 and 28. A
-- member looking at a corner of the map is no scan, and must not empty the list.
-- A run counts once it is two minutes old; until then the one before it does, or
-- the bases its last stops have yet to reach would blink out.
--
-- LOOKED AT AGAIN. While a newer run is under way, a base is gone as soon as a
-- later view of its own ground does not show it. A view reaches 35 x 70 tiles from
-- its centre (0422); 25 x 50 is believed, so that no base at the rim is lost.
--
-- NEVER SCANNED IN 14 DAYS: every known base is shown, with its age. A new
-- opponent is known on Monday and scanned on the kill day, and marking ahead of
-- time is what the page is for.
--
-- A MARKED BASE ALWAYS COMES BACK, with in_scan false when the scan missed it:
-- it holds one of the member's fifty places, and they must be able to let it go.
--
-- NOT CHANGED: what is tracked and pushed (internal.kill_day_track). A base the
-- scan missed has no newer sighting, so nothing new is said about it.
--
-- NOT SOLVED HERE: a scan's stops are 100 tiles apart and a view is 70 wide, so
-- about 30% of the ground is never in it. Bases there are off this list until the
-- collector stops closer together.

create function internal.kill_day_scan_from(p_map_server_id int)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  with view as (
    select v.captured_at, v.center_x, v.center_y,
           v.captured_at - lag(v.captured_at) over (order by v.captured_at)
             > interval '1 minute' as starts
      from public.world_viewport_snapshots v
     where v.server_id = p_map_server_id
       and v.captured_at > now() - interval '14 days'
       and v.view_lvl = 1
       and v.object_count > 0
  ), numbered as (
    select view.captured_at, view.center_x, view.center_y,
           count(*) filter (where view.starts) over (order by view.captured_at) as run
      from view
  )
  select min(n.captured_at)
    from numbered n
   group by n.run
  having count(distinct (n.center_x, n.center_y)) >= 60
     and max(n.captured_at) <= now() - interval '2 minutes'
   order by 1 desc
   limit 1
$$;

comment on function internal.kill_day_scan_from(int) is
  'When the latest whole scan of a map began, or null when none was made in 14 days (0424).';

revoke execute on function internal.kill_day_scan_from(int) from public, anon, authenticated;

-- 0423's body with the two rules above, the player's id and in_scan at the end.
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
           l.in_scan)), '[]'::jsonb)
    from target t
    cross join lateral internal.kill_day_sightings(t.server_id, t.starts_at) s
    join scan c on c.map_server_id = s.map_server_id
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
      or (s.alliance_code is not null and l.in_scan)
$$;

comment on function public.kill_day_radar(int) is
  'A duel opponent''s bases that are in an alliance and in the latest scan, with shield, last move, '
  'player and the caller''s marks, as one jsonb; a marked base always (0424).';
