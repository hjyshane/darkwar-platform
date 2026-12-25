-- 0435: staff_game_sign_in - officers and admins turn game sign-in on themselves
--
-- Since 0403 an account's main character signs in to it with the game unless
-- its owner turned that off. For an account that manages others the default is
-- now the other way round: no character signs in until the owner turns it on
-- from the account page. Members keep 0403's behaviour.
--
-- internal.game_logins.opted_in records that the owner turned it on. A row a
-- scan wrote does not count, and rows from before this migration cannot be told
-- apart, so officers and admins turn it on once more.
--
-- The role is read at each scan: a member who becomes an officer needs the
-- switch from then on. An account the game made has no other way in, so its own
-- character always signs in, whatever the role.

alter table internal.game_logins
  add column opted_in boolean not null default false;

comment on column internal.game_logins.opted_in is
  'The owner turned game sign-in on from the account page (0435); false for a row a scan wrote.';

-- An officer of any alliance, or any role above member on the account itself.
create function internal.game_login_needs_switch(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.app_users u
                  where u.user_id = p_user_id and u.role not in ('member', 'viewer'))
      or exists (select 1 from public.alliance_memberships m
                  where m.user_id = p_user_id and m.role <> 'member');
$$;

revoke execute on function internal.game_login_needs_switch(uuid) from public, anon, authenticated;

-- 0403's bodies, each with that one condition added.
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
     and (g.made_account or g.opted_in or not internal.game_login_needs_switch(g.user_id));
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
           and (g.made_account or g.opted_in or not internal.game_login_needs_switch(g.user_id)))
           or internal.game_login_main_owner(m.game_uid) is not distinct from auth.uid(),
         coalesce(g.made_account, false),
         g.last_used_at
    from mine m
    full join (select * from internal.game_logins x where x.user_id = auth.uid()) g
      on g.game_uid = m.game_uid
   where auth.uid() is not null
   order by 1;
$$;

-- Turning it on marks the row, also one a scan had already written.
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
    insert into internal.game_logins (game_uid, user_id, opted_in)
    values (p_game_uid, v_uid, true)
    on conflict (game_uid) do update set opted_in = true
      where internal.game_logins.user_id = v_uid;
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
  'A member''s main character signs in there unless it opted out (0403); an officer''s or '
  'admin''s only once turned on (0435).';
