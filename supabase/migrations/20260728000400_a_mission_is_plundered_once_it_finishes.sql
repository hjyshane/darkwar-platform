-- 0400: dispatch_missions_live - a mission is plundered once it has FINISHED,
-- so the view keeps it after its finish instant and says how many have
-- plundered it.
--
-- WHY. The map's Missions tab listed gold missions paying Orange Skill Books
-- whose finish instant had NOT passed (0254: `ends_at > now()`), on the reading
-- that a mission is plundered while it runs. The operator reports the opposite
-- (2026-12-14): a mission can be plundered once it has finished and until its
-- owner collects it, so the tab showed missions nobody could touch and hid the
-- ones that could be taken.
--
-- WHAT THE TILES SAY. The committed viewport fixture (580, 2026-08-20 22:24 UTC,
-- protocol-fixtures/decoded/world.get.new/season3_viewport_v1.json) has 163
-- type-21 tiles: 125 not started, 17 running, 21 finished.
--   * A finished mission STAYS ON THE MAP: the 21 finished ones ended from one
--     minute to ten hours (614 min) before the capture and were all standing.
--     That is the state the old predicate threw away.
--   * f101.f7 is a repeated field holding player uids (16-digit text, server
--     suffix like any uid), and it appears ONLY on finished missions: 4 of the
--     21 finished carry it (1, 1, 1 and 3 uids), none of the 17 running ones.
--     Read here as the players who have plundered it, to be counted against
--     the catalogue's steal_max (aps_dispatch_tasks.steal_maxtimes). This is
--     the field 0340 said was "not understood yet".
--
-- WHAT CHANGES.
--   * The `ends_at > now()` predicate goes. A mission is listed while it is
--     standing: running or finished, within the day of sightings the view has
--     always read, and not refuted by a later viewport (0340, unchanged).
--     Running ones stay in the view so a reader can tell the two apart; the
--     map shows a mission only once `ends_at` has passed.
--   * `plunderers`: how many f7 entries the newest row's tile carries, decoded
--     from raw by dispatch_mission_plunderers() below. A new plunderer changes
--     the tile, so it is a new row and the count follows it. NULL when the tile
--     is not in raw or does not decode: unknown, not zero.
--   * `last_seen_at`: the newest of the row's own sighting and any later
--     viewport that names the mission (parser 1.8.0's `missions` list). A
--     mission row is written once a day per state, so seen_at alone understates
--     how fresh a sighting is - and a finished mission waits only until its
--     owner collects it, so freshness is now what the reader has to judge.
--
-- WHAT THIS DOES NOT DO.
--   * It does not know when the owner collects. A collected mission vanishes
--     from the map, so it drops out as before once a later pan covers its tile
--     (0340); one nobody looks at again stays for the day, and last_seen_at
--     says how old that is.
--   * It does not re-read history or change the collector: the count comes
--     from raw, which every mission row has carried since parser 1.3.0, so it
--     is right today for the rows already stored.
--   * f7 is not promoted to a column. Four sightings in one fixture are enough
--     to read it, not to fix a column; the function keeps it in one place.
--
-- Same columns, same order as 0340, two new ones at the end.

-- How many f7 entries (wire type 2) the tile's f101 sub-message holds. raw
-- keeps each top-level field as a list, a sub-message as its bytes in hex
-- (protocol/worldmap.py `_jsonable`). Walks one level of the wire format the
-- way `_fields` does there, and answers NULL wherever that would raise.
create function public.dispatch_mission_plunderers(p_raw jsonb)
returns int
language plpgsql
immutable
parallel safe
set search_path = public
as $$
declare
  v_hex text := p_raw -> '101' ->> 0;
  v_buf bytea;
  v_len int;
  v_at int := 0;
  v_byte int;
  v_shift int;
  v_key bigint;
  v_size bigint;
  v_found int := 0;
begin
  -- decode() raises on bad hex, and one bad row would fail the whole view.
  if v_hex is null or v_hex !~ '^([0-9a-f]{2})+$' then
    return null;
  end if;
  v_buf := decode(v_hex, 'hex');
  v_len := length(v_buf);
  while v_at < v_len loop
    v_key := 0;
    v_shift := 0;
    loop
      if v_at >= v_len or v_shift > 63 then return null; end if;
      v_byte := get_byte(v_buf, v_at);
      v_at := v_at + 1;
      v_key := v_key | ((v_byte & 127)::bigint << v_shift);
      exit when v_byte < 128;
      v_shift := v_shift + 7;
    end loop;
    if v_key >> 3 = 0 then return null; end if;
    if v_key = (7 << 3) | 2 then v_found := v_found + 1; end if;
    case v_key & 7
      when 0 then
        loop
          if v_at >= v_len then return null; end if;
          v_byte := get_byte(v_buf, v_at);
          v_at := v_at + 1;
          exit when v_byte < 128;
        end loop;
      when 2 then
        v_size := 0;
        v_shift := 0;
        loop
          if v_at >= v_len or v_shift > 63 then return null; end if;
          v_byte := get_byte(v_buf, v_at);
          v_at := v_at + 1;
          v_size := v_size | ((v_byte & 127)::bigint << v_shift);
          exit when v_byte < 128;
          v_shift := v_shift + 7;
        end loop;
        if v_size < 0 or v_size > v_len - v_at then return null; end if;
        v_at := v_at + v_size::int;
      when 1 then
        if v_at + 8 > v_len then return null; end if;
        v_at := v_at + 8;
      when 5 then
        if v_at + 4 > v_len then return null; end if;
        v_at := v_at + 4;
      else
        return null;
    end case;
  end loop;
  return v_found;
end
$$;

comment on function public.dispatch_mission_plunderers is
  'How many players a dispatch mission''s tile lists in f101.f7 - read as those who have '
  'plundered it, seen only on finished missions (0400). NULL when raw holds no tile or it '
  'does not decode.';

-- The view runs as its invoker, so the invoker needs EXECUTE (0148's note).
revoke all on function public.dispatch_mission_plunderers(jsonb) from public, anon;
grant execute on function public.dispatch_mission_plunderers(jsonb) to authenticated;
grant execute on function public.dispatch_mission_plunderers(jsonb) to service_role;

create or replace view public.dispatch_missions_live
with (security_invoker = true) as
select latest.mission_uuid,
       latest.server_id,
       latest.point_id,
       latest.x,
       latest.y,
       latest.mission_id,
       latest.owner_game_uid,
       latest.alliance_external_id,
       latest.started_at,
       latest.ends_at,
       latest.seen_at,
       latest.color,
       latest.star,
       latest.orange_books,
       latest.steal_max,
       latest.is_special,
       latest.steal_items,
       p.current_name as owner_name,
       al.current_code as alliance_abbr,
       public.dispatch_mission_plunderers(latest.raw) as plunderers,
       greatest(latest.seen_at, named.at) as last_seen_at
  from (
    select distinct on (s.mission_uuid)
           s.mission_uuid,
           coalesce(
             case when (s.raw -> '103' ->> 0) ~ '^[0-9]{1,9}$'
                  then (s.raw -> '103' ->> 0)::int end,
             s.server_id) as server_id,
           s.point_id,
           s.x,
           s.y,
           s.mission_id,
           s.owner_game_uid,
           s.alliance_external_id,
           s.started_at,
           s.ends_at,
           s.captured_at as seen_at,
           g.color,
           g.star,
           g.orange_books,
           g.steal_max,
           g.is_special,
           g.steal_items,
           s.raw
      from public.dispatch_mission_snapshots s
      join public.game_dispatch_missions g using (mission_id)
     where s.captured_at > now() - interval '1 day'
     order by s.mission_uuid, s.captured_at desc
  ) latest
  left join public.players p on p.game_uid = latest.owner_game_uid
  -- By id on any server: the alliance may be filed under the server it came
  -- from. The one on this map first, then the one seen last.
  left join lateral (
    select a.current_code
      from public.alliances a
     where a.external_id = latest.alliance_external_id
     order by (a.server_id = latest.server_id) desc, a.last_seen_at desc nulls last
     limit 1
  ) al on true
  -- The newest pan that named it: a mission is in a viewport's list only if
  -- it was in that window, so no window test is needed here.
  left join lateral (
    select max(v.captured_at) as at
      from public.world_viewport_snapshots v
     where v.server_id = latest.server_id
       and v.captured_at > latest.seen_at
       and v.raw -> 'missions' ? latest.mission_uuid
  ) named on true
 where not exists (
     select 1
       from public.world_viewport_snapshots v,
            public.world_viewport_half_extent() e
      where v.server_id = latest.server_id
        and v.captured_at > latest.seen_at
        and v.view_lvl = 1
        and abs(latest.x - v.center_x) < e.half_x
        and abs(latest.y - v.center_y) < e.half_y
        and jsonb_typeof(v.raw -> 'missions') = 'array'
        and not (v.raw -> 'missions' ? latest.mission_uuid)
   );

comment on view public.dispatch_missions_live is
  'Started dispatch missions still standing on the map (0254, 0400): running or finished, '
  'with their colour and Orange Skill Book count from game_dispatch_missions and the owner''s '
  'name. A mission is plundered once it has finished (0400); plunderers counts the tile''s '
  'f101.f7 against steal_max, last_seen_at is the newest sighting or pan that named it. '
  'server_id is the map the mission stands on (0334). A mission is dropped once a later '
  'viewport over its tile lists the missions it saw and does not name it (0340).';
