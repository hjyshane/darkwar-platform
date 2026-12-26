-- 0443: collector_disk_low - say so when a collector's disk is nearly full, and
-- keep fourteen days of rally marches
--
-- A full disk stops a collector, and the only word of it was a line in the
-- ingest log on that PC. The heartbeat now carries details.disk while less than
-- 20 GB is free (the collector decides, disk_space.py), and this says it on
-- Discord, once per collector per UTC day. It starts on the refused-rows alert's
-- route when that is set; an existing route of its own is left alone.
--
-- alliance_march_snapshots (0386) had no retention rule and grew by 20,000 to
-- 50,000 rows a day. The owner asked for fourteen days. Two screens look further
-- back, and the rule keeps the few rows they need: see the rule itself.
--
-- The index is built with writes held off, a minute or two for 600,000 rows; the
-- collectors send again what was refused.

create function internal.detect_collector_disk_low()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_channel text := internal.alert_channel('collector_disk_low');
  v_written int := 0;
begin
  if v_channel is null then
    return 0;
  end if;

  insert into public.notification_outbox (channel, event, idempotency_key, title, body, vars)
  select v_channel, 'collector_disk_low',
         'collector_disk_low:' || s.collector_id || ':'
           || to_char(now() at time zone 'UTC', 'YYYY-MM-DD'),
         'Collector disk nearly full',
         '**' || s.name || '** has ' || s.free || ' free of ' || s.total
           || ' on the disk it writes to.' || chr(10) || chr(10)
           || 'When it is full, nothing more is collected there.',
         jsonb_build_object('collector', s.name, 'free', s.free, 'total', s.total)
    from (
      select c.collector_id, coalesce(c.name, left(c.collector_id::text, 8)) as name,
             round((h.disk ->> 'free_bytes')::numeric / 1073741824, 1) || ' GB' as free,
             round((h.disk ->> 'total_bytes')::numeric / 1073741824, 1) || ' GB' as total
        from public.collectors c
        cross join lateral (
          -- The newest beat decides: a disk with room again is not in it.
          select b.details -> 'disk' as disk
            from public.collector_heartbeats b
           where b.collector_id = c.collector_id
             and b.reported_at > now() - interval '5 minutes'
           order by b.reported_at desc
           limit 1
        ) h
       -- Written by the collector: anything but a count of bytes is not read.
       where h.disk ->> 'free_bytes' ~ '^[0-9]{1,18}$'
         and h.disk ->> 'total_bytes' ~ '^[0-9]{1,18}$'
    ) s
  on conflict (idempotency_key) do nothing;

  get diagnostics v_written = row_count;
  return v_written;
end;
$$;
revoke all on function internal.detect_collector_disk_low() from public, anon, authenticated;

-- 0439's three with it added.
create or replace function internal.alerts_tick()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform internal.run_steps(array[
    'detect_sync_stalled', 'detect_player_claims', 'detect_new_signups',
    'detect_schedule_reminders', 'detect_shield_alerts', 'detect_gift_key_expiry',
    'detect_member_attacks', 'detect_shield_down', 'detect_sync_rejected',
    'detect_automation_stopped', 'detect_collector_disk_low']);
  perform internal.deliver_owned_alerts();
end;
$$;

create or replace function internal.database_owned_events()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['sync_stalled', 'player_claim', 'new_signup', 'schedule_reminder',
               'disk_high', 'shield_alert', 'gift_key_expired',
               'gift_key_expired_officers', 'member_attacked', 'message_test',
               'job_failed', 'sync_rejected', 'automation_stopped',
               'collector_disk_low']::text[]
$$;

create or replace function internal.discord_message_catalog()
returns table (
  event text, sender text, placeholders text[],
  sample_title text, sample_body text, sample_vars jsonb, sort_order int)
language sql
immutable
set search_path = ''
as $$
  values
    ('notices', 'collector', array['title', 'body', 'text', 'link'],
     'Bear hunt tonight',
     E'Gather at 20:00 UTC by the north gate. Bring your best marchers.\n\n' ||
       '[Read it on the dashboard](https://cbfw.us/#/notices/1)',
     '{"text": "Gather at 20:00 UTC by the north gate. Bring your best marchers.", "link": "https://cbfw.us/#/notices/1"}'::jsonb, 10),
    ('guides', 'collector', array['title', 'body', 'text', 'category', 'link'],
     'Black Gold: where to stand',
     E'_Events_\n\nStarters hold the left gate; substitutes wait at home.\n\n' ||
       '[Read it on the dashboard](https://cbfw.us/#/guides/1)',
     '{"text": "Starters hold the left gate; substitutes wait at home.", "category": "Events", "link": "https://cbfw.us/#/guides/1"}'::jsonb, 20),
    ('rank_period', 'collector', array['title', 'body', 'period', 'version', 'tiers', 'changes'],
     'Rank period built',
     E'**2026-12-01 → 2026-12-14**  ·  scoring v7\n\nR3 12  R4 30  R5 40\n\n' ||
       E'**Rank changes (2)**\n· Ann: R3 → R4\n· Ben: R4 → R3',
     jsonb_build_object('period', '2026-12-01 → 2026-12-14', 'version', '7',
                        'tiers', 'R3 12  R4 30  R5 40',
                        'changes', E'· Ann: R3 → R4\n· Ben: R4 → R3'), 30),
    ('departures', 'collector', array['title', 'body', 'name', 'alliance', 'last_seen', 'power'],
     'Member left the alliance',
     E'**Ann** is no longer in the alliance roster.\n' ||
       E'Last seen in Alpha: 2026-12-20 18:04Z\nPower at the time: 41,200,000',
     '{"name": "Ann", "alliance": "Alpha", "last_seen": "2026-12-20 18:04Z", "power": "41,200,000"}'::jsonb, 40),
    ('treasure_spots', 'collector', array['title', 'body', 'server', 'count', 'spots'],
     'Large Treasure Spots · #580 · 2',
     E'_Lanterns still hiding a Large Treasure Spot, and spots already open. ' ||
       E'Light-bearing troops near a lantern reveal it; scouts explore the spot._\n\n' ||
       E'`#580[X:456 Y:261]` · unlit lantern · 41m left\n' ||
       '`#580[X:470 Y:233]` · open · 3 exploring',
     jsonb_build_object('server', '580', 'count', '2',
                        'spots', E'`#580[X:456 Y:261]` · unlit lantern · 41m left\n' ||
                                 '`#580[X:470 Y:233]` · open · 3 exploring'), 50),
    ('member_attacked', 'database',
     array['title', 'body', 'name', 'coords', 'attacks', 'last_attack', 'rallies', 'rally_by',
           'rally_at', 'scouts', 'attackers'],
     'Under attack — Ann',
     E'Ann was attacked 2 times, last <t:1766340000:R>.\nScouted 1 time.\n' ||
       E'By: Raider [ENM] #585 ×2.\nBase: #580 X:456 Y:261',
     jsonb_build_object('name', 'Ann', 'coords', '#580 X:456 Y:261', 'attacks', '2',
                        'last_attack', '<t:1766340000:R>', 'rallies', '0', 'rally_by', '',
                        'rally_at', '', 'scouts', '1', 'attackers', 'Raider [ENM] #585 ×2'), 60),
    ('shield_alert', 'database',
     array['title', 'body', 'name', 'status', 'ends_in', 'ends_at', 'coords', 'seen'],
     'Shield ending — Ann',
     E'Ann''s shield ends <t:1766340000:F> (<t:1766340000:R>).\nBase: #580 X:456 Y:261\n' ||
       'Last seen <t:1766336400:R>. If you have shielded again since then, ignore this.',
     jsonb_build_object('name', 'Ann', 'status', 'ending', 'ends_in', '<t:1766340000:R>',
                        'ends_at', '<t:1766340000:F>', 'coords', '#580 X:456 Y:261',
                        'seen', '<t:1766336400:R>'), 70),
    ('gift_key_expired', 'database', array['title', 'body', 'name', 'expired', 'link'],
     'Gift Center key expired — Ann',
     E'Ann''s Gift Center key stopped working <t:1766336400:R>, so gift codes for this ' ||
       E'character are waiting.\n[Link it again](https://cbfw.us/#/account/gift-key): show ' ||
       'the QR there and scan it in the game (Settings › Scan). Codes that are still live ' ||
       'go out by themselves once it is linked.',
     jsonb_build_object('name', 'Ann', 'expired', '<t:1766336400:R>',
                        'link', 'https://cbfw.us/#/account/gift-key'), 80),
    ('gift_key_expired_officers', 'database', array['title', 'body', 'count', 'names', 'link'],
     'Gift Center keys expired — 2 members to remind',
     E'These keys stopped working and nobody was mentioned for them, so their gift codes ' ||
       E'are waiting:\n• Ann — Discord not linked\n• Ben — no site account\n\n' ||
       'Send each a new invite link (Gift codes › Members), or ask them to scan the QR again ' ||
       'at https://cbfw.us/#/account/gift-key.',
     jsonb_build_object('count', '2', 'names', E'• Ann — Discord not linked\n• Ben — no site account',
                        'link', 'https://cbfw.us/#/account/gift-key'), 90),
    ('player_claim', 'database', array['title', 'body', 'member', 'name', 'filed'],
     'Player link requested',
     E'**annie** is asking to be linked to **Ann**.\n\nFiled: 2026-12-21 09:15Z',
     '{"member": "annie", "name": "Ann", "filed": "2026-12-21 09:15Z"}'::jsonb, 100),
    ('new_signup', 'database', array['title', 'body', 'account', 'signed_up'],
     'Someone is waiting for access',
     E'Somebody signed in and has no access yet (`1a2b3c4d`).\n\nSigned up: 2026-12-21 09:15Z' ||
       E'\n\nThey need a join code before they can see anything.',
     '{"account": "1a2b3c4d", "signed_up": "2026-12-21 09:15Z"}'::jsonb, 110),
    ('data_stalled', 'collector', array['title', 'body', 'collector', 'since'],
     'Collection stopped',
     E'**PC-1** is running, but has not seen a packet in a long time.\n' ||
       E'Last seen: 2026-12-21 08:00Z\n\nThe dashboard will keep showing the last figures it received.',
     '{"collector": "PC-1", "since": "2026-12-21 08:00Z"}'::jsonb, 120),
    ('sync_stalled', 'database', array['title', 'body', 'collector', 'since'],
     'Collection stopped',
     E'**PC-1** has stopped checking in.\n\nLast seen: 2026-12-21 08:00Z\n' ||
       'Nothing is being collected or synced until it comes back.',
     '{"collector": "PC-1", "since": "2026-12-21 08:00Z"}'::jsonb, 130),
    ('disk_high', 'database', array['title', 'body', 'size', 'limit'],
     'Database is nearly full',
     E'The database is **7782 MB** against an 8 GB disk (alert line 7680 MB).\n\n' ||
       'The last retention pass kept up, so what is left is data retention does not cover.',
     '{"size": "7782 MB", "limit": "7680 MB"}'::jsonb, 140),
    ('job_failed', 'database', array['title', 'body', 'job', 'error'],
     'Database job failed',
     E'**retention-tick** failed at 2026-12-25 15:22Z.\n\n' ||
       'canceling statement due to statement timeout',
     '{"job": "retention-tick", "error": "canceling statement due to statement timeout"}'::jsonb, 150),
    ('sync_rejected', 'database', array['title', 'body', 'collector', 'count'],
     'Rows the site refused',
     E'**PC-1** holds 12 rows the database refused after every retry.\n\n' ||
       'They are kept on the collector and are not sent again by themselves.',
     '{"collector": "PC-1", "count": "12"}'::jsonb, 160),
    ('automation_stopped', 'database', array['title', 'body', 'collector', 'windows', 'since', 'reason'],
     'Automation stopped',
     E'Automation on **PC-1** has not reached **collector** since <t:1766340000:R>.\n\n' ||
       E'no single window ''collector'' answering adb was found\n\n' ||
       'Open that BlueStacks window. It goes on by itself once the window answers.',
     jsonb_build_object('collector', 'PC-1', 'windows', 'collector', 'since', '<t:1766340000:R>',
                        'reason', 'no single window ''collector'' answering adb was found'), 170),
    ('collector_disk_low', 'database', array['title', 'body', 'collector', 'free', 'total'],
     'Collector disk nearly full',
     E'**PC-1** has 12.4 GB free of 931.5 GB on the disk it writes to.\n\n' ||
       'When it is full, nothing more is collected there.',
     '{"collector": "PC-1", "free": "12.4 GB", "total": "931.5 GB"}'::jsonb, 180)
$$;

update public.app_settings s
   set value = jsonb_build_object('collector_disk_low', s.value -> 'sync_rejected') || s.value
 where s.key = 'discord_notifications' and s.value ? 'sync_rejected';

-- A player's squad, by its heroes: the rule asks for a newer sighting of the same
-- one. Without it a squad not seen since reads every newer march of its player.
set statement_timeout = '15min';
create index alliance_march_snapshots_squad_idx
  on public.alliance_march_snapshots
     (server_id, game_uid, jsonb_path_query_array(heroes, '$[*].hero_id'), captured_at desc);
reset statement_timeout;

-- 0434's list with the rally marches added.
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
    -- RALLY MARCHES (0443): fourteen days, and what two screens read past them.
    -- The siege simulator reads 90 days for a member's squads, home and pace
    -- (0417): the newest sighting of every squad (four heroes or more) stays,
    -- and a player not seen walking to a rally in the fourteen days - the state
    -- that shows home and pace - keeps everything. The trade war's candidates
    -- (0393) count the dates a member was seen, at any hour and from 13:40 to
    -- 15:00 UTC, over 28 days: the last march of each date stays, in those hours
    -- and outside them. Past day 92, the furthest back any function reads, only
    -- a player's newest row stays.
    jsonb_build_array('alliance_march_snapshots',
     'captured_at < now() - interval ''14 days'' and case'
     || ' when captured_at < now() - interval ''92 days'' then exists ('
     || ' select 1 from public.alliance_march_snapshots n'
     || ' where n.server_id = alliance_march_snapshots.server_id'
     || ' and n.game_uid = alliance_march_snapshots.game_uid'
     || ' and n.captured_at > alliance_march_snapshots.captured_at)'
     || ' else exists ('
     || ' select 1 from public.alliance_march_snapshots n'
     || ' where n.server_id = alliance_march_snapshots.server_id'
     || ' and n.game_uid = alliance_march_snapshots.game_uid'
     || ' and n.captured_at > alliance_march_snapshots.captured_at'
     || ' and n.captured_at >= now() - interval ''14 days'''
     || ' and not n.is_leader and n.march_target = 6 and n.march_status = 1'
     || ' and n.from_pos is not null and n.to_pos is not null'
     || ' and n.arrives_at > n.started_at)'
     || ' and (jsonb_array_length(heroes) < 4 or exists ('
     || ' select 1 from public.alliance_march_snapshots n'
     || ' where n.server_id = alliance_march_snapshots.server_id'
     || ' and n.game_uid = alliance_march_snapshots.game_uid'
     || ' and jsonb_path_query_array(n.heroes, ''$[*].hero_id'')'
     || ' = jsonb_path_query_array(alliance_march_snapshots.heroes, ''$[*].hero_id'')'
     || ' and n.captured_at > alliance_march_snapshots.captured_at))'
     || ' and (captured_at < now() - interval ''28 days'' or exists ('
     || ' select 1 from public.alliance_march_snapshots n'
     || ' where n.server_id = alliance_march_snapshots.server_id'
     || ' and n.game_uid = alliance_march_snapshots.game_uid'
     || ' and n.captured_at > alliance_march_snapshots.captured_at'
     || ' and n.captured_at < alliance_march_snapshots.captured_at + interval ''1 day'''
     || ' and (n.captured_at at time zone ''UTC'')::date'
     || ' = (alliance_march_snapshots.captured_at at time zone ''UTC'')::date'
     || ' and ((n.captured_at at time zone ''UTC'')::time >= ''13:40'''
     || ' and (n.captured_at at time zone ''UTC'')::time < ''15:00'')'
     || ' = ((alliance_march_snapshots.captured_at at time zone ''UTC'')::time >= ''13:40'''
     || ' and (alliance_march_snapshots.captured_at at time zone ''UTC'')::time < ''15:00'')'
     || ' )) end')
  )) with ordinality as r(rule, ord)
$$;
