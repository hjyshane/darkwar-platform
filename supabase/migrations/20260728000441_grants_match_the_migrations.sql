-- 0441: grants match the migrations - authenticated holds what a migration gave it.
--
-- The hosted project's default privileges hand every new table, view, sequence
-- and function in public to `authenticated` (and sequences and functions to
-- `anon`) in full, whatever the migration that made it granted. The stack CI
-- builds has no such default, so the suite tests one set of grants and
-- production runs another. 0168 closed this for anon's tables and 0207 for one
-- table; this does the rest.
--
-- Row-level security already refuses the writes named here. This is the second
-- lock, and it makes the suite's answer about a grant true in production too.
--
-- The lists come from comparing pg_class.relacl on production with a database
-- built from these migrations (both at 0440). On a database built from the
-- migrations alone the revokes change nothing.
--
-- One screen was relying on the default: Settings > join codes reads, inserts
-- and revokes codes as the signed-in admin, and 0021 granted nothing because no
-- such screen existed yet. It gets the grant it needs, by column.
--
-- Deliberately not touched:
--   * service_role. Collector processes write through it, and it bypasses RLS
--     by design; narrowing it is a separate piece of work.
--   * supabase_admin's own default privileges. postgres may not alter them
--     (0168 tried), and migrations do not create objects as that role.

-- 1. Privileges no client role has a use for. PostgREST cannot issue any of
-- them, and TRUNCATE is not subject to row-level security.
revoke truncate, references, trigger, maintain
  on all tables in schema public from authenticated;
revoke all on all sequences in schema public from anon, authenticated;

-- 2. Reads and writes no migration granted.

-- 51 tables
revoke insert, update, delete on
  public.activity_facts, public.alliance_board_readings, public.alliance_contribution_snapshots,
  public.alliance_member_snapshots, public.alliance_memberships, public.alliance_names,
  public.alliance_season_score_snapshots, public.alliance_settings, public.alliance_snapshots,
  public.alliances, public.arena_entries, public.arena_entry_heroes, public.arena_matches,
  public.arena_snapshots, public.attendance_event_kinds, public.audit_logs,
  public.battle_report_ingests, public.bgb_plan_assignments,
  public.black_money_battle_snapshots, public.black_money_score_snapshots,
  public.black_money_signup_snapshots, public.capabilities, public.collector_heartbeats,
  public.collectors, public.command_payload_samples, public.command_request_shapes,
  public.component_metrics, public.data_change_notifications, public.event_attendance,
  public.metric_registry, public.player_component_power_snapshots, public.player_contributions,
  public.player_detail_snapshots, public.player_month_cards, public.player_names,
  public.player_presence, public.player_season_buildings_current,
  public.player_season_force_snapshots, public.player_snapshots, public.player_vip,
  public.players, public.post_views, public.rank_period_snapshots, public.schema_observations,
  public.season_building_snapshots, public.servers, public.user_players, public.workflow_runs,
  public.world_city_newest, public.world_city_snapshots, public.world_viewport_snapshots
from authenticated;

-- 3 tables
revoke update, delete on
  public.activity_events, public.bgb_plans, public.notification_outbox
from authenticated;

-- 3 tables
revoke delete on
  public.player_claims, public.post_comments, public.refresh_jobs
from authenticated;

-- 2 tables
revoke update on
  public.favourites, public.post_reads
from authenticated;

-- 2 tables
revoke select, insert, update, delete on
  public.join_code_attempts, public.join_codes
from authenticated;

-- 1 table
revoke insert on
  public.app_users
from authenticated;

-- 1 table
revoke insert, delete on
  public.comment_notifications
from authenticated;

-- 34 views
revoke insert, update, delete on
  public.activity_daily, public.alliance_daily_contribution, public.alliance_growth,
  public.alliance_info_latest, public.alliance_latest, public.alliance_power_history,
  public.alliance_roster_history, public.alliance_roster_latest,
  public.black_money_battle_members, public.black_money_battle_opponents,
  public.black_money_battles, public.black_money_member_misses, public.event_scoreboard,
  public.hive_formation_board, public.hive_formation_template_list, public.latest_world_cities,
  public.member_roster, public.member_season_buildings,
  public.member_season_buildings_by_member, public.own_player_ids, public.player_current_rank,
  public.player_growth_recent, public.player_power_growth, public.player_power_history,
  public.player_subscriptions, public.post_comment_counts, public.post_view_stats,
  public.rank_period_latest, public.rank_period_movement, public.shop_listing_value,
  public.shop_pack_value, public.swept_servers, public.sync_status, public.world_sweep_coverage
from authenticated;

-- 3. The join codes screen. Policies are unchanged: admin_all (0021) and
-- alliance_scope (0194) still decide who and which alliance. used_count is
-- left out on purpose, since only redeem_join_code() counts a use, and there
-- is no DELETE because a code is revoked, never removed.
grant select on public.join_codes to authenticated;
grant insert (code, grants_role, max_uses, expires_at, note)
  on public.join_codes to authenticated;
grant update (revoked_at) on public.join_codes to authenticated;

comment on table public.join_codes is
  'Out-of-band invitations. Only an admin can read or issue them (RLS); '
  'redemption goes through public.redeem_join_code(), which is security definer.';

-- 4. Functions whose migration meant them for signed-in users, or for nobody.
revoke execute on function
  public.approve_player_claim(uuid),
  public.build_rank_period(timestamptz),
  public.leave_alliance(),
  public.linked_player_id(),
  public.redeem_join_code(text),
  public.reject_player_claim(uuid),
  public.remove_member(uuid)
from anon;

-- Trigger functions and a check-constraint helper: nothing calls them by name.
revoke execute on function
  public.alliance_board_readings_refresh_on_write(),
  public.costs_are_valid(jsonb),
  public.event_guide_stamp(),
  public.member_roster_refresh_players_on_write()
from anon, authenticated;

-- 5. And everything created from here on, so the next relation starts from what
-- its own migration grants. A function still starts with PUBLIC's EXECUTE,
-- which is PostgreSQL's default, so `revoke ... from public` stays necessary
-- and is now enough.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from anon, authenticated;
