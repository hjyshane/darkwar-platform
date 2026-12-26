-- 0437: confirmed_game_sign_in - the game signs in only where the character is confirmed
--
-- A member picks their character from a list, and since 0403 a scan with an
-- account's main character signs in to that account by itself. Picking is not
-- proof, so a wrong pick sent the character's own player to somebody else's
-- account. By itself now means: once something other than the pick says the
-- character is this account's. Any one of
--   * the account linked the character's Gift Center key (its QR, scanned in the game);
--   * an officer or admin, not the member, decided the character request;
--   * the account was made by a scan with it;
--   * the owner turned game sign-in on from the account page.
-- Otherwise the scan is refused as 'taken', whose message says to turn it on or
-- ask an officer. Officers and admins still have to turn it on (0435).
--
-- internal.game_logins.confirmed keeps the answer: a scan replaces the key and
-- with it who linked it. Rows a scan wrote before this are confirmed only if one
-- of the above still says so; the others turn it on once.

alter table internal.game_logins
  add column confirmed boolean not null default false;

comment on column internal.game_logins.confirmed is
  'Something other than the member''s own pick says this character is this account''s (0437).';

create function internal.game_login_confirmed(p_game_uid bigint, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from internal.game_logins g
                  where g.game_uid = p_game_uid and g.user_id = p_user_id and g.confirmed)
      or exists (select 1 from public.gift_player_keys k
                  where k.game_uid = p_game_uid and k.added_by = p_user_id)
      or exists (select 1 from public.player_claims c
                   join public.players p on p.player_id = c.player_id
                  where p.game_uid = p_game_uid and c.user_id = p_user_id
                    and c.status = 'approved' and c.decided_by <> c.user_id);
$$;

revoke execute on function internal.game_login_confirmed(bigint, uuid) from public, anon, authenticated;

-- An account made by a scan, and one that turned it on, are confirmed for good:
-- merging accounts (0404) clears made_account but not this.
create function internal.game_login_mark_confirmed()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.made_account or new.opted_in then
    new.confirmed := true;
  end if;
  return new;
end;
$$;

revoke execute on function internal.game_login_mark_confirmed() from public, anon, authenticated;

create trigger game_login_mark_confirmed
  before insert or update on internal.game_logins
  for each row execute function internal.game_login_mark_confirmed();

update internal.game_logins g
   set confirmed = true
 where g.made_account or g.opted_in or internal.game_login_confirmed(g.game_uid, g.user_id);

-- 0435's bodies, each with that one condition added.
create or replace function internal.game_login_main_owner(p_game_uid bigint)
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
     and not internal.game_login_needs_switch(u.user_id)
     and internal.game_login_confirmed(p_game_uid, u.user_id)
     and not exists (select 1 from public.user_players up
                      where up.player_id = p.player_id and up.user_id <> u.user_id)
     and not exists (select 1 from internal.game_login_opt_outs o
                      where o.game_uid = p_game_uid and o.user_id = u.user_id);
$$;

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
         (g.game_uid is not null
           and (g.made_account or g.opted_in
                or (g.confirmed and not internal.game_login_needs_switch(g.user_id))))
           or internal.game_login_main_owner(m.game_uid) is not distinct from auth.uid(),
         coalesce(g.made_account, false),
         g.last_used_at
    from mine m
    full join (select * from internal.game_logins x where x.user_id = auth.uid()) g
      on g.game_uid = m.game_uid
   where auth.uid() is not null
   order by 1;
$$;

comment on function public.game_login_resolve(uuid, bigint, uuid) is
  'Spends a game sign-in ticket the store confirmed (0365): existing, taken, new or expired. '
  'A member''s main character signs in there once confirmed (0437) unless it opted out (0403); '
  'an officer''s or admin''s only once turned on (0435).';
