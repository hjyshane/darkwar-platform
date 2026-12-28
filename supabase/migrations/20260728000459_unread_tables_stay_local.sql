-- 0459: unread_tables_stay_local - what nothing reads is kept on the collectors only
--
-- The owner's decision of 2026-12-28: data nobody uses stays in the local journals
-- and their archive, and does not take room here. No screen, function or view reads
-- these two:
--   * battle_report_ingests (0013): undecoded report bodies, waiting for a decoder.
--     0451 left them alone because nothing else was known to have them. Every row was
--     compared with the journals and archives by key and content before this, and the
--     ones only this database had were exported and read back.
--   * activity_facts (0005): 0451 gave it two weeks. Each row is derived by the
--     collector from a snapshot, and can be made again while that snapshot is kept.
--
-- The collector stops sending both in the same change (LOCAL_ONLY_TABLES in
-- storage/journal.py). The tables stay, empty: a collector not updated yet still
-- writes to them, and a decoder may want them back.
--
-- THIS DELETES. The ticks (0431) clear what is there from the next one on.
-- 0451's list, with its last rule changed and one added.

create or replace function internal.retention_rules()
returns table (ord int, relation text, predicate text)
language sql
immutable
set search_path = ''
as $$
  -- $1 = cutoff for our own people, $2 = for everybody else, $3 = the Capital
  -- Clash windows. Every name and predicate is a literal here; nothing a caller
  -- supplies is ever interpolated (0070's argument).
  select r.ord::int, r.rule ->> 0, r.rule ->> 1
  from jsonb_array_elements(jsonb_build_array(
    -- THE NEWEST ROW OF EVERY FIGURE STAYS (0299). A row is purged only when the same
    -- thing was read again later: the history of a figure is what ages out, never its
    -- latest value. Without this, a stranger last seen 8 days ago, or a figure the game
    -- stopped sending, vanished from every screen that shows "the latest" - the
    -- migration power of a candidate went blank a week after it was read.
    jsonb_build_array('player_snapshots',
     'captured_at < case when player_id in (select player_id from public.own_player_ids)'
     || ' then $1 else $2 end'
     || ' and exists (select 1 from public.player_snapshots n where n.player_id = player_snapshots.player_id and n.source_command = player_snapshots.source_command'
     || ' and n.captured_at > player_snapshots.captured_at)'),
    jsonb_build_array('player_component_power_snapshots',
     'captured_at < case when player_id in (select player_id from public.own_player_ids)'
     || ' then $1 else $2 end'
     || ' and exists (select 1 from public.player_component_power_snapshots n where n.player_id = player_component_power_snapshots.player_id and n.metric = player_component_power_snapshots.metric'
     || ' and n.captured_at > player_component_power_snapshots.captured_at)'),
    jsonb_build_array('player_detail_snapshots',
     'captured_at < case when player_id in (select player_id from public.own_player_ids)'
     || ' then $1 else $2 end'
     || ' and exists (select 1 from public.player_detail_snapshots n where n.player_id = player_detail_snapshots.player_id'
     || ' and n.captured_at > player_detail_snapshots.captured_at)'),
    jsonb_build_array('alliance_member_snapshots',
     'captured_at < case when (select a.is_own from public.alliances a'
     || ' where a.alliance_id = alliance_member_snapshots.alliance_id)'
     || ' then $1 else $2 end'
     || ' and exists (select 1 from public.alliance_member_snapshots n'
     || ' where n.game_uid = alliance_member_snapshots.game_uid'
     || ' and n.alliance_id = alliance_member_snapshots.alliance_id'
     || ' and n.captured_at > alliance_member_snapshots.captured_at)'),
    jsonb_build_array('alliance_snapshots',
     'captured_at < $1 and $2 is not null'
     || ' and exists (select 1 from public.alliance_snapshots n'
     || ' where n.alliance_id = alliance_snapshots.alliance_id'
     || ' and n.captured_at > alliance_snapshots.captured_at)'),
    -- THE ARENA (0395): two weeks of boards, and every player's newest entry
    -- whatever its age. The siege simulator fills a member's garrison from
    -- their newest arena entry WITH a defense power (0387/0390 skip entries
    -- whose power is null, which the collector allows), so that entry stays
    -- too: an older entry goes only once a newer one exists and, if it has a
    -- power, a newer one with a power. A member who has not been on a board
    -- for a fortnight keeps the last deck seen. Entries go first (their
    -- heroes cascade); a board goes once it is older than the window and has
    -- no entry left. Our own players are not special any more: the owner asked
    -- for two weeks of arena data on 2026-12-11, theirs included.
    jsonb_build_array('arena_entries',
     'captured_at < now() - interval ''14 days'' and exists ('
     || ' select 1 from public.arena_entries n'
     || ' where n.game_uid = arena_entries.game_uid'
     || ' and n.captured_at > arena_entries.captured_at)'
     || ' and (arena_entries.defense_power is null or exists ('
     || ' select 1 from public.arena_entries p'
     || ' where p.game_uid = arena_entries.game_uid'
     || ' and p.defense_power is not null'
     || ' and p.captured_at > arena_entries.captured_at))'),
    jsonb_build_array('arena_snapshots',
     'captured_at < now() - interval ''14 days'' and not exists ('
     || ' select 1 from public.arena_entries e'
     || ' where e.arena_snapshot_id = arena_snapshots.snapshot_id)'),
    -- THE MAP (0302). Bases keep a day of sightings and the newest of each. Trucks and
    -- swept areas keep ONLY the newest of each: what a scan showed last. The screens read
    -- the latest of each (`latest_world_cities`, the truck views read the last day, the
    -- sweep coverage reads the last time an area was swept); every sighting before it is
    -- history of where somebody WAS. Every server, ours included.
    --
    -- Except while a Capital Clash ran (0395): the clash verdicts (0289/0290,
    -- event_verdicts and event_board's 180 days) read where each member's city
    -- was seen DURING the battle. Those sightings are kept, for every window in
    -- capital_clash_windows; outside them a base keeps a day and its newest.
    jsonb_build_array('world_city_snapshots',
     'captured_at < now() - interval ''24 hours'' and exists ('
     || ' select 1 from public.world_city_snapshots n'
     || ' where n.server_id = world_city_snapshots.server_id'
     || ' and n.game_uid = world_city_snapshots.game_uid'
     || ' and n.captured_at > world_city_snapshots.captured_at)'
     || ' and not (world_city_snapshots.captured_at <@ any ($3))'),
    jsonb_build_array('world_truck_snapshots',
     'exists ('
     || ' select 1 from public.world_truck_snapshots n'
     || ' where n.server_id = world_truck_snapshots.server_id'
     || ' and n.truck_uuid = world_truck_snapshots.truck_uuid'
     || ' and n.captured_at > world_truck_snapshots.captured_at)'),
    jsonb_build_array('world_viewport_snapshots',
     'exists ('
     || ' select 1 from public.world_viewport_snapshots n'
     || ' where n.server_id = world_viewport_snapshots.server_id'
     || ' and n.center_x = world_viewport_snapshots.center_x'
     || ' and n.center_y = world_viewport_snapshots.center_y'
     || ' and n.captured_at > world_viewport_snapshots.captured_at)'),
    -- SEASON BUILDINGS (0395): thirty days, and for every building of every
    -- player the newest reading from BEFORE them. What reads the history needs
    -- a building's level when a period STARTED - the participation report's
    -- levels gained (0290) takes the last reading before the period, and the
    -- rank's lab level the last one before a period's end (0378). A building
    -- read 40 days ago at 3 and 5 days ago at 4 keeps the 40-day reading, so a
    -- week's report still sees the level gained. Only readings older than the
    -- window with a newer one ALSO older than the window go; that also keeps the
    -- newest reading of each building whatever its age. The longest period is
    -- a hand-set one of three or four weeks (0316). Scores already built are
    -- stored and do not change; rebuilding a period that started more than
    -- thirty days ago would find only that one older reading as its start.
    jsonb_build_array('season_building_snapshots',
     'captured_at < now() - interval ''30 days'' and exists ('
     || ' select 1 from public.season_building_snapshots n'
     || ' where n.game_uid = season_building_snapshots.game_uid'
     || ' and n.building_type_id = season_building_snapshots.building_type_id'
     || ' and n.captured_at > season_building_snapshots.captured_at'
     || ' and n.captured_at < now() - interval ''30 days'')'
     -- A reading without a type is compared with the others without one.
     -- "is not distinct from" said both at once and cannot use an index (0434).
     || ' or building_type_id is null and captured_at < now() - interval ''30 days'' and exists ('
     || ' select 1 from public.season_building_snapshots n'
     || ' where n.game_uid = season_building_snapshots.game_uid'
     || ' and n.building_type_id is null'
     || ' and n.captured_at > season_building_snapshots.captured_at'
     || ' and n.captured_at < now() - interval ''30 days'')'),
    -- THE SHOP, other servers (0302): what packs and listings were on sale is read for our
    -- own server and 579; rankings are group-wide, the market is not. For any other server
    -- the newest reading of each stays and the rest goes after the window.
    jsonb_build_array('shop_listing_snapshots',
     'server_id not in (579, 580) and captured_at < $2 and exists ('
     || ' select 1 from public.shop_listing_snapshots n'
     || ' where n.server_id = shop_listing_snapshots.server_id'
     || ' and n.shop_type = shop_listing_snapshots.shop_type'
     || ' and n.listing_id = shop_listing_snapshots.listing_id'
     || ' and n.captured_at > shop_listing_snapshots.captured_at)'),
    jsonb_build_array('shop_pack_snapshots',
     'server_id not in (579, 580) and captured_at < $2 and exists ('
     || ' select 1 from public.shop_pack_snapshots n'
     || ' where n.server_id = shop_pack_snapshots.server_id'
     || ' and n.pack_id = shop_pack_snapshots.pack_id'
     || ' and n.captured_at > shop_pack_snapshots.captured_at)'),
    jsonb_build_array('shop_pack_catalogs',
     'server_id not in (579, 580) and captured_at < $2 and exists ('
     || ' select 1 from public.shop_pack_catalogs n'
     || ' where n.server_id = shop_pack_catalogs.server_id'
     || ' and n.captured_at > shop_pack_catalogs.captured_at)'),
    -- RALLY MARCHES (0443): a week of every reading, and a player's newest twenty
    -- whatever their age, so the siege simulator still has the decks of somebody who
    -- stopped joining rallies. From a week to thirty days, also the newest reading of
    -- each clock hour a player marched in: trade_war_candidates (0393) asks at what
    -- time of day somebody was seen in the last 28 days. It takes a rally's first
    -- reading, so for those days a mark can move later within its hour, by at most
    -- the time the rally stayed on the list. No hour somebody was seen in is lost.
    jsonb_build_array('alliance_march_snapshots',
     'captured_at < now() - interval ''7 days'' and exists ('
     || ' select 1 from public.alliance_march_snapshots n'
     || ' where n.server_id = alliance_march_snapshots.server_id'
     || ' and n.game_uid = alliance_march_snapshots.game_uid'
     || ' and n.captured_at > alliance_march_snapshots.captured_at offset 19)'
     || ' and (captured_at < now() - interval ''30 days'' or exists ('
     || ' select 1 from public.alliance_march_snapshots h'
     || ' where h.server_id = alliance_march_snapshots.server_id'
     || ' and h.game_uid = alliance_march_snapshots.game_uid'
     || ' and h.captured_at > alliance_march_snapshots.captured_at'
     || ' and h.captured_at < date_trunc(''hour'', alliance_march_snapshots.captured_at, ''UTC'')'
     || ' + interval ''1 hour''))'),
    -- WALKS (0443): a week, and whatever their age a player's newest fifty of each
    -- kind. The simulator reads the newest forty of a member's own legs, and the
    -- rally joins (the other kind) to tell squads apart (0394).
    jsonb_build_array('player_march_speeds',
     'captured_at < now() - interval ''7 days'' and exists ('
     || ' select 1 from public.player_march_speeds n'
     || ' where n.server_id = player_march_speeds.server_id'
     || ' and n.game_uid = player_march_speeds.game_uid'
     || ' and n.march_type = player_march_speeds.march_type'
     || ' and n.captured_at > player_march_speeds.captured_at offset 49)'),
    -- MISSIONS (0443): over within hours, and the one reader takes the last day (0400).
    jsonb_build_array('dispatch_mission_snapshots',
     'captured_at < now() - interval ''14 days'''),
    -- SIGNALS (0451): a row tells the open pages to read something again, the moment it
    -- is written. A page opened later reads everything anyway, so a day is plenty.
    jsonb_build_array('data_change_notifications',
     'created_at < now() - interval ''1 day'''),
    -- KEPT ON THE COLLECTORS (0459): nothing here reads these, and the collector no
    -- longer sends them. A machine that has not been updated still does, so what it
    -- sends goes after a day.
    jsonb_build_array('activity_facts',
     'created_at < now() - interval ''1 day'''),
    jsonb_build_array('battle_report_ingests',
     'created_at < now() - interval ''1 day''')
  )) with ordinality as r(rule, ord)
$$;

comment on table public.battle_report_ingests is
  'Undecoded battle and scout reports. Kept in the collectors'' journals only since 0459; a row here goes after a day.';
comment on table public.activity_facts is
  'Facts derived from snapshots. Nothing reads them; kept in the collectors'' journals only since 0459, a row here goes after a day.';
