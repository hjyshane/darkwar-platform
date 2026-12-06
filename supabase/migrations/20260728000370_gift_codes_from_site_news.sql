-- 0370: gift codes from the official site's news - the weekly "Saturday code".
--
-- The official site (darkwar-survival.com, News) posts a code every week that
-- appears nowhere else: "Official website exclusive redemption code" -
-- WEBSURPRISEII on 2026-12-05, WEBCOUPON a week before, WEBNEWINVITE before
-- that, weekly since about 2026-10-10. 0358 reads only the official Discord,
-- and the Follow never brought these in, so each one was typed in by hand.
-- 0358's "the site has no code list" was wrong: the codes are in the site's
-- NEWS, not in the Gift Center.
--
-- The site's own pages read two endpoints, with no sign-in:
--   POST https://pay.darkwar-survival.com/getsite_new.php  {"lang":"en","fromkoc":""}
--     -> {"version_announce":[...], "latest_content":[{id, title, createTime, ...}]}
--        about 50 posts, titles only
--   POST https://pay.darkwar-survival.com/getsite.php
--        {"lang":"en","id":"<post id>","uid":"","fromkoc":"detail"}
--     -> {"title": ..., "content": "...Redemption Code: WEBSURPRISEII\n\nValid Period: ..."}
--
-- Postgres reads them the way it reads Discord (0358): pg_cron runs
-- internal.gift_site_tick() every minute; every 30 minutes pg_net asks for the
-- list; each post not seen before is opened once, one a minute. Its text goes
-- through the same gift_extract_codes (0358) and new codes land in gift_codes
-- with source 'scan' (the source 0251 kept for this), so auto-claim (0358,
-- 0360) queues them like any other code.
--
--   * internal.gift_site_feed: one row - on/off, when it last read, why it
--     stopped. Unlike Discord it needs no token, but it starts OFF, like the
--     sender (0252): an officer turns it on on the Gift codes screen. Turned on
--     here, every database this migration reaches - CI's, a local stack - would
--     start asking the real site, and CI's tests would race its answers.
--   * internal.gift_site_posts: every post id seen and what came of it. Posts
--     older than 7 days are remembered as skipped and never opened (a code
--     lives a week), so the first read opens one or two posts, not fifty.
--   * Codes are compared ignoring case, here and now in the Discord feed too
--     (internal.gift_code_add_found): the Gift Center took "Websurpriseii" for
--     WEBSURPRISEII on 2026-12-05, and a second spelling of a code already on
--     the list would queue every claim twice.
--   * HTTP 403 or 429 stops the feed at once: the site is telling us no.
--     Anything else odd is recorded and retried; eight failed reads in a row
--     stop it with the reason. A post that fails three times is given up.
--   * gift_feed_status gains site_* columns for the dashboard's "Website codes"
--     line, and set_gift_site_feed_enabled turns the feed on and off.
--
-- Not known until the first read on the hosted database: whether the site
-- answers requests from Supabase's addresses (pgTAP has no pg_net). The feed
-- says so on the dashboard either way.
--
-- Every UPDATE has a WHERE (hosted pg_safeupdate, 0253).

-- ------------------------------------------------------------------ tables
create table internal.gift_site_feed (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  lang text not null default 'en' check (lang ~ '^[a-z]{2}(-[a-z]{2})?$'),
  poll_interval_seconds int not null default 1800 check (poll_interval_seconds >= 300),
  last_polled_at timestamptz,
  last_ok_at timestamptz,
  last_error text,
  halted_reason text,
  -- Failed reads in a row; eight stop the feed.
  failures int not null default 0,
  codes_found int not null default 0,
  inflight_request bigint,
  inflight_sent_at timestamptz,
  -- The post the read in the air is for; null while it is the list.
  inflight_post_id text,
  updated_at timestamptz not null default now()
);
insert into internal.gift_site_feed (singleton) values (true);

revoke all on internal.gift_site_feed from public, anon, authenticated;
alter table internal.gift_site_feed enable row level security;

comment on table internal.gift_site_feed is
  'One row: the reader of the official site''s news, where a weekly gift code is '
  'posted (0370).';

create table internal.gift_site_posts (
  post_id text primary key check (post_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  title text,
  -- The site's createTime, read as UTC.
  posted_at timestamptz,
  status text not null default 'pending'
    check (status in ('pending', 'read', 'skipped', 'failed')),
  attempts int not null default 0,
  -- Every code the post's text gave, new or already on the list.
  codes text[] not null default '{}',
  first_seen_at timestamptz not null default now(),
  read_at timestamptz
);

revoke all on internal.gift_site_posts from public, anon, authenticated;
alter table internal.gift_site_posts enable row level security;

comment on table internal.gift_site_posts is
  'Every post seen in the official site''s news and what reading it gave (0370). '
  'Posts older than a week are skipped, never opened.';

-- -------------------------------------------------- one code found, any feed
-- Adds a code found by a feed unless the list already has it in any spelling.
-- True when it was added.
--
-- The two feeds tick in separate transactions and lock separate feed rows, and
-- gift_codes_code_key is case-sensitive, so two spellings of one new code
-- found at the same moment would both pass the check below and both insert,
-- and the auto-claim trigger would queue every claim twice. The lock, per
-- lower-cased code and held to commit, makes the second feed wait; its check
-- then runs on a fresh snapshot and sees the first feed's row.
create function internal.gift_code_add_found(p_code text, p_source text, p_note text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtext('gift_codes.code'), hashtext(lower(p_code)));
  if exists (select 1 from public.gift_codes g where lower(g.code) = lower(p_code)) then
    return false;
  end if;
  insert into public.gift_codes (code, source, note, added_by)
  values (p_code, p_source, p_note, null)
  on conflict (code) do nothing;
  return found;
end;
$$;

-- 0359's Discord reader, with the one change: a code is added through
-- gift_code_add_found, so a code already on the list in another case is not new.
create or replace function internal.gift_discord_ingest(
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
      if internal.gift_code_add_found(v_code, 'discord', 'Discord message ' || coalesce(v_id, '?')) then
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

-- --------------------------------------------------------------- on and off
create function internal.set_gift_site_feed_running(p_enabled boolean, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_enabled then
    update internal.gift_site_feed
       set enabled = true, halted_reason = null, last_error = null, failures = 0,
           updated_at = now()
     where singleton;
    perform cron.schedule('gift-site-feed', '* * * * *',
                          $job$ select internal.gift_site_tick(); $job$);
  else
    update internal.gift_site_feed
       set enabled = false, halted_reason = p_reason,
           inflight_request = null, inflight_sent_at = null, inflight_post_id = null,
           updated_at = now()
     where singleton;
    begin
      perform cron.unschedule('gift-site-feed');
    exception when others then
      null;  -- not scheduled: already off
    end;
  end if;
end;
$$;

-- A read that did not work: say why, and stop after eight in a row.
create function internal.gift_site_failed(p_error text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_failures int;
begin
  update internal.gift_site_feed
     set last_error = p_error, failures = failures + 1, updated_at = now()
   where singleton
  returning failures into v_failures;
  if v_failures >= 8 then
    perform internal.set_gift_site_feed_running(false,
      'Eight reads in a row failed. The last: ' || p_error);
  end if;
end;
$$;

-- The site said no (403, 429): stop at once rather than keep asking.
create function internal.gift_site_refused(p_status int)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform internal.set_gift_site_feed_running(false,
    'The site refused us (HTTP ' || p_status || '). Check that its news still opens in a '
    || 'browser before turning this on again.');
end;
$$;

-- "2026-12-05 07:55:00" -> a time, read as UTC; null when it is not one.
create function internal.gift_site_time(p_text text)
returns timestamptz
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_text is null or p_text !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[ T][0-9]{2}:[0-9]{2}(:[0-9]{2})?$' then
    return null;
  end if;
  return p_text::timestamp at time zone 'UTC';
exception when others then
  return null;
end;
$$;

-- ---------------------------------------------------------------- reading
-- The news list -> posts to open. Returns how many new posts wait to be opened.
create function internal.gift_site_ingest_list(
  p_status int, p_content text, p_timed_out boolean, p_error text)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_body jsonb;
  v_item jsonb;
  v_id text;
  v_at timestamptz;
  v_items int := 0;
  v_new int := 0;
begin
  if p_timed_out or p_status is null then
    perform internal.gift_site_failed(coalesce(p_error, 'no answer from the site'));
    return 0;
  end if;
  if p_status in (403, 429) then
    perform internal.gift_site_refused(p_status);
    return 0;
  end if;
  if p_status <> 200 then
    perform internal.gift_site_failed('the site answered HTTP ' || p_status);
    return 0;
  end if;

  begin
    v_body := p_content::jsonb;
  exception when others then
    v_body := null;
  end;
  if v_body is null or jsonb_typeof(v_body) <> 'object' then
    perform internal.gift_site_failed(
      'the news list did not come back as JSON (a block page, or the site changed): '
      || left(regexp_replace(coalesce(p_content, ''), '\s+', ' ', 'g'), 80));
    return 0;
  end if;

  -- Every list in the answer (version_announce, latest_content, ...): a post can
  -- be in two of them, and the names may change.
  for v_item in
    select e
      from jsonb_each(v_body) as kv(k, v),
           jsonb_array_elements(case when jsonb_typeof(kv.v) = 'array' then kv.v
                                     else '[]'::jsonb end) as e
     where jsonb_typeof(e) = 'object'
  loop
    v_id := v_item ->> 'id';
    continue when v_id is null or v_id !~ '^[A-Za-z0-9_-]{1,64}$';
    v_items := v_items + 1;
    v_at := internal.gift_site_time(v_item ->> 'createTime');
    insert into internal.gift_site_posts (post_id, title, posted_at, status)
    values (v_id, left(v_item ->> 'title', 200), v_at,
            case when v_at < now() - interval '7 days' then 'skipped' else 'pending' end)
    on conflict (post_id) do nothing;
    if found and (v_at is null or v_at >= now() - interval '7 days') then
      v_new := v_new + 1;
    end if;
  end loop;

  if v_items = 0 then
    perform internal.gift_site_failed('the news list came back with no posts: the site changed');
    return 0;
  end if;

  update internal.gift_site_feed
     set last_ok_at = now(), last_error = null, failures = 0, updated_at = now()
   where singleton;
  return v_new;
end;
$$;

-- A post that could not be read: count it, give it up after three tries.
create function internal.gift_site_post_failed(p_post_id text, p_error text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update internal.gift_site_posts
     set attempts = attempts + 1,
         status = case when attempts + 1 >= 3 then 'failed' else status end
   where post_id = p_post_id;
  perform internal.gift_site_failed(p_error);
end;
$$;

-- One post -> new codes. Returns how many codes were new.
create function internal.gift_site_ingest_post(
  p_post_id text, p_status int, p_content text, p_timed_out boolean, p_error text)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_body jsonb;
  v_text text;
  v_code text;
  v_codes text[] := '{}';
  v_new int := 0;
begin
  if p_timed_out or p_status is null then
    perform internal.gift_site_post_failed(p_post_id, coalesce(p_error, 'no answer from the site'));
    return 0;
  end if;
  if p_status in (403, 429) then
    perform internal.gift_site_refused(p_status);
    return 0;
  end if;
  if p_status <> 200 then
    perform internal.gift_site_post_failed(p_post_id, 'the site answered HTTP ' || p_status);
    return 0;
  end if;

  begin
    v_body := p_content::jsonb;
  exception when others then
    v_body := null;
  end;
  if v_body is null or jsonb_typeof(v_body) <> 'object'
     or jsonb_typeof(v_body -> 'content') is distinct from 'string' then
    perform internal.gift_site_post_failed(p_post_id,
      'a news post came back without its text (a block page, or the site changed): '
      || left(regexp_replace(coalesce(p_content, ''), '\s+', ' ', 'g'), 80));
    return 0;
  end if;

  v_text := concat_ws(E'\n', v_body ->> 'title', v_body ->> 'content');
  for v_code in select c from internal.gift_extract_codes(v_text) as c loop
    v_codes := v_codes || v_code;
    -- A runaway post cannot flood the queue: at most 20 new codes a post.
    continue when v_new >= 20;
    if internal.gift_code_add_found(v_code, 'scan', 'Official site news ' || p_post_id) then
      v_new := v_new + 1;
    end if;
  end loop;

  update internal.gift_site_posts
     set status = 'read', read_at = now(), codes = v_codes
   where post_id = p_post_id;
  update internal.gift_site_feed
     set last_ok_at = now(), last_error = null, failures = 0,
         codes_found = codes_found + v_new, updated_at = now()
   where singleton;
  return v_new;
end;
$$;

create function internal.gift_site_http_post(p_endpoint text, p_body jsonb)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_endpoint not in ('getsite_new.php', 'getsite.php') then
    raise exception 'not a news endpoint: %', p_endpoint using errcode = '22023';
  end if;
  -- plpgsql so the body is not resolved at creation (the pgTAP harness has no
  -- pg_net). The site's pages send the same JSON body.
  return net.http_post(
    url := 'https://pay.darkwar-survival.com/' || p_endpoint,
    body := p_body,
    headers := jsonb_build_object('Content-Type', 'application/json'),
    timeout_milliseconds := 20000);
end;
$$;

-- Every minute: settle the answer that came back, then open the next new post,
-- or ask for the list when it is due.
create function internal.gift_site_tick()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  f internal.gift_site_feed%rowtype;
  r record;
  v_next text;
  v_out int := 0;
begin
  select * into f from internal.gift_site_feed for update;

  if f.inflight_request is not null then
    select status_code, content, timed_out, error_msg into r
      from net._http_response where id = f.inflight_request;
    if found then
      update internal.gift_site_feed
         set inflight_request = null, inflight_sent_at = null, inflight_post_id = null
       where singleton;
      if f.inflight_post_id is null then
        v_out := internal.gift_site_ingest_list(r.status_code, r.content, r.timed_out, r.error_msg);
      else
        v_out := internal.gift_site_ingest_post(f.inflight_post_id, r.status_code, r.content,
                                                r.timed_out, r.error_msg);
      end if;
    elsif f.inflight_sent_at < now() - interval '3 minutes' then
      update internal.gift_site_feed
         set inflight_request = null, inflight_sent_at = null, inflight_post_id = null
       where singleton;
      if f.inflight_post_id is null then
        perform internal.gift_site_failed('no answer recorded by pg_net');
      else
        perform internal.gift_site_post_failed(f.inflight_post_id, 'no answer recorded by pg_net');
      end if;
    else
      return 0;
    end if;
    select * into f from internal.gift_site_feed;
  end if;

  if not f.enabled then
    return v_out;
  end if;

  -- A post found and then left waiting (the feed was turned off or stopped
  -- before opening it) ages like any other: past a week it is skipped, not
  -- opened, or its expired code would go on the list and be claimed.
  update internal.gift_site_posts p
     set status = 'skipped'
   where p.status = 'pending'
     and coalesce(p.posted_at, p.first_seen_at) < now() - interval '7 days';

  -- A new post first, newest first, one a minute.
  select p.post_id into v_next
    from internal.gift_site_posts p
   where p.status = 'pending'
   order by p.posted_at desc nulls first, p.first_seen_at
   limit 1;

  if v_next is not null then
    update internal.gift_site_feed
       set inflight_request = internal.gift_site_http_post('getsite.php',
             jsonb_build_object('lang', f.lang, 'id', v_next, 'uid', '', 'fromkoc', 'detail')),
           inflight_sent_at = now(),
           inflight_post_id = v_next
     where singleton;
  elsif f.last_polled_at is null
        or f.last_polled_at < now() - make_interval(secs => f.poll_interval_seconds) then
    update internal.gift_site_feed
       set inflight_request = internal.gift_site_http_post('getsite_new.php',
             jsonb_build_object('lang', f.lang, 'fromkoc', '')),
           inflight_sent_at = now(),
           inflight_post_id = null,
           last_polled_at = now()
     where singleton;
  end if;
  return v_out;
end;
$$;

-- ------------------------------------------------------- what officers see/do
-- 0358's status, with the site feed's columns after the Discord feed's. The
-- return type changes, so the function is replaced, not altered.
drop function public.gift_feed_status();
create function public.gift_feed_status()
returns table (
  auto_claim boolean,
  feed_enabled boolean,
  feed_ready boolean,
  last_polled_at timestamptz,
  last_ok_at timestamptz,
  last_error text,
  halted_reason text,
  codes_found int,
  site_enabled boolean,
  site_last_polled_at timestamptz,
  site_last_ok_at timestamptz,
  site_last_error text,
  site_halted_reason text,
  site_codes_found int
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
         f.codes_found,
         s.enabled,
         s.last_polled_at,
         s.last_ok_at,
         s.last_error,
         s.halted_reason,
         s.codes_found
    from internal.gift_discord_feed f
    cross join internal.gift_site_feed s;
end;
$$;

create function public.set_gift_site_feed_enabled(p_enabled boolean)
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
    perform internal.set_gift_site_feed_running(true);
  else
    perform internal.set_gift_site_feed_running(false, 'turned off by an officer');
  end if;
end;
$$;

-- ---------------------------------------------------------------------- grants
revoke execute on function internal.gift_code_add_found(text, text, text) from public, anon, authenticated;
revoke execute on function internal.gift_discord_ingest(int, text, boolean, text) from public, anon, authenticated;
revoke execute on function internal.set_gift_site_feed_running(boolean, text) from public, anon, authenticated;
revoke execute on function internal.gift_site_failed(text) from public, anon, authenticated;
revoke execute on function internal.gift_site_refused(int) from public, anon, authenticated;
revoke execute on function internal.gift_site_time(text) from public, anon, authenticated;
revoke execute on function internal.gift_site_ingest_list(int, text, boolean, text) from public, anon, authenticated;
revoke execute on function internal.gift_site_post_failed(text, text) from public, anon, authenticated;
revoke execute on function internal.gift_site_ingest_post(text, int, text, boolean, text) from public, anon, authenticated;
revoke execute on function internal.gift_site_http_post(text, jsonb) from public, anon, authenticated;
revoke execute on function internal.gift_site_tick() from public, anon, authenticated;

revoke all on function public.gift_feed_status() from public, anon, authenticated;
revoke all on function public.set_gift_site_feed_enabled(boolean) from public, anon, authenticated;
grant execute on function public.gift_feed_status() to authenticated, service_role;
grant execute on function public.set_gift_site_feed_enabled(boolean) to authenticated, service_role;
