-- 0453: narrower_permissions - five checks move to where the right belongs
--
-- 1. The permission grid is an admin's to change. members.manage still covers
--    members: roles, alliance rank, character requests.
-- 2. Turning game sign-in on for a character needs what a scan has needed since
--    0438: something other than the member's own pick saying it is theirs. A
--    linked Gift Center key says so once a code has been claimed with it.
-- 3. The gift sender, its two feeds and the store-reward reader are one set for
--    the whole site, so their switches answer to an admin or to the primary
--    alliance's officers. Each alliance keeps its own auto-claim switch.
-- 4. A picture in a post is read by whoever may read a post that shows it, by
--    who uploaded it, and by admins. It was any member of any alliance here.
-- 5. game_login_admit() counts a visitor's request for a sign-in QR before the
--    store is asked for one; game_login_issue() could only count it afterwards.

-- ---------------------------------------------------------------------------
-- 1. The grid

drop policy manage_write on public.role_permissions;

-- The restrictive alliance_scope_* policies (0200) still apply on top: an admin
-- too writes the alliance on screen's rows and no other's.
create policy admin_write on public.role_permissions
  for all to authenticated
  using ((select public.current_app_role()) = 'admin')
  with check ((select public.current_app_role()) = 'admin');

update public.capabilities
   set description = 'Set a member''s role and alliance rank, and decide character requests.'
 where capability = 'members.manage';

-- ---------------------------------------------------------------------------
-- 2. Game sign-in

-- 0438's, less opted_in: turning it on now needs the confirmation instead of
-- being it. Rows already confirmed stay so.
create or replace function internal.game_login_mark_confirmed()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.made_account then
    new.confirmed := true;
  end if;
  return new;
end;
$$;

-- Turning it off deletes the row that held the answer, and a scan has by then
-- replaced the key that proved it: the opt-out keeps it, or off would be for good.
alter table internal.game_login_opt_outs
  add column confirmed boolean not null default false;

comment on column internal.game_login_opt_outs.confirmed is
  'The character was confirmed as this account''s when it was turned off (0453).';

-- 0438's, reading that too. The sign-in itself still refuses an opted-out character.
-- And a key counts once a code was claimed with it: claims are sent with the key
-- their alliance holds, so one started after the key was saved used this one.
create or replace function internal.game_login_confirmed(p_game_uid bigint, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from internal.game_logins g
                  where g.game_uid = p_game_uid and g.user_id = p_user_id and g.confirmed)
      or exists (select 1 from internal.game_login_opt_outs o
                  where o.game_uid = p_game_uid and o.user_id = p_user_id and o.confirmed)
      or exists (select 1 from public.gift_player_keys k
                   join public.gift_code_claims c
                     on c.alliance_id = k.alliance_id and c.game_uid = k.game_uid
                  where k.game_uid = p_game_uid and k.added_by = p_user_id
                    and c.status in ('done', 'already') and c.started_at > k.updated_at)
      or exists (select 1 from public.player_claims c
                   join public.players p on p.player_id = c.player_id
                  where p.game_uid = p_game_uid and c.user_id = p_user_id
                    and c.status = 'approved' and c.decided_by <> c.user_id);
$$;

-- 0435's body with that one condition added.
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
  v_confirmed boolean;
begin
  if v_uid is null then
    raise exception 'sign in first' using errcode = '42501';
  end if;
  perform internal.game_login_lock(p_game_uid);
  select * into g from internal.game_logins where game_uid = p_game_uid;
  v_mine := exists (select 1 from public.user_players up
                      join public.players p on p.player_id = up.player_id
                     where up.user_id = v_uid and p.game_uid = p_game_uid);
  v_confirmed := internal.game_login_confirmed(p_game_uid, v_uid);

  if coalesce(p_enabled, false) then
    if not v_mine then
      raise exception 'that character is not linked to your account' using errcode = '42501';
    end if;
    if g.user_id is not null and g.user_id <> v_uid then
      raise exception 'that character already signs in to another account' using errcode = '23505';
    end if;
    if not coalesce(g.made_account, false) and not v_confirmed then
      raise exception 'this character''s Gift Center key must claim a code, or an officer approve it, first'
        using errcode = '55000';
    end if;
    delete from internal.game_login_opt_outs where game_uid = p_game_uid and user_id = v_uid;
    insert into internal.game_logins (game_uid, user_id, opted_in, confirmed)
    values (p_game_uid, v_uid, true, true)
    on conflict (game_uid) do update set opted_in = true, confirmed = true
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
    insert into internal.game_login_opt_outs (game_uid, user_id, confirmed)
    values (p_game_uid, v_uid, v_confirmed)
    on conflict (game_uid) do update
      set user_id = excluded.user_id, created_at = now(), confirmed = excluded.confirmed
      where internal.game_login_opt_outs.game_uid = p_game_uid;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. The switches every alliance shares

create function internal.may_switch_gift_sending()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.has_permission('giftcodes.manage')
     and (public.current_app_role() = 'admin'
          or public.active_alliance() is not distinct from public.primary_own_alliance());
$$;

revoke all on function internal.may_switch_gift_sending() from public, anon, authenticated;

create or replace function public.set_gift_runner_enabled(p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not internal.may_switch_gift_sending() then
    raise exception 'only an admin or the main alliance''s officers may switch this'
      using errcode = '42501';
  end if;
  perform internal.set_gift_runner(
    coalesce(p_enabled, false),
    case when coalesce(p_enabled, false) then null else 'turned off by an officer' end);
end;
$$;

create or replace function public.set_gift_site_feed_enabled(p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not internal.may_switch_gift_sending() then
    raise exception 'only an admin or the main alliance''s officers may switch this'
      using errcode = '42501';
  end if;
  if coalesce(p_enabled, false) then
    perform internal.set_gift_site_feed_running(true);
  else
    perform internal.set_gift_site_feed_running(false, 'turned off by an officer');
  end if;
end;
$$;

create or replace function public.set_gift_discord_feed_enabled(p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not internal.may_switch_gift_sending() then
    raise exception 'only an admin or the main alliance''s officers may switch this'
      using errcode = '42501';
  end if;
  if coalesce(p_enabled, false) then
    if not exists (select 1 from internal.gift_discord_feed
                    where channel_id is not null and bot_token is not null) then
      raise exception 'the Discord channel and bot token are not saved yet (runbook: gift-codes)'
        using errcode = '22023';
    end if;
    perform internal.set_gift_discord_feed_running(true);
  else
    perform internal.set_gift_discord_feed_running(false, 'turned off by an officer');
  end if;
end;
$$;

-- 0373's body, the same way.
create or replace function public.set_site_daily_enabled(p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not internal.may_switch_gift_sending() then
    raise exception 'only an admin or the main alliance''s officers may switch this'
      using errcode = '42501';
  end if;
  if coalesce(p_enabled, false) then
    perform internal.set_site_daily_running(true);
  else
    perform internal.set_site_daily_running(false, 'turned off by an officer');
  end if;
end;
$$;

comment on function public.set_gift_runner_enabled(boolean) is
  'Turns the database-side gift sender on or off (0252). Needs giftcodes.manage, as an '
  'admin or with the primary alliance on screen: every alliance shares it (0453).';

-- ---------------------------------------------------------------------------
-- 4. Pictures

-- The two selects run as the reader, so the posts' own policies decide: drafts
-- to writers, and never another alliance's.
drop policy post_images_read on storage.objects;
create policy post_images_read on storage.objects
  for select to authenticated
  using (
    bucket_id = 'post-images'
    and (select public.current_app_role()) in ('member', 'officer', 'admin')
    and (
      (select public.current_app_role()) = 'admin'
      or (storage.foldername(name))[1] = (select auth.uid())::text
      or exists (select 1 from public.announcements a where strpos(a.body, objects.name) > 0)
      or exists (select 1 from public.guides g where strpos(g.body, objects.name) > 0)
    )
  );

-- ---------------------------------------------------------------------------
-- 5. Counting before the store is asked

create table internal.game_login_starts (
  start_id bigint generated always as identity primary key,
  source text,
  created_at timestamptz not null default now()
);

comment on table internal.game_login_starts is
  'Requests for a sign-in QR in the last hour, by the caller hash of 0436 (0453).';

create index game_login_starts_created_idx on internal.game_login_starts (created_at);
alter table internal.game_login_starts enable row level security;
revoke all on internal.game_login_starts from public, anon, authenticated;

-- False rather than an exception: raising would undo the row that counts this
-- request. A refused request is not counted, so waiting a minute is enough.
create function public.game_login_admit(p_source text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- One at a time, or a burst would all read the same count.
  perform pg_advisory_xact_lock(hashtext('game_login_admit'));
  if (select count(*) from internal.game_login_starts
       where created_at > now() - interval '1 minute') >= 300
     or (p_source is not null
         and (select count(*) from internal.game_login_starts
               where created_at > now() - interval '1 minute'
                 and source = left(p_source, 64)) >= 10) then
    return false;
  end if;
  delete from internal.game_login_starts where created_at < now() - interval '1 hour';
  insert into internal.game_login_starts (source) values (left(p_source, 64));
  return true;
end;
$$;

comment on function public.game_login_admit(text) is
  'Whether this caller may ask the store for another sign-in QR now: 10 a minute each, '
  '300 in all. Called by the game-login function before the store (0453).';

revoke all on function public.game_login_admit(text) from public, anon, authenticated;
grant execute on function public.game_login_admit(text) to service_role;
