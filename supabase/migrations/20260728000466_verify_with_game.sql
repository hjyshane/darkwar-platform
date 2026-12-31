-- 0466: verify_with_game - an account with no place gets one by scanning
--
-- 0461 let a server 580 player make an account by scanning. Somebody who signed up
-- with an email, Google or Discord instead had only the join code: the scan of a
-- signed-in account (game_login_add, 0458) is for members. Now that scan can place
-- the account, by the same rules as a sign-up:
--   * on one of our rosters: a member there;
--   * otherwise on server 580: a community account;
--   * otherwise, or when the store did not say which server: nothing.
--
-- Who does not get in this way:
--   * an account an officer removed. It has no app_users row, like one nobody has
--     admitted yet, so the audit log tells them apart (record_departure, 0094).
--     The same goes for that account's main character, on any account and at
--     sign-up. Somebody who left by themselves may come back;
--   * a row that says viewer was put there by an officer's decision, or waits since
--     before 0461: it becomes a community account from 580 and never a member, as
--     when such an account signs in with the game (0461).

-- 0435's body, plus community. Staff turn signing in with the game on themselves;
-- the community role is no staff, but was counted as it, so an account of one kept
-- answering 'taken' to its own character.
create or replace function internal.game_login_needs_switch(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.app_users u
                  where u.user_id = p_user_id
                    and u.role not in ('member', 'viewer', 'community'))
      or exists (select 1 from public.alliance_memberships m
                  where m.user_id = p_user_id and m.role <> 'member');
$$;

-- Whether the last thing that happened to this account, or to the account that had
-- this main character, was an officer removing it. A join code is the way back.
create function internal.game_login_removed(p_user_id uuid, p_player_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select l.action = 'app_users.removed' from public.audit_logs l
                    where l.entity_type = 'app_users' and l.entity_id = p_user_id::text
                      and l.action in ('app_users.removed', 'app_users.left')
                    order by l.occurred_at desc limit 1), false)
      or coalesce((select l.action = 'app_users.removed' from public.audit_logs l
                    where l.entity_type = 'app_users'
                      and l.before ->> 'player_id' = p_player_id::text
                      and l.action in ('app_users.removed', 'app_users.left')
                    order by l.occurred_at desc limit 1), false);
$$;
revoke execute on function internal.game_login_removed(uuid, uuid)
  from public, anon, authenticated;

-- 0461's body, plus: the main character of a removed account makes no new one.
create or replace function public.game_login_resolve(
  p_token uuid, p_game_uid bigint, p_key uuid, p_server int default null)
returns table (outcome text, user_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  t internal.game_login_tickets;
  v_user uuid;
  v_outcome text;
begin
  select * into t from internal.game_login_tickets x
   where x.token = p_token and x.used_at is null and x.moved_to is null
     and x.created_at > now() - interval '6 minutes'
   for update;
  if t.token is null or p_game_uid is null or p_game_uid < 1000000000 or p_key is null then
    return query select 'expired'::text, null::uuid;
    return;
  end if;
  perform internal.game_login_lock(p_game_uid);

  -- A row whose account no longer holds the character is stale.
  delete from internal.game_logins g
   where g.game_uid = p_game_uid and not g.made_account
     and not exists (select 1 from public.user_players up
                       join public.players p on p.player_id = up.player_id
                      where p.game_uid = p_game_uid and up.user_id = g.user_id);

  select g.user_id into v_user from internal.game_logins g
   where g.game_uid = p_game_uid
     and (g.made_account or g.opted_in
          or (g.confirmed and not internal.game_login_needs_switch(g.user_id)));
  if v_user is null then
    v_user := internal.game_login_main_owner(p_game_uid);
    if v_user is not null then
      insert into internal.game_logins (game_uid, user_id, made_account, confirmed)
      values (p_game_uid, v_user, false, true)
      on conflict (game_uid) do update set confirmed = true
        where internal.game_logins.user_id = excluded.user_id;
      -- A row that was already there (a race) wins; sign in where it points.
      select g.user_id into v_user from internal.game_logins g where g.game_uid = p_game_uid;
    end if;
  end if;

  if v_user is not null then
    v_outcome := 'existing';
    update internal.game_logins set last_used_at = now() where game_uid = p_game_uid;
    perform internal.game_login_save_key(p_game_uid, p_key, t.store);

    -- Never the other way: only a row that says viewer, and no place of its own.
    -- An account an officer removed has no row at all and stays out.
    if p_server = internal.community_server()
       and exists (select 1 from internal.game_logins g
                    where g.game_uid = p_game_uid and g.user_id = v_user and g.made_account)
       and not exists (select 1 from public.alliance_memberships m where m.user_id = v_user) then
      update public.app_users u set role = 'community'
       where u.user_id = v_user and u.role = 'viewer';
      if found then
        perform internal.game_login_link(v_user, p_game_uid,
          (select u.display_name from public.app_users u where u.user_id = v_user));
      end if;
    end if;
  elsif exists (select 1 from public.user_players up
                  join public.players p on p.player_id = up.player_id
                 where p.game_uid = p_game_uid)
     or exists (select 1 from public.app_users u
                  join public.players p on p.player_id = u.player_id
                 where p.game_uid = p_game_uid) then
    v_outcome := 'taken';
  elsif internal.game_login_removed(null, (select p.player_id from public.players p
                                            where p.game_uid = p_game_uid)) then
    v_outcome := 'removed';
  elsif p_server is not distinct from internal.community_server()
     or exists (select 1 from internal.game_login_roster(p_game_uid)) then
    v_outcome := 'new';
  else
    v_outcome := 'other_server';
  end if;

  update internal.game_login_tickets
     set used_at = now(), game_uid = p_game_uid, user_id = v_user, game_server = p_server,
         outcome = case when v_outcome in ('other_server', 'removed') then 'refused' else v_outcome end
   where token = p_token;
  return query select v_outcome, v_user;
end;
$$;

-- Answers:
--   verified      the account has its place and the character
--   placed        it already had one; nothing changed
--   removed       an officer took its access away
--   taken         another account has the character
--   other_server  on no roster of ours and not known to be on server 580
--   expired       not a ticket still waiting for its scan
create function public.game_login_verify(
  p_token uuid, p_game_uid bigint, p_key uuid, p_user_id uuid, p_server int, p_name text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  t internal.game_login_tickets;
  v_role public.app_role;
  v_alliance uuid;
  v_player uuid;
  v_name text := left(nullif(btrim(p_name), ''), 40);
  v_outcome text;
begin
  select * into t from internal.game_login_tickets x
   where x.token = p_token and x.used_at is null and x.moved_to is null
     and x.created_at > now() - interval '6 minutes'
   for update;
  if t.token is null or p_game_uid is null or p_game_uid < 1000000000
     or p_key is null or p_user_id is null then
    return 'expired';
  end if;
  perform internal.game_login_lock(p_game_uid);

  select u.role into v_role from public.app_users u where u.user_id = p_user_id for update;
  select r.alliance_id, r.player_id into v_alliance, v_player
    from internal.game_login_roster(p_game_uid) r;
  if v_player is null then
    select p.player_id into v_player from public.players p where p.game_uid = p_game_uid;
  end if;

  if v_role <> 'viewer'
     or exists (select 1 from public.alliance_memberships m where m.user_id = p_user_id) then
    v_outcome := 'placed';
  elsif v_role is null and internal.game_login_removed(p_user_id, v_player) then
    v_outcome := 'removed';
  elsif exists (select 1 from public.user_players up
                 where up.player_id = v_player and up.user_id <> p_user_id)
     or exists (select 1 from public.app_users u
                 where u.player_id = v_player and u.user_id <> p_user_id)
     or exists (select 1 from internal.game_logins g
                 where g.game_uid = p_game_uid and g.made_account
                   and g.user_id <> p_user_id) then
    v_outcome := 'taken';
  elsif v_role is null and v_alliance is not null then
    v_outcome := 'verified';
    if v_alliance = public.primary_own_alliance() then
      -- The mirror (0192) makes the membership.
      insert into public.app_users (user_id, role, display_name)
      values (p_user_id, 'member', v_name);
    else
      insert into public.app_users (user_id, role, display_name)
      values (p_user_id, 'viewer', v_name);
      insert into public.alliance_memberships (user_id, alliance_id, role)
      values (p_user_id, v_alliance, 'member');
    end if;
    insert into public.user_players (player_id, user_id) values (v_player, p_user_id)
    on conflict (player_id) do nothing;
    update public.app_users set player_id = v_player
     where user_id = p_user_id and player_id is null;
    insert into public.player_claims
      (user_id, player_id, status, decided_at, decided_by, alliance_id)
    values (p_user_id, v_player, 'approved', now(), p_user_id, v_alliance)
    on conflict (user_id) do nothing;
  elsif p_server = internal.community_server() then
    v_outcome := 'verified';
    if v_role is null then
      insert into public.app_users (user_id, role, display_name)
      values (p_user_id, 'community', v_name);
    else
      update public.app_users set role = 'community' where user_id = p_user_id;
    end if;
    v_player := internal.game_login_link(p_user_id, p_game_uid, v_name);
    if v_player is null then
      raise exception 'that character was just linked to another account'
        using errcode = '23505';
    end if;
  else
    v_outcome := 'other_server';
  end if;

  if v_outcome = 'verified' then
    -- As game_login_add (0458): a row of somebody who no longer has the character is
    -- stale, and the scan of the main character is what a sign-in scan would write.
    delete from internal.game_logins g
     where g.game_uid = p_game_uid and g.user_id <> p_user_id;
    if exists (select 1 from public.app_users u
                where u.user_id = p_user_id and u.player_id = v_player)
       and not exists (select 1 from internal.game_login_opt_outs o
                        where o.game_uid = p_game_uid and o.user_id = p_user_id) then
      insert into internal.game_logins (game_uid, user_id, made_account, confirmed)
      values (p_game_uid, p_user_id, false, true)
      on conflict (game_uid) do update set confirmed = true
        where internal.game_logins.user_id = excluded.user_id;
    end if;
    -- Files a key only for a character on our rosters (0365), as at sign-up.
    perform internal.game_login_save_key(p_game_uid, p_key, t.store);
  end if;

  update internal.game_login_tickets x
     set used_at = now(), game_uid = p_game_uid, user_id = p_user_id, game_server = p_server,
         outcome = case v_outcome when 'verified' then 'added' when 'placed' then 'added'
                                  when 'taken' then 'taken' else 'refused' end
   where x.token = p_token;
  return v_outcome;
end;
$$;

revoke all on function public.game_login_verify(uuid, bigint, uuid, uuid, int, text)
  from public, anon, authenticated;
grant execute on function public.game_login_verify(uuid, bigint, uuid, uuid, int, text)
  to service_role;

comment on function public.game_login_verify(uuid, bigint, uuid, uuid, int, text) is
  'Gives an account with no place yet one by the character it scanned (0466), for the '
  'game-login Edge Function: a member on our rosters, a community account on server 580.';
