-- 0461: community_game_sign_up - a server 580 player makes an account by scanning
--
-- Game sign-in (0365) made an account for any character and gave a place only to
-- one on our rosters. Now:
--   * on one of our rosters: a member, as before;
--   * otherwise on server 580: a community account (0282), character linked;
--   * otherwise, or when the store did not say which server: no account.
-- An account that exists signs in as before, wherever its character is now.
--
-- The server is the one the store names for the scanned character (belongSid),
-- read by the Edge Function. The game UID names the HOME server (ADR-0001) and
-- cannot stand in for it.
--
-- Also here, for accounts the game made, which have a placeholder address:
-- signing in with the game UID and a password, and adding a real address with a
-- code mailed to it. All of it is the Edge Function's, as the service role.
--
-- game_login_resolve gains a defaulted argument, so the function deployed before
-- this one keeps working: members sign in and up, others are refused meanwhile.

create function internal.community_server()
returns int
language sql
immutable
set search_path = ''
as $$ select 580 $$;
revoke execute on function internal.community_server() from public, anon, authenticated;

alter table internal.game_login_tickets add column game_server int;
comment on column internal.game_login_tickets.game_server is
  'The server the store named for the scanned character; null when it did not (0461).';

-- The character of an account outside our alliances, linked as claim_player
-- (0283) would. The scan proves whose it is, so claim_player's refusal of
-- characters last seen with us does not apply. A character no sweep has met
-- gets its row here. Null when somebody else already has it.
create function internal.game_login_link(p_user_id uuid, p_game_uid bigint, p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_player uuid;
begin
  insert into public.players (game_uid, server_id, current_name)
  values (p_game_uid, internal.community_server(), p_name)
  on conflict (game_uid) do nothing;
  select p.player_id into v_player from public.players p where p.game_uid = p_game_uid;

  if exists (select 1 from public.user_players up
              where up.player_id = v_player and up.user_id <> p_user_id)
     or exists (select 1 from public.app_users u
                 where u.player_id = v_player and u.user_id <> p_user_id) then
    return null;
  end if;
  insert into public.user_players (player_id, user_id) values (v_player, p_user_id)
  on conflict (player_id) do nothing;
  update public.app_users set player_id = v_player
   where user_id = p_user_id and player_id is null;
  insert into public.player_claims
    (user_id, player_id, status, decided_at, decided_by, alliance_id)
  values (p_user_id, v_player, 'approved', now(), p_user_id, public.primary_own_alliance())
  on conflict (user_id) do nothing;
  return v_player;
end;
$$;
revoke execute on function internal.game_login_link(uuid, bigint, text)
  from public, anon, authenticated;

-- 0438's body, plus the server: a newcomer needs a place, and an account the
-- game made that is still waiting for one gets it.
drop function public.game_login_resolve(uuid, bigint, uuid);
create function public.game_login_resolve(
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
  elsif p_server is not distinct from internal.community_server()
     or exists (select 1 from internal.game_login_roster(p_game_uid)) then
    v_outcome := 'new';
  else
    v_outcome := 'other_server';
  end if;

  update internal.game_login_tickets
     set used_at = now(), game_uid = p_game_uid, user_id = v_user, game_server = p_server,
         outcome = case v_outcome when 'other_server' then 'refused' else v_outcome end
   where token = p_token;
  return query select v_outcome, v_user;
end;
$$;
revoke execute on function public.game_login_resolve(uuid, bigint, uuid, int)
  from public, anon, authenticated;
grant execute on function public.game_login_resolve(uuid, bigint, uuid, int) to service_role;

-- 0365's body; an account on no roster of ours is a community account, for
-- which the ticket has to say the community's server.
create or replace function public.game_login_attach(
  p_token uuid, p_user_id uuid, p_key uuid, p_name text)
returns table (alliance_id uuid, linked boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  t internal.game_login_tickets;
  v_alliance uuid;
  v_player uuid;
  v_name text := left(nullif(btrim(p_name), ''), 40);
  v_linked boolean := false;
begin
  select * into t from internal.game_login_tickets x
   where x.token = p_token and x.outcome = 'new' and x.user_id is null
     and x.used_at > now() - interval '5 minutes'
   for update;
  if t.token is null or p_user_id is null or p_key is null then
    raise exception 'not a fresh game sign-up' using errcode = '22023';
  end if;

  insert into internal.game_logins (game_uid, user_id, made_account, last_used_at)
  values (t.game_uid, p_user_id, true, now());

  select r.alliance_id, r.player_id into v_alliance, v_player
    from internal.game_login_roster(t.game_uid) r;

  if v_alliance is null then
    if t.game_server is distinct from internal.community_server() then
      raise exception 'not a player of this server' using errcode = '22023';
    end if;
    insert into public.app_users (user_id, role, display_name)
    values (p_user_id, 'community', v_name);
    v_linked := internal.game_login_link(p_user_id, t.game_uid, v_name) is not null;
  elsif v_alliance = public.primary_own_alliance() then
    -- The mirror (0192) makes the membership.
    insert into public.app_users (user_id, role, display_name)
    values (p_user_id, 'member', v_name);
  else
    insert into public.app_users (user_id, role, display_name)
    values (p_user_id, 'viewer', v_name);
    insert into public.alliance_memberships (user_id, alliance_id, role)
    values (p_user_id, v_alliance, 'member');
  end if;

  -- The character, as claim_player (0283) links it: nobody else has it (resolve
  -- said so, under the same ticket).
  if v_player is not null and not exists (
       select 1 from public.user_players up where up.player_id = v_player) then
    insert into public.user_players (player_id, user_id) values (v_player, p_user_id);
    update public.app_users set player_id = v_player
     where user_id = p_user_id and player_id is null;
    insert into public.player_claims
      (user_id, player_id, status, decided_at, decided_by, alliance_id)
    values (p_user_id, v_player, 'approved', now(), p_user_id, v_alliance);
    v_linked := true;
  end if;

  -- Files a key only for a character on our rosters (0365); a community account
  -- links its key in My account when it wants codes.
  perform internal.game_login_save_key(t.game_uid, p_key, t.store);

  update internal.game_login_tickets set user_id = p_user_id where token = p_token;
  return query select v_alliance, v_linked;
end;
$$;

-- 0283's body, plus the limit of one.
create or replace function public.claim_player(p_player_id uuid)
returns public.player_claims
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_claim public.player_claims;
begin
  if v_uid is null then
    raise exception 'sign in to say which character you are' using errcode = '42501';
  end if;

  if public.current_app_role() not in ('member', 'officer', 'admin', 'community') then
    raise exception 'members only' using errcode = '42501';
  end if;

  if not exists (select 1 from public.players where player_id = p_player_id) then
    raise exception 'no such player' using errcode = 'P0002';
  end if;

  if exists (select 1 from public.user_players
              where player_id = p_player_id and user_id <> v_uid)
     or exists (select 1 from public.app_users
                 where player_id = p_player_id and user_id <> v_uid) then
    raise exception 'that player is already linked to another account'
      using errcode = '23505';
  end if;

  -- A claim is immediate and opens that character's own account state. A
  -- community account must not be able to take one of OUR members' characters
  -- before they do. current_alliance_id is a last-known alliance (it is never
  -- cleared), so this also refuses someone who left: conservative on purpose.
  if public.current_app_role() = 'community'
     and exists (select 1
                   from public.players p
                   join public.alliances a on a.alliance_id = p.current_alliance_id
                  where p.player_id = p_player_id and a.is_own) then
    raise exception 'that character belongs to the alliance and cannot be claimed here'
      using errcode = '42501';
  end if;

  -- One at a time for a community account (0461): anybody on the server can have
  -- one now, and a claim keeps the character's owner from signing up with it.
  if public.current_app_role() = 'community'
     and exists (select 1 from public.user_players up
                  where up.user_id = v_uid and up.player_id <> p_player_id) then
    raise exception 'your account already has a character; unlink it first'
      using errcode = '42501';
  end if;

  insert into public.user_players (player_id, user_id)
  values (p_player_id, v_uid)
  on conflict (player_id) do nothing;

  update public.app_users set player_id = p_player_id
  where user_id = v_uid and player_id is null;

  insert into public.player_claims as pc
    (user_id, player_id, status, decided_at, decided_by, alliance_id)
  values (v_uid, p_player_id, 'approved', now(), v_uid, public.active_alliance())
  on conflict (user_id) do update
    set player_id = excluded.player_id,
        status = 'approved',
        note = null,
        decided_at = excluded.decided_at,
        decided_by = excluded.decided_by,
        alliance_id = excluded.alliance_id
  returning * into v_claim;

  return v_claim;
end;
$$;

-- ---------------------------------------------------------------------------
-- Game UID and password: which account to try the password on.

create table internal.game_login_attempts (
  attempt_id bigint generated always as identity primary key,
  source text,
  game_uid bigint not null,
  created_at timestamptz not null default now()
);
comment on table internal.game_login_attempts is
  'Sign-ins by game UID and password in the last day, by the caller hash of 0436 (0461).';
create index game_login_attempts_created_idx on internal.game_login_attempts (created_at);
create index game_login_attempts_uid_idx on internal.game_login_attempts (game_uid, created_at);
alter table internal.game_login_attempts enable row level security;
revoke all on internal.game_login_attempts from public, anon, authenticated;

-- The caller's limit is the tight one and the UID's is wider, so that one visitor
-- cannot lock somebody else out.
--
-- Counted whether or not the UID has an account, and before the password is
-- tried. Returns rather than raises when over the limit: raising would undo the
-- row that counts. Over the limit is not counted, so waiting is enough.
create function public.game_login_password_account(p_game_uid bigint, p_source text)
returns table (admitted boolean, user_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_game_uid is null then
    return query select false, null::uuid;
    return;
  end if;
  -- One at a time, or a burst would all read the same count.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('game_login_password'));
  if (select count(*) from internal.game_login_attempts a
       where a.created_at > now() - interval '1 minute') >= 60
     or (select count(*) from internal.game_login_attempts a
          where a.game_uid = p_game_uid and a.created_at > now() - interval '15 minutes') >= 30
     or (select count(*) from internal.game_login_attempts a
          where a.game_uid = p_game_uid and a.created_at > now() - interval '1 day') >= 300
     or (p_source is not null
         and (select count(*) from internal.game_login_attempts a
               where a.source = left(p_source, 64)
                 and a.created_at > now() - interval '15 minutes') >= 10) then
    return query select false, null::uuid;
    return;
  end if;
  delete from internal.game_login_attempts a where a.created_at < now() - interval '1 day';
  insert into internal.game_login_attempts (source, game_uid)
  values (left(p_source, 64), p_game_uid);

  -- Only an account the game made: any other has an address its owner knows.
  return query select true, (select g.user_id from internal.game_logins g
                              where g.game_uid = p_game_uid and g.made_account);
end;
$$;
revoke execute on function public.game_login_password_account(bigint, text)
  from public, anon, authenticated;
grant execute on function public.game_login_password_account(bigint, text) to service_role;

-- ---------------------------------------------------------------------------
-- Adding an address to an account that has only its placeholder.

create table internal.email_codes (
  email_code_id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  email text not null,
  -- A keyed hash the Edge Function makes; the code itself is only in the mail.
  code_hash text not null,
  tries int not null default 0,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
comment on table internal.email_codes is
  'Codes mailed to an address an account wants to add, for a day (0461). The account keeps its address until the code comes back.';
create index email_codes_user_idx on internal.email_codes (user_id, created_at desc);
create index email_codes_created_idx on internal.email_codes (created_at);
alter table internal.email_codes enable row level security;
revoke all on internal.email_codes from public, anon, authenticated;

-- Before the mail is sent. False when this account, this address or the site
-- has had its share of mails.
create function public.email_code_issue(p_user_id uuid, p_email text, p_code_hash text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(p_email));
begin
  if p_user_id is null or coalesce(v_email, '') = '' or coalesce(p_code_hash, '') = '' then
    raise exception 'a code is for an account and an address' using errcode = '22023';
  end if;
  if not internal.made_by_game(p_user_id) then
    raise exception 'only for an account made with the game' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('email_codes'));
  delete from internal.email_codes e where e.created_at < now() - interval '1 day';
  if (select count(*) from internal.email_codes e
       where e.user_id = p_user_id and e.created_at > now() - interval '1 hour') >= 3
     or (select count(*) from internal.email_codes e where e.user_id = p_user_id) >= 5
     or (select count(*) from internal.email_codes e
          where e.email = v_email and e.created_at > now() - interval '1 hour') >= 3
     or (select count(*) from internal.email_codes e) >= 90 then
    return false;
  end if;
  insert into internal.email_codes (user_id, email, code_hash)
  values (p_user_id, v_email, p_code_hash);
  return true;
end;
$$;
revoke execute on function public.email_code_issue(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.email_code_issue(uuid, text, text) to service_role;

-- The address to set, or null. Only the newest code counts, once, for thirty
-- minutes and five tries; a wrong one is counted, so it returns, not raises.
create function public.email_code_redeem(p_user_id uuid, p_code_hash text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  e internal.email_codes;
begin
  select * into e from internal.email_codes x
   where x.user_id = p_user_id
   order by x.created_at desc, x.email_code_id desc
   limit 1
   for update;
  if e.email_code_id is null or e.used_at is not null or e.tries >= 5
     or e.created_at < now() - interval '30 minutes' then
    return null;
  end if;
  if e.code_hash is distinct from p_code_hash then
    update internal.email_codes set tries = tries + 1 where email_code_id = e.email_code_id;
    return null;
  end if;
  update internal.email_codes set used_at = now() where email_code_id = e.email_code_id;
  return e.email;
end;
$$;
revoke execute on function public.email_code_redeem(uuid, text) from public, anon, authenticated;
grant execute on function public.email_code_redeem(uuid, text) to service_role;
