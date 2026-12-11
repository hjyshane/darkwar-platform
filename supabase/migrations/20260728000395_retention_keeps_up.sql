-- 0395: retention that keeps up - the map, the arena and season buildings.
--
-- On 2026-12-11 the hosted database was about 25 GB against its 8 GB allowance
-- (`storage_report`): world_city_snapshots 15 GB (11.6 million rows),
-- arena_entry_heroes + arena_entries + arena_snapshots about 3.5 GB, and
-- season_building_snapshots 1.7 GB (1.4 million rows since 2026-08-05).
--
-- THE MAP was already supposed to be small: 0302 keeps a day of sightings and
-- the newest of each base. It is not, because the daily job (0258) removes at
-- most 5 rounds of 20,000 rows per table - 100,000 a day - and the table grew
-- faster than that. Nothing was wrong with the rule; the job could not keep
-- up, and every day it fell further behind. So the job now runs up to 50
-- rounds (a million rows per table per day). A round that finds nothing ends
-- the pass, so a caught-up day still costs one round.
--
-- Because the purge was behind, screens had come to read history the rule
-- never promised. One of them matters: the Capital Clash verdicts read where
-- a member's city was seen while the battle ran, for every clash in the last
-- 180 days. Those sightings are now kept on purpose (a few minutes of sweep
-- per clash). Server Clash compare (0345) reads "the base changed place or
-- shield" over its window; with the map at a day, that part of "moved" sees
-- the last day only - power, kills, HQ and trucks are unaffected.
--
-- THE ARENA and SEASON BUILDINGS were asked for by the owner on 2026-12-11:
-- arena two weeks, season buildings the newest only. Both keep the newest of
-- each thing whatever its age (the rule 0299 made general); the arena also
-- keeps each player's newest entry WITH a power, which is the one the siege
-- simulator reads. Season buildings keep thirty days and the newest reading
-- before them, because the participation report and the rank read a
-- building's level at the START of a period. See the rules below.
--
-- `retention_purge` keeps its signature, so the daily job and the runbook's
-- one-off cleanup (docs/runbooks/retention.md, 2026-12-11) both use these
-- rules. Deleting does not return disk; the runbook's VACUUM FULL step does.

-- The arena rule asks "is there a newer entry for this player?" by game_uid,
-- which arena_entries had no index for (only player_id, nullable).
create index if not exists arena_entries_uid_captured_idx
  on public.arena_entries (game_uid, captured_at desc);

create or replace function public.retention_purge(
  p_confirm boolean default false,
  p_keep_ours interval default interval '3 months',
  p_keep_others interval default interval '7 days',
  p_batch int default 20000
)
returns table (relation text, rows bigint)
language plpgsql
set search_path = ''
as $$
declare
  -- Every name and predicate is a literal here; the cutoffs and the clash
  -- windows ($3, 0395) are bound with USING and the batch size is an int
  -- formatted with %s, so nothing a caller supplies is interpolated as SQL text
  -- (0070's argument, unchanged).
  v_rules text[][] := array[
    -- THE NEWEST ROW OF EVERY FIGURE STAYS (0299). A row is purged only when the same
    -- thing was read again later: the history of a figure is what ages out, never its
    -- latest value. Without this, a stranger last seen 8 days ago, or a figure the game
    -- stopped sending, vanished from every screen that shows "the latest" - the
    -- migration power of a candidate went blank a week after it was read.
    ['player_snapshots',
     'captured_at < case when player_id in (select player_id from public.own_player_ids)'
     || ' then $1 else $2 end'
     || ' and exists (select 1 from public.player_snapshots n where n.player_id = player_snapshots.player_id and n.source_command = player_snapshots.source_command'
     || ' and n.captured_at > player_snapshots.captured_at)'],
    ['player_component_power_snapshots',
     'captured_at < case when player_id in (select player_id from public.own_player_ids)'
     || ' then $1 else $2 end'
     || ' and exists (select 1 from public.player_component_power_snapshots n where n.player_id = player_component_power_snapshots.player_id and n.metric = player_component_power_snapshots.metric'
     || ' and n.captured_at > player_component_power_snapshots.captured_at)'],
    ['player_detail_snapshots',
     'captured_at < case when player_id in (select player_id from public.own_player_ids)'
     || ' then $1 else $2 end'
     || ' and exists (select 1 from public.player_detail_snapshots n where n.player_id = player_detail_snapshots.player_id'
     || ' and n.captured_at > player_detail_snapshots.captured_at)'],
    ['alliance_member_snapshots',
     'captured_at < case when (select a.is_own from public.alliances a'
     || ' where a.alliance_id = alliance_member_snapshots.alliance_id)'
     || ' then $1 else $2 end'
     || ' and exists (select 1 from public.alliance_member_snapshots n'
     || ' where n.game_uid = alliance_member_snapshots.game_uid'
     || ' and n.alliance_id = alliance_member_snapshots.alliance_id'
     || ' and n.captured_at > alliance_member_snapshots.captured_at)'],
    ['alliance_snapshots',
     'captured_at < $1 and $2 is not null'
     || ' and exists (select 1 from public.alliance_snapshots n'
     || ' where n.alliance_id = alliance_snapshots.alliance_id'
     || ' and n.captured_at > alliance_snapshots.captured_at)'],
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
    ['arena_entries',
     'captured_at < now() - interval ''14 days'' and exists ('
     || ' select 1 from public.arena_entries n'
     || ' where n.game_uid = arena_entries.game_uid'
     || ' and n.captured_at > arena_entries.captured_at)'
     || ' and (arena_entries.defense_power is null or exists ('
     || ' select 1 from public.arena_entries p'
     || ' where p.game_uid = arena_entries.game_uid'
     || ' and p.defense_power is not null'
     || ' and p.captured_at > arena_entries.captured_at))'],
    ['arena_snapshots',
     'captured_at < now() - interval ''14 days'' and not exists ('
     || ' select 1 from public.arena_entries e'
     || ' where e.arena_snapshot_id = arena_snapshots.snapshot_id)'],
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
    ['world_city_snapshots',
     'captured_at < now() - interval ''24 hours'' and exists ('
     || ' select 1 from public.world_city_snapshots n'
     || ' where n.server_id = world_city_snapshots.server_id'
     || ' and n.game_uid = world_city_snapshots.game_uid'
     || ' and n.captured_at > world_city_snapshots.captured_at)'
     || ' and not (world_city_snapshots.captured_at <@ any ($3))'],
    ['world_truck_snapshots',
     'exists ('
     || ' select 1 from public.world_truck_snapshots n'
     || ' where n.server_id = world_truck_snapshots.server_id'
     || ' and n.truck_uuid = world_truck_snapshots.truck_uuid'
     || ' and n.captured_at > world_truck_snapshots.captured_at)'],
    ['world_viewport_snapshots',
     'exists ('
     || ' select 1 from public.world_viewport_snapshots n'
     || ' where n.server_id = world_viewport_snapshots.server_id'
     || ' and n.center_x = world_viewport_snapshots.center_x'
     || ' and n.center_y = world_viewport_snapshots.center_y'
     || ' and n.captured_at > world_viewport_snapshots.captured_at)'],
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
    ['season_building_snapshots',
     'captured_at < now() - interval ''30 days'' and exists ('
     || ' select 1 from public.season_building_snapshots n'
     || ' where n.game_uid = season_building_snapshots.game_uid'
     || ' and n.building_type_id is not distinct from season_building_snapshots.building_type_id'
     || ' and n.captured_at > season_building_snapshots.captured_at'
     || ' and n.captured_at < now() - interval ''30 days'')'],
    -- THE SHOP, other servers (0302): what packs and listings were on sale is read for our
    -- own server and 579; rankings are group-wide, the market is not. For any other server
    -- the newest reading of each stays and the rest goes after the window.
    ['shop_listing_snapshots',
     'server_id not in (579, 580) and captured_at < $2 and exists ('
     || ' select 1 from public.shop_listing_snapshots n'
     || ' where n.server_id = shop_listing_snapshots.server_id'
     || ' and n.shop_type = shop_listing_snapshots.shop_type'
     || ' and n.listing_id = shop_listing_snapshots.listing_id'
     || ' and n.captured_at > shop_listing_snapshots.captured_at)'],
    ['shop_pack_snapshots',
     'server_id not in (579, 580) and captured_at < $2 and exists ('
     || ' select 1 from public.shop_pack_snapshots n'
     || ' where n.server_id = shop_pack_snapshots.server_id'
     || ' and n.pack_id = shop_pack_snapshots.pack_id'
     || ' and n.captured_at > shop_pack_snapshots.captured_at)'],
    ['shop_pack_catalogs',
     'server_id not in (579, 580) and captured_at < $2 and exists ('
     || ' select 1 from public.shop_pack_catalogs n'
     || ' where n.server_id = shop_pack_catalogs.server_id'
     || ' and n.captured_at > shop_pack_catalogs.captured_at)']
  ];
  v_ours timestamptz := now() - p_keep_ours;
  v_others timestamptz := now() - p_keep_others;
  -- Every Capital Clash window, read once per call rather than once per row.
  v_windows tstzrange[] := coalesce(
    array(select tstzrange(w.starts_at, w.ends_at, '[]')
            from public.capital_clash_windows w
           where w.starts_at is not null and w.ends_at is not null),
    '{}'::tstzrange[]);
  v_relation text;
  v_predicate text;
  v_count bigint;
  i int;
begin
  if p_batch is null or p_batch < 1 then
    raise exception 'p_batch must be a positive integer';
  end if;

  for i in 1 .. array_length(v_rules, 1) loop
    v_relation := v_rules[i][1];
    v_predicate := v_rules[i][2];
    if p_confirm then
      -- ctid batching: the inner select is the same predicate, capped, so a
      -- call never removes more than p_batch rows from one table.
      execute format(
        'with removed as (delete from public.%I where ctid = any(array('
        || 'select ctid from public.%I where %s limit %s)) returning 1) '
        || 'select count(*) from removed',
        v_relation, v_relation, v_predicate, p_batch
      ) into v_count using v_ours, v_others, v_windows;
    else
      execute format('select count(*) from public.%I where %s', v_relation, v_predicate)
        into v_count using v_ours, v_others, v_windows;
    end if;
    if v_count > 0 then
      relation := v_relation;
      rows := v_count;
      return next;
    end if;
  end loop;
end;
$$;


comment on function public.retention_purge(boolean, interval, interval, int) is
  'The retention rules (0302, 0395): rankings keep a figure''s history for the '
  'window and its newest value always; the map keeps a day, the newest of each '
  'base and every Capital Clash window; arena two weeks, each player''s newest '
  'entry and newest entry with a power; season buildings thirty days and the '
  'newest reading of each building before them. '
  'Counts unless p_confirm; with p_confirm removes at most p_batch rows per '
  'table per call, so loop until it returns no rows. Does not return disk to '
  'the OS. Service-role only.';

revoke execute on function public.retention_purge(boolean, interval, interval, int)
  from public, anon, authenticated;
grant execute on function public.retention_purge(boolean, interval, interval, int)
  to service_role;

-- The daily pass (0258, 04:23 UTC): up to 50 rounds instead of 5.
select cron.unschedule('retention-daily');

select cron.schedule(
  'retention-daily',
  '23 4 * * *',
  $$ select internal.retention_daily(50); $$);
