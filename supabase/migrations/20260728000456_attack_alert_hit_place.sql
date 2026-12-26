-- 0456: attack_alert_hit_place - the attack alert says where the base was hit.
--
-- WHY. "Base:" was the last place the map saw the member's base. The camera
-- comes round every few hours, and on the kill day members teleport in between:
-- on 2026-12-26 one was announced at X:107 Y:982 while the hits landed near
-- X:491 Y:907. Owner, the same day: say the place that was really attacked.
--
-- WHAT. A march names the tile it lands on (world_attack_marches.target_pos).
-- That day's hits landed within three tiles of the middle of the base, on the
-- ring around it. So for the newest attack or rally in the message:
--   * within three tiles of the last sighting, on the same server: the base is
--     where it was seen, and the sighting, which is exact, stands;
--   * anywhere else: the base has moved, and the tile the hit landed on is
--     given - up to three tiles from the base's middle, close enough to find it.
-- A march that names no tile leaves the sighting. A scout is not a hit, so it
-- does not say where. {coords} in a saved template follows, being the same value.
--
-- Not here: who is told, when, and about which marches - unchanged - and the
-- phone alert (0418), which names no place.

-- 0440's body, with the place.
create or replace function internal.detect_member_attacks(p_now timestamptz default now())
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
           w.owner_game_uid, w.owner_name, w.owner_alliance_code, w.owner_server_id,
           -- The tile it lands on: x = pos % 1000 - 1, y = pos / 1000 (0142).
           w.server_id as hit_server, w.target_pos % 1000 - 1 as hit_x, w.target_pos / 1000 as hit_y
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
  -- Where the newest hit landed; a scout is not a hit.
  newest_hit as materialized (
    select distinct on (l.player_id) l.player_id, l.hit_server, l.hit_x, l.hit_y
      from legs l
     where l.kind <> 'scout' and l.hit_x is not null
     order by l.player_id, l.captured_at desc, l.snapshot_id
  ),
  ready as materialized (
    select p.player_id, p.channel, p.name, p.attacks, p.scouts, p.rallies, p.last_attack,
           p.newest_at, p.newest_id, p.rally_at, p.rally_by, p.hitters,
           case when h.moved then h.hit_server else p.map_server end as map_server,
           case when h.moved then h.hit_x else p.x end as x,
           case when h.moved then h.hit_y else p.y end as y
      from per_member p
      left join lateral (
        -- A hit lands on the ring around the base, at most three tiles from its
        -- middle. Around the last sighting, that is the exact place; past it,
        -- the base has teleported since.
        select n.hit_server, n.hit_x, n.hit_y,
               not coalesce(n.hit_server = p.map_server
                            and abs(n.hit_x - p.x) <= 3
                            and abs(n.hit_y - p.y) <= 3, false) as moved
          from newest_hit n
         where n.player_id = p.player_id
      ) h on true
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
    (channel, event, idempotency_key, title, body, vars, ping_user_id, player_id,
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
           a.by_list,
           greatest(r.hitters - 3, 0)),
         jsonb_build_object(
           'name', internal.shield_alert_name(r.name),
           'coords', internal.alert_coords(r.map_server, r.x, r.y),
           'attacks', r.attacks::text,
           'last_attack', internal.discord_time(r.last_attack, 'R'),
           'rallies', r.rallies::text,
           'rally_by', r.rally_by,
           'rally_at', internal.discord_time(r.rally_at, 'R'),
           'scouts', r.scouts::text,
           'attackers', a.by_list
             || case when r.hitters > 3 then ' and ' || (r.hitters - 3) || ' more' else '' end),
         internal.discord_player_id(r.player_id),
         r.player_id,
         r.newest_at,
         -- "Being hit" is noise ten minutes on; the next message says more.
         p_now + interval '10 minutes'
    from ready r
    -- The "By:" list, once, for the body and for {attackers}.
    cross join lateral (
      select string_agg(t.line, ', ' order by t.n desc, t.line) as by_list
        from (select internal.member_attack_owner(l.owner_name, l.owner_game_uid,
                                                  l.owner_alliance_code, l.owner_server_id)
                       || case when count(*) > 1 then ' ×' || count(*) else '' end as line,
                     count(*) as n
                from legs l
               where l.player_id = r.player_id and l.kind <> 'scout'
               group by l.owner_game_uid, l.owner_name, l.owner_alliance_code,
                        l.owner_server_id
               order by count(*) desc, l.owner_name
               limit 3) t
    ) a
  on conflict (idempotency_key) do nothing;

  get diagnostics v_written = row_count;
  return v_written;
end;
$$;

comment on function internal.detect_member_attacks(timestamptz) is
  'Kill day only (0397): tells each alliance of ours, in its member_attacked channel, which '
  'members enemies are hitting - a new rally at once, attacks at most every 10 minutes per '
  'member with a count - mentioning them when Discord is linked. The place is where the newest '
  'hit landed once the base has moved from its last sighting (0456).';
