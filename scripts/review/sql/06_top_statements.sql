-- Evidence 06: the statements that cost the micro instance the most, by
-- total time and by mean time (calls >= 20), since pg_stat_statements was
-- last reset (stats_since column).
--
-- Only plain DML/SELECT text is returned, cut to 220 characters. Utility
-- statements are excluded because pg_stat_statements keeps their literal
-- text, and a one-off `select set_...('<token>')` typed into the SQL editor
-- is normalised but an ALTER ROLE ... PASSWORD would not be.
--
-- `role` is the role PostgREST switched to (anon / authenticated /
-- service_role) or the job's owner, so member traffic and collector traffic
-- separate here.
--
-- Read-only; reads one shared-memory view.
with s as (
  select
    r.rolname as role,
    s.calls,
    s.total_exec_time,
    s.mean_exec_time,
    s.max_exec_time,
    s.rows,
    s.shared_blks_hit,
    s.shared_blks_read,
    left(regexp_replace(s.query, '\s+', ' ', 'g'), 220) as query
  from extensions.pg_stat_statements s
  join pg_roles r on r.oid = s.userid
  where s.query ~* '^\s*(select|with|insert|update|delete)\M'
    and s.query !~* 'pg_stat_statements'
),
ranked as (
  select 'total_time' as ranked_by,
         row_number() over (order by total_exec_time desc) as rank, s.*
    from s
  union all
  select 'mean_time',
         row_number() over (order by mean_exec_time desc), s.*
    from s
   where calls >= 20
)
select
  ranked_by,
  rank,
  role,
  calls,
  round((total_exec_time / 1000)::numeric, 1) as total_s,
  round(mean_exec_time::numeric, 1) as mean_ms,
  round(max_exec_time::numeric, 1) as max_ms,
  rows,
  round(100.0 * shared_blks_hit / nullif(shared_blks_hit + shared_blks_read, 0), 1) as cache_hit_pct,
  query,
  (select i.stats_reset from extensions.pg_stat_statements_info i) as stats_since
from ranked
where rank <= 25
order by ranked_by desc, rank;
