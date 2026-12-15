-- Evidence 12: when each snapshot table was last written, for the
-- data-truth seat. A table nothing has written for weeks is either a season
-- that ended or a parser that silently stopped - and the screen it feeds
-- looks complete either way.
--
-- No read here scans a big table whole - that is what this file must not do
-- on the micro instance. read_by says how newest_captured_at was found:
--   captured_at   an index leads with captured_at: exact max(), one probe.
--   small_table   heap of 2,048 pages (16 MB) or less: exact max() over it.
--   last_pages    otherwise: max() over the last 32 heap pages only, by a
--                 TID range scan (PG14+). Snapshot tables are append-only,
--                 so the newest rows sit at the end of the heap; a table
--                 that vacuum let refill earlier pages can read OLDER than
--                 it is, never newer. Treat a stale value here as "check",
--                 a fresh one as fresh.
-- Few tables index captured_at at all (only server_id-led pairs), which is
-- why the third way exists.
--
-- Read-only. Dynamic reads go through query_to_xml, which only SELECTs.
with t as (
  select
    c.oid,
    n.nspname as schema,
    c.relname as table_name,
    c.reltuples::bigint as est_rows,
    exists (
      select 1
        from pg_index i
        join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
       where i.indrelid = c.oid and a.attname = 'captured_at') as captured_at_indexed,
    pg_relation_size(c.oid) / current_setting('block_size')::bigint as heap_pages
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  join pg_attribute ca on ca.attrelid = c.oid and ca.attname = 'captured_at' and not ca.attisdropped
  where n.nspname = 'public' and c.relkind = 'r'  -- not 'p': a parent has no heap, so 0 pages would mean a full scan of every partition
),
f as (
  select
    t.*,
    case when t.captured_at_indexed then 'captured_at'
         when t.heap_pages <= 2048 then 'small_table'
         when current_setting('server_version_num')::int >= 140000 then 'last_pages'
    end as read_by,
    (xpath('/row/m/text()',
           query_to_xml(
             case when t.captured_at_indexed or t.heap_pages <= 2048
                    then format('select max(captured_at) as m from %I.%I', t.schema, t.table_name)
                  when current_setting('server_version_num')::int >= 140000
                    then format('select max(captured_at) as m from %I.%I where ctid >= %L::tid',
                                t.schema, t.table_name,
                                format('(%s,0)', greatest(t.heap_pages - 32, 0)))
                  else 'select null::timestamptz as m' end,
             false, true, '')))[1]::text::timestamptz as newest_captured_at
  from t
)
select
  f.schema,
  f.table_name,
  f.est_rows,
  f.read_by,
  f.newest_captured_at,
  now() - f.newest_captured_at as age,
  s.n_tup_ins as inserts_since_stats_reset,
  greatest(s.last_analyze, s.last_autoanalyze) as last_analyze,
  (select d.stats_reset from pg_stat_database d where d.datname = current_database()) as stats_since
from f
left join pg_stat_user_tables s on s.relid = f.oid
order by f.newest_captured_at asc nulls last, f.table_name;
