-- 0460: what a page open to community reads, community may read.
--
-- The list under MAY_READ is shared with communityReads.test.ts: that test finds
-- the names in the code of the pages open to community, this one asks the real
-- grants and policies about them. A new name goes in by alphabet, one a line.
begin;
create extension if not exists pgtap with schema extensions;

select plan(27);

create temp table may_read (name) on commit drop as
select unnest(array[
    'account_state_latest',
    'activity_events',
    'alliance_growth',
    'alliance_info_latest',
    'alliance_latest',
    'alliance_member_snapshots',
    'alliance_moves',
    'alliance_names',
    'alliance_power_history',
    'alliance_season_score_snapshots',
    'alliances',
    'app_settings',
    'app_users',
    'arena_entries',
    'arena_entry_heroes',
    'arena_snapshots',
    'ask_kill_day_scan',
    'capabilities',
    'claim_player',
    'comment_notifications',
    'delete_hive_formation',
    'delete_push_subscription',
    'dispatch_missions_live',
    'event_guide_sections',
    'event_guides',
    'event_names',
    'event_schedule_current',
    'event_verdicts',
    'favourites',
    'find_bases',
    'find_players_and_alliances',
    'game_base_skins',
    'game_event_calendar',
    'game_event_score_items',
    'game_event_scores',
    'game_event_themes',
    'game_hero_gear',
    'game_icon_refs',
    'game_icons',
    'game_item_names',
    'game_item_values',
    'game_items',
    'game_pack_names',
    'game_pack_variants',
    'game_research_tabs',
    'game_resources',
    'game_train_stations',
    'game_upgrade_materials',
    'game_upgrade_steps',
    'game_upgrade_subjects',
    'gift_invite_info',
    'gift_invite_scan_status',
    'heroes',
    'join_roster',
    'joinable_alliances',
    'kill_day_alarms',
    'kill_day_radar',
    'kill_day_server',
    'kill_day_status',
    'leave_active_alliance',
    'make_hive_formation_live',
    'map_atlas',
    'member_participation',
    'migration_alliance_stats',
    'migration_alliances',
    'migration_board_info',
    'migration_candidate_lookup',
    'migration_candidate_seen',
    'migration_config_snapshots',
    'migration_events',
    'migration_flows',
    'migration_list_freshness',
    'migration_movers',
    'migration_server_quotas',
    'migration_server_stats',
    'migration_server_top',
    'migration_servers',
    'migration_tier_board',
    'migration_top_board',
    'move_hive_formation',
    'my_game_sign_ins',
    'my_gift_keys',
    'my_messages',
    'my_push_status',
    'my_shield_alerts',
    'my_site_daily',
    'my_unread_messages',
    'personal_plans',
    'pets',
    'planner_building_ids',
    'planner_plans',
    'player_component_power_history',
    'player_component_power_snapshots',
    'player_growth_recent',
    'player_names',
    'player_power_growth',
    'player_power_history',
    'player_ranking_page',
    'player_ranking_servers',
    'player_season_force_snapshots',
    'player_server_moves',
    'player_server_rank',
    'players',
    'read_messages',
    'reanchor_hive_formation',
    'reattach_alarm_entries',
    'recent_map_scans',
    'recent_rank_periods',
    'recommend_step_pairs',
    'redeem_join_code',
    'remove_my_gift_key',
    'reply_message',
    'request_kill_day_scan',
    'research_prerequisite_steps',
    'restore_hive_formation',
    'role_permissions',
    'save_hive_formation',
    'save_my_gift_key',
    'save_push_subscription',
    'season_buildings',
    'season_sites_live',
    'season_unnamed_buildings',
    'seasons',
    'send_push_test',
    'send_shield_alert_test',
    'server_guides',
    'server_migration_flow',
    'server_migration_summary',
    'servers',
    'set_game_sign_in',
    'set_kill_day_alarm',
    'set_kill_day_watch',
    'set_my_site_daily',
    'set_my_site_daily_claim',
    'set_push_topic',
    'set_shield_alert',
    'shop_listing_value',
    'shop_pack_catalog_latest',
    'shop_pack_value',
    'siege_member_scores',
    'submit_gift_invite_scan',
    'swept_servers',
    'tab_visibility',
    'ui_overrides',
    'unlink_player',
    'user_players',
    'world_cities_in_box',
    'world_city_snapshots',
    'world_trucks_latest'
  ]);

-- Why community cannot read a table or view, or call a function; null when it can.
-- Read from the catalog: a refused read is no rows and no error, so asking an
-- empty test database would pass for everything. A policy or gate that lists
-- roles has to list community; an invoker view is as open as what it reads.
create function pg_temp.refused(p_name text, p_path text[] default '{}') returns text
language plpgsql as $$
declare
  c pg_class;
  v_def text;
  v_gate constant text := 'current_app_role|has_permission';
  v_dep text;
  v_why text;
begin
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace
                                       and p.proname = p_name) then
    return (select string_agg(p_name || case
                     when not has_function_privilege('authenticated', p.oid, 'execute')
                       then ': not granted' else ': its body leaves community out' end, '; ')
              from pg_proc p
             where p.pronamespace = 'public'::regnamespace and p.proname = p_name
               and (not has_function_privilege('authenticated', p.oid, 'execute')
                    or (p.prosrc ~ v_gate and p.prosrc !~ 'community')));
  end if;
  select * into c from pg_class x
   where x.relnamespace = 'public'::regnamespace and x.relname = p_name;
  if c.oid is null then
    return p_name || ': no such thing';
  end if;
  if p_path = '{}' and not has_any_column_privilege('authenticated', c.oid, 'select') then
    return p_name || ': not granted';
  end if;
  if c.relkind in ('v', 'm') then
    v_def := pg_get_viewdef(c.oid);
    if v_def ~ v_gate and v_def !~ 'community' then
      return p_name || ': the view leaves community out';
    end if;
    if c.reloptions::text ~* 'security_invoker=(true|on)' then
      for v_dep in
        select distinct d2.relname::text
          from pg_rewrite r
          join pg_depend d on d.objid = r.oid and d.classid = 'pg_rewrite'::regclass
                          and d.refclassid = 'pg_class'::regclass and d.refobjid <> c.oid
          join pg_class d2 on d2.oid = d.refobjid and d2.relnamespace = c.relnamespace
         where r.ev_class = c.oid
      loop
        if v_dep <> all (p_path) then
          v_why := pg_temp.refused(v_dep, p_path || p_name);
          if v_why is not null then
            return p_name || ' > ' || v_why;
          end if;
        end if;
      end loop;
    end if;
  elsif c.relrowsecurity and not exists (
      select 1 from pg_policies p
       where p.schemaname = 'public' and p.tablename = p_name and p.cmd in ('SELECT', 'ALL')
         and (p.qual = 'true' or p.qual ~ 'community' or p.qual ~ 'auth\.uid')) then
    return p_name || ': no policy for community';
  end if;
  return null;
end;
$$;

select is((select string_agg(pg_temp.refused(name), E'\n' order by name) from may_read), null,
  'community may read everything its pages read');
select isnt(pg_temp.refused('member_roster'), null, 'the check knows a members-only view');
select isnt(pg_temp.refused('alliance_event_times'), null, 'and a members-only table');
select isnt(pg_temp.refused('bgb_starters'), null, 'and a members-only function');

-- ------------------------------------------------------------------- fixtures
update public.alliances set is_own = false where is_own;
insert into public.alliances (alliance_id, server_id, external_id, current_name, is_own, member_count)
values ('00000000-0000-4000-8000-000000460a01', 580, 'ext-460', 'Ours460', true, 1);
delete from public.app_settings where key = 'own_alliance';
insert into public.app_settings (key, value)
values ('own_alliance', '{"alliance_id": "00000000-0000-4000-8000-000000460a01"}');
select public.resolve_own_alliance();

insert into public.players (player_id, server_id, game_uid, current_name) values
  ('00000000-0000-4000-8000-000000460b01', 580, 9460000000000001, 'Member460'),
  ('00000000-0000-4000-8000-000000460b02', 580, 9460000000000002, 'Outside460');
insert into public.alliance_member_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, alliance_id, server_id, player_id,
   game_uid, name, member_rank, hq_level, power, presence_redacted, online_state)
values ('00000000-0000-4000-8000-000000460c01', 'al.rank', 'test', 'test:460:roster',
   now() - interval '1 day', '00000000-0000-4000-8000-000000000c01', 580,
   '00000000-0000-4000-8000-000000460a01', 580, '00000000-0000-4000-8000-000000460b01',
   9460000000000001, 'Member460', 3, 30, 1, false, 'online');

insert into auth.users (id, instance_id, aud, role, email)
select ('00000000-0000-4000-8000-000000460d0' || i)::uuid,
       '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       'u460-' || i || '@test.invalid'
  from generate_series(1, 3) i;
insert into public.app_users (user_id, role, display_name) values
  ('00000000-0000-4000-8000-000000460d01', 'member', 'member 460'),
  ('00000000-0000-4000-8000-000000460d02', 'community', 'community 460'),
  ('00000000-0000-4000-8000-000000460d03', 'viewer', 'viewer 460');
insert into public.user_players (player_id, user_id) values
  ('00000000-0000-4000-8000-000000460b01', '00000000-0000-4000-8000-000000460d01'),
  ('00000000-0000-4000-8000-000000460b02', '00000000-0000-4000-8000-000000460d02')
on conflict (player_id) do nothing;

insert into public.seasons (season_id, name, starts_at, ends_at)
values (460, 'Season 460', '2040-02-01 02:00+00', null);
insert into public.game_pack_variants (family_key, variant_key)
values ('Pack 460|0.99', 'a1b2c3d4e5f60718');
insert into public.season_site_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, server_id, point_id, x, y, site_uuid, cat_id,
   status, expires_at)
values (gen_random_uuid(), 'world.get.new', 't', 'test:460:site', now(),
   '00000000-0000-4000-8000-000000000c01', 580, 580, 276455, 454, 276, 'site460', 1540,
   3, now() + interval '2 hours');
insert into public.alliance_season_score_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, server_id, alliance_external_id, alliance_name,
   alliance_abbr, score, power, rank, previous_rank)
values (gen_random_uuid(), 'get.alliance.season.score.rank', 'test', 'test:460:score', now(),
   '00000000-0000-4000-8000-000000000c01', 580, 580, '46000000000000000000000000000000',
   'Test Alliance', 'TST', 1200, 900000000, 1, 3);
insert into public.player_season_force_snapshots
  (observation_id, source_command, parser_version, idempotency_key, captured_at,
   collector_id, collected_from_server_id, server_id, game_uid, name, alliance_abbr, force, rank)
values (gen_random_uuid(), 'desert.force.server.rank', 'test', 'test:460:force', now(),
   '00000000-0000-4000-8000-000000000c01', 580, 580, 9460000000000002, 'Outside460', 'TST', 4200, 7);
insert into public.app_settings (key, value) values
  ('site.test460', '1'), ('rank_test460', '2');
insert into public.alliance_settings (alliance_id, key, value)
values ('00000000-0000-4000-8000-000000460a01', 'table_layout', '{"t460": 1}');

create function pg_temp.act_as(who int) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '00000000-0000-4000-8000-000000460d0' || who)::text, true);
$$;
-- What the caller sees of the rows above, one word each.
create function pg_temp.seen() returns text language sql as $$
  select concat_ws(',',
    (select 'season' from public.seasons where season_id = 460),
    (select 'pack' from public.game_pack_variants where family_key = 'Pack 460|0.99'),
    (select 'site' from public.season_sites_live where site_uuid = 'site460'),
    (select 'score' from public.alliance_season_score_snapshots
      where idempotency_key = 'test:460:score'),
    (select 'force' from public.player_season_force_snapshots
      where idempotency_key = 'test:460:force'),
    (select 'site-setting' from public.app_settings where key = 'site.test460'),
    (select 'our-setting' from public.app_settings where key = 'rank_test460'),
    (select 'alliance-setting' from public.alliance_settings where value ? 't460'));
$$;

-- ------------------------------------------------------------------ the tables
set local role authenticated;
select pg_temp.act_as(1);
select is(pg_temp.seen(),
  'season,pack,site,score,force,site-setting,our-setting,alliance-setting', 'a member reads all of it');
select pg_temp.act_as(2);
select is(pg_temp.seen(), 'season,pack,site,score,force,site-setting',
  'community the game''s and the site''s, not the alliance''s settings');
select pg_temp.act_as(3);
select is(pg_temp.seen(), '', 'and a viewer none');
select pg_temp.act_as(2);
select throws_ok($$ insert into public.seasons (season_id, name, starts_at) values (461, 'x', now()) $$,
  '42501', null, 'community writes no season');
select is((select count(*)::int from public.alliance_roster_latest), 0, 'and still sees no roster of ours');
select is((select count(*)::int from public.member_season_buildings_by_member), 0,
  'nor our members'' season buildings');
reset role;
set local role anon;
select throws_ok('select 1 from public.seasons', '42501', null, 'signed out reads nothing');
reset role;

-- ------------------------------------------------------------ alliance_setting
set local role authenticated;
select pg_temp.act_as(1);
select is(public.alliance_setting('table_layout'), '{"t460": 1}', 'a member reads their alliance''s setting');
select is(public.alliance_setting('rank_test460'), '2', 'and the default');
select pg_temp.act_as(2);
select is(public.alliance_setting('table_layout', '00000000-0000-4000-8000-000000460a01'), null,
  'community reads none, asked for by name');
select is(public.alliance_setting('rank_test460'), null, 'nor the default');
select pg_temp.act_as(3);
select is(public.alliance_setting('rank_test460'), null, 'nor does a viewer');
reset role;
select set_config('request.jwt.claims', '{}', true);
select is(public.alliance_setting('table_layout', '00000000-0000-4000-8000-000000460a01'), '{"t460": 1}',
  'the database''s own jobs read as before');

-- ----------------------------------------------------------------- gift codes
insert into public.gift_auto_claim (alliance_id, enabled)
values ('00000000-0000-4000-8000-000000460a01', true)
on conflict (alliance_id) do update set enabled = true;
insert into public.gift_codes (code, status) values ('K460LIVE', 'working');
create or replace function internal.gift_http_get(p_uid bigint, p_code text, p_key uuid)
returns bigint language sql as $$ select 1::bigint $$;

set local role authenticated;
select pg_temp.act_as(2);
select throws_ok(
  $$ select public.save_my_gift_key(9460000000000001, '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a5b') $$,
  '42501', null, 'community cannot save a key for somebody else''s character');
select lives_ok(
  $$ select public.save_my_gift_key(9460000000000002, '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a5b') $$,
  'and saves one for its own');
select is((select has_key from public.my_gift_keys() where game_uid = 9460000000000002), true,
  'which My account shows');
select throws_ok('select player_uuid from public.gift_player_keys', '42501', null,
  'the key itself stays unreadable');
select is(public.current_app_role()::text, 'community', 'the role is what it was');
select is((select count(*)::int from public.alliance_roster_latest), 0, 'and it still sees no roster');
reset role;
select is(
  (select count(*)::int from public.gift_code_claims c join public.gift_codes g using (code_id)
    where g.code = 'K460LIVE' and c.game_uid = 9460000000000002 and c.status = 'queued'),
  1, 'the working code is queued for it by itself');
select is((select count(*)::int from public.alliance_memberships
            where user_id = '00000000-0000-4000-8000-000000460d02'), 0, 'with no place in the alliance');

-- The member's claim is the younger of the two.
set local role authenticated;
select pg_temp.act_as(1);
select public.save_my_gift_key(9460000000000001, '11111111-2222-4333-8444-555555555555');
reset role;
update public.gift_code_claims set created_at = now() - interval '1 hour'
 where game_uid = 9460000000000002;
update public.gift_code_claims set status = 'cancelled'
 where status = 'queued' and game_uid not in (9460000000000001, 9460000000000002);
update internal.gift_runner
   set enabled = true, halted_reason = null, paused_until = null, last_sent_at = null
 where singleton;
create function pg_temp.sent() returns bigint language plpgsql as $$
begin
  update public.gift_code_claims set status = 'done' where status = 'running';
  delete from internal.gift_inflight where true;
  update internal.gift_runner set last_sent_at = null where singleton;
  perform internal.gift_send_next();
  return (select game_uid from public.gift_code_claims where status = 'running');
end;
$$;
select is(pg_temp.sent(), 9460000000000001, 'our member''s code is sent first');
select is(pg_temp.sent(), 9460000000000002, 'then the community one');

select * from finish();
rollback;
