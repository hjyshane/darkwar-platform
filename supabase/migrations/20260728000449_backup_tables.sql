-- 0449: backup_tables, backup_table - which tables a backup outside Supabase has to hold
--
-- WHY. Supabase's own daily backups live in the same project and go with it. The
-- captured history can be read again from the collector's journal; what people
-- typed in - roles, ranks, guides, formations, settings - cannot. `dw-collector
-- backup-tables` copies those tables to another drive every week and asks this
-- function which they are.
--
-- EVERY TABLE IS IN UNLESS IT IS NAMED HERE, so a table added later is backed up
-- without anybody remembering to. Left out:
--   * snapshot tables (they carry idempotency_key): the journal has them;
--   * what a job or an import rebuilds, and usage logs;
--   * tables that hold secrets: sign-in keys, join codes, webhook addresses. A
--     copy on a drive would be one more place to steal them from, and all three
--     can be issued again.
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
set search_path to ''
as $$
declare
  v_rows json;
begin
  if p_table is null or p_table not in (select public.backup_tables()) then
    raise exception 'not a table the backup holds: %', p_table using errcode = '22023';
  end if;
  execute format('select coalesce(json_agg(t), ''[]''::json) from public.%I t', p_table)
    into v_rows;
  return v_rows;
end;
$$;

-- Security invoker, so this opens nothing the caller could not already read; the
-- grants say the same thing out loud.
revoke all on function public.backup_tables() from public, anon, authenticated;
revoke all on function public.backup_table(text) from public, anon, authenticated;
grant execute on function public.backup_tables() to service_role;
grant execute on function public.backup_table(text) to service_role;

comment on function public.backup_tables() is
  'Tables the weekly backup copies. A new table is included unless it is named in the function.';
comment on function public.backup_table(text) is
  'Every row of one of backup_tables(), read at one instant.';
