-- Evidence 04: every RLS policy in the API schemas.
--
-- Flags:
--   open-*              USING/WITH CHECK is literally true for a role anon or
--                       authenticated holds.
--   per-row-call?       the expression calls a zero-argument function that is
--                       not wrapped in a scalar subquery, so the planner may
--                       run it once per row (0179's fix was `(select f())`).
--                       Heuristic: confirm by reading the expression.
--
-- Read-only catalogue query; light.
with pol as (
  select
    n.nspname as schema,
    c.relname as table_name,
    p.polname as policy,
    case p.polcmd when 'r' then 'select' when 'a' then 'insert' when 'w' then 'update'
                  when 'd' then 'delete' when '*' then 'all' end as cmd,
    p.polpermissive as permissive,
    case when p.polroles = '{0}'::oid[] then 'public'
         else (select string_agg(r.rolname, ',' order by r.rolname)
                 from pg_roles r where r.oid = any (p.polroles)) end as roles,
    regexp_replace(coalesce(pg_get_expr(p.polqual, p.polrelid), ''), '\s+', ' ', 'g') as using_expr,
    regexp_replace(coalesce(pg_get_expr(p.polwithcheck, p.polrelid), ''), '\s+', ' ', 'g') as check_expr
  from pg_policy p
  join pg_class c on c.oid = p.polrelid
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname in ('public', 'graphql_public')
)
select
  schema,
  table_name,
  policy,
  cmd,
  permissive,
  roles,
  left(using_expr, 300) as using_expr,
  left(check_expr, 300) as check_expr,
  concat_ws(' ',
    case when using_expr = 'true' and roles ~ '(^|,)(public|anon|authenticated)(,|$)'
         then 'open-' || cmd end,
    case when check_expr = 'true' and roles ~ '(^|,)(public|anon|authenticated)(,|$)'
         then 'open-check-' || cmd end,
    case when (select count(*) from regexp_matches(using_expr || ' ' || check_expr,
                 '[a-z_.]+\(\)', 'g'))
            > (select count(*) from regexp_matches(using_expr || ' ' || check_expr,
                 'SELECT [a-z_.]+\(\) AS', 'g'))
         then 'per-row-call?' end
  ) as flags
from pol
order by (case when using_expr = 'true' or check_expr = 'true' then 0 else 1 end),
         schema, table_name, policy;
