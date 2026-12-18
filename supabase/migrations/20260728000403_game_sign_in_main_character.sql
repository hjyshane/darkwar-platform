-- 0403: a scan of an account's MAIN character signs in to that account.
--
-- Owner, 2026-12-18: people who made their account with email, Google or
-- Discord and then scanned with the game were refused (0365 'taken') and had to
-- sign in the old way and turn game sign-in on from the account page before the
-- scan worked. Owner's choice: the account's main character (app_users.player_id,
-- the first character a claim links, unique per 0066) signs in without that step.
-- Any other character linked to an account is still refused until its owner turns
-- it on - those are the farms and shared characters 0365's rule was for.
--
-- The first such scan writes the internal.game_logins row, exactly as turning it
-- on from the account page would (made_account false), so last_used_at is kept and
-- the switch shows it on.
--
-- THE SWITCH STILL MEANS SOMETHING. Turning game sign-in off for the main
-- character must survive the next scan, or the checkbox would lie. Turning it off
-- records an opt-out (internal.game_login_opt_outs) for that account; the main
-- character is only signed in automatically when its account has not opted out.
-- Turning it back on clears it. The opt-out names the account, so a character
-- that later belongs to someone else is not held by the old owner's choice.
--
-- my_game_sign_ins reports the main character as on unless opted out, since a
-- scan would sign it in.
--
-- TWO THINGS 0365 COULD AFFORD AND THIS CANNOT (review, 12-18):
--   * A scan and the owner turning it off at the same moment: the scan saw no
--     opt-out, the owner's delete found no row yet, then the scan wrote one -
--     opted out and signed in forever. Both functions now take one advisory lock
--     per character, so one waits for the other.
--   * A row outliving the link: a row signs in to its account even after the
--     character was unlinked and given to someone else. Rare while rows were
--     opt-in; every main-character scan makes one now. Resolve drops a row whose
--     account no longer holds the character before reading it - except rows of
--     accounts the game made, which have no other way in.
--
-- Every UPDATE has a WHERE (hosted pg_safeupdate, 0253).

create table internal.game_login_opt_outs (
  game_uid bigint primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

revoke all on internal.game_login_opt_outs from public, anon, authenticated;
alter table internal.game_login_opt_outs enable row level security;

comment on table internal.game_login_opt_outs is
  'Main characters whose account turned game sign-in off (0403): not signed in automatically.';

-- The account this character is the main character of, when a scan may sign in
-- there without the switch: that account has not turned game sign-in off for it.
-- Null otherwise. 0193's mirror keeps app_users.player_id linked to the same
-- account in user_players; the user_players check only refuses, should that
-- ever drift, rather than signing in to an account the character left.
create function internal.game_login_main_owner(p_game_uid bigint)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select u.user_id
    from public.app_users u
    join public.players p on p.player_id = u.player_id
   where p.game_uid = p_game_uid
     and not exists (select 1 from public.user_players up
                      where up.player_id = p.player_id and up.user_id <> u.user_id)
     and not exists (select 1 from internal.game_login_opt_outs o
                      where o.game_uid = p_game_uid and o.user_id = u.user_id);
$$;

revoke execute on function internal.game_login_main_owner(bigint) from public, anon, authenticated;

-- One lock per character for the length of the transaction: a scan and the
-- owner's switch never interleave.
create function internal.game_login_lock(p_game_uid bigint)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  select pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('game_login:' || p_game_uid::text, 0));
$$;

revoke execute on function internal.game_login_lock(bigint) from public, anon, authenticated;

-- 0365's body, plus the lock, the stale-row drop and the main-character branch.
create or replace function public.game_login_resolve(p_token uuid, p_game_uid bigint, p_key uuid)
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

  select g.user_id into v_user from internal.game_logins g where g.game_uid = p_game_uid;
  if v_user is null then
    v_user := internal.game_login_main_owner(p_game_uid);
    if v_user is not null then
      insert into internal.game_logins (game_uid, user_id, made_account)
      values (p_game_uid, v_user, false)
      on conflict (game_uid) do nothing;
      -- A row that was already there (a race) wins; sign in where it points.
      select g.user_id into v_user from internal.game_logins g where g.game_uid = p_game_uid;
    end if;
  end if;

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

-- 0365's body; a main character not opted out reads as on.
create or replace function public.my_game_sign_ins()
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
         g.game_uid is not null
           or internal.game_login_main_owner(m.game_uid) is not distinct from auth.uid(),
         coalesce(g.made_account, false),
         g.last_used_at
    from mine m
    full join (select * from internal.game_logins x where x.user_id = auth.uid()) g
      on g.game_uid = m.game_uid
   where auth.uid() is not null
   order by 1;
$$;

-- 0365's body, under the lock; turning off also records the opt-out, turning on
-- clears it.
create or replace function public.set_game_sign_in(p_game_uid bigint, p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  g internal.game_logins;
  v_mine boolean;
begin
  if v_uid is null then
    raise exception 'sign in first' using errcode = '42501';
  end if;
  perform internal.game_login_lock(p_game_uid);
  select * into g from internal.game_logins where game_uid = p_game_uid;
  v_mine := exists (select 1 from public.user_players up
                      join public.players p on p.player_id = up.player_id
                     where up.user_id = v_uid and p.game_uid = p_game_uid);

  if coalesce(p_enabled, false) then
    if not v_mine then
      raise exception 'that character is not linked to your account' using errcode = '42501';
    end if;
    if g.user_id is not null and g.user_id <> v_uid then
      raise exception 'that character already signs in to another account' using errcode = '23505';
    end if;
    delete from internal.game_login_opt_outs where game_uid = p_game_uid and user_id = v_uid;
    insert into internal.game_logins (game_uid, user_id)
    values (p_game_uid, v_uid)
    on conflict (game_uid) do nothing;
  else
    if g.user_id is not null and g.user_id <> v_uid then
      return;
    end if;
    if g.made_account then
      raise exception 'this account was made with the game and has no other way in'
        using errcode = '22023';
    end if;
    if g.user_id is null and not v_mine then
      return;
    end if;
    delete from internal.game_logins where game_uid = p_game_uid and user_id = v_uid;
    insert into internal.game_login_opt_outs (game_uid, user_id)
    values (p_game_uid, v_uid)
    on conflict (game_uid) do update
      set user_id = excluded.user_id, created_at = now()
      where internal.game_login_opt_outs.game_uid = p_game_uid;
  end if;
end;
$$;

comment on function public.game_login_resolve(uuid, bigint, uuid) is
  'Spends a game sign-in ticket the store confirmed (0365): existing, taken, new or expired. '
  'An account''s main character signs in there unless it opted out (0403).';
