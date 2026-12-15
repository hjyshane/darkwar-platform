-- Evidence 13: how many people actually use the dashboard, per alliance and
-- role, for the product seat. There is no page-view telemetry, so this is
-- the only usage signal there is.
--
-- Activity = the later of the last sign-in and the last session refresh.
-- An open tab refreshes its token about hourly, so a member who keeps
-- cbfw.us open counts as active without signing in again.
--
-- Aggregates only: no email, no user id, no display name leaves the database.
--
-- Read-only.
with activity as (
  select
    au.user_id,
    au.role::text as global_role,
    greatest(
      u.last_sign_in_at,
      (select max(greatest(s.updated_at, s.refreshed_at at time zone 'UTC'))
         from auth.sessions s where s.user_id = au.user_id)) as last_active
  from public.app_users au
  left join auth.users u on u.id = au.user_id
),
seat as (
  -- One row per (user, alliance) membership; a user with none is counted
  -- once under their global role.
  select a.user_id, coalesce(al.current_code, al.current_name, '?') as alliance,
         m.role::text as role, a.last_active
    from activity a
    join public.alliance_memberships m on m.user_id = a.user_id
    join public.alliances al on al.alliance_id = m.alliance_id
  union all
  select a.user_id, '(no membership)', a.global_role, a.last_active
    from activity a
   where not exists (select 1 from public.alliance_memberships m where m.user_id = a.user_id)
)
select
  alliance,
  role,
  count(*) as users,
  count(*) filter (where last_active > now() - interval '1 day') as active_1d,
  count(*) filter (where last_active > now() - interval '7 days') as active_7d,
  count(*) filter (where last_active > now() - interval '30 days') as active_30d,
  count(*) filter (where last_active is null) as never_active
from seat
group by alliance, role
order by alliance, role;
