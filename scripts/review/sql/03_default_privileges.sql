-- Evidence 03: default privileges - what every FUTURE object gets without a
-- migration asking for it. This is the source of the drift 01 and 02 find.
--
-- Read-only catalogue query; light.
select
  pg_get_userbyid(d.defaclrole) as for_objects_created_by,
  coalesce(n.nspname, '(every schema)') as schema,
  case d.defaclobjtype
    when 'r' then 'tables' when 'S' then 'sequences' when 'f' then 'functions'
    when 'T' then 'types' when 'n' then 'schemas'
  end as object_type,
  d.defaclacl::text as default_acl,
  concat_ws(' ',
    case when d.defaclacl::text ~ '(^|[{,])anon=' then 'anon-by-default' end,
    case when d.defaclacl::text ~ '(^|[{,])authenticated=[^/]*[awdD]' then 'authenticated-writes-by-default' end
  ) as flags
from pg_default_acl d
left join pg_namespace n on n.oid = d.defaclnamespace
order by 1, 2, 3;
