-- 0358: gift codes found in the official Discord, and claimed automatically.
--
-- Codes are announced in the official Dark War Discord, often nowhere else. Our
-- bot cannot join that server, but its code channel is an announcement channel:
-- Discord's "Follow" copies every post into a channel of OUR server, where the
-- bot can read it. Our bot answers slash commands only (a Worker, no gateway),
-- so the reading is done here, the way the gift sender works (0252): pg_cron
-- ticks every minute, and every ~10 minutes pg_net asks Discord's REST API for
-- the posts after the last one seen.
--
--   * internal.gift_discord_feed: one row - the channel, the bot token (a
--     credential: `internal` is not exposed by the API, and nothing returns it),
--     where reading got to, and why it last stopped. Set by SQL
--     (internal.set_gift_discord_feed), see docs/runbooks/gift-codes.md.
--   * gift_extract_codes(text): the code-shaped words in a post. A wrong guess
--     costs one request: the Gift Center answers E004 and the code is retired.
--   * gift_discord_ingest(status, body, ...): one Discord answer -> new
--     gift_codes rows (source 'discord'). Pure enough to test without pg_net.
--     Only posts the Follow copied in (IS_CROSSPOST) are read: the followed
--     channel may be a chat channel, and members' own messages are not codes.
--   * gift_auto_claim: per alliance, off by default. When on, every new code
--     (from any source) is queued for everyone with a saved key, and a key saved
--     for someone queues every live code for them ("claim all available").
--     There is no separate probe: the sender works the queue one request at a
--     time, and a dead code's first answer cancels the rest (0252), so a wrong
--     code still costs one request.
--
-- Every UPDATE has a WHERE (hosted pg_safeupdate, 0253).

-- ------------------------------------------------------------- code sources
alter table public.gift_codes drop constraint gift_codes_source_check;
alter table public.gift_codes add constraint gift_codes_source_check
  check (source in ('officer', 'scan', 'discord'));

-- ------------------------------------------------------------- auto-claim
create table public.gift_auto_claim (
  alliance_id uuid primary key references public.alliances (alliance_id) on delete cascade,
  enabled boolean not null default false,
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now()
);

alter table public.gift_auto_claim enable row level security;
revoke all on public.gift_auto_claim from anon, authenticated;
grant select on public.gift_auto_claim to authenticated;
grant all on public.gift_auto_claim to service_role;

create policy manager_read on public.gift_auto_claim
  for select to authenticated
  using ((select public.has_permission('giftcodes.manage')));
create policy alliance_scope on public.gift_auto_claim as restrictive
  for select to authenticated
  using (alliance_id is not distinct from (select public.active_alliance()));

comment on table public.gift_auto_claim is
  'Per alliance: claim new gift codes for everyone with a saved key without a Claim '
  'press (0358). No row means off.';

-- Queue live codes for alliances that claim automatically. Narrowed by code,
-- alliance and player when given. Only players with a saved key (an expired one
-- included: those claims wait for the new key, 0357); keyless players would
-- only be failed by the sender.
create function internal.gift_auto_enqueue(
  p_code_id uuid default null, p_alliance_id uuid default null, p_game_uid bigint default null)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count int;
begin
  with alliances as (
    select a.alliance_id from public.gift_auto_claim a
     where a.enabled and (p_alliance_id is null or a.alliance_id = p_alliance_id)
  ),
  people as (
    select al.alliance_id, r.game_uid
      from alliances al
      join public.alliance_roster_latest r on r.alliance_id = al.alliance_id
    union
    select al.alliance_id, e.game_uid
      from alliances al
      join public.gift_extra_players e on e.alliance_id = al.alliance_id
  ),
  targets as (
    select p.alliance_id, p.game_uid
      from people p
     where (p_game_uid is null or p.game_uid = p_game_uid)
       and exists (select 1 from public.gift_player_keys k
                    where k.alliance_id = p.alliance_id and k.game_uid = p.game_uid)
       and not exists (select 1 from public.gift_claim_exclusions x
                        where x.alliance_id = p.alliance_id and x.game_uid = p.game_uid)
  ),
  usable as (
    select g.code_id from public.gift_codes g
     where g.status in ('unverified', 'working')
       and (p_code_id is null or g.code_id = p_code_id)
  ),
  queued as (
    -- One row per (code, player): a player in two such alliances is queued once.
    insert into public.gift_code_claims (code_id, alliance_id, game_uid)
    select distinct on (u.code_id, t.game_uid) u.code_id, t.alliance_id, t.game_uid
      from usable u cross join targets t
     order by u.code_id, t.game_uid, t.alliance_id
    on conflict (code_id, game_uid) do update
      set status = 'queued', attempt_count = 0, next_attempt_at = now(),
          started_at = null, finished_at = null, last_error = null
      where public.gift_code_claims.status in ('failed', 'cancelled')
        and public.gift_code_claims.alliance_id = excluded.alliance_id
    returning 1
  )
  select count(*)::int into v_count from queued;
  return v_count;
end;
$$;

create function internal.gift_codes_auto_claim()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform internal.gift_auto_enqueue(new.code_id, null, null);
  return null;
end;
$$;

create trigger gift_codes_auto_claim
  after insert on public.gift_codes
  for each row execute function internal.gift_codes_auto_claim();

create function internal.gift_keys_auto_claim()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform internal.gift_auto_enqueue(null, new.alliance_id, new.game_uid);
  return null;
end;
$$;

-- A key saved or replaced; not the sender marking one expired.
create trigger gift_keys_auto_claim
  after insert or update of player_uuid on public.gift_player_keys
  for each row execute function internal.gift_keys_auto_claim();

create function public.set_gift_auto_claim(p_enabled boolean)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_alliance uuid := public.active_alliance();
begin
  if not public.has_permission('giftcodes.manage') then
    raise exception 'not allowed to manage gift codes' using errcode = '42501';
  end if;
  if v_alliance is null then
    raise exception 'no alliance on screen' using errcode = '22023';
  end if;

  insert into public.gift_auto_claim (alliance_id, enabled, updated_by)
  values (v_alliance, coalesce(p_enabled, false), auth.uid())
  on conflict (alliance_id) do update
    set enabled = excluded.enabled, updated_by = auth.uid(), updated_at = now()
    where public.gift_auto_claim.alliance_id = v_alliance;

  -- Turning it on claims what is live now, for everyone with a key.
  if coalesce(p_enabled, false) then
    return internal.gift_auto_enqueue(null, v_alliance, null);
  end if;
  return 0;
end;
$$;

-- ------------------------------------------------------------ the Discord feed
create table internal.gift_discord_feed (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  channel_id text check (channel_id ~ '^[0-9]{15,25}$'),
  bot_token text,
  -- The newest message id read (a snowflake, kept as text).
  last_message_id text check (last_message_id ~ '^[0-9]{1,25}$'),
  poll_interval_seconds int not null default 600 check (poll_interval_seconds >= 60),
  last_polled_at timestamptz,
  last_ok_at timestamptz,
  last_error text,
  halted_reason text,
  codes_found int not null default 0,
  inflight_request bigint,
  inflight_sent_at timestamptz,
  updated_at timestamptz not null default now()
);
insert into internal.gift_discord_feed (singleton) values (true);

revoke all on internal.gift_discord_feed from public, anon, authenticated;
alter table internal.gift_discord_feed enable row level security;

comment on table internal.gift_discord_feed is
  'One row: the followed Discord channel the gift codes are read from (0358). '
  'bot_token is a credential; nothing returns it.';

create function internal.set_gift_discord_feed_running(p_enabled boolean, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_enabled then
    update internal.gift_discord_feed
       set enabled = true, halted_reason = null, last_error = null, updated_at = now()
     where singleton;
    perform cron.schedule('gift-discord-feed', '* * * * *',
                          $job$ select internal.gift_discord_tick(); $job$);
  else
    update internal.gift_discord_feed
       set enabled = false, halted_reason = p_reason, updated_at = now()
     where singleton;
    begin
      perform cron.unschedule('gift-discord-feed');
    exception when others then
      null;  -- not scheduled: already off
    end;
  end if;
end;
$$;

-- Run by an admin with SQL (runbook). A new channel starts from its newest
-- posts; the same channel keeps its place. A read still in the air was asked
-- with the OLD channel or token: it is dropped, so its answer can neither move
-- the new channel's place nor (an old token's 401) switch the new feed off.
create function internal.set_gift_discord_feed(p_channel_id text, p_bot_token text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_channel_id is null or p_channel_id !~ '^[0-9]{15,25}$' then
    raise exception 'a Discord channel id is 15 to 25 digits' using errcode = '22023';
  end if;
  update internal.gift_discord_feed
     set last_message_id = case when channel_id is distinct from p_channel_id
                                then null else last_message_id end,
         channel_id = p_channel_id,
         bot_token = coalesce(nullif(btrim(p_bot_token), ''), bot_token),
         inflight_request = null,
         inflight_sent_at = null,
         last_polled_at = null,
         updated_at = now()
   where singleton;
  if (select bot_token from internal.gift_discord_feed) is null then
    raise exception 'a bot token is required the first time' using errcode = '22023';
  end if;
  perform internal.set_gift_discord_feed_running(true);
end;
$$;

-- What the posts say, as one text: the message, then each embed's title,
-- description and fields (announcements often put everything in an embed).
create function internal.gift_discord_message_text(p_msg jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select concat_ws(E'\n',
    p_msg ->> 'content',
    (select string_agg(
              concat_ws(E'\n', e ->> 'title', e ->> 'description',
                (select string_agg(concat_ws(E'\n', f ->> 'name', f ->> 'value'), E'\n')
                   from jsonb_array_elements(
                     case when jsonb_typeof(e -> 'fields') = 'array' then e -> 'fields'
                          else '[]'::jsonb end) f)),
              E'\n')
       from jsonb_array_elements(
         case when jsonb_typeof(p_msg -> 'embeds') = 'array' then p_msg -> 'embeds'
              else '[]'::jsonb end) e));
$$;

-- The code-shaped words in a post. Codes seen so far are letters and digits,
-- written in capitals or carrying a digit. Taken from: what the post highlights
-- (`CODE`, **CODE**), any line that says "code" in some language, and a line
-- that is nothing but one code. Links and Discord tags are dropped first, so
-- an id inside them is never mistaken for a code.
create function internal.gift_extract_codes(p_text text)
returns setof text
language sql
immutable
set search_path = ''
as $$
  with clean as (
    select regexp_replace(
             regexp_replace(coalesce(p_text, ''), 'https?://[^[:space:]]+', ' ', 'g'),
             '<[^>]*>', ' ', 'g') as t
  ),
  lines as (
    select l from clean, regexp_split_to_table(clean.t, E'\n') as l
  ),
  candidates as (
    select m[1] as c from clean, regexp_matches(clean.t, '`([A-Za-z0-9]{4,32})`', 'g') m
    union all
    select m[1] from clean, regexp_matches(clean.t, '\*\*([A-Za-z0-9]{4,32})\*\*', 'g') m
    union all
    select m[1]
      from lines,
           regexp_matches(lines.l, '([A-Za-z0-9]{4,32})', 'g') m
     where lines.l ~* '(code|coupon|cdk|redeem|코드|쿠폰|兑换码|礼包码|兌換碼|禮包碼|コード)'
    union all
    select m[1]
      from lines,
           regexp_matches(lines.l, '^[[:space:]>*_~`•-]*([A-Z0-9]{5,32})[[:space:]*_~`!.]*$') m
  )
  select distinct c
    from candidates
   where c ~ '[A-Za-z]'
     and (c ~ '[0-9]' or c = upper(c))
     and upper(c) not in (
       'CODE', 'CODES', 'GIFT', 'GIFTS', 'REDEEM', 'COUPON', 'HERE', 'LINK', 'HTTPS', 'HTTP',
       'EVERYONE', 'DISCORD', 'DARK', 'SURVIVAL', 'FREE', 'LIMITED', 'TIME', 'EVENT',
       'NOTICE', 'UPDATE', 'REWARD', 'REWARDS', 'VALID', 'UNTIL', 'ONLY', 'WEBSITE', 'OFFICIAL');
$$;

-- One answer from Discord's "messages after X" -> new codes. Returns how many
-- codes were new. 401/403/404 are ours to fix and stop the feed with a reason.
create function internal.gift_discord_ingest(
  p_status int, p_content text, p_timed_out boolean, p_error text)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  f internal.gift_discord_feed%rowtype;
  v_body jsonb;
  v_msg jsonb;
  v_id text;
  v_max numeric;
  v_code text;
  v_text text;
  v_seen int := 0;
  v_empty int := 0;
  v_new int := 0;
begin
  select * into f from internal.gift_discord_feed for update;

  if p_timed_out or p_status is null then
    update internal.gift_discord_feed
       set last_error = coalesce(p_error, 'no answer from Discord')
     where singleton;
    return 0;
  end if;

  if p_status in (401, 403, 404) then
    perform internal.set_gift_discord_feed_running(false,
      case p_status
        when 401 then 'Discord refused the bot token (401). Save a new token.'
        when 403 then 'The bot cannot read the channel (403): give it View Channel and '
                      || 'Read Message History there.'
        else 'Discord does not know that channel (404). Check the channel id.'
      end);
    return 0;
  end if;

  if p_status <> 200 then
    update internal.gift_discord_feed
       set last_error = 'Discord answered HTTP ' || p_status
     where singleton;
    return 0;
  end if;

  begin
    v_body := p_content::jsonb;
  exception when others then
    v_body := null;
  end;
  if v_body is null or jsonb_typeof(v_body) <> 'array' then
    update internal.gift_discord_feed
       set last_error = 'Discord answered something that is not a list of messages'
     where singleton;
    return 0;
  end if;

  v_max := case when f.last_message_id is not null then f.last_message_id::numeric end;
  for v_msg in select value from jsonb_array_elements(v_body) loop
    v_id := v_msg ->> 'id';
    if v_id ~ '^[0-9]{1,25}$' and (v_max is null or v_id::numeric > v_max) then
      v_max := v_id::numeric;
    end if;
    -- Only posts the Follow copied in from the official channel (flag
    -- IS_CROSSPOST, 1 << 1). The followed channel may be a chat channel
    -- (#general): what members write there is never read for codes.
    if (coalesce(case when v_msg ->> 'flags' ~ '^[0-9]{1,10}$'
                      then (v_msg ->> 'flags')::bigint end, 0) & 2) = 0 then
      continue;
    end if;
    v_seen := v_seen + 1;
    v_text := internal.gift_discord_message_text(v_msg);
    if btrim(coalesce(v_text, '')) = '' then
      v_empty := v_empty + 1;
      continue;
    end if;
    for v_code in select c from internal.gift_extract_codes(v_text) as c loop
      -- A runaway post cannot flood the queue: at most 20 new codes a read.
      exit when v_new >= 20;
      insert into public.gift_codes (code, source, note, added_by)
      values (v_code, 'discord', 'Discord message ' || coalesce(v_id, '?'), null)
      on conflict (code) do nothing;
      if found then
        v_new := v_new + 1;
      end if;
    end loop;
  end loop;

  -- Without the Message Content intent Discord sends every post empty. Then the
  -- place is NOT moved on: once the intent is on, the same posts are read again
  -- and their codes found, and the warning stays until they are.
  update internal.gift_discord_feed
     set last_message_id = case when v_seen > 0 and v_empty = v_seen then last_message_id
                                else coalesce(v_max::text, last_message_id) end,
         last_ok_at = now(),
         codes_found = codes_found + v_new,
         last_error = case when v_seen > 0 and v_empty = v_seen
                           then 'Posts arrive with no text: turn on Message Content Intent '
                                || 'for the bot in the Discord Developer Portal.'
                           end
   where singleton;
  return v_new;
end;
$$;

create function internal.gift_discord_http_get(p_channel_id text, p_token text, p_after text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- plpgsql so the body is not resolved at creation (the pgTAP harness has no
  -- pg_net). Discord asks bots for a "DiscordBot (url, version)" user agent.
  return net.http_get(
    url := 'https://discord.com/api/v10/channels/' || p_channel_id || '/messages',
    params := case when p_after is null then jsonb_build_object('limit', '50')
                   else jsonb_build_object('limit', '50', 'after', p_after) end,
    headers := jsonb_build_object(
      'Authorization', 'Bot ' || p_token,
      'User-Agent', 'DiscordBot (https://github.com/supabase/pg_net, 1.0)'),
    timeout_milliseconds := 20000);
end;
$$;

-- Every minute: settle the answer that came back, then ask again when due.
create function internal.gift_discord_tick()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  f internal.gift_discord_feed%rowtype;
  r record;
  v_new int := 0;
begin
  select * into f from internal.gift_discord_feed for update;

  if f.inflight_request is not null then
    select status_code, content, timed_out, error_msg into r
      from net._http_response where id = f.inflight_request;
    if found then
      update internal.gift_discord_feed
         set inflight_request = null, inflight_sent_at = null
       where singleton;
      v_new := internal.gift_discord_ingest(r.status_code, r.content, r.timed_out, r.error_msg);
    elsif f.inflight_sent_at < now() - interval '3 minutes' then
      update internal.gift_discord_feed
         set inflight_request = null, inflight_sent_at = null,
             last_error = 'no answer recorded by pg_net'
       where singleton;
    else
      return 0;
    end if;
    select * into f from internal.gift_discord_feed;
  end if;

  if f.enabled and f.channel_id is not null and f.bot_token is not null
     and (f.last_polled_at is null
          or f.last_polled_at < now() - make_interval(secs => f.poll_interval_seconds)) then
    update internal.gift_discord_feed
       set inflight_request = internal.gift_discord_http_get(f.channel_id, f.bot_token,
                                                             f.last_message_id),
           inflight_sent_at = now(),
           last_polled_at = now()
     where singleton;
  end if;
  return v_new;
end;
$$;

-- ------------------------------------------------------- what officers see/do
create function public.gift_feed_status()
returns table (
  auto_claim boolean,
  feed_enabled boolean,
  feed_ready boolean,
  last_polled_at timestamptz,
  last_ok_at timestamptz,
  last_error text,
  halted_reason text,
  codes_found int
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.has_permission('giftcodes.manage') then
    raise exception 'not allowed to manage gift codes' using errcode = '42501';
  end if;
  return query
  select coalesce((select a.enabled from public.gift_auto_claim a
                    where a.alliance_id = public.active_alliance()), false),
         f.enabled,
         f.channel_id is not null and f.bot_token is not null,
         f.last_polled_at,
         f.last_ok_at,
         f.last_error,
         f.halted_reason,
         f.codes_found
    from internal.gift_discord_feed f;
end;
$$;

create function public.set_gift_discord_feed_enabled(p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.has_permission('giftcodes.manage') then
    raise exception 'not allowed to manage gift codes' using errcode = '42501';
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

-- ---------------------------------------------------------------------- grants
revoke execute on function internal.gift_auto_enqueue(uuid, uuid, bigint) from public, anon, authenticated;
revoke execute on function internal.gift_codes_auto_claim() from public, anon, authenticated;
revoke execute on function internal.gift_keys_auto_claim() from public, anon, authenticated;
revoke execute on function internal.set_gift_discord_feed_running(boolean, text) from public, anon, authenticated;
revoke execute on function internal.set_gift_discord_feed(text, text) from public, anon, authenticated;
revoke execute on function internal.gift_discord_message_text(jsonb) from public, anon, authenticated;
revoke execute on function internal.gift_extract_codes(text) from public, anon, authenticated;
revoke execute on function internal.gift_discord_ingest(int, text, boolean, text) from public, anon, authenticated;
revoke execute on function internal.gift_discord_http_get(text, text, text) from public, anon, authenticated;
revoke execute on function internal.gift_discord_tick() from public, anon, authenticated;

revoke all on function public.set_gift_auto_claim(boolean) from public, anon, authenticated;
revoke all on function public.gift_feed_status() from public, anon, authenticated;
revoke all on function public.set_gift_discord_feed_enabled(boolean) from public, anon, authenticated;
grant execute on function public.set_gift_auto_claim(boolean) to authenticated, service_role;
grant execute on function public.gift_feed_status() to authenticated, service_role;
grant execute on function public.set_gift_discord_feed_enabled(boolean) to authenticated, service_role;
