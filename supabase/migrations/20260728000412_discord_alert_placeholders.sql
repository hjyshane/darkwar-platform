-- 0412: discord_alert_placeholders - the database's alerts offer their values to templates.
--
-- 0410 let every Discord message be worded per alliance, but the alerts the
-- database writes itself (shield, attack, gift key, claim, sign-up, collector
-- offline, disk) offered only {title} and {body}: the whole sender text or
-- nothing. Their detectors already know the parts — the character, when the
-- shield ends, where the base is, who attacked — so each now writes them to
-- notification_outbox.vars, the column dw-notify has filled for its own
-- messages since 0410, and the catalogue lists them for the editor.
--
--   member_attacked            {name} {coords} {attacks} {last_attack} {rallies}
--                              {rally_by} {rally_at} {scouts} {attackers}
--   shield_alert               {name} {status} {ends_in} {ends_at} {coords} {seen}
--   gift_key_expired           {name} {expired} {link}
--   gift_key_expired_officers  {count} {names} {link}
--   player_claim               {member} {name} {filed}
--   new_signup                 {account} {signed_up}
--   sync_stalled               {collector} {since}
--   disk_high                  {size} {limit}
--
-- Times are Discord timestamps (<t:…:R> "in 2 hours", <t:…:F> a date and
-- time), drawn in each reader's own zone, as the bodies already use them.
-- Names are escaped for Discord markdown as the bodies escape them. A value
-- the detector does not have is an empty string, so its placeholder vanishes
-- instead of showing as typed.
--
-- {status} is shield_alert's situation — ending, ended or down — because one
-- template words all three: a step before the end, the end, and the kill-day
-- "seen without a shield" (0398).
--
-- Every detector is its latest body with vars added to the insert; nothing
-- else about when or to whom it posts changes. With no settings saved the
-- message is byte for byte what it was: vars are read only by a template.
--
-- Also, a member's own shield test (send_shield_alert_test, 0367) is dressed
-- in the alliance's look only. Since 0410 it took the saved wording, which can
-- drop the line saying it is a test, and the saved role and @everyone
-- mentions, which pinged the alliance every time a member checked their own
-- alert.
--
-- Deliberately not here: the alarm boards (schedule_reminder), which keep
-- their own per-board wording and pings.

-- ------------------------------------------------------------------ helpers

-- A Discord timestamp: <t:epoch:R> or another style. Null in, null out.
create function internal.discord_time(p_at timestamptz, p_style text)
returns text
language sql
immutable
set search_path = ''
as $$
  select '<t:' || extract(epoch from p_at)::bigint || ':' || p_style || '>'
$$;

-- "#580 X:456 Y:261", the server left out when unknown; null without x and y.
create function internal.alert_coords(p_server int, p_x int, p_y int)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_x is not null and p_y is not null
              then coalesce('#' || p_server || ' ', '') || 'X:' || p_x || ' Y:' || p_y end
$$;

-- The shield alerts' values, the step alerts' (0367) and the kill-day "down"
-- (0398) alike. p_seen: the sighting the message reports.
create function internal.shield_alert_vars(
  p_name text, p_status text, p_end timestamptz, p_seen timestamptz,
  p_map_server int, p_x int, p_y int)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'name', internal.shield_alert_name(p_name),
    'status', p_status,
    'ends_in', internal.discord_time(p_end, 'R'),
    'ends_at', internal.discord_time(p_end, 'F'),
    'coords', internal.alert_coords(p_map_server, p_x, p_y),
    'seen', internal.discord_time(p_seen, 'R'))
$$;

revoke execute on function internal.discord_time(timestamptz, text) from public, anon, authenticated;
revoke execute on function internal.alert_coords(int, int, int) from public, anon, authenticated;
revoke execute on function internal.shield_alert_vars(text, text, timestamptz, timestamptz, int, int, int)
  from public, anon, authenticated;

-- -------------------------------------------------------------- the catalogue

-- 0410's list with the database's rows given their placeholders, and samples
-- in the detectors' real wording so the preview and a message test look like
-- the alert. The collector's rows are unchanged; services/collector's
-- test_notify_vars.py reads them from the newest migration that defines this.
create or replace function internal.discord_message_catalog()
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
    ('member_attacked', 'database',
     array['title', 'body', 'name', 'coords', 'attacks', 'last_attack', 'rallies', 'rally_by',
           'rally_at', 'scouts', 'attackers'],
     'Under attack — Ann',
     E'Ann was attacked 2 times, last <t:1766340000:R>.\nScouted 1 time.\n' ||
       E'By: Raider [ENM] #585 ×2.\nBase: #580 X:456 Y:261',
     jsonb_build_object('name', 'Ann', 'coords', '#580 X:456 Y:261', 'attacks', '2',
                        'last_attack', '<t:1766340000:R>', 'rallies', '0', 'rally_by', '',
                        'rally_at', '', 'scouts', '1', 'attackers', 'Raider [ENM] #585 ×2'), 60),
    ('shield_alert', 'database',
     array['title', 'body', 'name', 'status', 'ends_in', 'ends_at', 'coords', 'seen'],
     'Shield ending — Ann',
     E'Ann''s shield ends <t:1766340000:F> (<t:1766340000:R>).\nBase: #580 X:456 Y:261\n' ||
       'Last seen <t:1766336400:R>. If you have shielded again since then, ignore this.',
     jsonb_build_object('name', 'Ann', 'status', 'ending', 'ends_in', '<t:1766340000:R>',
                        'ends_at', '<t:1766340000:F>', 'coords', '#580 X:456 Y:261',
                        'seen', '<t:1766336400:R>'), 70),
    ('gift_key_expired', 'database', array['title', 'body', 'name', 'expired', 'link'],
     'Gift Center key expired — Ann',
     E'Ann''s Gift Center key stopped working <t:1766336400:R>, so gift codes for this ' ||
       E'character are waiting.\n[Link it again](https://cbfw.us/#/account/gift-key): show ' ||
       'the QR there and scan it in the game (Settings › Scan). Codes that are still live ' ||
       'go out by themselves once it is linked.',
     jsonb_build_object('name', 'Ann', 'expired', '<t:1766336400:R>',
                        'link', 'https://cbfw.us/#/account/gift-key'), 80),
    ('gift_key_expired_officers', 'database', array['title', 'body', 'count', 'names', 'link'],
     'Gift Center keys expired — 2 members to remind',
     E'These keys stopped working and nobody was mentioned for them, so their gift codes ' ||
       E'are waiting:\n• Ann — Discord not linked\n• Ben — no site account\n\n' ||
       'Send each a new invite link (Gift codes › Members), or ask them to scan the QR again ' ||
       'at https://cbfw.us/#/account/gift-key.',
     jsonb_build_object('count', '2', 'names', E'• Ann — Discord not linked\n• Ben — no site account',
                        'link', 'https://cbfw.us/#/account/gift-key'), 90),
    ('player_claim', 'database', array['title', 'body', 'member', 'name', 'filed'],
     'Player link requested',
     E'**annie** is asking to be linked to **Ann**.\n\nFiled: 2026-12-21 09:15Z',
     '{"member": "annie", "name": "Ann", "filed": "2026-12-21 09:15Z"}'::jsonb, 100),
    ('new_signup', 'database', array['title', 'body', 'account', 'signed_up'],
     'Someone is waiting for access',
     E'Somebody signed in and has no access yet (`1a2b3c4d`).\n\nSigned up: 2026-12-21 09:15Z' ||
       E'\n\nThey need a join code before they can see anything.',
     '{"account": "1a2b3c4d", "signed_up": "2026-12-21 09:15Z"}'::jsonb, 110),
    ('data_stalled', 'collector', array['title', 'body', 'collector', 'since'],
     'Collection stopped',
     E'**PC-1** is running, but has not seen a packet in a long time.\n' ||
       E'Last seen: 2026-12-21 08:00Z\n\nThe dashboard will keep showing the last figures it received.',
     '{"collector": "PC-1", "since": "2026-12-21 08:00Z"}'::jsonb, 120),
    ('sync_stalled', 'database', array['title', 'body', 'collector', 'since'],
     'Collection stopped',
     E'**PC-1** has stopped checking in.\n\nLast seen: 2026-12-21 08:00Z\n' ||
       'Nothing is being collected or synced until it comes back.',
     '{"collector": "PC-1", "since": "2026-12-21 08:00Z"}'::jsonb, 130),
    ('disk_high', 'database', array['title', 'body', 'size', 'limit'],
     'Database is nearly full',
     E'The database is **7782 MB** against an 8 GB disk (alert line 7680 MB).\n\n' ||
       'The last retention pass kept up, so what is left is data retention does not cover.',
     '{"size": "7782 MB", "limit": "7680 MB"}'::jsonb, 140)
$$;

-- ------------------------------------------------------------- the dressing

-- 0410's body (with #791's length rule), and a member's own test dressed in
-- the look only.
create or replace function internal.discord_dress(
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
  -- A member's own test (send_shield_alert_test, 0367) says it is a test and
  -- mentions that member: the alliance's look, but not its wording or its
  -- role and @everyone mentions (0412).
  if o.alarm_step = 'test' then
    s.title_template := null;
    s.body_template := null;
    s.mention_roles := null;
    s.mention_everyone := false;
    -- Worked out in the declarations, from the settings as they came in.
    v_everyone := coalesce(o.ping_everyone, false);
  end if;

  if s.title_template is not null then
    v_title := internal.discord_fill(s.title_template, v_vars);
  end if;
  if s.body_template is not null then
    v_body := internal.discord_fill(s.body_template, v_vars);
  end if;
  -- Discord's caps, cut here only where the database posts the row itself.
  -- dw-notify posts everything else and cuts after it has stripped the
  -- board's colour markup and flattened its tables (finish_dressed_payload),
  -- with a "(truncated)" marker, as it did before 0410. Cutting the raw text
  -- here would spend the 4096 on markup that never reaches the channel and
  -- drop a guide's closing link (Codex on #791).
  if o.event = any (internal.database_owned_events()) then
    v_title := left(v_title, 256);
    v_body := left(v_body, 4096);
  end if;
  v_title := nullif(v_title, '');
  v_body := nullif(v_body, '');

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

-- -------------------------------------------------------------- the detectors

-- sync_stalled: 0130's body; {collector} and {since}, as dw-notify's own "data stalled" offers.
create or replace function internal.detect_sync_stalled()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_routing jsonb;
  v_channel text;
  v_written int := 0;
begin
  select value into v_routing from public.app_settings where key = 'discord_notifications';
  v_channel := v_routing -> 'sync_stalled' ->> 'channel';
  if v_channel is null or coalesce((v_routing -> 'sync_stalled' ->> 'enabled')::boolean, false) is not true
  then
    -- Switched off is silent, and silent means no query beyond this one. This
    -- runs every minute forever.
    return 0;
  end if;

  with silent as (
    select c.collector_id, c.name, c.last_heartbeat_at
    from public.collectors c
    where c.last_heartbeat_at is not null
      -- Ten minutes, matching SYNC_SILENCE in the worker. The dashboard calls
      -- the board stale after one; a badge may flicker and a Discord message
      -- may not.
      and c.last_heartbeat_at < now() - interval '10 minutes'
  )
  insert into public.notification_outbox (channel, event, idempotency_key, title, body, vars)
  select
    v_channel,
    'sync_stalled',
    'sync_stalled:' || s.collector_id || ':' ||
      to_char(s.last_heartbeat_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS+00:00'),
    'Collection stopped',
    '**' || coalesce(s.name, left(s.collector_id::text, 8)) || '** has stopped checking in.'
      || chr(10) || chr(10)
      || 'Last seen: ' || to_char(s.last_heartbeat_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI')
      || 'Z' || chr(10)
      || 'Nothing is being collected or synced until it comes back.',
    jsonb_build_object(
      'collector', coalesce(s.name, left(s.collector_id::text, 8)),
      'since', to_char(s.last_heartbeat_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || 'Z')
  from silent s
  on conflict (idempotency_key) do nothing;

  get diagnostics v_written = row_count;
  return v_written;
end;
$$;

-- player_claim: 0199's body; {member} is the site account, {name} the character.
create or replace function internal.detect_player_claims()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_written int := 0;
begin
  insert into public.notification_outbox (channel, event, idempotency_key, title, body, vars)
  select
    ch.channel,
    'player_claim',
    'player_claim:' || c.user_id || ':' || coalesce(p.game_uid::text, 'null') || ':' ||
      to_char(c.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US+00:00'),
    'Player link requested',
    '**' || coalesce(u.display_name, 'member ' || left(c.user_id::text, 8)) ||
      '** is asking to be linked to **' ||
      coalesce(p.current_name, 'UID ' || p.game_uid::text, 'an unnamed player') || '**.'
      || chr(10) || chr(10)
      || 'Filed: ' || to_char(c.created_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || 'Z',
    jsonb_build_object(
      'member', coalesce(u.display_name, 'member ' || left(c.user_id::text, 8)),
      'name', coalesce(p.current_name, 'UID ' || p.game_uid::text, 'an unnamed player'),
      'filed', to_char(c.created_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || 'Z')
  from public.player_claims c
  cross join lateral (
    select internal.alert_channel('player_claim', c.alliance_id) as channel
  ) ch
  left join public.players p on p.player_id = c.player_id
  left join public.app_users u on u.user_id = c.user_id
  where c.status = 'pending'
    and ch.channel is not null
  on conflict (idempotency_key) do nothing;

  get diagnostics v_written = row_count;
  return v_written;
end;
$$;

-- new_signup: 0199's body; {account} is the start of the account id the body shows.
create or replace function internal.detect_new_signups()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_written int := 0;
begin
  insert into public.notification_outbox (channel, event, idempotency_key, title, body, vars)
  select
    ch.channel,
    'new_signup',
    'new_signup:' || a.id,
    'Someone is waiting for access',
    'Somebody signed in and has no access yet (`' || left(a.id::text, 8) || '`).'
      || chr(10) || chr(10)
      || coalesce('Signed up: '
           || to_char(a.created_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || 'Z',
         'Sign-up date unknown.')
      || chr(10) || chr(10)
      || 'They need a join code before they can see anything.',
    jsonb_build_object(
      'account', left(a.id::text, 8),
      'signed_up', coalesce(
        to_char(a.created_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || 'Z', 'unknown'))
  from auth.users a
  -- The alliance they asked for (0193), if it is one of ours; the primary
  -- otherwise, which is where an account that asked nothing has always waited.
  -- The metadata is the user's own to write. The uuid cast sits inside the
  -- CASE branch the regex guards, so a malformed value reads as "asked for
  -- nothing" instead of aborting the minute cron (and sync_stalled with it).
  cross join lateral (
    select case
      when a.raw_user_meta_data ->> 'alliance_id'
           ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then (select x.alliance_id from public.alliances x
               where x.alliance_id = (a.raw_user_meta_data ->> 'alliance_id')::uuid
                 and x.is_own)
    end as asked
  ) q
  cross join lateral (
    select internal.alert_channel('new_signup', q.asked) as channel
  ) ch
  left join public.app_users u on u.user_id = a.id
  where u.user_id is null
    and ch.channel is not null
  on conflict (idempotency_key) do nothing;

  get diagnostics v_written = row_count;
  return v_written;
end;
$$;

-- disk_high: 0261's body.
create or replace function internal.detect_disk_high(
  p_limit_bytes bigint default (7.5 * 1024 ^ 3)::bigint
)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_channel text := internal.alert_channel('disk_high');
  v_bytes bigint;
  v_last record;
  v_written int := 0;
begin
  if v_channel is null then
    return 0;
  end if;

  v_bytes := pg_database_size(current_database());
  if v_bytes <= p_limit_bytes then
    return 0;
  end if;

  select r.ran_at, r.behind, r.deleted
    into v_last
  from internal.retention_runs r
  order by r.run_id desc
  limit 1;

  insert into public.notification_outbox (channel, event, idempotency_key, title, body, vars)
  values (
    v_channel,
    'disk_high',
    'disk_high:' || to_char(now() at time zone 'UTC', 'YYYY-MM-DD'),
    'Database is nearly full',
    'The database is **' || pg_size_pretty(v_bytes) || '** against an 8 GB disk'
      || ' (alert line ' || pg_size_pretty(p_limit_bytes) || ').'
      || chr(10) || chr(10)
      || case
           when v_last.ran_at is null then 'The daily retention pass has not run yet.'
           when v_last.behind then 'The last retention pass ran out of batches '
             || 'before it ran out of work - it is behind.'
           else 'The last retention pass kept up, so what is left is data '
             || 'retention does not cover.'
         end
      || chr(10) || chr(10)
      || 'Look: `select * from internal.retention_runs order by ran_at desc limit 5`. '
      || 'Deleted rows only free disk after a VACUUM FULL '
      || '(docs/runbooks/retention.md).',
    jsonb_build_object('size', pg_size_pretty(v_bytes), 'limit', pg_size_pretty(p_limit_bytes))
  )
  on conflict (idempotency_key) do nothing;

  get diagnostics v_written = row_count;
  return v_written;
end;
$$;

-- shield_alert, the steps: 0367's body.
create or replace function internal.detect_shield_alerts()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_written int := 0;
begin
  with due as materialized (
    -- Per character, the latest step that came due in the last 15 minutes.
    select distinct on (s.player_id)
           s.player_id, s.user_id, p.current_name as name,
           w.shield_end_at, w.captured_at as seen_at, w.map_server, w.x, w.y,
           st.step,
           w.shield_end_at - make_interval(mins => st.step) as fire_at
      from public.shield_alerts s
      -- Still this account's character: a link moved elsewhere sends nothing.
      join public.user_players up on up.player_id = s.player_id and up.user_id = s.user_id
      join public.players p on p.player_id = s.player_id
      cross join lateral (
        select x.shield_end_at, x.captured_at, x.x, x.y,
               coalesce(x.map_server_id, x.server_id) as map_server
          from public.world_city_snapshots x
         where x.game_uid = p.game_uid
         order by x.captured_at desc
         limit 1
      ) w
      cross join lateral unnest(s.steps) as st(step)
     where s.enabled
       and w.shield_end_at > w.captured_at
       and w.shield_end_at - make_interval(mins => st.step) <= now()
       and w.shield_end_at - make_interval(mins => st.step) > now() - interval '15 minutes'
       and (st.step = 0 or w.shield_end_at > now())
     order by s.player_id, w.shield_end_at - make_interval(mins => st.step) desc
  ),
  routed as materialized (
    select d.*,
           -- alert_channel reads a null alliance as the primary's (0199): no
           -- roster of ours must mean no channel, not the primary's.
           case when ro.alliance_id is not null
                then internal.alert_channel('shield_alert', ro.alliance_id) end as channel,
           internal.discord_user_id(d.user_id) as discord_id
      from due d
      cross join lateral (select internal.shield_alert_alliance(d.player_id) as alliance_id) ro
     -- Sent already for (nearly) this end: under 2 minutes is the same shield.
     where not exists (
       select 1 from public.notification_outbox o
        where o.player_id = d.player_id
          and o.event = 'shield_alert'
          and o.alarm_step = d.step::text
          and o.anchor_at > d.shield_end_at - interval '2 minutes'
          and o.anchor_at < d.shield_end_at + interval '2 minutes')
  )
  insert into public.notification_outbox
    (channel, event, idempotency_key, title, body, vars, ping_user_id, player_id,
     alarm_step, anchor_at, expires_at)
  select r.channel,
         'shield_alert',
         'shield_alert:' || r.player_id || ':' || r.step || ':'
           || extract(epoch from r.shield_end_at)::bigint,
         internal.shield_alert_title(r.name, r.step),
         internal.shield_alert_body(r.name, r.step, r.shield_end_at, r.seen_at,
                                    r.map_server, r.x, r.y),
         internal.shield_alert_vars(r.name, case when r.step = 0 then 'ended' else 'ending' end,
                                    r.shield_end_at, r.seen_at, r.map_server, r.x, r.y),
         r.discord_id,
         r.player_id,
         r.step::text,
         r.shield_end_at,
         -- "Ends in 10 minutes" is noise once it has ended.
         case when r.step = 0 then r.fire_at + interval '15 minutes'
              else least(r.fire_at + interval '15 minutes', r.shield_end_at) end
    from routed r
   where r.channel is not null
     and r.discord_id is not null
  on conflict (idempotency_key) do nothing;

  get diagnostics v_written = row_count;
  return v_written;
end;
$$;

-- shield_alert, the kill-day "shield down": 0398's body. {seen} is when the base was first seen down.
create or replace function internal.detect_shield_down(p_now timestamptz default now())
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_written int := 0;
begin
  -- Every minute, every day: remember the newest shielded sighting of each
  -- watched base. A repeat of the same sighting writes nothing.
  insert into internal.shield_last_up as k (player_id, shield_end_at, seen_at)
  select s.player_id, n.shield_end_at, n.captured_at
    from public.shield_alerts s
    join public.players p on p.player_id = s.player_id
    cross join lateral (
      select x.captured_at, x.shield_end_at
        from public.world_city_snapshots x
       where x.game_uid = p.game_uid
         and x.captured_at <= p_now
       order by x.captured_at desc
       limit 1
    ) n
   where s.enabled
     and n.shield_end_at > n.captured_at
  on conflict (player_id) do update
     set shield_end_at = excluded.shield_end_at,
         seen_at = excluded.seen_at
   where k.seen_at < excluded.seen_at;

  if not internal.is_kill_day(p_now) then
    return 0;
  end if;

  with watched as materialized (
    -- Still this account's character: a link moved elsewhere sends nothing.
    select s.player_id, s.user_id, p.game_uid, p.current_name as name
      from public.shield_alerts s
      join public.user_players up on up.player_id = s.player_id and up.user_id = s.user_id
      join public.players p on p.player_id = s.player_id
     where s.enabled
  ),
  open_now as materialized (
    -- The newest sighting: no shield, and recent.
    select w.*, n.captured_at as seen_at, n.map_server, n.x, n.y
      from watched w
      cross join lateral (
        select x.captured_at, x.shield_end_at, x.x, x.y,
               coalesce(x.map_server_id, x.server_id) as map_server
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
    -- The last sighting before it with a shield up, within the week: the newer
    -- of what the map still holds and what the record kept.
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
    -- Every sighting after the last shielded one is unshielded; ask for two.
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
  ),
  routed as materialized (
    select c.*,
           -- alert_channel reads a null alliance as the primary's (0199): no
           -- roster of ours must mean no channel, not the primary's.
           case when ro.alliance_id is not null
                then internal.alert_channel('shield_alert', ro.alliance_id) end as channel,
           internal.discord_user_id(c.user_id) as discord_id
      from confirmed c
      cross join lateral (select internal.shield_alert_alliance(c.player_id) as alliance_id) ro
     -- This shield's loss is told already: by this alert, or by 0367's step 0.
     where not exists (
       select 1 from public.notification_outbox o
        where o.player_id = c.player_id
          and o.event = 'shield_alert'
          and o.alarm_step in ('down', '0')
          and o.anchor_at > c.shield_end_at - interval '2 minutes'
          and o.anchor_at < c.shield_end_at + interval '2 minutes')
       -- At most one every ten minutes.
       and not exists (
       select 1 from public.notification_outbox o
        where o.player_id = c.player_id
          and o.event = 'shield_alert'
          and o.alarm_step = 'down'
          and o.created_at > p_now - interval '10 minutes'
          and o.created_at <= p_now)
  )
  insert into public.notification_outbox
    (channel, event, idempotency_key, title, body, vars, ping_user_id, player_id,
     alarm_step, anchor_at, expires_at, created_at)
  select r.channel,
         'shield_alert',
         'shield_down:' || r.player_id || ':' || extract(epoch from r.shield_end_at)::bigint,
         internal.shield_alert_title(r.name, 0),
         internal.shield_down_body(r.name, r.down_at, r.shield_end_at,
                                   r.map_server, r.x, r.y),
         internal.shield_alert_vars(r.name, 'down', r.shield_end_at, r.down_at,
                                    r.map_server, r.x, r.y),
         r.discord_id,
         r.player_id,
         'down',
         r.shield_end_at,
         -- An open base half an hour on is news the member has had or missed.
         p_now + interval '30 minutes',
         -- The throttle reads created_at against the same clock (p_now is
         -- now() in production; a test passes its own).
         p_now
    from routed r
   where r.channel is not null
     and r.discord_id is not null
  on conflict (idempotency_key) do nothing;

  get diagnostics v_written = row_count;
  return v_written;
end;
$$;

-- gift_key_expired and gift_key_expired_officers: 0379's body.
create or replace function internal.detect_gift_key_expiry()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mentioned int := 0;
  v_listed int := 0;
begin
  -- 1. The member, mentioned, wherever the alliance routes it.
  with due as materialized (
    select x.*,
           internal.alert_channel('gift_key_expired', x.alliance_id) as channel,
           internal.discord_user_id(x.user_id) as discord_id
      from internal.gift_expired_keys_unannounced() x
  ),
  ready as materialized (
    select * from due d where d.channel is not null and d.discord_id is not null
  ),
  noted as (
    insert into internal.gift_key_expiry_notices (alliance_id, game_uid, expired_at, how)
    select r.alliance_id, r.game_uid, r.expired_at, 'mentioned' from ready r
    on conflict do nothing
    returning alliance_id, game_uid, expired_at
  )
  insert into public.notification_outbox
    (channel, event, idempotency_key, title, body, vars, ping_user_id, player_id,
     anchor_at, expires_at)
  select r.channel,
         'gift_key_expired',
         'gift_key_expired:' || r.alliance_id || ':' || r.game_uid || ':'
           || extract(epoch from r.expired_at)::bigint,
         internal.gift_key_expired_title(r.name),
         internal.gift_key_expired_body(r.name, r.expired_at),
         jsonb_build_object('name', internal.shield_alert_name(r.name),
                            'expired', internal.discord_time(r.expired_at, 'R'),
                            'link', internal.gift_key_link()),
         r.discord_id,
         r.player_id,
         r.expired_at,
         now() + interval '1 day'
    from ready r
    join noted n
      on n.alliance_id = r.alliance_id and n.game_uid = r.game_uid
     and n.expired_at = r.expired_at
  on conflict (idempotency_key) do nothing;

  get diagnostics v_mentioned = row_count;

  -- 2. Everything step 1 left, as one list per alliance, once it is quiet.
  -- A separate statement, so step 1's notices are already visible here.
  with pending as materialized (
    select x.*,
           internal.alert_channel('gift_key_expired_officers', x.alliance_id) as channel,
           internal.discord_user_id(x.user_id) as discord_id
      from internal.gift_expired_keys_unannounced() x
  ),
  settled as materialized (
    select p.alliance_id
      from pending p
     group by p.alliance_id
    having max(p.expired_at) <= now() - interval '15 minutes'
        or min(p.expired_at) <= now() - interval '1 hour'
  ),
  batch as materialized (
    select p.*
      from pending p
      join settled s on s.alliance_id = p.alliance_id
     where p.channel is not null
  ),
  noted as (
    insert into internal.gift_key_expiry_notices (alliance_id, game_uid, expired_at, how)
    select b.alliance_id, b.game_uid, b.expired_at, 'listed' from batch b
    on conflict do nothing
    returning alliance_id, game_uid, expired_at
  ),
  lists as (
    select b.alliance_id,
           min(b.channel) as channel,
           count(*) as people,
           max(b.expired_at) as newest,
           (array_agg(internal.gift_key_expired_line(b.name, b.user_id, b.discord_id)
                      order by lower(b.name), b.game_uid))[1:30] as lines
      from batch b
      join noted n
        on n.alliance_id = b.alliance_id and n.game_uid = b.game_uid
       and n.expired_at = b.expired_at
     group by b.alliance_id
  )
  insert into public.notification_outbox
    (channel, event, idempotency_key, title, body, vars, anchor_at, expires_at)
  select l.channel,
         'gift_key_expired_officers',
         'gift_key_expired_officers:' || l.alliance_id || ':'
           || extract(epoch from l.newest)::bigint || ':' || l.people,
         'Gift Center keys expired — ' || l.people
           || case when l.people = 1 then ' member' else ' members' end || ' to remind',
         'These keys stopped working and nobody was mentioned for them, so their gift '
           || 'codes are waiting:' || chr(10)
           || array_to_string(l.lines, chr(10))
           || case when l.people > 30
                   then chr(10) || '…and ' || (l.people - 30) || ' more.' else '' end
           || chr(10) || chr(10)
           || 'Send each a new invite link (Gift codes › Members), or ask them to scan '
           || 'the QR again at ' || internal.gift_key_link() || '.',
         jsonb_build_object(
           'count', l.people::text,
           'names', array_to_string(l.lines, chr(10))
             || case when l.people > 30
                     then chr(10) || '…and ' || (l.people - 30) || ' more.' else '' end,
           'link', internal.gift_key_link()),
         l.newest,
         now() + interval '1 day'
    from lists l
  on conflict (idempotency_key) do nothing;

  get diagnostics v_listed = row_count;
  return v_mentioned + v_listed;
end;
$$;

-- member_attacked: 0397's body, the attacker list worked out once for the body and {attackers}.
create or replace function internal.detect_member_attacks(p_now timestamptz default now())
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_written int := 0;
begin
  if not internal.is_kill_day(p_now) then
    return 0;
  end if;

  with routed as materialized (
    select a.alliance_id, a.current_code,
           internal.alert_channel('member_attacked', a.alliance_id) as channel
      from public.alliances a
     where a.is_own
  ),
  members as materialized (
    -- One alliance per player, the primary first (as shield_alert_alliance).
    select distinct on (r.player_id)
           r.alliance_id, ro.current_code as alliance_code, ro.channel,
           r.player_id, r.game_uid, r.name
      from routed ro
      join public.alliance_roster_latest r on r.alliance_id = ro.alliance_id
     where ro.channel is not null
       and r.player_id is not null
     order by r.player_id, (r.alliance_id = public.primary_own_alliance()) desc,
              r.captured_at desc
  ),
  cities as materialized (
    -- The base as the map last saw it: its object id and where it stands.
    select m.*, c.city_uuid, c.map_server, c.x, c.y
      from members m
      cross join lateral (
        select internal.city_object_id(w.raw) as city_uuid,
               coalesce(w.map_server_id, w.server_id) as map_server, w.x, w.y
          from public.world_city_snapshots w
         where w.game_uid = m.game_uid
         order by w.captured_at desc
         limit 1
      ) c
     where c.city_uuid is not null
  ),
  legs as materialized (
    select c.player_id, w.snapshot_id, w.kind, w.captured_at, w.ends_at,
           w.owner_game_uid, w.owner_name, w.owner_alliance_code, w.owner_server_id
      from cities c
      join public.world_attack_marches w
        on w.target_uuid = c.city_uuid
       and w.captured_at > p_now - interval '15 minutes'
       and w.captured_at <= p_now
     -- Not ours: a drill or a misclick by a member is not an attack.
     where w.owner_alliance_code is distinct from c.alliance_code
       and not exists (
         select 1 from members x
          where x.alliance_id = c.alliance_id and x.game_uid = w.owner_game_uid)
       and not exists (
         select 1 from internal.member_attack_notices n
          where n.player_id = c.player_id and n.snapshot_id = w.snapshot_id)
  ),
  per_member as materialized (
    select c.player_id, c.channel, c.name, c.map_server, c.x, c.y,
           count(*) filter (where l.kind = 'attack')::int as attacks,
           count(*) filter (where l.kind = 'scout')::int as scouts,
           count(*) filter (where l.kind = 'rally')::int as rallies,
           max(l.captured_at) filter (where l.kind = 'attack') as last_attack,
           max(l.captured_at) as newest_at,
           (array_agg(l.snapshot_id order by l.captured_at desc, l.snapshot_id))[1] as newest_id,
           (array_agg(l.ends_at order by l.ends_at nulls last, l.captured_at)
              filter (where l.kind = 'rally'))[1] as rally_at,
           (array_agg(internal.member_attack_owner(l.owner_name, l.owner_game_uid,
                                                   l.owner_alliance_code, l.owner_server_id)
                      order by l.ends_at nulls last, l.captured_at)
              filter (where l.kind = 'rally'))[1] as rally_by,
           count(distinct l.owner_game_uid) filter (where l.kind <> 'scout')::int as hitters
      from cities c
      join legs l on l.player_id = c.player_id
     group by c.player_id, c.channel, c.name, c.map_server, c.x, c.y
  ),
  ready as materialized (
    select p.*
      from per_member p
      left join lateral (
        select max(n.noticed_at) as last_at
          from internal.member_attack_notices n
         where n.player_id = p.player_id
      ) said on true
     where p.rallies > 0
        or (p.attacks > 0
            and p.last_attack > p_now - interval '5 minutes'
            and (said.last_at is null or said.last_at <= p_now - interval '10 minutes'))
  ),
  noted as (
    insert into internal.member_attack_notices (player_id, snapshot_id, noticed_at)
    select l.player_id, l.snapshot_id, p_now
      from legs l
      join ready r on r.player_id = l.player_id
    on conflict do nothing
  )
  insert into public.notification_outbox
    (channel, event, idempotency_key, title, body, vars, ping_user_id, player_id,
     anchor_at, expires_at)
  select r.channel,
         'member_attacked',
         'member_attacked:' || r.player_id || ':' || r.newest_id,
         internal.member_attack_title(r.name, r.rallies > 0),
         internal.member_attack_body(
           r.name, r.map_server, r.x, r.y,
           r.attacks, r.last_attack,
           r.rallies, r.rally_at, r.rally_by,
           r.scouts,
           a.by_list,
           greatest(r.hitters - 3, 0)),
         jsonb_build_object(
           'name', internal.shield_alert_name(r.name),
           'coords', internal.alert_coords(r.map_server, r.x, r.y),
           'attacks', r.attacks::text,
           'last_attack', internal.discord_time(r.last_attack, 'R'),
           'rallies', r.rallies::text,
           'rally_by', r.rally_by,
           'rally_at', internal.discord_time(r.rally_at, 'R'),
           'scouts', r.scouts::text,
           'attackers', a.by_list
             || case when r.hitters > 3 then ' and ' || (r.hitters - 3) || ' more' else '' end),
         internal.discord_user_id(up.user_id),
         r.player_id,
         r.newest_at,
         -- "Being hit" is noise ten minutes on; the next message says more.
         p_now + interval '10 minutes'
    from ready r
    left join public.user_players up on up.player_id = r.player_id
    -- The "By:" list, once, for the body and for {attackers}.
    cross join lateral (
      select string_agg(t.line, ', ' order by t.n desc, t.line) as by_list
        from (select internal.member_attack_owner(l.owner_name, l.owner_game_uid,
                                                  l.owner_alliance_code, l.owner_server_id)
                       || case when count(*) > 1 then ' ×' || count(*) else '' end as line,
                     count(*) as n
                from legs l
               where l.player_id = r.player_id and l.kind <> 'scout'
               group by l.owner_game_uid, l.owner_name, l.owner_alliance_code,
                        l.owner_server_id
               order by count(*) desc, l.owner_name
               limit 3) t
    ) a
  on conflict (idempotency_key) do nothing;

  get diagnostics v_written = row_count;
  return v_written;
end;
$$;
