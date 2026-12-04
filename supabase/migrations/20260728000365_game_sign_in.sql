-- 0365: game sign-in - an account made, and signed in to, by scanning the store's
-- login QR with the game.
--
-- Owner, 2026-12-04: someone with no account signs up by linking with the game;
-- if they are on the roster of one of our alliances (CBFW, ACE) they need no
-- alliance code and their character is picked for them; and "sign in with the
-- game" is a way in like Discord or Google.
--
-- WHAT PROVES WHO. The store's own QR login (0357): the game scans a token and
-- the store's getuser.php then answers for that token with the player's game
-- UID. The Edge Function `game-login` asks the store for the token itself, keeps
-- it here as a ticket, and asks getuser.php itself - the browser only draws the
-- QR and waits. So a sign-in needs a token this server handed out in the last
-- few minutes; an old Gift Center link (the same kind of token) is not one.
--
-- WHO SIGNS IN WHERE. internal.game_logins says which account a character
-- signs in to. A row is made two ways only:
--   * game sign-up: the character had no account, so one is made for it
--     (made_account), and
--   * the account's owner turns it on for one of their own characters from the
--     account page (set_game_sign_in).
-- A character already linked to an account that has NOT turned it on is
-- refused, not signed in: a claim (0283) is not proof, and a shared farm
-- character must not open somebody's whole account. Owner's choice, 2026-12-04.
--
-- WHAT SIGN-UP GRANTS. Exactly what a member code for that alliance would
-- (0283's redeem_join_code), when the newest roster batch of an alliance of ours
-- holds the character: member, and the character linked. Not on a roster: an
-- account with nothing granted, which still needs a code. Membership is read
-- from the newest batch in alliance_member_snapshots - alliance_roster_latest's
-- rule - and not through that view, whose role check sees the service role
-- calling these functions as a viewer and returns nothing.
--
-- The scanned token is also that character's Gift Center key (0357), so it is
-- saved wherever the character already has a key or is on the roster: signing
-- in with the game renews an expired key. The 0358 trigger queues live codes.
--
-- Making the Supabase account and handing over the session is the Edge
-- Function's (the Auth admin API); nothing here touches the auth schema.
--
-- Every UPDATE has a WHERE (hosted pg_safeupdate, 0253).

create table internal.game_logins (
  game_uid bigint primary key check (game_uid >= 1000000000),
  user_id uuid not null references auth.users (id) on delete cascade,
  -- The account was made by game sign-up and has no other way in.
  made_account boolean not null default false,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create index game_logins_user_idx on internal.game_logins (user_id);

revoke all on internal.game_logins from public, anon, authenticated;
alter table internal.game_logins enable row level security;

comment on table internal.game_logins is
  'Which account a character signs in to with the game (0365). Made by game sign-up or '
  'by the account''s owner; read and written only through functions.';

create table internal.game_login_tickets (
  token uuid primary key,
  store text not null check (store in ('global', 'vn')),
  -- The QR lasts five minutes from here; a hand-off to the other store keeps it.
  created_at timestamptz not null default now(),
  moved_to uuid,
  used_at timestamptz,
  game_uid bigint,
  outcome text check (outcome is null or outcome in ('existing', 'new', 'taken')),
  user_id uuid
);
create index game_login_tickets_created_idx on internal.game_login_tickets (created_at);

revoke all on internal.game_login_tickets from public, anon, authenticated;
alter table internal.game_login_tickets enable row level security;

comment on table internal.game_login_tickets is
  'Login QR tokens the game-login Edge Function asked the store for (0365). Only these '
  'can sign anyone in, once, within minutes.';

-- ------------------------------------------------------------------- helpers

-- A ticket still waiting for its scan: not used, not handed off, not stale.
-- Six minutes: the QR's five, and a minute for the last answers to land.
create function internal.game_login_live(p_token uuid)
returns internal.game_login_tickets
language sql
stable
security definer
set search_path = ''
as $$
  select t.* from internal.game_login_tickets t
   where t.token = p_token
     and t.used_at is null
     and t.moved_to is null
     and t.created_at > now() - interval '6 minutes';
$$;

-- The alliance of ours whose newest roster batch holds this character, and the
-- player row there. The primary alliance first when both hold it.
create function internal.game_login_roster(p_game_uid bigint)
returns table (alliance_id uuid, player_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select s.alliance_id, s.player_id
    from public.alliances a
    cross join lateral (
      select max(m.captured_at) as captured_at
        from public.alliance_member_snapshots m
       where m.alliance_id = a.alliance_id
    ) n
    join public.alliance_member_snapshots s
      on s.alliance_id = a.alliance_id and s.captured_at = n.captured_at
   where a.is_own and s.game_uid = p_game_uid
   order by (a.alliance_id = public.primary_own_alliance()) desc, n.captured_at desc
   limit 1;
$$;

-- The scanned token as this character's Gift Center key: wherever it already has
-- one, and in the alliance whose roster holds it.
create function internal.game_login_save_key(p_game_uid bigint, p_key uuid, p_store text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_alliance uuid;
begin
  select r.alliance_id into v_alliance from internal.game_login_roster(p_game_uid) r;

  insert into public.gift_player_keys (alliance_id, game_uid, player_uuid, added_by, store)
  select k.alliance_id, p_game_uid, p_key, null, p_store
    from (
      select g.alliance_id from public.gift_player_keys g where g.game_uid = p_game_uid
      union
      select v_alliance where v_alliance is not null
    ) k
  on conflict (alliance_id, game_uid) do update
    set player_uuid = excluded.player_uuid, updated_at = now(), added_by = null,
        expired_at = null, store = excluded.store
    where public.gift_player_keys.game_uid = p_game_uid;
end;
$$;

-- ------------------------------------------- the Edge Function's (service role)

-- A token the function just got from the store's getindex.php.
create function public.game_login_issue(p_token uuid, p_store text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_token is null or coalesce(p_store, '') not in ('global', 'vn') then
    raise exception 'a ticket is a token and a store' using errcode = '22023';
  end if;
  -- Each one is a request to the store and two minutes of polling: not on a loop.
  if (select count(*) from internal.game_login_tickets
       where created_at > now() - interval '1 minute') >= 60 then
    raise exception 'too many sign-ins just now; try again in a minute' using errcode = '54000';
  end if;
  delete from internal.game_login_tickets where created_at < now() - interval '1 day';
  insert into internal.game_login_tickets (token, store) values (p_token, p_store);
end;
$$;

-- The store to ask about a ticket, or null when it is not one still waiting.
create function public.game_login_ticket(p_token uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select (internal.game_login_live(p_token)).store;
$$;

-- The store handed the login over to the other store (a VN account scanning the
-- global QR): carry on there with its token, on the same clock. Only ever to a
-- different store, so it cannot go round.
create function public.game_login_move(p_token uuid, p_new_token uuid, p_store text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  t internal.game_login_tickets;
begin
  t := internal.game_login_live(p_token);
  if t.token is null or p_new_token is null or coalesce(p_store, '') not in ('global', 'vn')
     or p_store = t.store then
    return false;
  end if;
  update internal.game_login_tickets set moved_to = p_new_token where token = p_token;
  insert into internal.game_login_tickets (token, store, created_at)
  values (p_new_token, p_store, t.created_at)
  on conflict (token) do nothing;
  return true;
end;
$$;

-- The store said this ticket logged in as p_game_uid with key p_key. Spends the
-- ticket, and says where that leads:
--   existing - the account this character signs in to (its key renewed);
--   taken    - linked to an account that has not turned game sign-in on;
--   new      - no account: the function makes one and calls game_login_attach;
--   expired  - not a ticket still waiting.
create function public.game_login_resolve(p_token uuid, p_game_uid bigint, p_key uuid)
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

  select g.user_id into v_user from internal.game_logins g where g.game_uid = p_game_uid;
  if v_user is not null then
    v_outcome := 'existing';
    update internal.game_logins set last_used_at = now() where game_uid = p_game_uid;
    perform internal.game_login_save_key(p_game_uid, p_key, t.store);
  elsif exists (select 1 from public.user_players up
                  join public.players p on p.player_id = up.player_id
                 where p.game_uid = p_game_uid)
     or exists (select 1 from public.app_users u
                  join public.players p on p.player_id = u.player_id
                 where p.game_uid = p_game_uid) then
    v_outcome := 'taken';
  else
    v_outcome := 'new';
  end if;

  update internal.game_login_tickets
     set used_at = now(), game_uid = p_game_uid, outcome = v_outcome, user_id = v_user
   where token = p_token;
  return query select v_outcome, v_user;
end;
$$;

-- The account the function just made for a 'new' ticket: signs in with this
-- character from now on, and gets what a member code would give when a roster of
-- ours holds it. Raises when the ticket is not a fresh 'new' one, or the
-- character found an account meanwhile - the function then removes the account
-- it made.
create function public.game_login_attach(p_token uuid, p_user_id uuid, p_key uuid, p_name text)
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

  if v_alliance is not null and v_alliance = public.primary_own_alliance() then
    -- The mirror (0192) makes the membership.
    insert into public.app_users (user_id, role, display_name)
    values (p_user_id, 'member', v_name);
  else
    insert into public.app_users (user_id, role, display_name)
    values (p_user_id, 'viewer', v_name);
    if v_alliance is not null then
      insert into public.alliance_memberships (user_id, alliance_id, role)
      values (p_user_id, v_alliance, 'member');
    end if;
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

  perform internal.game_login_save_key(t.game_uid, p_key, t.store);

  update internal.game_login_tickets set user_id = p_user_id where token = p_token;
  return query select v_alliance, v_linked;
end;
$$;

-- -------------------------------------------------- the account's owner's side

-- Each character this account is, and whether it signs in with the game; plus a
-- character that signs in here without being linked (an account made by the
-- game for someone not on a roster of ours).
create function public.my_game_sign_ins()
returns table (game_uid bigint, name text, enabled boolean, made_account boolean,
               last_used_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  with mine as (
    select p.game_uid, p.current_name as name
      from public.user_players up
      join public.players p on p.player_id = up.player_id
     where up.user_id = auth.uid() and p.game_uid is not null
  )
  select coalesce(m.game_uid, g.game_uid),
         coalesce(m.name, (select u.display_name from public.app_users u
                            where u.user_id = auth.uid())),
         g.game_uid is not null,
         coalesce(g.made_account, false),
         g.last_used_at
    from mine m
    full join (select * from internal.game_logins x where x.user_id = auth.uid()) g
      on g.game_uid = m.game_uid
   where auth.uid() is not null
   order by 1;
$$;

create function public.set_game_sign_in(p_game_uid bigint, p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  g internal.game_logins;
begin
  if v_uid is null then
    raise exception 'sign in first' using errcode = '42501';
  end if;
  select * into g from internal.game_logins where game_uid = p_game_uid;

  if coalesce(p_enabled, false) then
    if not exists (select 1 from public.user_players up
                     join public.players p on p.player_id = up.player_id
                    where up.user_id = v_uid and p.game_uid = p_game_uid) then
      raise exception 'that character is not linked to your account' using errcode = '42501';
    end if;
    if g.user_id is not null and g.user_id <> v_uid then
      raise exception 'that character already signs in to another account' using errcode = '23505';
    end if;
    insert into internal.game_logins (game_uid, user_id)
    values (p_game_uid, v_uid)
    on conflict (game_uid) do nothing;
  else
    if g.user_id is distinct from v_uid then
      return;
    end if;
    if g.made_account then
      raise exception 'this account was made with the game and has no other way in'
        using errcode = '22023';
    end if;
    delete from internal.game_logins where game_uid = p_game_uid and user_id = v_uid;
  end if;
end;
$$;

-- ---------------------------------------------------------------------- grants
revoke execute on function internal.game_login_live(uuid) from public, anon, authenticated;
revoke execute on function internal.game_login_roster(bigint) from public, anon, authenticated;
revoke execute on function internal.game_login_save_key(bigint, uuid, text)
  from public, anon, authenticated;

-- The Edge Function's five: the service role only. Signed out, these would be a
-- way to make accounts.
revoke all on function public.game_login_issue(uuid, text) from public, anon, authenticated;
revoke all on function public.game_login_ticket(uuid) from public, anon, authenticated;
revoke all on function public.game_login_move(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.game_login_resolve(uuid, bigint, uuid) from public, anon, authenticated;
revoke all on function public.game_login_attach(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.game_login_issue(uuid, text) to service_role;
grant execute on function public.game_login_ticket(uuid) to service_role;
grant execute on function public.game_login_move(uuid, uuid, text) to service_role;
grant execute on function public.game_login_resolve(uuid, bigint, uuid) to service_role;
grant execute on function public.game_login_attach(uuid, uuid, uuid, text) to service_role;

revoke all on function public.my_game_sign_ins() from public, anon, authenticated;
revoke all on function public.set_game_sign_in(bigint, boolean) from public, anon, authenticated;
grant execute on function public.my_game_sign_ins() to authenticated, service_role;
grant execute on function public.set_game_sign_in(bigint, boolean) to authenticated, service_role;

comment on function public.game_login_resolve(uuid, bigint, uuid) is
  'Spends a game sign-in ticket the store confirmed (0365): existing, taken, new or expired.';
comment on function public.set_game_sign_in(bigint, boolean) is
  'Lets one of the caller''s own characters sign in to this account with the game (0365).';
