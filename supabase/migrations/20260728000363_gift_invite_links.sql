-- 0363: invite links - a member links their gift key with no dashboard login.
--
-- Owner, 2026-12-03: an admin makes a link, posts it in Discord, a member opens
-- it, scans the store QR with the game, and their account and key are saved to
-- that alliance's gift list - nothing else asked of them.
--
--   * gift_invites: one per link. Only a SHA-256 of the link's secret is kept
--     (secret_hash, never readable from the API); the secret itself is shown
--     once, to the officer who made it. Per alliance, expires (1-30 days),
--     optionally limited in uses, revocable.
--   * Anyone holding the link may submit a scan (anon): the link is the
--     authority, like any invite. What it can do is narrow: add one account
--     with its key to that alliance's gift list. It reads nothing.
--   * A submitted scan is NOT trusted as sent. The browser says "player P, key
--     K"; before anything is saved the database asks the store itself
--     (getuser.php?uuid=K on that player's store) and saves only when the store
--     answers with player P. So a link cannot be used to overwrite someone's
--     working key with a key that is not theirs.
--   * The check runs from pg_cron + pg_net like the gift sender (0252), but only
--     while there is something to check: a submit schedules the job, and the job
--     unschedules itself when nothing is left.
--
-- Every UPDATE has a WHERE (hosted pg_safeupdate, 0253).

create table public.gift_invites (
  invite_id uuid primary key default gen_random_uuid(),
  alliance_id uuid not null references public.alliances (alliance_id) on delete cascade,
  secret_hash text not null unique,
  label text check (label is null or char_length(label) <= 60),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  max_uses int check (max_uses is null or max_uses between 1 and 1000),
  uses int not null default 0
);

alter table public.gift_invites enable row level security;
revoke all on public.gift_invites from anon, authenticated;
-- Everything but the secret's hash.
grant select (invite_id, alliance_id, label, created_by, created_at, expires_at, revoked_at,
              max_uses, uses)
  on public.gift_invites to authenticated;
grant all on public.gift_invites to service_role;

create policy manager_read on public.gift_invites
  for select to authenticated
  using ((select public.has_permission('giftcodes.manage')));
create policy alliance_scope on public.gift_invites as restrictive
  for select to authenticated
  using (alliance_id is not distinct from (select public.active_alliance()));

comment on table public.gift_invites is
  'Invite links that let a member link their gift key without signing in (0363). Only a '
  'hash of the link''s secret is kept.';

create table internal.gift_invite_links (
  link_id uuid primary key default gen_random_uuid(),
  invite_id uuid not null references public.gift_invites (invite_id) on delete cascade,
  game_uid bigint not null check (game_uid >= 1000000000),
  player_uuid uuid not null,
  store text not null check (store in ('global', 'vn')),
  name text check (name is null or char_length(name) <= 40),
  status text not null default 'pending'
    check (status in ('pending', 'verifying', 'saved', 'refused')),
  request_id bigint,
  sent_at timestamptz,
  error text,
  created_at timestamptz not null default now(),
  settled_at timestamptz
);
create index gift_invite_links_open_idx
  on internal.gift_invite_links (created_at) where status in ('pending', 'verifying');
create index gift_invite_links_invite_idx on internal.gift_invite_links (invite_id, created_at);

revoke all on internal.gift_invite_links from public, anon, authenticated;
alter table internal.gift_invite_links enable row level security;

comment on table internal.gift_invite_links is
  'Scans submitted through an invite link, checked with the store before they are saved (0363).';

-- ------------------------------------------------------------------- helpers
create function internal.gift_invite_secret_hash(p_secret text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(sha256(convert_to(coalesce(p_secret, ''), 'UTF8')), 'hex');
$$;

-- The invite a secret opens, usable or not; null when there is none.
create function internal.gift_invite_by_secret(p_secret text)
returns public.gift_invites
language sql
stable
security definer
set search_path = ''
as $$
  select i.* from public.gift_invites i
   where i.secret_hash = internal.gift_invite_secret_hash(p_secret);
$$;

create function internal.gift_invite_usable(i public.gift_invites)
returns boolean
language sql
stable
set search_path = ''
as $$
  select i.invite_id is not null
     and i.revoked_at is null
     and i.expires_at > now()
     and (i.max_uses is null or i.uses < i.max_uses);
$$;

create function internal.gift_invite_wake()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Idempotent: scheduling a job by name again replaces it.
  perform cron.schedule('gift-invite-verify', '5 seconds',
                        $job$ select internal.gift_invite_tick(); $job$);
end;
$$;

-- ---------------------------------------------------------- officers' side
create function public.create_gift_invite(
  p_label text default null, p_days int default 7, p_max_uses int default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_alliance uuid := public.active_alliance();
  v_secret text;
begin
  if not public.has_permission('giftcodes.manage') then
    raise exception 'not allowed to manage gift codes' using errcode = '42501';
  end if;
  if v_alliance is null then
    raise exception 'no alliance on screen' using errcode = '22023';
  end if;
  if p_days is null or p_days not between 1 and 30 then
    raise exception 'an invite lasts 1 to 30 days' using errcode = '22023';
  end if;
  if p_max_uses is not null and p_max_uses not between 1 and 1000 then
    raise exception 'an invite is used 1 to 1000 times, or without limit' using errcode = '22023';
  end if;
  if p_label is not null and char_length(btrim(p_label)) > 60 then
    raise exception 'a label is at most 60 characters' using errcode = '22023';
  end if;

  -- 2 x 122 random bits; only its hash is stored.
  v_secret := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.gift_invites (alliance_id, secret_hash, label, expires_at, max_uses, created_by)
  values (v_alliance, internal.gift_invite_secret_hash(v_secret), nullif(btrim(p_label), ''),
          now() + make_interval(days => p_days), p_max_uses, auth.uid());
  return v_secret;
end;
$$;

create function public.revoke_gift_invite(p_invite_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.has_permission('giftcodes.manage') then
    raise exception 'not allowed to manage gift codes' using errcode = '42501';
  end if;
  update public.gift_invites
     set revoked_at = now()
   where invite_id = p_invite_id
     and alliance_id = public.active_alliance()
     and revoked_at is null;
end;
$$;

-- ------------------------------------------------- the member's side (anon)
create function public.gift_invite_info(p_secret text)
returns table (alliance_name text, label text, expires_at timestamptz, usable boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  i public.gift_invites;
begin
  i := internal.gift_invite_by_secret(p_secret);
  if i.invite_id is null then
    return;
  end if;
  return query
  select a.current_name, i.label, i.expires_at, internal.gift_invite_usable(i)
    from public.alliances a where a.alliance_id = i.alliance_id;
end;
$$;

create function public.submit_gift_invite_scan(
  p_secret text, p_game_uid bigint, p_uuid uuid, p_store text, p_name text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  i public.gift_invites;
  v_link uuid;
begin
  i := internal.gift_invite_by_secret(p_secret);
  if not coalesce(internal.gift_invite_usable(i), false) then
    raise exception 'this invite link is not valid: expired, used up or withdrawn'
      using errcode = '22023';
  end if;
  if p_game_uid is null or p_game_uid < 1000000000 or p_uuid is null
     or coalesce(p_store, '') not in ('global', 'vn') then
    raise exception 'a scan is a player ID, a key and a store' using errcode = '22023';
  end if;
  -- One link may be shared widely, but not hammered.
  if (select count(*) from internal.gift_invite_links l
       where l.invite_id = i.invite_id and l.created_at > now() - interval '1 hour') >= 200 then
    raise exception 'too many scans through this link just now; try again later'
      using errcode = '22023';
  end if;

  -- The same player scanning twice while the first is still being checked.
  select l.link_id into v_link from internal.gift_invite_links l
   where l.invite_id = i.invite_id and l.game_uid = p_game_uid
     and l.player_uuid = p_uuid and l.status in ('pending', 'verifying');
  if v_link is not null then
    return v_link;
  end if;

  insert into internal.gift_invite_links (invite_id, game_uid, player_uuid, store, name)
  values (i.invite_id, p_game_uid, p_uuid, p_store, left(nullif(btrim(p_name), ''), 40))
  returning link_id into v_link;
  perform internal.gift_invite_wake();
  return v_link;
end;
$$;

create function public.gift_invite_scan_status(p_secret text, p_link_id uuid)
returns table (status text, error text, name text)
language sql
stable
security definer
set search_path = ''
as $$
  select l.status, l.error, l.name
    from internal.gift_invite_links l
    join public.gift_invites i on i.invite_id = l.invite_id
   where l.link_id = p_link_id
     and i.secret_hash = internal.gift_invite_secret_hash(p_secret);
$$;

-- ---------------------------------------------------- checking with the store
create function internal.gift_invite_save(p_link_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  l internal.gift_invite_links;
  v_alliance uuid;
begin
  select * into l from internal.gift_invite_links where link_id = p_link_id;
  select alliance_id into v_alliance from public.gift_invites where invite_id = l.invite_id;

  -- Not on the roster (an alt, another alliance's player): a saved ID.
  insert into public.gift_extra_players (alliance_id, game_uid, label, added_by)
  select v_alliance, l.game_uid, l.name, null
   where not exists (select 1 from public.alliance_roster_latest r
                      where r.alliance_id = v_alliance and r.game_uid = l.game_uid)
  on conflict (alliance_id, game_uid) do nothing;

  insert into public.gift_player_keys (alliance_id, game_uid, player_uuid, added_by, store)
  values (v_alliance, l.game_uid, l.player_uuid, null, l.store)
  on conflict (alliance_id, game_uid) do update
    set player_uuid = excluded.player_uuid, updated_at = now(), added_by = null,
        expired_at = null, store = excluded.store
    where public.gift_player_keys.alliance_id = v_alliance;

  update public.gift_invites set uses = uses + 1 where invite_id = l.invite_id;
  update internal.gift_invite_links
     set status = 'saved', settled_at = now(), error = null
   where link_id = p_link_id;
end;
$$;

-- One store answer for a scan being checked. Saved only when the store says the
-- key logs in as that very player.
create function internal.gift_invite_settle(
  p_link_id uuid, p_status int, p_content text, p_timed_out boolean)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  l internal.gift_invite_links;
  i public.gift_invites;
  v_body jsonb;
  v_reason text;
begin
  select * into l from internal.gift_invite_links
   where link_id = p_link_id and status = 'verifying' for update;
  if not found then
    return null;
  end if;

  if p_timed_out or p_status is null then
    v_reason := 'the store did not answer; scan again';
  elsif p_status <> 200 then
    v_reason := 'the store answered HTTP ' || p_status || '; scan again';
  else
    begin
      v_body := p_content::jsonb;
    exception when others then
      v_body := null;
    end;
    if jsonb_typeof(v_body) = 'object'
       and (v_body ->> 'code') = '0'
       and (v_body -> 'result' ->> 'token') = l.game_uid::text then
      -- Asked again now, not at submit: a link withdrawn, expired or filled
      -- while this scan waited saves nothing. The lock keeps two scans settled
      -- at once from both taking the last use.
      select * into i from public.gift_invites
       where invite_id = l.invite_id for update;
      if coalesce(internal.gift_invite_usable(i), false) then
        perform internal.gift_invite_save(p_link_id);
        return 'saved';
      end if;
      v_reason := 'this invite link was withdrawn, expired or used up meanwhile';
    else
      v_reason := 'the store did not confirm this login; scan again';
    end if;
  end if;

  update internal.gift_invite_links
     set status = 'refused', settled_at = now(), error = v_reason
   where link_id = p_link_id;
  return 'refused';
end;
$$;

create function internal.gift_invite_http_get(p_store text, p_uuid uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- plpgsql so the body is not resolved at creation (the pgTAP harness has no
  -- pg_net). The same call the store's own page makes after a scan.
  return net.http_get(
    url := case p_store
             when 'vn' then 'https://store-vn.darkwar-survival.com/getuser.php'
             else 'https://pay.darkwar-survival.com/getuser.php'
           end,
    params := jsonb_build_object('uuid', p_uuid::text),
    headers := jsonb_build_object('User-Agent', 'Mozilla/5.0'),
    timeout_milliseconds := 20000);
end;
$$;

-- Every 5 seconds while something waits: settle answers, give up on silence,
-- ask about new scans, and stop when nothing is left.
create function internal.gift_invite_tick()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_done int := 0;
begin
  for r in
    select l.link_id, resp.status_code, resp.content, resp.timed_out
      from internal.gift_invite_links l
      join net._http_response resp on resp.id = l.request_id
     where l.status = 'verifying'
  loop
    perform internal.gift_invite_settle(r.link_id, r.status_code, r.content, r.timed_out);
    v_done := v_done + 1;
  end loop;

  update internal.gift_invite_links
     set status = 'refused', settled_at = now(), error = 'the store did not answer; scan again'
   where status = 'verifying' and sent_at < now() - interval '2 minutes';

  for r in
    select l.link_id, l.store, l.player_uuid
      from internal.gift_invite_links l
     where l.status = 'pending'
     order by l.created_at
     limit 10
     for update skip locked
  loop
    update internal.gift_invite_links
       set status = 'verifying', sent_at = now(),
           request_id = internal.gift_invite_http_get(r.store, r.player_uuid)
     where link_id = r.link_id;
  end loop;

  -- Off when idle; unscheduled first and checked after, so a scan submitted in
  -- between still finds the job scheduled again.
  if not exists (select 1 from internal.gift_invite_links
                  where status in ('pending', 'verifying')) then
    begin
      perform cron.unschedule('gift-invite-verify');
    exception when others then
      null;
    end;
    if exists (select 1 from internal.gift_invite_links
                where status in ('pending', 'verifying')) then
      perform internal.gift_invite_wake();
    end if;
  end if;
  return v_done;
end;
$$;

-- ---------------------------------------------------------------------- grants
revoke execute on function internal.gift_invite_secret_hash(text) from public, anon, authenticated;
revoke execute on function internal.gift_invite_by_secret(text) from public, anon, authenticated;
revoke execute on function internal.gift_invite_usable(public.gift_invites) from public, anon, authenticated;
revoke execute on function internal.gift_invite_wake() from public, anon, authenticated;
revoke execute on function internal.gift_invite_save(uuid) from public, anon, authenticated;
revoke execute on function internal.gift_invite_settle(uuid, int, text, boolean) from public, anon, authenticated;
revoke execute on function internal.gift_invite_http_get(text, uuid) from public, anon, authenticated;
revoke execute on function internal.gift_invite_tick() from public, anon, authenticated;

revoke all on function public.create_gift_invite(text, int, int) from public, anon, authenticated;
revoke all on function public.revoke_gift_invite(uuid) from public, anon, authenticated;
grant execute on function public.create_gift_invite(text, int, int) to authenticated, service_role;
grant execute on function public.revoke_gift_invite(uuid) to authenticated, service_role;

-- The member's three: reachable signed out, by design (the link is the authority).
revoke all on function public.gift_invite_info(text) from public;
revoke all on function public.submit_gift_invite_scan(text, bigint, uuid, text, text) from public;
revoke all on function public.gift_invite_scan_status(text, uuid) from public;
grant execute on function public.gift_invite_info(text) to anon, authenticated, service_role;
grant execute on function public.submit_gift_invite_scan(text, bigint, uuid, text, text)
  to anon, authenticated, service_role;
grant execute on function public.gift_invite_scan_status(text, uuid) to anon, authenticated, service_role;
