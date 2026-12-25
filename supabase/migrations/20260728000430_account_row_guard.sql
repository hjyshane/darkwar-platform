-- 0430: app_users_guard judges the whole account row, not only its role.
--
-- WHY. 0195's trigger is what stands between `members.manage` and an account
-- that is not a member's: the policies on app_users only ask for the capability
-- and for the row to be in view. The trigger compared `role` before and after
-- and nothing else, so its two rules - nobody but an admin changes an admin,
-- and an account row describes one login for good - held for that one column.
-- remove_member() (0094) checks the target's role itself; a plain DELETE did not.
--
-- WHAT CHANGES, for a signed-in person who is not an admin:
--   * the row of an admin or a service role is not theirs to update or delete,
--     whichever column is written;
--   * `user_id` never changes on any row. No screen or function writes it.
--   * whose row it is comes from the row BEFORE the write.
--
-- AND ONE PRIVILEGE. No migration ever granted DELETE on app_users to a signed-in
-- person; the hosted project's default privileges did. Every screen that removes
-- an account goes through remove_member(), leave_alliance() or the merge, which
-- run as their owner, so nothing uses it and it is taken back.
--
-- WHAT DOES NOT. An officer still renames, ranks and links the members and
-- officers of the alliance on screen. Your own row still takes a claim, an
-- unlink and a leave. Admins, the service key, cron and migrations are not
-- judged, as before. The rest of the body is 0195's.

create or replace function public.app_users_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_admin boolean;
  v_target uuid := case when tg_op = 'INSERT' then new.user_id else old.user_id end;
  v_active uuid;
begin
  -- Only a browser request (PostgREST's `set local role authenticated`) is
  -- judged. Service key, cron, migrations and owner connections are not a
  -- person — including an owner connection still carrying a user's claims
  -- from earlier in the transaction, which is what 69_board_extras does after
  -- `reset role`. SECURITY DEFINER does not change the `role` setting.
  if v_uid is null
     or coalesce(current_setting('role', true), 'none') not in ('authenticated', 'anon') then
    return coalesce(new, old);
  end if;
  v_admin := public.current_app_role() = 'admin';
  if v_admin then
    return coalesce(new, old);
  end if;
  v_active := public.active_alliance();

  if tg_op = 'UPDATE' and new.user_id is distinct from old.user_id then
    raise exception 'an account row keeps its login' using errcode = '42501';
  end if;
  if tg_op in ('UPDATE', 'DELETE')
     and old.role in ('admin', 'collector_service', 'analyst_service')
     and v_target is distinct from v_uid then
    raise exception 'only an admin changes an admin' using errcode = '42501';
  end if;

  if tg_op in ('INSERT', 'UPDATE') then
    -- Nobody but an admin makes or unmakes an admin (or a service role).
    if new.role in ('admin', 'collector_service', 'analyst_service')
       and (tg_op = 'INSERT' or old.role is distinct from new.role) then
      raise exception 'only an admin grants that role' using errcode = '42501';
    end if;
    if tg_op = 'UPDATE' and old.role in ('admin', 'collector_service', 'analyst_service')
       and old.role is distinct from new.role then
      raise exception 'only an admin changes an admin' using errcode = '42501';
    end if;
    -- app_users.role is the primary alliance's role (0192 mirrors it). It
    -- moves while viewing the primary, or when somebody redeems their own
    -- way in (viewer -> member/officer, 0021's only shape).
    if tg_op = 'UPDATE' and old.role is distinct from new.role
       and v_active is distinct from public.primary_own_alliance()
       and not (v_target = v_uid and old.role = 'viewer'
                and new.role in ('member', 'officer')) then
      raise exception 'that role belongs to another alliance' using errcode = '42501';
    end if;
    return new;
  end if;

  -- DELETE: leaving (yourself) or removal (somebody else).
  if v_target = v_uid then
    if (select count(*) from public.alliance_memberships m
          join public.alliances oa on oa.alliance_id = m.alliance_id and oa.is_own
         where m.user_id = v_uid) > 1 then
      raise exception 'you are in more than one alliance; leave this one instead'
        using errcode = '42501';
    end if;
  elsif exists (select 1 from public.alliance_memberships m
                 join public.alliances oa on oa.alliance_id = m.alliance_id and oa.is_own
                 where m.user_id = v_target
                   and m.alliance_id is distinct from v_active) then
    raise exception 'that account also belongs to another alliance; remove it from this one instead'
      using errcode = '42501';
  end if;
  return old;
end;
$$;

revoke all on function public.app_users_guard() from public, anon, authenticated;

revoke delete, truncate, references, trigger on public.app_users from authenticated;
