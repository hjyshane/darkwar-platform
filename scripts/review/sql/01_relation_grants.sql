-- Evidence 01: every relation in the API schemas, with what anon and
-- authenticated can ACTUALLY do on it in this database.
--
-- Why prod and not the repo: the hosted project's default privileges add
-- grants no migration wrote (authenticated=arwdDxtm on new tables, 0205/0207),
-- and the Security Advisor has flipped views in place (0185). A fresh database
-- built from migrations cannot show either.
--
-- Privilege letters follow aclitem: r select, a insert, w update, d delete,
-- D truncate, x references, t trigger.
--
-- Read-only catalogue query; light.
with rel as (
  select
    c.oid,
    n.nspname as schema,
    c.relname as name,
    case c.relkind
      when 'r' then 'table' when 'p' then 'table' when 'v' then 'view'
      when 'm' then 'matview' when 'f' then 'foreign'
    end as kind,
    c.relrowsecurity as rls,
    c.relforcerowsecurity as rls_forced,
    coalesce(
      (select o.option_value from pg_options_to_table(c.reloptions) o
        where o.option_name = 'security_invoker'),
      'false') as security_invoker,
    pg_get_userbyid(c.relowner) as owner,
    (select count(*) from pg_policy p where p.polrelid = c.oid) as policies
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname in ('public', 'graphql_public')
    and c.relkind in ('r', 'p', 'v', 'm', 'f')
    and not exists (
      select 1 from pg_depend d
       where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
),
priv as (
  select
    rel.*,
    (select string_agg(p.letter, '' order by p.ord)
       from (values (1, 'r', 'select'), (2, 'a', 'insert'), (3, 'w', 'update'),
                    (4, 'd', 'delete'), (5, 'D', 'truncate'), (6, 'x', 'references'),
                    (7, 't', 'trigger')) p (ord, letter, priv)
      where has_table_privilege('anon', rel.oid, p.priv)) as anon_privs,
    (select string_agg(p.letter, '' order by p.ord)
       from (values (1, 'r', 'select'), (2, 'a', 'insert'), (3, 'w', 'update'),
                    (4, 'd', 'delete'), (5, 'D', 'truncate'), (6, 'x', 'references'),
                    (7, 't', 'trigger')) p (ord, letter, priv)
      where has_table_privilege('authenticated', rel.oid, p.priv)) as authenticated_privs
  from rel
)
select
  schema,
  name,
  kind,
  rls,
  rls_forced,
  security_invoker,
  policies,
  owner,
  coalesce(anon_privs, '') as anon_privs,
  coalesce(authenticated_privs, '') as authenticated_privs,
  concat_ws(' ',
    case when anon_privs is not null then 'anon-granted' end,
    case when authenticated_privs ~ '[awdD]' then 'authenticated-can-write' end,
    case when authenticated_privs ~ 'D' then 'authenticated-truncate(ignores-rls)' end,
    case when kind = 'table' and not rls
          and coalesce(anon_privs, authenticated_privs) is not null then 'no-rls-but-granted' end,
    case when kind = 'table' and rls and policies = 0
          and coalesce(anon_privs, authenticated_privs) is not null then 'rls-without-policy(deny-all)' end,
    case when kind = 'view' and security_invoker = 'false'
          and coalesce(anon_privs, authenticated_privs) is not null then 'definer-view(body-must-gate)' end,
    case when kind = 'matview'
          and coalesce(anon_privs, authenticated_privs) is not null then 'matview-granted(no-rls)' end
  ) as flags
from priv
order by (case when anon_privs is not null then 0 when authenticated_privs ~ '[awdD]' then 1 else 2 end),
         schema, name;
