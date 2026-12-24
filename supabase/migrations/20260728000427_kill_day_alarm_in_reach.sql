-- 0427: a base with a shield alarm (0426) stays in the radar's answer.
--
-- Its row is where the alarm is cleared. 0424 leaves out a base the latest scan missed or
-- one that left its alliance, and with it went the only way to clear an alarm set there,
-- which still counted toward the member's 50. 0424's body with that one exception.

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
      or exists (
        select 1 from internal.kill_day_shield_alarms a
         where a.game_uid = s.game_uid and a.user_id = (select auth.uid()))
      or (s.alliance_code is not null and l.in_scan)
$$;

comment on function public.kill_day_radar(int) is
  'A duel opponent''s bases that are in an alliance and in the latest scan, with shield, last move, '
  'player and the caller''s marks, as one jsonb; one marked or with an alarm always (0424, 0427).';
