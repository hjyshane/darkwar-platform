-- Evidence 05: a fingerprint of every object the migrations own, for a
-- prod-vs-migrations drift diff.
--
-- Run the same file against a database built from the migrations (the
-- review runbook does this locally) and diff the two outputs on
-- (kind, schema, name). A row that differs is drift: changed in prod by hand
-- or by the Security Advisor, or a migration that never landed.
--
--   body_md5  function: md5(prosrc), stable across Postgres versions.
--             view: md5(pg_get_viewdef) - compare only when the first row's
--             server_version matches, since deparse output varies by major.
--             table: md5 of the ordered column list.
--             policy: md5 of USING || WITH CHECK.
--   extra     definer flag, view options, RLS flag, policy command and roles.
--   acl       raw ACL. Expect hosted default grants here; that is a finding.
--
-- Read-only catalogue query; light.
select 'server' as kind, '' as schema, 'server_version' as name,
       current_setting('server_version') as body_md5, '' as extra, '' as acl
union all
select 'function', n.nspname,
       p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
       md5(p.prosrc),
       concat_ws(',', case when p.prosecdef then 'definer' end, array_to_string(p.proconfig, ';')),
       coalesce(p.proacl::text, '')
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname in ('public', 'internal')
   and not exists (select 1 from pg_depend d
                    where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
union all
select case c.relkind when 'v' then 'view' else 'matview' end, n.nspname, c.relname,
       md5(pg_get_viewdef(c.oid)),
       coalesce(array_to_string(c.reloptions, ','), ''),
       coalesce(c.relacl::text, '')
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname in ('public', 'internal') and c.relkind in ('v', 'm')
   and not exists (select 1 from pg_depend d
                    where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
union all
select 'table', n.nspname, c.relname,
       md5((select string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod)
                              || case when a.attnotnull then ':nn' else '' end,
                              ',' order by a.attnum)
              from pg_attribute a
             where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped)),
       case when c.relrowsecurity then 'rls' else 'no-rls' end,
       coalesce(c.relacl::text, '')
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname in ('public', 'internal') and c.relkind in ('r', 'p')
   and not exists (select 1 from pg_depend d
                    where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
union all
select 'policy', n.nspname, c.relname || '.' || p.polname,
       md5(coalesce(pg_get_expr(p.polqual, p.polrelid), '') || '|'
           || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '')),
       p.polcmd::text || ':' || coalesce((select string_agg(r.rolname, ',' order by r.rolname)
                                            from pg_roles r where r.oid = any (p.polroles)), 'public'),
       ''
  from pg_policy p
  join pg_class c on c.oid = p.polrelid
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname in ('public', 'internal')
order by 1, 2, 3;
