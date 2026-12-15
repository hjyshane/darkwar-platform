-- Evidence 08: indexes over 1 MB that have never been used since statistics
-- were last reset. Unique and primary-key indexes are left out: they enforce
-- constraints whether or not a plan ever reads them.
--
-- Each one costs write amplification on every insert into a snapshot table.
-- An index can be idle because its query moved (a view rewritten) - check the
-- definition before proposing a drop.
--
-- Read-only; statistics views only.
select
  s.schemaname as schema,
  s.relname as table_name,
  s.indexrelname as index_name,
  pg_size_pretty(pg_relation_size(s.indexrelid)) as index_size,
  pg_relation_size(s.indexrelid) as index_bytes,
  s.idx_scan,
  left(pg_get_indexdef(s.indexrelid), 200) as definition,
  (select d.stats_reset from pg_stat_database d where d.datname = current_database()) as stats_since
from pg_stat_user_indexes s
join pg_index i on i.indexrelid = s.indexrelid
where s.idx_scan = 0
  and not i.indisprimary
  and not i.indisunique
  and pg_relation_size(s.indexrelid) > 1024 * 1024
order by pg_relation_size(s.indexrelid) desc
limit 40;
