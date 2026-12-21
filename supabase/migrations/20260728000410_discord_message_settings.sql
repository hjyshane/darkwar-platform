-- 0410: discord_message_settings - every Discord message's wording, mentions,
-- colour and sender name, set per alliance, with one renderer for both senders.
--
-- WHY. Two senders post to Discord: dw-notify on the collector PC (notices,
-- guides, rank periods, departures, treasure spots, collection stopped) and
-- the database's own `alerts-detect` cron (claims, sign-ups, disk, shield,
-- gift keys, attacks, alarms). Each wrote its wording in code, in English,
-- and only alarms could be edited or mention anybody (0322, 0380, 0408). The
-- owner asked (2026-12-21) for every message's wording and tags to be
-- editable, and for officers as well as admins to do it.
--
-- WHAT.
--
--   * `discord.messages`, a capability: officers and admins by default,
--     switchable per alliance in the permissions grid like every other.
--     Webhook URLs stay admin-only (0076); this edits words, not wiring.
--
--   * `discord_message_settings`, one row per alliance and message type: a
--     title and a body template, roles to mention, @everyone, an embed colour,
--     and the name and picture the webhook posts under. No row, or a null
--     field, is the message as it was before 0410, byte for byte.
--
--   * `notification_outbox.vars`, the values a template may use beyond
--     `{title}` and `{body}` (the sender's own wording, always available).
--     dw-notify fills it for its messages; the database's own alerts offer
--     `{title}` and `{body}` until their detectors are taught to fill it.
--
--   * ONE RENDERER. `internal.discord_dress` turns an outbox row and a
--     settings row into the JSON a webhook takes. `public.discord_payload`
--     (the row's settings looked up) is what the cron posts (next_alerts) and
--     what dw-notify reads as a computed column, so both senders mention,
--     colour and word a message the same way, and the dashboard's preview
--     (`preview_discord_message`, unsaved settings) is the same function on a
--     sample row: what the preview shows is what the channel gets.
--
--   * A TEST THAT POSTS AT ONCE. `send_discord_message_test` queues a row of
--     its own event, `message_test`, dressed as the chosen message, and hands
--     it to pg_net in the same call — nothing else can see the row before it
--     commits, so no other delivery pass can post it twice. The old Send test
--     waits for the collector's next pass, up to five minutes, and fails
--     silently when the collector is off. A test mentions nobody: its content
--     shows who the real one would mention, and allowed_mentions is empty.
--
-- SAFE MENTIONS. A message notifies exactly what its settings (and, for an
-- alarm, its board) name: allowed_mentions lists those roles and users by ID,
-- and parses @everyone only when @everyone is chosen. Mentions typed into a
-- template, or carried in by a member's name, render but notify nobody.
--
-- NOT HERE. Alarms keep their own per-board message and pings (0322, 0380,
-- 0408): a board is already a settings row of its own, so `schedule_reminder`
-- is not offered. Picking roles by name needs the bot in the alliance's
-- server and is the next piece; until then a role is its ID, which the
-- screen accepts pasted as `<@&id>` or digits.

-- ---------------------------------------------------------------- capability

insert into public.capabilities (capability, label, description, sort_order) values
  ('discord.messages', 'Word Discord messages',
   'Change what each Discord message says, which roles it mentions, its colour '
   'and the name it posts under, and send a test. Webhooks stay with admins.', 151);

insert into public.role_permissions (role, capability, allowed)
select r.role, 'discord.messages', r.role in ('officer', 'admin')
from (values ('viewer'::public.app_role), ('member'), ('officer'), ('admin')) as r(role);

-- ------------------------------------------------------------- the outbox

alter table public.notification_outbox
  add column vars jsonb check (vars is null or jsonb_typeof(vars) = 'object'),
  add column dress_as text;

comment on column public.notification_outbox.vars is
  'Values a message template may use beyond {title} and {body} (0410): '
  '{"name": "Ann", "link": "https://…"}. Null for a sender that offers none.';
comment on column public.notification_outbox.dress_as is
  'The message type whose settings dress this row, when it is not the row''s '
  'own event (0410): a message_test row is dressed as the message it tests.';

-- ------------------------------------------------------------ the catalogue

-- Every message type that can be dressed, what its template may use, and a
-- sample in the sender's own words for the preview. The sample is the shape
-- the real sender writes (compose.py, and the detectors named below), with
-- made-up values; placeholders past {title} and {body} are the keys the
-- sender puts in `vars`, and services/collector's test_notify_vars.py pins
-- dw-notify's half of that promise.
create function internal.discord_message_catalog()
returns table (
  event text, sender text, placeholders text[],
  sample_title text, sample_body text, sample_vars jsonb, sort_order int)
language sql
immutable
set search_path = ''
as $$
  values
    ('notices', 'collector', array['title', 'body', 'text', 'link'],
     'Bear hunt tonight',
     E'Gather at 20:00 UTC by the north gate. Bring your best marchers.\n\n' ||
       '[Read it on the dashboard](https://cbfw.us/#/notices/1)',
     '{"text": "Gather at 20:00 UTC by the north gate. Bring your best marchers.", "link": "https://cbfw.us/#/notices/1"}'::jsonb, 10),
    ('guides', 'collector', array['title', 'body', 'text', 'category', 'link'],
     'Black Gold: where to stand',
     E'_Events_\n\nStarters hold the left gate; substitutes wait at home.\n\n' ||
       '[Read it on the dashboard](https://cbfw.us/#/guides/1)',
     '{"text": "Starters hold the left gate; substitutes wait at home.", "category": "Events", "link": "https://cbfw.us/#/guides/1"}'::jsonb, 20),
    ('rank_period', 'collector', array['title', 'body', 'period', 'version', 'tiers', 'changes'],
     'Rank period built',
     E'**2026-12-01 → 2026-12-14**  ·  scoring v7\n\nR3 12  R4 30  R5 40\n\n' ||
       E'**Rank changes (2)**\n· Ann: R3 → R4\n· Ben: R4 → R3',
     jsonb_build_object('period', '2026-12-01 → 2026-12-14', 'version', '7',
                        'tiers', 'R3 12  R4 30  R5 40',
                        'changes', E'· Ann: R3 → R4\n· Ben: R4 → R3'), 30),
    ('departures', 'collector', array['title', 'body', 'name', 'alliance', 'last_seen', 'power'],
     'Member left the alliance',
     E'**Ann** is no longer in the alliance roster.\n' ||
       E'Last seen in Alpha: 2026-12-20 18:04Z\nPower at the time: 41,200,000',
     '{"name": "Ann", "alliance": "Alpha", "last_seen": "2026-12-20 18:04Z", "power": "41,200,000"}'::jsonb, 40),
    ('treasure_spots', 'collector', array['title', 'body', 'server', 'count', 'spots'],
     'Large Treasure Spots · #580 · 2',
     E'_Lanterns still hiding a Large Treasure Spot, and spots already open. ' ||
       E'Light-bearing troops near a lantern reveal it; scouts explore the spot._\n\n' ||
       E'`#580[X:456 Y:261]` · unlit lantern · 41m left\n' ||
       '`#580[X:470 Y:233]` · open · 3 exploring',
     jsonb_build_object('server', '580', 'count', '2',
                        'spots', E'`#580[X:456 Y:261]` · unlit lantern · 41m left\n' ||
                                 '`#580[X:470 Y:233]` · open · 3 exploring'), 50),
    ('member_attacked', 'database', array['title', 'body'],
     'Under attack — Ann',
     E'2 attacks in the last 10 minutes, 1 scout.\nFrom: Raider (#581)\nBase: X:456 Y:261',
     '{}'::jsonb, 60),
    ('shield_alert', 'database', array['title', 'body'],
     'Shield ending — Ann',
     E'Ann''s shield ends <t:1766340000:R>.\nBase: X:456 Y:261',
     '{}'::jsonb, 70),
    ('gift_key_expired', 'database', array['title', 'body'],
     'Gift Center key expired — Ann',
     E'Your Gift Center key stopped working, so gift codes are no longer claimed for you.\n' ||
       'Paste a fresh one: https://cbfw.us/#/account/gift-key',
     '{}'::jsonb, 80),
    ('gift_key_expired_officers', 'database', array['title', 'body'],
     'Gift Center keys expired — 2 members',
     E'These keys stopped working and nobody was mentioned for them.\n· Ann\n· Ben',
     '{}'::jsonb, 90),
    ('player_claim', 'database', array['title', 'body'],
     'Character claim waiting',
     E'**Ann** says they play **Ann** (#580). Approve or refuse it under Access.',
     '{}'::jsonb, 100),
    ('new_signup', 'database', array['title', 'body'],
     'New sign-up waiting',
     E'Somebody signed in and has no access yet (`1a2b3c4d`).\nSigned up: 2026-12-21 09:15Z',
     '{}'::jsonb, 110),
    ('data_stalled', 'collector', array['title', 'body', 'collector', 'since'],
     'Collection stopped',
     E'**PC-1** is running, but has not seen a packet in a long time.\n' ||
       E'Last seen: 2026-12-21 08:00Z\n\nThe dashboard will keep showing the last figures it received.',
     '{"collector": "PC-1", "since": "2026-12-21 08:00Z"}'::jsonb, 120),
    ('sync_stalled', 'database', array['title', 'body'],
     'Collector offline',
     E'**PC-1** has stopped checking in.\nLast heartbeat: 2026-12-21 08:00Z',
     '{}'::jsonb, 130),
    ('disk_high', 'database', array['title', 'body'],
     'Database disk filling up',
     E'The database is **6.9 GB** against an 8 GB disk.',
     '{}'::jsonb, 140)
$$;

revoke execute on function internal.discord_message_catalog() from public, anon, authenticated;

-- --------------------------------------------------------------- settings

create table public.discord_message_settings (
  alliance_id uuid not null references public.alliances (alliance_id) on delete cascade,
  event text not null,
  title_template text check (char_length(title_template) between 1 and 256),
  body_template text check (char_length(body_template) between 1 and 4000),
  mention_roles text[] not null default '{}'
    check (cardinality(mention_roles) <= 20
           and array_to_string(mention_roles, ',') ~ '^([0-9]{17,20}(,[0-9]{17,20})*)?$'),
  mention_everyone boolean not null default false,
  color int check (color between 0 and 16777215),
  -- Discord refuses a webhook name containing "discord" or "clyde", and the
  -- names "everyone" and "here", with a 400 that would fail every post.
  username text check (char_length(username) between 1 and 80
                       and username !~* '(discord|clyde)'
                       and lower(username) not in ('everyone', 'here')),
  avatar_url text check (avatar_url ~ '^https://' and char_length(avatar_url) <= 2048),
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now(),
  primary key (alliance_id, event)
);

comment on table public.discord_message_settings is
  'How one alliance''s Discord message of one type reads (0410): title and body '
  'templates over {title}, {body} and the type''s vars, roles to mention, '
  '@everyone, embed colour, webhook name and picture. No row, or a null field, '
  'is the message as its sender wrote it. Written through save_discord_message.';

alter table public.discord_message_settings enable row level security;

revoke all on public.discord_message_settings from anon, authenticated;
grant select on public.discord_message_settings to authenticated;

-- Read: the alliance on screen's rows, by holders of discord.messages. Writes
-- go through save_discord_message, so there is no write policy at all.
create policy discord_message_settings_read on public.discord_message_settings
  for select to authenticated
  using (alliance_id = (select public.active_alliance())
         and (select public.has_permission('discord.messages')));

-- ------------------------------------------------------------- rendering

-- `{name}` replaced by vars->>'name', in ONE pass: a value is never read again
-- for placeholders, so a member called "{body}" stays "{body}". A placeholder
-- with no value is left as typed, which is how the preview shows a typo.
create function internal.discord_fill(p_template text, p_vars jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_out text := '';
  v_rest text := p_template;
  v_key text;
  v_at int;
begin
  loop
    v_key := (regexp_match(v_rest, '\{([a-z_]+)\}'))[1];
    exit when v_key is null;
    v_at := position('{' || v_key || '}' in v_rest);
    v_out := v_out || left(v_rest, v_at - 1)
      || case when p_vars ? v_key then coalesce(p_vars ->> v_key, '')
              else '{' || v_key || '}' end;
    v_rest := substr(v_rest, v_at + char_length(v_key) + 2);
  end loop;
  return v_out || v_rest;
end;
$$;

revoke execute on function internal.discord_fill(text, jsonb) from public, anon, authenticated;

-- The webhook JSON for one outbox row under one settings row (null: none).
-- With no settings it is 0408's alert_payload exactly (410's test holds it to
-- that), so nothing already going out changes until somebody saves.
--
-- p_quiet is a test: the content says it is one and shows the mentions the
-- real message would make, and allowed_mentions lets none of them notify.
create function internal.discord_dress(
  o public.notification_outbox, s public.discord_message_settings, p_quiet boolean)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_vars jsonb := coalesce(o.vars, '{}'::jsonb)
                  || jsonb_build_object('title', o.title, 'body', o.body);
  v_title text := o.title;
  v_body text := o.body;
  v_everyone boolean := coalesce(o.ping_everyone, false) or coalesce(s.mention_everyone, false);
  v_roles text[];
  v_users jsonb;
  v_mentions text;
  v_embed jsonb;
  v_payload jsonb;
begin
  if s.title_template is not null then
    v_title := internal.discord_fill(s.title_template, v_vars);
  end if;
  if s.body_template is not null then
    v_body := internal.discord_fill(s.body_template, v_vars);
  end if;
  v_title := nullif(left(v_title, 256), '');
  v_body := nullif(left(v_body, 4096), '');

  -- The board's role (an alarm) first, then the settings', each once.
  select coalesce(array_agg(d.r order by d.n), '{}') into v_roles
  from (select x.r, min(x.n) as n
          from unnest(array_prepend(o.ping_role_id, coalesce(s.mention_roles, '{}')))
               with ordinality as x(r, n)
         where x.r is not null
         group by x.r) d;

  select jsonb_agg(d.u order by d.n) into v_users
  from (select x.u, min(x.n) as n
          from unnest(array_prepend(o.ping_user_id, coalesce(o.ping_user_ids, '{}')))
               with ordinality as x(u, n)
         where x.u is not null
         group by x.u) d;

  v_embed := jsonb_build_object('title', v_title, 'description', v_body);
  if v_title is null then v_embed := v_embed - 'title'; end if;
  if v_body is null then v_embed := v_embed - 'description'; end if;
  if v_title is null and v_body is null then
    v_embed := jsonb_build_object('description', U&'\200B');
  end if;
  if s.color is not null then
    v_embed := v_embed || jsonb_build_object('color', s.color);
  end if;

  -- The mention line, in alert_payload's order: @everyone, roles, the one
  -- user, then (on the same line) the title, and further users on a line of
  -- their own.
  v_mentions := nullif(concat_ws(' ',
      case when v_everyone then '@everyone' end,
      (select string_agg('<@&' || r || '>', ' ' order by i)
         from unnest(v_roles) with ordinality as x(r, i)),
      '<@' || o.ping_user_id || '>'), '');

  if p_quiet then
    v_payload := jsonb_build_object(
      'content', left('**Test** — how this message will look'
                        || coalesce(' · would mention ' || nullif(concat_ws(' ', v_mentions,
                             (select string_agg('<@' || u || '>', ' ' order by i)
                                from unnest(o.ping_user_ids) with ordinality as x(u, i))), ''), ''),
                      2000),
      'embeds', jsonb_build_array(v_embed),
      'allowed_mentions', jsonb_build_object('parse', jsonb_build_array()));
  elsif v_mentions is null and coalesce(cardinality(o.ping_user_ids), 0) = 0 then
    v_payload := jsonb_build_object(
      'embeds', jsonb_build_array(v_embed),
      'allowed_mentions', jsonb_build_object('parse', jsonb_build_array()));
  else
    v_payload := jsonb_build_object(
      'content', left(concat_ws(E'\n',
                                nullif(concat_ws(' ', v_mentions, v_title), ''),
                                (select string_agg('<@' || u || '>', ' ' order by i)
                                   from unnest(o.ping_user_ids) with ordinality as x(u, i))),
                      2000),
      'embeds', jsonb_build_array(v_embed),
      'allowed_mentions', jsonb_build_object(
          'parse', case when v_everyone then jsonb_build_array('everyone')
                        else jsonb_build_array() end)
        || case when cardinality(v_roles) = 0 then '{}'::jsonb
                else jsonb_build_object('roles', to_jsonb(v_roles)) end
        || case when v_users is null then '{}'::jsonb
                else jsonb_build_object('users', v_users) end);
  end if;

  if s.username is not null then
    v_payload := v_payload || jsonb_build_object('username', s.username);
  end if;
  if s.avatar_url is not null then
    v_payload := v_payload || jsonb_build_object('avatar_url', s.avatar_url);
  end if;
  return v_payload;
end;
$$;

revoke execute on function internal.discord_dress(
  public.notification_outbox, public.discord_message_settings, boolean)
  from public, anon, authenticated;

-- The row's own settings: those of the alliance its channel belongs to (the
-- primary for a channel from before 0199), for the message it is dressed as.
-- In `public` so dw-notify can read it as a computed column
-- (`select=*,discord_payload`); only the service role may call it.
create function public.discord_payload(o public.notification_outbox)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select internal.discord_dress(
    o,
    (select m from public.discord_message_settings m
       join public.notification_channels ch
         on m.alliance_id = coalesce(ch.alliance_id, public.primary_own_alliance())
      where ch.channel = o.channel
        and m.event = coalesce(o.dress_as, o.event)),
    o.event = 'message_test')
$$;

revoke execute on function public.discord_payload(public.notification_outbox)
  from public, anon, authenticated;
grant execute on function public.discord_payload(public.notification_outbox) to service_role;

comment on function public.discord_payload(public.notification_outbox) is
  'The JSON a webhook takes for one outbox row, dressed by its alliance''s '
  'discord_message_settings (0410). What the database''s cron posts and what '
  'dw-notify reads as a computed column. Service role only.';

-- 0408's selection, posting the dressed payload. With no settings saved the
-- payload is 0408's, byte for byte.
create or replace function internal.next_alerts(p_limit int)
returns table (notification_id bigint, url text, payload jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  select o.notification_id,
         ch.webhook_url,
         public.discord_payload(o)
  from public.notification_outbox o
  join public.notification_channels ch on ch.channel = o.channel and ch.enabled
  where o.delivered_at is null
    and o.transport_request_id is null
    and o.attempts < 5
    and o.expired_at is null
    and (o.expires_at is null or o.expires_at > now())
    and o.event = any (internal.database_owned_events())
  order by o.created_at, o.notification_id
  limit p_limit
$$;

-- 0397's list, one longer: a message test is posted by the database. The same
-- list as DATABASE_OWNED in services/collector/.../notify/worker.py.
create or replace function internal.database_owned_events()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['sync_stalled', 'player_claim', 'new_signup', 'schedule_reminder',
               'disk_high', 'shield_alert', 'gift_key_expired',
               'gift_key_expired_officers', 'member_attacked', 'message_test']::text[]
$$;

-- ------------------------------------------------------------- the screen

create function public.discord_message_catalog()
returns table (
  event text, sender text, placeholders text[],
  sample_title text, sample_body text, sort_order int)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.has_permission('discord.messages') then
    raise exception 'not allowed to word Discord messages' using errcode = '42501';
  end if;
  return query
    select c.event, c.sender, c.placeholders, c.sample_title, c.sample_body, c.sort_order
    from internal.discord_message_catalog() c
    order by c.sort_order;
end;
$$;

revoke execute on function public.discord_message_catalog() from public, anon;
grant execute on function public.discord_message_catalog() to authenticated;

comment on function public.discord_message_catalog() is
  'The message types the alliance on screen can word (0410), with what their '
  'templates may use and a sample in the sender''s words. discord.messages only.';

-- Validates and fills a settings row from the screen's fields, without saving.
-- Blank strings are "as the sender wrote it", so the screen can send what its
-- fields hold. Raises 22023 naming the field; the screen shows the message.
create function internal.discord_settings_from(
  p_event text, p_title_template text, p_body_template text, p_mention_roles text[],
  p_mention_everyone boolean, p_color int, p_username text, p_avatar_url text)
returns public.discord_message_settings
language plpgsql
stable
set search_path = ''
as $$
declare
  s public.discord_message_settings;
  v_roles text[];
begin
  if not exists (select 1 from internal.discord_message_catalog() c where c.event = p_event) then
    raise exception 'there is no Discord message called %', coalesce(p_event, 'null')
      using errcode = '22023';
  end if;

  -- `<@&123…>` as Discord copies a role, or the bare ID; each once.
  select coalesce(array_agg(d.r order by d.n), '{}') into v_roles
  from (select x.r, min(y.n) as n
          from unnest(coalesce(p_mention_roles, '{}')) with ordinality as y(raw, n)
          cross join lateral (select regexp_replace(btrim(y.raw), '^<@&([0-9]+)>$', '\1') as r) x
         where btrim(y.raw) <> ''
         group by x.r) d;
  if exists (select 1 from unnest(v_roles) r where r !~ '^[0-9]{17,20}$') then
    raise exception 'a role is its ID: 17 to 20 digits, or <@&ID> as Discord copies it'
      using errcode = '22023';
  end if;
  if cardinality(v_roles) > 20 then
    raise exception 'at most 20 roles' using errcode = '22023';
  end if;
  if char_length(p_title_template) > 256 then
    raise exception 'the title is at most 256 characters' using errcode = '22023';
  end if;
  if char_length(p_body_template) > 4000 then
    raise exception 'the message is at most 4000 characters' using errcode = '22023';
  end if;
  if p_color is not null and p_color not between 0 and 16777215 then
    raise exception 'the colour is not a colour' using errcode = '22023';
  end if;
  if nullif(btrim(p_username), '') is not null and (
       char_length(btrim(p_username)) > 80
       or btrim(p_username) ~* '(discord|clyde)'
       or lower(btrim(p_username)) in ('everyone', 'here')) then
    raise exception 'Discord refuses that name: at most 80 characters, not "everyone" or "here", '
      'and not containing "discord" or "clyde"' using errcode = '22023';
  end if;
  if nullif(btrim(p_avatar_url), '') is not null and (
       btrim(p_avatar_url) !~ '^https://' or char_length(btrim(p_avatar_url)) > 2048) then
    raise exception 'the picture is an https:// link' using errcode = '22023';
  end if;

  s.alliance_id := public.active_alliance();
  s.event := p_event;
  s.title_template := nullif(p_title_template, '');
  s.body_template := nullif(p_body_template, '');
  s.mention_roles := v_roles;
  s.mention_everyone := coalesce(p_mention_everyone, false);
  s.color := p_color;
  s.username := nullif(btrim(p_username), '');
  s.avatar_url := nullif(btrim(p_avatar_url), '');
  return s;
end;
$$;

revoke execute on function internal.discord_settings_from(
  text, text, text, text[], boolean, int, text, text) from public, anon, authenticated;

create function public.save_discord_message(
  p_event text, p_title_template text, p_body_template text, p_mention_roles text[],
  p_mention_everyone boolean, p_color int, p_username text, p_avatar_url text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.discord_message_settings;
begin
  if not public.has_permission('discord.messages') then
    raise exception 'not allowed to word Discord messages' using errcode = '42501';
  end if;
  if public.active_alliance() is null then
    raise exception 'no alliance on screen' using errcode = '42501';
  end if;

  s := internal.discord_settings_from(p_event, p_title_template, p_body_template,
         p_mention_roles, p_mention_everyone, p_color, p_username, p_avatar_url);

  -- Everything as the sender wrote it is no row at all, so "Reset" leaves
  -- nothing behind to drift.
  if s.title_template is null and s.body_template is null and cardinality(s.mention_roles) = 0
     and not s.mention_everyone and s.color is null and s.username is null
     and s.avatar_url is null then
    delete from public.discord_message_settings m
    where m.alliance_id = s.alliance_id and m.event = s.event;
    return;
  end if;

  insert into public.discord_message_settings as m
    (alliance_id, event, title_template, body_template, mention_roles, mention_everyone,
     color, username, avatar_url, updated_by, updated_at)
  values (s.alliance_id, s.event, s.title_template, s.body_template, s.mention_roles,
          s.mention_everyone, s.color, s.username, s.avatar_url, auth.uid(), now())
  on conflict (alliance_id, event) do update
    set title_template = excluded.title_template,
        body_template = excluded.body_template,
        mention_roles = excluded.mention_roles,
        mention_everyone = excluded.mention_everyone,
        color = excluded.color,
        username = excluded.username,
        avatar_url = excluded.avatar_url,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at;
end;
$$;

revoke execute on function public.save_discord_message(
  text, text, text, text[], boolean, int, text, text) from public, anon;
grant execute on function public.save_discord_message(
  text, text, text, text[], boolean, int, text, text) to authenticated;

comment on function public.save_discord_message(text, text, text, text[], boolean, int, text, text) is
  'Saves how the alliance on screen''s Discord message of one type reads (0410). '
  'Blank fields are the sender''s own wording; all blank removes the row. '
  'discord.messages only.';

-- A sample row of the type, as its sender would write it.
create function internal.discord_sample(p_event text, p_channel text)
returns public.notification_outbox
language plpgsql
stable
set search_path = ''
as $$
declare
  o public.notification_outbox;
begin
  select p_channel, p_event, c.sample_title, c.sample_body, c.sample_vars
    into o.channel, o.event, o.title, o.body, o.vars
  from internal.discord_message_catalog() c
  where c.event = p_event;
  o.idempotency_key := 'sample';
  -- The personal alerts mention their member; the sample mentions a made-up one,
  -- so the preview shows where that mention goes.
  if p_event in ('shield_alert', 'member_attacked', 'gift_key_expired') then
    o.ping_user_id := '100000000000000001';
  end if;
  return o;
end;
$$;

revoke execute on function internal.discord_sample(text, text) from public, anon, authenticated;

-- What the channel would get, under the settings on the screen (not yet
-- saved), for a sample of the type. The same renderer the senders use.
create function public.preview_discord_message(
  p_event text, p_title_template text, p_body_template text, p_mention_roles text[],
  p_mention_everyone boolean, p_color int, p_username text, p_avatar_url text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.has_permission('discord.messages') then
    raise exception 'not allowed to word Discord messages' using errcode = '42501';
  end if;
  return internal.discord_dress(
    internal.discord_sample(p_event, null),
    internal.discord_settings_from(p_event, p_title_template, p_body_template,
      p_mention_roles, p_mention_everyone, p_color, p_username, p_avatar_url),
    false);
end;
$$;

revoke execute on function public.preview_discord_message(
  text, text, text, text[], boolean, int, text, text) from public, anon;
grant execute on function public.preview_discord_message(
  text, text, text, text[], boolean, int, text, text) to authenticated;

comment on function public.preview_discord_message(text, text, text, text[], boolean, int, text, text) is
  'The webhook JSON a sample of one message type would post under the given, '
  'unsaved settings (0410): the senders'' own renderer. discord.messages only.';

-- Posts a sample of the type, dressed by the SAVED settings, into the channel
-- the alliance on screen routes that type to - now, not on a later pass.
create function public.send_discord_message_test(p_event text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_alliance uuid := public.active_alliance();
  v_channel text;
  v_url text;
  o public.notification_outbox;
  v_id bigint;
begin
  if not public.has_permission('discord.messages') then
    raise exception 'not allowed to word Discord messages' using errcode = '42501';
  end if;
  if not exists (select 1 from internal.discord_message_catalog() c where c.event = p_event) then
    raise exception 'there is no Discord message called %', coalesce(p_event, 'null')
      using errcode = '22023';
  end if;

  v_channel := internal.alert_channel(p_event, v_alliance);
  if v_channel is null then
    return 'off';
  end if;
  select ch.webhook_url into v_url
  from public.notification_channels ch
  where ch.channel = v_channel and ch.enabled
    and coalesce(ch.alliance_id, public.primary_own_alliance()) is not distinct from v_alliance;
  if v_url is null then
    return 'no-webhook';
  end if;

  o := internal.discord_sample(p_event, v_channel);
  -- One a minute per message and channel: a held-down button is one test.
  insert into public.notification_outbox
    (channel, event, dress_as, idempotency_key, title, body, vars, ping_user_id, expires_at)
  values (v_channel, 'message_test', p_event,
          'message_test:' || p_event || ':' || v_channel || ':'
            || floor(extract(epoch from now()) / 60)::bigint,
          o.title, o.body, o.vars, o.ping_user_id, now() + interval '10 minutes')
  on conflict (idempotency_key) do nothing
  returning notification_id into v_id;
  if v_id is null then
    return 'wait';
  end if;

  -- Handed to pg_net here: the row is not visible to the cron's pass until
  -- this commits, by which time it already has its request.
  update public.notification_outbox t
  set transport_request_id = (
        select net.http_post(
          url := v_url,
          body := public.discord_payload(t),
          headers := '{"Content-Type": "application/json"}'::jsonb)),
      attempts = t.attempts + 1
  where t.notification_id = v_id;
  return 'sent';
end;
$$;

revoke execute on function public.send_discord_message_test(text) from public, anon;
grant execute on function public.send_discord_message_test(text) to authenticated;

comment on function public.send_discord_message_test(text) is
  'Posts a sample of one message type, dressed by the alliance''s saved settings, '
  'into the channel that type is routed to, at once (0410). It mentions nobody. '
  'Returns sent, wait (one a minute), off (not routed) or no-webhook. '
  'discord.messages only.';
