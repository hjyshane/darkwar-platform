-- Evidence 07: the biggest tables and the most sequentially scanned ones,
-- with dead-tuple share and vacuum/analyze recency.
--
-- seq_tup_read is the column to read for the performance seat: a large
-- table that is scanned whole, often, is the usual cause of "every page is
-- slow" on this instance.
--
-- Read-only; statistics views only.
with t as (
  select
    s.relid,
    s.schemaname as schema,
    s.relname as table_name,
    pg_total_relation_size(s.relid) as total_bytes,
    pg_indexes_size(s.relid) as index_bytes,
    s.n_live_tup,
    s.n_dead_tup,
    s.seq_scan,
    s.seq_tup_read,
    s.idx_scan,
    s.n_tup_ins,
    s.n_tup_upd,
    s.n_tup_del,
    s.n_mod_since_analyze,
    greatest(s.last_vacuum, s.last_autovacuum) as last_vacuum,
    greatest(s.last_analyze, s.last_autoanalyze) as last_analyze
  from pg_stat_user_tables s
),
ranked as (
  select t.*,
         row_number() over (order by total_bytes desc) as size_rank,
         row_number() over (order by seq_tup_read desc) as seq_rank
    from t
)
select
  schema,
  table_name,
  size_rank,
  seq_rank,
  pg_size_pretty(total_bytes) as total_size,
  pg_size_pretty(index_bytes) as index_size,
  n_live_tup,
  n_dead_tup,
  round(100.0 * n_dead_tup / nullif(n_live_tup + n_dead_tup, 0), 1) as dead_pct,
  seq_scan,
  seq_tup_read,
  idx_scan,
  n_tup_ins,
  n_tup_upd,
  n_tup_del,
  n_mod_since_analyze,
  last_vacuum,
  last_analyze,
  pg_size_pretty(pg_database_size(current_database())) as database_size,
  (select d.stats_reset from pg_stat_database d where d.datname = current_database()) as stats_since
from ranked
where size_rank <= 40 or seq_rank <= 15
order by size_rank;
