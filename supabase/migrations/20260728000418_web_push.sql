-- 0418: web push - a member's own phone says their base is being hit,
-- a rally is on its way, or their shield is ending or down, without Discord.
--
-- Owner, 2026-12-22: Discord is blocked in some members' countries, SMS is not
-- free anywhere it matters, so the browser's own push service carries it.
--
-- WHY NOT A SECOND CHANNEL ON notification_outbox. 0367 and 0398 skip a
-- character whose account has no Discord id, and 0397 an alliance with no
-- Discord channel: exactly the members this is for. So the detector here is its
-- own, over the characters of accounts with a device turned on, and needs no
-- Discord setting. The rules are those migrations' rules; when one changes
-- there, look here (docs/runbooks/web-push.md).
--
-- WHAT IT SENDS, each minute, about the account's own characters that are on
-- a roster of ours:
--   * rally          a rally on the base that has not set off yet - at once;
--   * attack         new hits, the newest under 5 minutes old, at most one
--                    message in ten minutes per character. Scouts say nothing;
--   * shield_ending  the member's own steps (shield_alerts), else 60 and 10
--                    minutes, for a shield whose END falls in the kill day - so
--                    the hour's warning for one ending at 02:10 goes out before
--                    the day starts, which is when it is worth having;
--   * shield_down    0398: seen twice without the shield it had.
-- Rally and attack go out every day (owner, 2026-12-22), unlike 0397's Discord
-- alert, which stays on the kill day. The shield ones keep to the kill day
-- (Saturday 02:00 to Sunday 02:00 UTC, internal.is_kill_day): on other days most
-- bases stand open on purpose, and alerts about that get the lot switched off.
--
-- WHO DELIVERS. A push must be encrypted for its device and signed with a P-256
-- key, which Postgres cannot do. The Edge Function `push` does it: the
-- 'push-alerts' cron calls it (pg_net) when something waits, and it claims the
-- rows, sends, and settles them. It makes the signing key itself on its first
-- call and keeps it here, with its own address, so there is nothing to paste.
-- Until it is deployed no device can turn alerts on, and nothing is queued.
--
-- ITS OWN CRON JOB. alerts-detect runs its detectors in one statement, where one
-- error stops every Discord alert. This cannot do that to them.
--
-- THE TEXT is the device's: the message carries what happened, and the page
-- leaves the member's language in the browser for the service worker (push-sw.js).
--
-- Not here: SMS, shields on other days of the week, other members' bases, a per-kind
-- switch, and anything for officers.
--
-- Every UPDATE and DELETE has a WHERE (hosted pg_safeupdate, 0253).

-- ------------------------------------------------------------------ tables
-- In `internal`: the API does not serve it. An endpoint is a capability to
-- message a phone, so not even its owner reads it back.

create table internal.push_config (
  only_row boolean primary key default true check (only_row),
  -- What the cron shows the function, so a stranger cannot make it run.
  tick_secret text not null
    default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  function_url text,
  vapid_public text,
  vapid_private jsonb,
  constraint push_config_whole check (
    (vapid_public is null) = (vapid_private is null)
    and (vapid_public is null) = (function_url is null))
);
insert into internal.push_config default values;

create table internal.push_subscriptions (
  subscription_id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now(),
  last_ok_at timestamptz,
  last_error text
);
create index push_subscriptions_user_idx on internal.push_subscriptions (user_id);

create table internal.push_messages (
  message_id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  player_id uuid references public.players (player_id) on delete cascade,
  kind text not null
    check (kind in ('rally', 'attack', 'shield_ending', 'shield_down', 'test')),
  idempotency_key text not null unique,
  data jsonb not null,
  -- shield_*: the step ('60', '0', 'down') and the shield's end, for "told already".
  alarm_step text,
  anchor_at timestamptz,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index push_messages_player_idx on internal.push_messages (player_id, kind, created_at desc);
create index push_messages_created_idx on internal.push_messages (created_at);
create index push_messages_user_idx on internal.push_messages (user_id);

create table internal.push_deliveries (
  message_id bigint not null references internal.push_messages (message_id) on delete cascade,
  subscription_id uuid not null
    references internal.push_subscriptions (subscription_id) on delete cascade,
  attempts int not null default 0,
  claimed_at timestamptz,
  sent_at timestamptz,
  last_error text,
  primary key (message_id, subscription_id)
);
create index push_deliveries_waiting_idx on internal.push_deliveries (message_id)
  where sent_at is null;
create index push_deliveries_subscription_idx on internal.push_deliveries (subscription_id);

create table internal.push_attack_notices (
  player_id uuid not null references public.players (player_id) on delete cascade,
  snapshot_id uuid not null
    references public.world_attack_marches (snapshot_id) on delete cascade,
  noticed_at timestamptz not null,
  primary key (player_id, snapshot_id)
);
create index push_attack_notices_snapshot_idx on internal.push_attack_notices (snapshot_id);

alter table internal.push_config enable row level security;
alter table internal.push_subscriptions enable row level security;
alter table internal.push_messages enable row level security;
alter table internal.push_deliveries enable row level security;
alter table internal.push_attack_notices enable row level security;
revoke all on internal.push_config, internal.push_subscriptions, internal.push_messages,
  internal.push_deliveries, internal.push_attack_notices from public, anon, authenticated;

-- One delivery per device the account has now. A device added later is not
-- told about what was said before it.
create function internal.push_fan_out()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into internal.push_deliveries (message_id, subscription_id)
  select new.message_id, s.subscription_id
    from internal.push_subscriptions s
   where s.user_id = new.user_id
     -- A test is for the device that asked.
     and (new.kind <> 'test' or s.subscription_id::text = new.data ->> 'subscription');
  return null;
end;
$$;

create trigger push_messages_fan_out
  after insert on internal.push_messages
  for each row execute function internal.push_fan_out();

-- --------------------------------------------------------------- detection

-- The characters watched: linked to an account with a device on, and on a
-- roster of ours (a departed member's base is not ours to report on).
create function internal.push_watched()
returns table (
  player_id uuid, user_id uuid, game_uid bigint, name text,
  alliance_id uuid, alliance_code text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.player_id, up.user_id, p.game_uid, p.current_name, a.alliance_id, a.current_code
    from (select distinct s.user_id from internal.push_subscriptions s) d
    join public.user_players up on up.user_id = d.user_id
    join public.players p on p.player_id = up.player_id
    cross join lateral (select internal.shield_alert_alliance(p.player_id) as alliance_id) ro
    join public.alliances a on a.alliance_id = ro.alliance_id
$$;

-- "Leader [WKD] #585", plain: a notification draws no markdown.
create function internal.push_owner(p_name text, p_uid bigint, p_code text, p_server int)
returns text
language sql
immutable
set search_path = ''
as $$
  select coalesce(nullif(btrim(p_name), ''), 'UID ' || p_uid)
    || coalesce(' [' || nullif(btrim(p_code), '') || ']', '')
    || coalesce(' #' || p_server, '')
$$;

-- 0397's rules, on every day of the week. p_now is the clock, as there.
create function internal.detect_push_attacks(p_now timestamptz default now())
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_written int := 0;
begin
  with cities as materialized (
    select w.*, c.city_uuid
      from internal.push_watched() w
      cross join lateral (
        select internal.city_object_id(x.raw) as city_uuid
          from public.world_city_snapshots x
         where x.game_uid = w.game_uid
         order by x.captured_at desc
         limit 1
      ) c
     where c.city_uuid is not null
  ),
  legs as materialized (
    select c.player_id, m.snapshot_id, m.kind, m.captured_at, m.ends_at, m.owner_game_uid,
           internal.push_owner(m.owner_name, m.owner_game_uid,
                               m.owner_alliance_code, m.owner_server_id) as owner
      from cities c
      join public.world_attack_marches m
        on m.target_uuid = c.city_uuid
       and m.captured_at > p_now - interval '15 minutes'
       and m.captured_at <= p_now
     where m.kind in ('attack', 'rally')
       -- A rally that has set off already is no warning.
       and (m.kind = 'attack' or m.ends_at is null or m.ends_at > p_now)
       and m.owner_alliance_code is distinct from c.alliance_code
       and not exists (
         select 1 from public.alliance_roster_latest r
          where r.alliance_id = c.alliance_id and r.game_uid = m.owner_game_uid)
       and not exists (
         select 1 from internal.push_attack_notices n
          where n.player_id = c.player_id and n.snapshot_id = m.snapshot_id)
  ),
  per_member as materialized (
    select c.player_id, c.user_id, c.name,
           count(*) filter (where l.kind = 'attack')::int as attacks,
           count(*) filter (where l.kind = 'rally')::int as rallies,
           max(l.captured_at) filter (where l.kind = 'attack') as last_attack,
           (array_agg(l.snapshot_id order by l.captured_at desc, l.snapshot_id))[1] as newest_id,
           (array_agg(l.ends_at order by l.ends_at nulls last, l.captured_at)
              filter (where l.kind = 'rally'))[1] as rally_at,
           (array_agg(l.owner order by l.ends_at nulls last, l.captured_at)
              filter (where l.kind = 'rally'))[1] as rally_by,
           (array_agg(l.owner order by l.captured_at desc, l.snapshot_id)
              filter (where l.kind = 'attack'))[1] as attack_by
      from cities c
      join legs l on l.player_id = c.player_id
     group by c.player_id, c.user_id, c.name
  ),
  ready as materialized (
    select p.*
      from per_member p
     where p.rallies > 0
        or (p.last_attack > p_now - interval '5 minutes'
            and not exists (
              select 1 from internal.push_attack_notices n
               where n.player_id = p.player_id
                 and n.noticed_at > p_now - interval '10 minutes'))
  ),
  noted as (
    insert into internal.push_attack_notices (player_id, snapshot_id, noticed_at)
    select l.player_id, l.snapshot_id, p_now
      from legs l
      join ready r on r.player_id = l.player_id
    on conflict do nothing
  )
  insert into internal.push_messages
    (user_id, player_id, kind, idempotency_key, data, created_at, expires_at)
  select r.user_id, r.player_id,
         case when r.rallies > 0 then 'rally' else 'attack' end,
         'attack:' || r.player_id || ':' || r.newest_id,
         jsonb_build_object(
           'name', r.name,
           'by', case when r.rallies > 0 then r.rally_by else r.attack_by end,
           'count', case when r.rallies > 0 then r.rallies else r.attacks end,
           'at', extract(epoch from case when r.rallies > 0 then r.rally_at
                                         else r.last_attack end)::bigint),
         p_now,
         case when r.rallies > 0 then coalesce(r.rally_at, p_now + interval '5 minutes')
              else p_now + interval '10 minutes' end
    from ready r
  on conflict (idempotency_key) do nothing;

  get diagnostics v_written = row_count;
  return v_written;
end;
$$;

-- 0367's rules, for a shield whose end falls in the kill day.
create function internal.detect_push_shield_ending(p_now timestamptz default now())
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_written int := 0;
begin
  -- Nothing can be due unless a kill day is on or starts within a day (the
  -- longest step), or ended within the 15-minute window.
  if not (internal.is_kill_day(p_now)
          or internal.is_kill_day(p_now + interval '1 day')
          or internal.is_kill_day(p_now - interval '15 minutes')) then
    return 0;
  end if;

  with due as materialized (
    select distinct on (w.player_id)
           w.player_id, w.user_id, w.name, c.shield_end_at, st.step,
           c.shield_end_at - make_interval(mins => st.step) as fire_at
      from internal.push_watched() w
      left join public.shield_alerts s
        on s.player_id = w.player_id and s.user_id = w.user_id
      cross join lateral (
        select x.shield_end_at, x.captured_at
          from public.world_city_snapshots x
         where x.game_uid = w.game_uid
           and x.captured_at <= p_now
         order by x.captured_at desc
         limit 1
      ) c
      cross join lateral unnest(coalesce(s.steps, '{60,10}'::int[])) as st(step)
     where c.shield_end_at > c.captured_at
       and internal.is_kill_day(c.shield_end_at)
       and c.shield_end_at - make_interval(mins => st.step) <= p_now
       and c.shield_end_at - make_interval(mins => st.step) > p_now - interval '15 minutes'
       and (st.step = 0 or c.shield_end_at > p_now)
     order by w.player_id, c.shield_end_at - make_interval(mins => st.step) desc
  )
  insert into internal.push_messages
    (user_id, player_id, kind, idempotency_key, data, alarm_step, anchor_at,
     created_at, expires_at)
  select d.user_id, d.player_id, 'shield_ending',
         'shield:' || d.player_id || ':' || d.step || ':'
           || extract(epoch from d.shield_end_at)::bigint,
         jsonb_build_object('name', d.name, 'at', extract(epoch from d.shield_end_at)::bigint),
         d.step::text, d.shield_end_at, p_now,
         case when d.step = 0 then d.fire_at + interval '15 minutes'
              else least(d.fire_at + interval '15 minutes', d.shield_end_at) end
    from due d
   where not exists (
     select 1 from internal.push_messages m
      where m.player_id = d.player_id
        and m.kind = 'shield_ending'
        and m.alarm_step = d.step::text
        and m.anchor_at > d.shield_end_at - interval '2 minutes'
        and m.anchor_at < d.shield_end_at + interval '2 minutes')
  on conflict (idempotency_key) do nothing;

  get diagnostics v_written = row_count;
  return v_written;
end;
$$;

-- 0398's rules. The record of the last shielded sighting is shared with it: the
-- same fact about the same base, whoever watches.
create function internal.detect_push_shield_down(p_now timestamptz default now())
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_written int := 0;
begin
  insert into internal.shield_last_up as k (player_id, shield_end_at, seen_at)
  select w.player_id, n.shield_end_at, n.captured_at
    from internal.push_watched() w
    cross join lateral (
      select x.captured_at, x.shield_end_at
        from public.world_city_snapshots x
       where x.game_uid = w.game_uid
         and x.captured_at <= p_now
       order by x.captured_at desc
       limit 1
    ) n
   where n.shield_end_at > n.captured_at
  on conflict (player_id) do update
     set shield_end_at = excluded.shield_end_at,
         seen_at = excluded.seen_at
   where k.seen_at < excluded.seen_at;

  if not internal.is_kill_day(p_now) then
    return 0;
  end if;

  with open_now as materialized (
    select w.*, n.captured_at as seen_at
      from internal.push_watched() w
      cross join lateral (
        select x.captured_at, x.shield_end_at
          from public.world_city_snapshots x
         where x.game_uid = w.game_uid
           and x.captured_at <= p_now
         order by x.captured_at desc
         limit 1
      ) n
     where (n.shield_end_at is null or n.shield_end_at <= n.captured_at)
       and n.captured_at > p_now - interval '15 minutes'
  ),
  lost as materialized (
    select o.*, u.captured_at as up_at, u.shield_end_at
      from open_now o
      cross join lateral (
        select h.captured_at, h.shield_end_at
          from (
            select x.captured_at, x.shield_end_at
              from public.world_city_snapshots x
             where x.game_uid = o.game_uid
               and x.captured_at < o.seen_at
               and x.captured_at > p_now - interval '7 days'
               and x.shield_end_at > x.captured_at
             order by x.captured_at desc
             limit 1
          ) h
        union all
        select k.seen_at, k.shield_end_at
          from internal.shield_last_up k
         where k.player_id = o.player_id
           and k.seen_at < o.seen_at
           and k.seen_at > p_now - interval '7 days'
        order by 1 desc
        limit 1
      ) u
  ),
  confirmed as materialized (
    select l.*, d.down_at
      from lost l
      cross join lateral (
        select min(x.captured_at) as down_at, count(distinct x.captured_at) as sightings
          from public.world_city_snapshots x
         where x.game_uid = l.game_uid
           and x.captured_at > l.up_at
           and x.captured_at <= l.seen_at
      ) d
     where d.sightings >= 2
  )
  insert into internal.push_messages
    (user_id, player_id, kind, idempotency_key, data, alarm_step, anchor_at,
     created_at, expires_at)
  select c.user_id, c.player_id, 'shield_down',
         'shield_down:' || c.player_id || ':' || extract(epoch from c.shield_end_at)::bigint,
         jsonb_build_object('name', c.name, 'at', extract(epoch from c.down_at)::bigint),
         'down', c.shield_end_at, p_now, p_now + interval '30 minutes'
    from confirmed c
   where not exists (
     select 1 from internal.push_messages m
      where m.player_id = c.player_id
        and m.kind in ('shield_down', 'shield_ending')
        and m.alarm_step in ('down', '0')
        and m.anchor_at > c.shield_end_at - interval '2 minutes'
        and m.anchor_at < c.shield_end_at + interval '2 minutes')
     and not exists (
     select 1 from internal.push_messages m
      where m.player_id = c.player_id
        and m.kind = 'shield_down'
        and m.created_at > p_now - interval '10 minutes'
        and m.created_at <= p_now)
  on conflict (idempotency_key) do nothing;

  get diagnostics v_written = row_count;
  return v_written;
end;
$$;

-- ---------------------------------------------------------------- delivery

-- Wake the function when something waits. True when it was called.
create function internal.push_kick()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_config internal.push_config;
begin
  select * into v_config from internal.push_config c where c.only_row;
  if v_config.function_url is null or not exists (
    select 1
      from internal.push_deliveries d
      join internal.push_messages m on m.message_id = d.message_id
     where d.sent_at is null and d.attempts < 3 and m.expires_at > now()) then
    return false;
  end if;
  perform net.http_post(
    url := v_config.function_url,
    body := jsonb_build_object('action', 'send', 'secret', v_config.tick_secret),
    headers := '{"Content-Type": "application/json"}'::jsonb);
  return true;
exception when others then
  -- What was queued stays queued: the next minute calls again.
  raise warning 'push_kick: not called: % (%)', sqlerrm, sqlstate;
  return false;
end;
$$;

create function internal.push_tick()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from internal.push_subscriptions) then
    return;
  end if;
  delete from internal.push_messages m where m.created_at < now() - interval '14 days';
  perform internal.detect_push_attacks();
  perform internal.detect_push_shield_ending();
  perform internal.detect_push_shield_down();
  perform internal.push_kick();
end;
$$;

-- The function's first call leaves its key and address; every later one reads
-- back what the first left, so two first calls agree on one key.
create function public.push_setup(
  p_public text default null, p_private jsonb default null, p_url text default null)
returns table (vapid_public text, vapid_private jsonb)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_public is not null and p_private is not null and p_url is not null then
    update internal.push_config c
       set vapid_public = p_public, vapid_private = p_private, function_url = p_url
     where c.only_row and c.vapid_public is null;
  end if;
  return query
    select c.vapid_public, c.vapid_private from internal.push_config c
     where c.only_row and c.vapid_public is not null;
end;
$$;

-- Up to p_limit deliveries to make now. A claim lasts 50 seconds: a function
-- that died with it leaves the row for the next minute's call.
create function public.push_claim(p_secret text, p_limit int default 100)
returns table (
  message_id bigint, subscription_id uuid, endpoint text, p256dh text, auth text,
  payload jsonb, ttl int)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from internal.push_config c
                  where c.only_row and c.tick_secret = p_secret) then
    return;
  end if;
  return query
  with taken as (
    select d.message_id, d.subscription_id
      from internal.push_deliveries d
      join internal.push_messages m on m.message_id = d.message_id
     where d.sent_at is null
       and d.attempts < 3
       and (d.claimed_at is null or d.claimed_at < now() - interval '50 seconds')
       and m.expires_at > now()
     order by d.message_id
     limit least(greatest(p_limit, 1), 200)
       for update of d skip locked
  ),
  marked as (
    update internal.push_deliveries d
       set claimed_at = now(), attempts = d.attempts + 1
      from taken t
     where d.message_id = t.message_id and d.subscription_id = t.subscription_id
    returning d.message_id, d.subscription_id
  )
  select k.message_id, k.subscription_id, s.endpoint, s.p256dh, s.auth,
         (m.data - 'subscription') || jsonb_build_object('kind', m.kind, 'id', m.message_id),
         greatest(extract(epoch from m.expires_at - now())::int, 1)
    from marked k
    join internal.push_messages m on m.message_id = k.message_id
    join internal.push_subscriptions s on s.subscription_id = k.subscription_id;
end;
$$;

-- p_results: [{"message_id", "subscription_id", "status", "error"}]. 404 and 410
-- are the push service saying the device is gone: forget it.
create function public.push_settle(p_results jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update internal.push_deliveries d
     set sent_at = case when r.status between 200 and 299 then now() end,
         last_error = case when r.status between 200 and 299 then null
                           else left(coalesce(r.error, 'HTTP ' || r.status), 300) end
    from jsonb_to_recordset(p_results)
      as r(message_id bigint, subscription_id uuid, status int, error text)
   where d.message_id = r.message_id and d.subscription_id = r.subscription_id;

  update internal.push_subscriptions s
     set last_ok_at = case when r.ok then now() else s.last_ok_at end,
         last_error = r.error
    from (
      select x.subscription_id, bool_or(x.status between 200 and 299) as ok,
             left(max(case when x.status between 200 and 299 then null
                           else coalesce(x.error, 'HTTP ' || x.status) end), 300) as error
        from jsonb_to_recordset(p_results) as x(subscription_id uuid, status int, error text)
       group by x.subscription_id) r
   where s.subscription_id = r.subscription_id;

  delete from internal.push_subscriptions s
   using jsonb_to_recordset(p_results) as r(subscription_id uuid, status int)
   where s.subscription_id = r.subscription_id and r.status in (404, 410);
end;
$$;

-- -------------------------------------------------------------- the member

-- Turn alerts on for this browser. The endpoint is where OUR server will POST,
-- so only the browsers' own push services are taken.
create function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'sign in first' using errcode = '42501';
  end if;
  if p_endpoint is null or length(p_endpoint) > 1000 or p_endpoint !~
     '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)+push\.apple\.com|([a-z0-9-]+\.)+notify\.windows\.com)/[!-~]+$' then
    raise exception 'this browser''s push service is not one we know' using errcode = '22023';
  end if;
  -- A P-256 point (65 bytes) and a 16-byte secret, base64url without padding.
  if coalesce(p_p256dh, '') !~ '^B[A-Za-z0-9_-]{86}$'
     or coalesce(p_auth, '') !~ '^[A-Za-z0-9_-]{22}$' then
    raise exception 'the browser gave no usable key' using errcode = '22023';
  end if;

  -- The same browser under another account: the device follows who is using it,
  -- and what was queued for the last one does not.
  delete from internal.push_subscriptions s
   where s.endpoint = p_endpoint and s.user_id <> v_uid;
  insert into internal.push_subscriptions (user_id, endpoint, p256dh, auth)
  values (v_uid, p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update
    set p256dh = excluded.p256dh, auth = excluded.auth
    where internal.push_subscriptions.user_id = excluded.user_id;

  -- Ten devices, the newest kept.
  delete from internal.push_subscriptions s
   where s.subscription_id in (
     select x.subscription_id from internal.push_subscriptions x
      where x.user_id = v_uid
      order by (x.endpoint = p_endpoint) desc, x.created_at desc
      offset 10);
end;
$$;

create function public.delete_push_subscription(p_endpoint text)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from internal.push_subscriptions s
   where s.endpoint = p_endpoint and s.user_id = auth.uid();
$$;

-- What the account page shows: is this browser on, and whose bases it covers.
create function public.my_push_status(p_endpoint text default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'on', exists (select 1 from internal.push_subscriptions s
                   where s.user_id = auth.uid() and s.endpoint = p_endpoint),
    'last_error', (select s.last_error from internal.push_subscriptions s
                    where s.user_id = auth.uid() and s.endpoint = p_endpoint),
    'characters', coalesce((
      select jsonb_agg(jsonb_build_object(
               'name', coalesce(p.current_name, p.game_uid::text),
               'on_roster', internal.shield_alert_alliance(p.player_id) is not null)
             order by p.current_name, p.player_id)
        from public.user_players up
        join public.players p on p.player_id = up.player_id
       where up.user_id = auth.uid()), '[]'::jsonb))
$$;

-- A test to this browser, now. Once a minute per device.
create function public.send_push_test(p_endpoint text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sub uuid;
  v_written int;
begin
  select s.subscription_id into v_sub from internal.push_subscriptions s
   where s.endpoint = p_endpoint and s.user_id = auth.uid();
  if v_sub is null then
    return 'not_on';
  end if;
  insert into internal.push_messages (user_id, kind, idempotency_key, data, expires_at)
  values (auth.uid(), 'test',
          'test:' || v_sub || ':' || floor(extract(epoch from now()) / 60)::bigint,
          jsonb_build_object('subscription', v_sub), now() + interval '10 minutes')
  on conflict (idempotency_key) do nothing;
  get diagnostics v_written = row_count;
  if v_written = 0 then
    return 'too_soon';
  end if;
  perform internal.push_kick();
  return 'queued';
end;
$$;

comment on function public.save_push_subscription(text, text, text) is
  'Turns push alerts on for the caller''s browser (0418).';
comment on function public.delete_push_subscription(text) is
  'Turns push alerts off for the caller''s browser (0418).';
comment on function public.my_push_status(text) is
  'Whether the caller''s browser has push alerts on, and the characters it covers (0418).';
comment on function public.send_push_test(text) is
  'Sends a test push to the caller''s browser: queued, too_soon or not_on (0418).';
comment on function public.push_setup(text, jsonb, text) is
  'The push Edge Function''s signing key and address, kept from its first call (0418).';
comment on function public.push_claim(text, int) is
  'The push Edge Function takes the deliveries waiting (0418).';
comment on function public.push_settle(jsonb) is
  'The push Edge Function reports what each delivery answered (0418).';

-- ------------------------------------------------------------------ grants

revoke execute on function internal.push_fan_out() from public, anon, authenticated;
revoke execute on function internal.push_watched() from public, anon, authenticated;
revoke execute on function internal.push_owner(text, bigint, text, int)
  from public, anon, authenticated;
revoke execute on function internal.detect_push_attacks(timestamptz)
  from public, anon, authenticated;
revoke execute on function internal.detect_push_shield_ending(timestamptz)
  from public, anon, authenticated;
revoke execute on function internal.detect_push_shield_down(timestamptz)
  from public, anon, authenticated;
revoke execute on function internal.push_kick() from public, anon, authenticated;
revoke execute on function internal.push_tick() from public, anon, authenticated;

revoke all on function public.push_setup(text, jsonb, text) from public, anon, authenticated;
revoke all on function public.push_claim(text, int) from public, anon, authenticated;
revoke all on function public.push_settle(jsonb) from public, anon, authenticated;
grant execute on function public.push_setup(text, jsonb, text) to service_role;
grant execute on function public.push_claim(text, int) to service_role;
grant execute on function public.push_settle(jsonb) to service_role;

revoke all on function public.save_push_subscription(text, text, text)
  from public, anon, authenticated;
revoke all on function public.delete_push_subscription(text) from public, anon, authenticated;
revoke all on function public.my_push_status(text) from public, anon, authenticated;
revoke all on function public.send_push_test(text) from public, anon, authenticated;
grant execute on function public.save_push_subscription(text, text, text)
  to authenticated, service_role;
grant execute on function public.delete_push_subscription(text) to authenticated, service_role;
grant execute on function public.my_push_status(text) to authenticated, service_role;
grant execute on function public.send_push_test(text) to authenticated, service_role;

-- ------------------------------------------------------------------- clock

select cron.schedule('push-alerts', '* * * * *', $$ select internal.push_tick(); $$);
