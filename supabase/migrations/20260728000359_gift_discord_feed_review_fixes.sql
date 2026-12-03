-- 0359: two fixes to the Discord code feed (0358) from #693's review, which
-- merged and was pushed before they landed.
--
--   * gift_discord_ingest: when every official post arrives with no text (the
--     bot's Message Content intent is off), the read position is no longer
--     moved on. 0358 moved past them, so turning the intent on could never
--     recover their codes; now the same posts are read again and the warning
--     stays until they are.
--   * set_gift_discord_feed: saving a channel or token drops any read still in
--     the air (and the poll time). A read asked with the old channel could
--     otherwise move the new channel's place, and an old token's 401 switch the
--     new feed off.
--
-- And once, here: the feed reads the channel's newest posts again, in case its
-- first read (2026-12-03, under 0358) came while the intent was still off.
-- Codes it already found are skipped (on conflict do nothing), so a second
-- read of the same posts adds nothing.
--
-- Every UPDATE has a WHERE (hosted pg_safeupdate, 0253).

create or replace function internal.set_gift_discord_feed(p_channel_id text, p_bot_token text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_channel_id is null or p_channel_id !~ '^[0-9]{15,25}$' then
    raise exception 'a Discord channel id is 15 to 25 digits' using errcode = '22023';
  end if;
  -- A read still in the air was asked with the OLD channel or token: it is
  -- dropped, so its answer can neither move the new channel's place nor (an
  -- old token's 401) switch the new feed off.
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

-- Read the newest posts again, once (see above). A read in the air is dropped
-- with its place, so its answer cannot put the old place back.
update internal.gift_discord_feed
   set last_message_id = null,
       inflight_request = null,
       inflight_sent_at = null,
       last_polled_at = null,
       updated_at = now()
 where singleton;
