-- 0411: discord_directory - the bot reads each alliance's Discord server, its
-- roles and channels, so settings pick them by NAME, and makes a channel's
-- webhook when an admin picks the channel.
--
-- WHY. Mentioning a role meant Developer Mode, right-click, Copy Role ID and a
-- 17-20 digit paste (0322 alarms, 0410 messages); adding a channel meant
-- channel settings, Integrations, New Webhook, Copy URL, paste. The owner asked
-- (2026-12-21) to pick both by name, and gave the bot Manage Webhooks for it.
--
-- HOW. Postgres asks Discord the way the gift-code feed does (0358): pg_net
-- sends, the answer lands in net._http_response, and a settle step reads it -
-- when the screen asks for the directory, and every minute for anything left.
-- The bot token is 0358's (internal.gift_discord_feed.bot_token): one secret in
-- one place, read here only through internal.discord_bot_token(), and nothing
-- returns it.
--
-- WHICH SERVER. An alliance's server is the one ITS webhooks post into: a
-- webhook URL answers GET with its guild_id and channel_id, no token needed.
-- Having a working webhook there proves an admin of the alliance could make
-- webhooks in that server, so one alliance can never point the bot at another
-- alliance's server, read its roles, or make webhooks in it. An alliance with
-- no webhook yet pastes one URL first, the old way, once.
--
-- WHO. Reading the directory: whoever words messages (discord.messages, 0410)
-- or keeps alarms (schedule.manage) - the two places a role is picked - and
-- admins. Making a webhook: admins, as notification_channels has always been.
--
-- WHAT IT DOES NOT DO. Messages still go out through webhooks (0410's "post as"
-- needs one); the bot never posts as itself. It does not list members or touch
-- permissions. Removing a channel does not delete its webhook in Discord, and a
-- webhook made for a name that another alliance takes in the meantime is left
-- in Discord unused (said in the result).
--
-- Every UPDATE has a WHERE (hosted pg_safeupdate, 0253).

-- ---------------------------------------------------------------- the token

create function internal.discord_bot_token()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select f.bot_token from internal.gift_discord_feed f where f.singleton
$$;

comment on function internal.discord_bot_token() is
  'The bot token 0358 keeps for the gift-code feed, which the directory (0411) '
  'uses too. A credential: only internal functions call this.';

-- ------------------------------------------------------------------- tables

create table internal.discord_directory (
  alliance_id uuid primary key references public.alliances (alliance_id) on delete cascade,
  guild_id text check (guild_id ~ '^[0-9]{15,25}$'),
  guild_name text,
  -- The bot's application, for the invite link.
  application_id text check (application_id ~ '^[0-9]{15,25}$'),
  -- [{id, name, color, position, managed, mentionable}], highest first, no @everyone.
  roles jsonb not null default '[]' check (jsonb_typeof(roles) = 'array'),
  -- [{id, name, type, parent_id, position}]: text (0), category (4), announcement (5).
  channels jsonb not null default '[]' check (jsonb_typeof(channels) = 'array'),
  -- notification_channels.channel -> the Discord channel its webhook posts into.
  webhooks jsonb not null default '{}' check (jsonb_typeof(webhooks) = 'object'),
  problem text check (problem in ('no-bot', 'no-webhook', 'several-servers',
                                  'not-in-server', 'error')),
  last_error text,
  asked_at timestamptz,
  read_at timestamptz,
  updated_at timestamptz not null default now()
);

comment on table internal.discord_directory is
  'Per alliance: its Discord server as the bot last read it (0411) - roles and '
  'channels for picking by name, and which channel each webhook posts into.';

create table internal.discord_requests (
  request_id bigint primary key,
  alliance_id uuid not null references public.alliances (alliance_id) on delete cascade,
  kind text not null
    check (kind in ('webhook', 'application', 'guild', 'roles', 'channels', 'create')),
  detail jsonb not null default '{}' check (jsonb_typeof(detail) = 'object'),
  sent_at timestamptz not null default now(),
  answered_at timestamptz,
  result jsonb
);

create index discord_requests_alliance_idx on internal.discord_requests (alliance_id);

comment on table internal.discord_requests is
  'Questions put to Discord through pg_net and not yet settled (0411), and '
  'webhooks made in the past ten minutes, for the screen to report on.';

revoke all on internal.discord_directory, internal.discord_requests
  from public, anon, authenticated;
alter table internal.discord_directory enable row level security;
alter table internal.discord_requests enable row level security;

-- ------------------------------------------------------------------- asking

-- A webhook URL as saved (any host spelling, with or without a version or a
-- query) -> the v10 URL that answers GET with its server and channel.
create function internal.discord_webhook_api(p_url text)
returns text
language sql
immutable
set search_path = ''
as $$
  select 'https://discord.com/api/v10/webhooks/' || m[1] || '/' || m[2]
    from regexp_match(
           p_url,
           '^https://(?:ptb\.|canary\.)?discord(?:app)?\.com/api/(?:v[0-9]+/)?webhooks/([0-9]+)/([A-Za-z0-9_-]+)') m
$$;

-- One question to Discord. plpgsql so the body is not resolved at creation:
-- the local pgTAP harness has no pg_net.
create function internal.discord_send(
  p_alliance uuid, p_kind text, p_method text, p_url text, p_body jsonb,
  p_token text, p_detail jsonb default '{}')
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  -- Discord asks bots for a "DiscordBot (url, version)" user agent.
  v_headers jsonb := jsonb_build_object(
    'User-Agent', 'DiscordBot (https://github.com/supabase/pg_net, 1.0)');
begin
  if p_token is not null then
    v_headers := v_headers || jsonb_build_object('Authorization', 'Bot ' || p_token);
  end if;
  if p_method = 'GET' then
    v_id := net.http_get(url := p_url, headers := v_headers, timeout_milliseconds := 20000);
  else
    v_id := net.http_post(
      url := p_url, body := coalesce(p_body, '{}'::jsonb),
      headers := v_headers || jsonb_build_object('Content-Type', 'application/json'),
      timeout_milliseconds := 20000);
  end if;
  insert into internal.discord_requests (request_id, alliance_id, kind, detail)
  values (v_id, p_alliance, p_kind, coalesce(p_detail, '{}'::jsonb))
  on conflict (request_id) do update
     set alliance_id = excluded.alliance_id, kind = excluded.kind,
         detail = excluded.detail, sent_at = now(), answered_at = null, result = null;
  return v_id;
end;
$$;

-- The server, its roles and its channels, in one go.
create function internal.discord_ask_guild(p_alliance uuid, p_guild text, p_token text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_base text := 'https://discord.com/api/v10/guilds/' || p_guild;
  v_detail jsonb := jsonb_build_object('guild', p_guild);
begin
  perform internal.discord_send(p_alliance, 'guild', 'GET', v_base, null, p_token, v_detail);
  perform internal.discord_send(p_alliance, 'roles', 'GET', v_base || '/roles', null, p_token, v_detail);
  perform internal.discord_send(p_alliance, 'channels', 'GET', v_base || '/channels', null,
                                p_token, v_detail);
end;
$$;

-- ----------------------------------------------------------------- answers

-- What went wrong, in words an admin can act on; null for a 2xx.
create function internal.discord_error_text(
  p_status int, p_json jsonb, p_timed_out boolean, p_error text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when coalesce(p_timed_out, false) or p_status is null then
      coalesce(nullif(p_error, ''), 'Discord did not answer in time.')
    when p_status between 200 and 299 then null
    when p_status = 401 then
      'Discord refused the bot token (401). If it was reset, save the new one '
      || '(runbook: gift-codes).'
    when p_status = 403 and p_json ->> 'code' = '50013' then
      'The bot is missing a permission there (403). It needs View Channels and Manage Webhooks.'
    when p_status = 403 then
      'The bot cannot see that (403' || coalesce(', ' || (p_json ->> 'message'), '') || ').'
    when p_status = 404 then 'Discord does not know it (404).'
    when p_status = 429 then 'Discord asked us to slow down (429). Try again in a minute.'
    when p_status = 400 and p_json ->> 'code' = '30007' then
      'That channel already has 15 webhooks, Discord''s limit. Delete an unused one in Discord.'
    else 'Discord answered ' || p_status
         || coalesce(': ' || (p_json ->> 'message'), '') || '.'
  end
$$;

-- Once every webhook question of an alliance is answered: which server they
-- post into, and which channel each one does. Reads the server again when it
-- is new.
create function internal.discord_webhooks_done(p_alliance uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_guilds text[];
  v_map jsonb;
  v_any boolean;
  d internal.discord_directory;
begin
  if exists (select 1 from internal.discord_requests
              where alliance_id = p_alliance and kind = 'webhook' and answered_at is null) then
    return;
  end if;
  select count(*) > 0 into v_any
    from internal.discord_requests where alliance_id = p_alliance and kind = 'webhook';
  if not v_any then
    return;
  end if;

  select array_agg(distinct r.result ->> 'guild') filter (where r.result ? 'guild'),
         coalesce(jsonb_object_agg(r.detail ->> 'channel', r.result ->> 'channel_id')
                    filter (where r.result ? 'channel_id'), '{}'::jsonb)
    into v_guilds, v_map
    from internal.discord_requests r
   where r.alliance_id = p_alliance and r.kind = 'webhook';
  delete from internal.discord_requests where alliance_id = p_alliance and kind = 'webhook';

  select * into d from internal.discord_directory where alliance_id = p_alliance for update;

  if coalesce(cardinality(v_guilds), 0) = 0 then
    update internal.discord_directory
       set problem = 'no-webhook', webhooks = '{}'::jsonb,
           last_error = 'None of this alliance''s webhooks answered. They may have been '
                        || 'deleted in Discord: paste a working webhook URL.',
           updated_at = now()
     where alliance_id = p_alliance;
  elsif cardinality(v_guilds) > 1 then
    update internal.discord_directory
       set problem = 'several-servers', webhooks = v_map,
           last_error = 'This alliance''s webhooks post into ' || cardinality(v_guilds)
                        || ' different Discord servers. Keep the channels of one.',
           updated_at = now()
     where alliance_id = p_alliance;
  elsif d.guild_id is distinct from v_guilds[1] then
    update internal.discord_directory
       set guild_id = v_guilds[1], guild_name = null, roles = '[]'::jsonb,
           channels = '[]'::jsonb, webhooks = v_map, problem = null, last_error = null,
           read_at = null, updated_at = now()
     where alliance_id = p_alliance;
    if internal.discord_bot_token() is not null then
      perform internal.discord_ask_guild(p_alliance, v_guilds[1], internal.discord_bot_token());
    end if;
  else
    update internal.discord_directory
       set webhooks = v_map,
           problem = case when problem in ('no-webhook', 'several-servers') then null
                          else problem end,
           last_error = case when problem in ('no-webhook', 'several-servers') then null
                             else last_error end,
           updated_at = now()
     where alliance_id = p_alliance;
  end if;
end;
$$;

-- One answer, from pg_net or a test. Pure enough to test without pg_net.
create function internal.discord_take(
  p_request bigint, p_status int, p_content text, p_timed_out boolean, p_error text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  q internal.discord_requests;
  d internal.discord_directory;
  v_json jsonb;
  v_err text;
  v_url text;
  v_kept int;
begin
  select * into q from internal.discord_requests where request_id = p_request for update;
  if not found or q.answered_at is not null then
    return;
  end if;
  begin
    v_json := p_content::jsonb;
  exception when others then
    v_json := null;
  end;
  v_err := internal.discord_error_text(p_status, v_json, p_timed_out, p_error);
  select * into d from internal.discord_directory where alliance_id = q.alliance_id for update;

  if q.kind = 'webhook' then
    update internal.discord_requests
       set answered_at = now(),
           result = case
             when v_err is null and v_json ->> 'guild_id' ~ '^[0-9]{15,25}$' then
               jsonb_build_object('guild', v_json ->> 'guild_id',
                                  'channel_id', v_json ->> 'channel_id')
             else jsonb_build_object('error', coalesce(v_err, 'no server in the answer'))
           end
     where request_id = p_request;
    perform internal.discord_webhooks_done(q.alliance_id);
    return;
  end if;

  if q.kind = 'create' then
    if v_err is null and v_json ->> 'id' ~ '^[0-9]+$' and v_json ->> 'token' is not null then
      v_url := 'https://discord.com/api/webhooks/' || (v_json ->> 'id') || '/'
               || (v_json ->> 'token');
      insert into public.notification_channels as n
        (channel, webhook_url, enabled, alliance_id, updated_by)
      values (q.detail ->> 'channel', v_url, true, q.alliance_id,
              (select u.id from auth.users u where u.id = (q.detail ->> 'by')::uuid))
      on conflict (channel) do update
         set webhook_url = excluded.webhook_url, enabled = true, last_error = null,
             updated_at = now(), updated_by = excluded.updated_by
       where coalesce(n.alliance_id, public.primary_own_alliance()) = excluded.alliance_id;
      get diagnostics v_kept = row_count;
      if v_kept = 0 then
        v_err := 'Another alliance took the name "' || (q.detail ->> 'channel')
                 || '" meanwhile. The webhook was made in Discord but is not used: '
                 || 'delete it there and pick another name.';
      else
        update internal.discord_directory
           set webhooks = webhooks || jsonb_build_object(q.detail ->> 'channel',
                                                         q.detail ->> 'discord_channel'),
               updated_at = now()
         where alliance_id = q.alliance_id;
      end if;
    end if;
    update internal.discord_requests
       set answered_at = now(),
           result = case when v_err is null then '{"ok": true}'::jsonb
                         else jsonb_build_object('error', v_err) end
     where request_id = p_request;
    return;
  end if;

  -- The rest are read and forgotten.
  delete from internal.discord_requests where request_id = p_request;

  if q.kind = 'application' then
    if v_err is null and v_json ->> 'id' ~ '^[0-9]{15,25}$' then
      update internal.discord_directory
         set application_id = v_json ->> 'id', updated_at = now()
       where alliance_id = q.alliance_id;
    end if;
    return;
  end if;

  -- guild, roles, channels: an answer about a server this alliance no longer
  -- uses is stale.
  if d.guild_id is distinct from q.detail ->> 'guild' then
    return;
  end if;

  if v_err is not null then
    update internal.discord_directory
       set problem = case
             when p_status in (403, 404) then 'not-in-server'
             when p_status = 401 then 'no-bot'
             else 'error' end,
           last_error = case
             when p_status in (403, 404) then
               'The bot is not in this alliance''s Discord server, or cannot see it. '
               || 'Invite it with the link below.'
             else v_err end,
           roles = case when p_status in (401, 403, 404) then '[]'::jsonb else roles end,
           channels = case when p_status in (401, 403, 404) then '[]'::jsonb else channels end,
           updated_at = now()
     where alliance_id = q.alliance_id;
    return;
  end if;

  if q.kind = 'guild' then
    update internal.discord_directory
       set guild_name = v_json ->> 'name',
           problem = case when problem in ('not-in-server', 'no-bot', 'error') then null
                          else problem end,
           last_error = case when problem in ('not-in-server', 'no-bot', 'error') then null
                             else last_error end,
           updated_at = now()
     where alliance_id = q.alliance_id;
  elsif q.kind = 'roles' and jsonb_typeof(v_json) = 'array' then
    update internal.discord_directory
       set roles = coalesce((
             select jsonb_agg(jsonb_build_object(
                      'id', r ->> 'id', 'name', r ->> 'name',
                      'color', coalesce((r ->> 'color')::int, 0),
                      'position', coalesce((r ->> 'position')::int, 0),
                      'managed', coalesce((r ->> 'managed')::boolean, false),
                      'mentionable', coalesce((r ->> 'mentionable')::boolean, false))
                    order by coalesce((r ->> 'position')::int, 0) desc, r ->> 'name')
               from jsonb_array_elements(v_json) r
              -- The @everyone role has the server's own id; it is a checkbox.
              where r ->> 'id' is distinct from d.guild_id
                and r ->> 'id' ~ '^[0-9]{15,25}$'), '[]'::jsonb),
           read_at = now(), updated_at = now()
     where alliance_id = q.alliance_id;
  elsif q.kind = 'channels' and jsonb_typeof(v_json) = 'array' then
    update internal.discord_directory
       set channels = coalesce((
             select jsonb_agg(jsonb_build_object(
                      'id', c ->> 'id', 'name', c ->> 'name',
                      'type', (c ->> 'type')::int,
                      'parent_id', c ->> 'parent_id',
                      'position', coalesce((c ->> 'position')::int, 0))
                    order by coalesce((c ->> 'position')::int, 0), c ->> 'name')
               from jsonb_array_elements(v_json) c
              where (c ->> 'type') in ('0', '4', '5')
                and c ->> 'id' ~ '^[0-9]{15,25}$'), '[]'::jsonb),
           read_at = now(), updated_at = now()
     where alliance_id = q.alliance_id;
  end if;
end;
$$;

-- Every answer pg_net has for an alliance (null: every alliance), and the end
-- of a question nobody answered in three minutes. Webhooks made more than ten
-- minutes ago are forgotten.
create function internal.discord_settle(p_alliance uuid)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_done int := 0;
begin
  delete from internal.discord_requests
   where kind = 'create' and answered_at < now() - interval '10 minutes'
     and (p_alliance is null or alliance_id = p_alliance);

  for r in
    select q.request_id, q.sent_at, h.id is not null as answered,
           h.status_code, h.content, h.timed_out, h.error_msg
      from internal.discord_requests q
      left join net._http_response h on h.id = q.request_id
     where q.answered_at is null
       and (p_alliance is null or q.alliance_id = p_alliance)
     order by q.request_id
  loop
    if r.answered then
      perform internal.discord_take(r.request_id, r.status_code, r.content,
                                    coalesce(r.timed_out, false), r.error_msg);
      v_done := v_done + 1;
    elsif r.sent_at < now() - interval '3 minutes' then
      perform internal.discord_take(r.request_id, null, null, true,
                                    'No answer recorded by pg_net.');
      v_done := v_done + 1;
    end if;
  end loop;
  return v_done;
end;
$$;

-- ------------------------------------------------------- what the screen calls

create function internal.discord_directory_gate()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (public.has_permission('discord.messages')
          or public.has_permission('schedule.manage')
          or public.current_app_role() = 'admin') then
    raise exception 'not allowed to read this alliance''s Discord server' using errcode = '42501';
  end if;
end;
$$;

-- Ask Discord again: every webhook of the alliance (which server, which
-- channel), the bot's application, and the server itself when it is known.
-- 'sent', 'wait' (asked in the last 15 seconds), 'no-bot', 'no-webhook'.
-- An alliance told it has no webhook is not made to wait: the screen asks
-- again the moment one is saved, and the last ask found nothing to send.
create function public.refresh_discord_directory()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_alliance uuid := public.active_alliance();
  v_token text := internal.discord_bot_token();
  d internal.discord_directory;
  c record;
  v_sent int := 0;
begin
  perform internal.discord_directory_gate();
  if v_alliance is null then
    raise exception 'no alliance to read' using errcode = '22023';
  end if;
  insert into internal.discord_directory (alliance_id) values (v_alliance)
  on conflict (alliance_id) do nothing;
  select * into d from internal.discord_directory where alliance_id = v_alliance for update;

  if d.asked_at > now() - interval '15 seconds' and d.problem is distinct from 'no-webhook' then
    return 'wait';
  end if;

  if v_token is null then
    update internal.discord_directory
       set problem = 'no-bot', asked_at = now(), updated_at = now(),
           last_error = 'No bot token is saved (runbook: gift-codes, step 4).'
     where alliance_id = v_alliance;
    return 'no-bot';
  end if;

  -- Answers still out from an earlier ask are not waited for.
  delete from internal.discord_requests
   where alliance_id = v_alliance and kind <> 'create';

  for c in
    select n.channel, internal.discord_webhook_api(n.webhook_url) as api
      from public.notification_channels n
     where coalesce(n.alliance_id, public.primary_own_alliance()) = v_alliance
     order by n.channel
     limit 25
  loop
    if c.api is not null then
      perform internal.discord_send(v_alliance, 'webhook', 'GET', c.api, null, null,
                                    jsonb_build_object('channel', c.channel));
      v_sent := v_sent + 1;
    end if;
  end loop;

  if v_sent = 0 then
    update internal.discord_directory
       set problem = 'no-webhook', asked_at = now(), updated_at = now(),
           last_error = 'This alliance has no Discord webhook yet. Paste one webhook URL '
                        || 'once; after that, channels are picked by name.'
     where alliance_id = v_alliance;
    return 'no-webhook';
  end if;

  if d.application_id is null then
    perform internal.discord_send(v_alliance, 'application', 'GET',
                                  'https://discord.com/api/v10/oauth2/applications/@me',
                                  null, v_token);
  end if;
  if d.guild_id is not null then
    perform internal.discord_ask_guild(v_alliance, d.guild_id, v_token);
  end if;

  -- Webhooks were asked about, so "no webhook" no longer holds; the answers
  -- say it again if none of them works.
  update internal.discord_directory
     set asked_at = now(), updated_at = now(),
         problem = case when problem in ('no-bot', 'no-webhook') then null else problem end,
         last_error = case when problem = 'no-webhook' then null else last_error end
   where alliance_id = v_alliance;
  return 'sent';
end;
$$;

-- The alliance's server as last read, after settling what has come back.
create function public.discord_directory()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_alliance uuid := public.active_alliance();
  d internal.discord_directory;
begin
  perform internal.discord_directory_gate();
  perform internal.discord_settle(v_alliance);
  select * into d from internal.discord_directory where alliance_id = v_alliance;

  return jsonb_build_object(
    'bot', internal.discord_bot_token() is not null,
    'guild', case when d.guild_id is null then null
                  else jsonb_build_object('id', d.guild_id, 'name', d.guild_name) end,
    'roles', coalesce(d.roles, '[]'::jsonb),
    'channels', coalesce(d.channels, '[]'::jsonb),
    'webhooks', coalesce(d.webhooks, '{}'::jsonb),
    'problem', d.problem,
    'error', d.last_error,
    'asked_at', d.asked_at,
    'read_at', d.read_at,
    'pending', exists (select 1 from internal.discord_requests r
                        where r.alliance_id = v_alliance and r.answered_at is null
                          and r.kind <> 'create'),
    -- View Channels 1024 + Read Message History 65536 (0358) + Manage Webhooks
    -- 536870912 (0411). Opening it again on a server the bot is in updates the
    -- bot's role to these.
    'invite_url', case when d.application_id is not null and d.guild_id is not null then
                    'https://discord.com/oauth2/authorize?client_id=' || d.application_id
                    || '&scope=bot%20applications.commands&permissions=536937472&guild_id='
                    || d.guild_id || '&disable_guild_select=true' end,
    'creates', coalesce((
      select jsonb_agg(jsonb_build_object(
               'channel', r.detail ->> 'channel',
               'discord_channel', r.detail ->> 'discord_channel',
               'sent_at', r.sent_at,
               'done', r.answered_at is not null,
               'error', r.result ->> 'error')
             order by r.sent_at desc)
        from internal.discord_requests r
       where r.alliance_id = v_alliance and r.kind = 'create'), '[]'::jsonb));
end;
$$;

-- An admin picks a text or announcement channel of the alliance's server; the
-- bot makes a webhook there and it is saved under p_channel (new, or replacing
-- that name's URL). 'sent', 'wait' (one for that name is on its way), 'no-bot'.
create function public.create_discord_webhook(p_channel text, p_discord_channel text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_alliance uuid := public.active_alliance();
  v_token text := internal.discord_bot_token();
  v_name text := btrim(coalesce(p_channel, ''));
  d internal.discord_directory;
begin
  if public.current_app_role() is distinct from 'admin' then
    raise exception 'only an admin adds a Discord channel' using errcode = '42501';
  end if;
  if v_name = '' or length(v_name) > 64 then
    raise exception 'a channel name is 1 to 64 characters' using errcode = '22023';
  end if;
  if v_token is null then
    return 'no-bot';
  end if;
  select * into d from internal.discord_directory where alliance_id = v_alliance;
  if d.guild_id is null then
    raise exception 'this alliance''s Discord server is not known yet: refresh it first'
      using errcode = '22023';
  end if;
  if not exists (select 1 from jsonb_array_elements(d.channels) ch
                  where ch ->> 'id' = p_discord_channel and ch ->> 'type' in ('0', '5')) then
    raise exception 'not a text channel of this alliance''s Discord server'
      using errcode = '22023';
  end if;
  if exists (select 1 from public.notification_channels n
              where n.channel = v_name
                and coalesce(n.alliance_id, public.primary_own_alliance())
                    is distinct from v_alliance) then
    raise exception 'another alliance already has a channel called %', v_name
      using errcode = '22023';
  end if;
  if exists (select 1 from internal.discord_requests r
              where r.alliance_id = v_alliance and r.kind = 'create'
                and r.answered_at is null and r.detail ->> 'channel' = v_name) then
    return 'wait';
  end if;

  perform internal.discord_send(
    v_alliance, 'create', 'POST',
    'https://discord.com/api/v10/channels/' || p_discord_channel || '/webhooks',
    jsonb_build_object('name', 'Dark War'), v_token,
    jsonb_build_object('channel', v_name, 'discord_channel', p_discord_channel,
                       'by', auth.uid()));
  return 'sent';
end;
$$;

-- ------------------------------------------------------------------- grants

revoke execute on function internal.discord_bot_token() from public, anon, authenticated;
revoke execute on function internal.discord_webhook_api(text) from public, anon, authenticated;
revoke execute on function internal.discord_send(uuid, text, text, text, jsonb, text, jsonb)
  from public, anon, authenticated;
revoke execute on function internal.discord_ask_guild(uuid, text, text)
  from public, anon, authenticated;
revoke execute on function internal.discord_error_text(int, jsonb, boolean, text)
  from public, anon, authenticated;
revoke execute on function internal.discord_webhooks_done(uuid) from public, anon, authenticated;
revoke execute on function internal.discord_take(bigint, int, text, boolean, text)
  from public, anon, authenticated;
revoke execute on function internal.discord_settle(uuid) from public, anon, authenticated;
revoke execute on function internal.discord_directory_gate() from public, anon, authenticated;

revoke execute on function public.refresh_discord_directory() from public, anon;
revoke execute on function public.discord_directory() from public, anon;
revoke execute on function public.create_discord_webhook(text, text) from public, anon;
grant execute on function public.refresh_discord_directory() to authenticated;
grant execute on function public.discord_directory() to authenticated;
grant execute on function public.create_discord_webhook(text, text) to authenticated;

comment on function public.discord_directory() is
  'The active alliance''s Discord server as the bot last read it (0411): roles '
  'and channels to pick by name, the channel each webhook posts into, what is '
  'wrong and the invite link. Settles answers first. discord.messages, '
  'schedule.manage or admin.';
comment on function public.refresh_discord_directory() is
  'Asks Discord again for the active alliance''s server (0411), at most every 15 s.';
comment on function public.create_discord_webhook(text, text) is
  'Admins: the bot makes a webhook in a channel of the alliance''s server and it is '
  'saved as a notification channel under the given name (0411).';

-- Answers for a screen that was closed before they came back.
select cron.schedule(
  'discord-directory-settle',
  '* * * * *',
  $$ select internal.discord_settle(null) $$
);
