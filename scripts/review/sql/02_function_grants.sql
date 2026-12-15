-- Evidence 02: every routine this project created, who can call it, and
-- whether a SECURITY DEFINER body pins its search_path.
--
-- Why prod: hosted default privileges grant EXECUTE on each new routine
-- directly to anon and authenticated, and `revoke ... from public` does not
-- remove that grant (0095, 0198). The local stack never has it.
--
-- Only `public` (and graphql_public) is reachable through PostgREST /rpc, so
-- an anon grant there is an endpoint; elsewhere it is hygiene.
--
-- Read-only catalogue query; light.
with fn as (
  select
    p.oid,
    n.nspname as schema,
    p.proname as name,
    pg_get_function_identity_arguments(p.oid) as args,
    case p.prokind when 'f' then 'function' when 'p' then 'procedure'
                   when 'a' then 'aggregate' when 'w' then 'window' end as kind,
    l.lanname as language,
    p.prosecdef as security_definer,
    p.prorettype = 'trigger'::regtype as is_trigger,
    exists (select 1 from unnest(coalesce(p.proconfig, '{}'::text[])) cfg
             where cfg like 'search_path=%') as pins_search_path,
    has_schema_privilege('anon', n.oid, 'usage')
      and has_function_privilege('anon', p.oid, 'execute') as anon_can_call,
    has_schema_privilege('authenticated', n.oid, 'usage')
      and has_function_privilege('authenticated', p.oid, 'execute') as authenticated_can_call,
    has_function_privilege('anon', p.oid, 'execute') as anon_has_execute,
    pg_get_userbyid(p.proowner) as owner
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  join pg_language l on l.oid = p.prolang
  where n.nspname not in (
          'pg_catalog', 'information_schema', 'extensions', 'auth', 'storage',
          'realtime', '_realtime', 'graphql', 'vault', 'pgsodium', 'pgsodium_masks',
          'net', 'cron', 'supabase_functions', 'supabase_migrations', 'pgbouncer',
          '_analytics', 'pgtle', 'pgmq', 'tiger', 'topology')
    and n.nspname not like 'pg\_toast%'
    and n.nspname not like 'pg\_temp%'
    and not exists (
      select 1 from pg_depend d
       where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
)
select
  schema,
  name,
  args,
  kind,
  language,
  security_definer,
  pins_search_path,
  anon_can_call,
  authenticated_can_call,
  owner,
  concat_ws(' ',
    case when schema in ('public', 'graphql_public') and anon_can_call and not is_trigger
         then 'rpc-anon-callable' end,
    case when schema not in ('public', 'graphql_public') and anon_has_execute and not is_trigger
         then 'anon-execute-grant(not-exposed)' end,
    case when security_definer and not pins_search_path then 'definer-without-search_path' end,
    case when schema in ('public', 'graphql_public') and security_definer
          and authenticated_can_call and not is_trigger
         then 'rpc-definer(body-must-gate)' end
  ) as flags
from fn
order by (case when schema in ('public', 'graphql_public') and anon_can_call and not is_trigger then 0
               when security_definer and not pins_search_path then 1 else 2 end),
         schema, name, args;
