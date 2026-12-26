-- 0450: backup_tables, backup_table - which tables a backup outside Supabase has to hold
--
-- WHY. Supabase's own daily backups live in the same project and go with it. The
-- captured history can be read again from the collector's journal; what people
-- typed in - roles, ranks, guides, formations, settings - cannot. `dw-collector
-- backup-tables` copies those tables to another drive every week and asks this
-- function which they are.
--
-- EVERY PUBLIC TABLE IS IN UNLESS IT IS NAMED HERE, so a table added later is
-- backed up without anybody remembering to. Left out:
--   * snapshot tables (they carry idempotency_key): the journal has them. Two of
--     them also hold rows officers enter by hand, and those rows are copied:
--     enter_weekly_scores and set_roster_membership write 'manual.*' commands;
--   * what a job or an import rebuilds, and usage logs;
--   * tables that hold secrets: sign-in keys, join codes, webhook addresses. A
--     copy on a drive would be one more place to steal them from, and all three
--     can be issued again.
--
-- `internal` is the other way round, because most of it is queues and secrets:
-- only the tables named here are in. A person made each of their rows. Members'
-- messages (internal.messages) are left out on purpose: they are private, and a
-- copy on a drive could be read by whoever has the drive.
--
-- backup_table() hands one of them over whole. Read a page at a time, a row
-- deleted meanwhile pushes another one past the page edge and out of the copy,
-- and nothing shows it. The largest, players, is about 30 MB.

create function public.backup_tables()
returns setof text
language sql
stable
set search_path to ''
as $$
  select c.relname
    from (values ('alliance_contribution_snapshots'), ('alliance_member_snapshots')) c (relname)
  union all
  select 'internal.' || c.relname
    from (values ('discord_character_links'), ('discord_links'), ('game_login_opt_outs'),
                 ('game_logins'), ('merged_accounts'), ('push_mutes'),
                 ('site_daily_players')) c (relname)
  union all
  select c.relname::text
    from pg_catalog.pg_class c
   where c.relnamespace = 'public'::pg_catalog.regnamespace
     and c.relkind in ('r', 'p')
     and not c.relispartition
     and not exists (select 1 from pg_catalog.pg_attribute a
                      where a.attrelid = c.oid and a.attname = 'idempotency_key'
                        and not a.attisdropped)
     and c.relname <> all (array[
       -- secrets
       'gift_player_keys', 'join_codes', 'notification_channels',
       -- rebuilt by a job, or imported again from the game client
       'alliance_board_readings', 'alliance_growth_current', 'alliance_latest_current',
       'command_request_shapes', 'game_datatable_names', 'game_datatable_rows',
       'game_datatable_strings', 'game_datatables', 'game_icon_refs', 'game_icons',
       'member_roster_current', 'player_season_buildings_current', 'schema_observations',
       'world_city_newest',
       -- queues and usage logs
       'activity_events', 'collector_heartbeats', 'data_change_notifications',
       'post_reads', 'post_views'])
   order by 1;
$$;

create function public.backup_table(p_table text)
returns json
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_from text;
  v_rows json;
begin
  if p_table is null or p_table not in (select public.backup_tables()) then
    raise exception 'not a table the backup holds: %', p_table using errcode = '22023';
  end if;
  if p_table like 'internal.%' then
    v_from := format('internal.%I t', split_part(p_table, '.', 2));
  elsif p_table in ('alliance_contribution_snapshots', 'alliance_member_snapshots') then
    v_from := format('public.%I t where t.source_command like ''manual.%%''', p_table);
  else
    v_from := format('public.%I t', p_table);
  end if;
  execute 'select coalesce(json_agg(t), ''[]''::json) from ' || v_from into v_rows;
  return v_rows;
end;
$$;

-- backup_table is security definer because no API role may enter `internal`. It
-- reads nothing that backup_tables() does not name, and only the collector's key
-- may call it.
revoke all on function public.backup_tables() from public, anon, authenticated;
revoke all on function public.backup_table(text) from public, anon, authenticated;
grant execute on function public.backup_tables() to service_role;
grant execute on function public.backup_table(text) to service_role;

comment on function public.backup_tables() is
  'Tables the weekly backup copies. A new public table is included unless it is named in the function.';
comment on function public.backup_table(text) is
  'One of backup_tables(), read at one instant: every row, or for a snapshot table the rows entered by hand.';
