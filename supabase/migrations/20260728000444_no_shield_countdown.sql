-- 0444: no_shield_countdown - nothing is said from a shield's end time any more.
--
-- WHY. shield_end_at (0262) is the end the map tile carries, and it is not the end.
-- At login the game tells an account its own real one; against that, all eight shields
-- of ours that could be compared (2026-12-12 to 12-26) were 38 to 161 hours too late on
-- the map. It was exact on 2026-10-08. The error differs per shield, so the real end
-- cannot be known (owner, 2026-12-25), and no estimate takes its place.
--
-- WHAT THE TILE DOES SAY is whether the shield was up when the base was seen:
-- shield_end_at > captured_at. Everything here rests on that and on the age of the
-- sighting. The end stays in its columns as the name of one shield: two sightings with
-- the same end are the same shield, which is how a loss is told once.
--
-- GONE: the step alerts before a member's own shield ends, Discord (0367) and push
-- (0418); the ten-minute warning for a marked enemy base (0423); and the alarm's ten
-- minutes and its end (0426).
--
-- STAYS: every "seen without its shield": 0398's and 0418's for our own on the kill day,
-- 0423's for a marked base, and the alarm on one base, which now waits for that alone.
--
-- KEPT FOR WHAT IS ALREADY OUT THERE. shield_alerts.steps, set_shield_alert's p_steps and
-- set_kill_day_alarm's p_late are still taken from an open page and change nothing. A
-- saved Discord wording with {ends_in} or {ends_at} shows nothing in their place.
--
-- Every UPDATE and DELETE has a WHERE (hosted pg_safeupdate, 0253).

-- ---------------------------------------------------------------- the ticks

-- 0439's body without detect_shield_alerts.
create or replace function internal.alerts_tick()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform internal.run_steps(array[
    'detect_sync_stalled', 'detect_player_claims', 'detect_new_signups',
    'detect_schedule_reminders', 'detect_gift_key_expiry',
    'detect_member_attacks', 'detect_shield_down', 'detect_sync_rejected',
    'detect_automation_stopped']);
  perform internal.deliver_owned_alerts();
end;
$$;

-- 0433's body without detect_push_shield_ending.
create or replace function internal.push_tick()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Kept 30 days (owner, 2026-12-22), devices or not.
  delete from internal.messages x where x.sent_at < now() - interval '30 days';
  if not exists (select 1 from internal.push_subscriptions) then
    return;
  end if;
  delete from internal.push_messages m where m.created_at < now() - interval '14 days';
  perform internal.run_steps(array[
    'detect_push_attacks', 'detect_push_shield_down', 'detect_push_gift_keys']);
  perform internal.push_kick();
end;
$$;

drop function internal.detect_shield_alerts();
drop function internal.detect_push_shield_ending(timestamptz);

-- ------------------------------------------------------ the Discord wording

create or replace function internal.shield_alert_title(p_name text, p_step int)
returns text
language sql
immutable
set search_path = ''
as $$
  select left(
    case when p_step is null then 'Test: shield alert — ' else 'Shield down — ' end
      || internal.shield_alert_name(p_name), 256);
$$;

-- 0398's, without the end. p_end is still passed and not said.
create or replace function internal.shield_down_body(
  p_name text, p_down_at timestamptz, p_end timestamptz,
  p_map_server int, p_x int, p_y int)
returns text
language sql
immutable
set search_path = ''
as $$
  select internal.shield_alert_name(p_name) || '''s base was seen without its shield <t:'
    || extract(epoch from p_down_at)::bigint || ':R>, on the kill day.'
    || coalesce(chr(10) || 'Base: #' || p_map_server || ' X:' || p_x || ' Y:' || p_y, '')
    || chr(10) || 'If you dropped it yourself by attacking, ignore this.';
$$;

-- 0412's. ends_in and ends_at stay as keys with nothing in them: a key that is not
-- there would leave "{ends_in}" standing in a wording saved before this.
create or replace function internal.shield_alert_vars(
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
    'ends_in', null,
    'ends_at', null,
    'coords', internal.alert_coords(p_map_server, p_x, p_y),
    'seen', internal.discord_time(p_seen, 'R'))
$$;

create function internal.shield_test_body(
  p_name text, p_seen timestamptz, p_map_server int, p_x int, p_y int)
returns text
language sql
immutable
set search_path = ''
as $$
  select 'This is a test. When ' || internal.shield_alert_name(p_name)
    || '''s base is seen without its shield on the kill day, a message like this mentions '
    || 'you here.'
    || coalesce(chr(10) || 'Base: #' || p_map_server || ' X:' || p_x || ' Y:' || p_y, '')
    || chr(10)
    || coalesce('Last seen <t:' || extract(epoch from p_seen)::bigint || ':R>.',
                'Not seen on the map yet.');
$$;
revoke execute on function internal.shield_test_body(text, timestamptz, int, int, int)
  from public, anon, authenticated;

create or replace function public.send_shield_alert_test(p_player_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_discord text;
  v_alliance uuid;
  v_channel text;
  v_written int;
begin
  if v_uid is null or not exists (select 1 from public.user_players up
                                   where up.player_id = p_player_id and up.user_id = v_uid) then
    return 'not_yours';
  end if;
  v_discord := internal.discord_user_id(v_uid);
  if v_discord is null then
    return 'no_discord';
  end if;
  v_alliance := internal.shield_alert_alliance(p_player_id);
  if v_alliance is null then
    return 'not_on_roster';
  end if;
  v_channel := internal.alert_channel('shield_alert', v_alliance);
  if v_channel is null then
    return 'no_channel';
  end if;

  insert into public.notification_outbox
    (channel, event, idempotency_key, title, body, ping_user_id, player_id,
     alarm_step, expires_at)
  select v_channel,
         'shield_alert',
         'shield_alert_test:' || v_uid || ':' || floor(extract(epoch from now()) / 600)::bigint,
         internal.shield_alert_title(p.current_name, null),
         internal.shield_test_body(p.current_name, w.captured_at, w.map_server, w.x, w.y),
         v_discord,
         p.player_id,
         'test',
         now() + interval '15 minutes'
    from public.players p
    left join lateral (
      select x.captured_at, x.x, x.y,
             coalesce(x.map_server_id, x.server_id) as map_server
        from public.world_city_snapshots x
       where x.game_uid = p.game_uid
       order by x.captured_at desc
       limit 1
    ) w on true
   where p.player_id = p_player_id
  on conflict (idempotency_key) do nothing;

  get diagnostics v_written = row_count;
  return case when v_written = 0 then 'too_soon' else 'queued' end;
end;
$$;

drop function internal.shield_alert_body(text, int, timestamptz, timestamptz, int, int, int);

-- 0439's list with the shield alert as it now reads.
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
     array['title', 'body', 'name', 'status', 'coords', 'seen'],
     'Shield down — Ann',
     E'Ann''s base was seen without its shield <t:1766340000:R>, on the kill day.\n' ||
       E'Base: #580 X:456 Y:261\nIf you dropped it yourself by attacking, ignore this.',
     jsonb_build_object('name', 'Ann', 'status', 'down', 'coords', '#580 X:456 Y:261',
                        'seen', '<t:1766340000:R>'), 70),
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
     '{"size": "7782 MB", "limit": "7680 MB"}'::jsonb, 140),
    ('job_failed', 'database', array['title', 'body', 'job', 'error'],
     'Database job failed',
     E'**retention-tick** failed at 2026-12-25 15:22Z.\n\n' ||
       'canceling statement due to statement timeout',
     '{"job": "retention-tick", "error": "canceling statement due to statement timeout"}'::jsonb, 150),
    ('sync_rejected', 'database', array['title', 'body', 'collector', 'count'],
     'Rows the site refused',
     E'**PC-1** holds 12 rows the database refused after every retry.\n\n' ||
       'They are kept on the collector and are not sent again by themselves.',
     '{"collector": "PC-1", "count": "12"}'::jsonb, 160),
    ('automation_stopped', 'database', array['title', 'body', 'collector', 'windows', 'since', 'reason'],
     'Automation stopped',
     E'Automation on **PC-1** has not reached **collector** since <t:1766340000:R>.\n\n' ||
       E'no single window ''collector'' answering adb was found\n\n' ||
       'Open that BlueStacks window. It goes on by itself once the window answers.',
     jsonb_build_object('collector', 'PC-1', 'windows', 'collector', 'since', '<t:1766340000:R>',
                        'reason', 'no single window ''collector'' answering adb was found'), 170)
$$;

-- ------------------------------------------------------- the marked bases

-- 0423's body without the ten minutes' warning. kill_day_watches.told_ending_at is no
-- longer written.
create or replace function internal.detect_kill_day_pushes(p_now timestamptz default now())
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_written int := 0;
begin
  with marked as materialized (
    -- A uid can have a row under each opponent; the newer says where it is.
    select distinct on (w.user_id, w.game_uid)
           w.user_id, w.game_uid, k.fight_starts_at, w.told_down_at, w.told_moved_at,
           k.seen_at, k.shield_end_at, k.open_since, k.open_confirmed_at, k.moved_at,
           k.map_server_id, k.x, k.y,
           coalesce('[' || nullif(btrim(n.alliance_code), '') || '] ', '')
             || coalesce(nullif(btrim(n.name), ''), 'UID ' || w.game_uid) as name
      from public.kill_day_watches w
      join internal.kill_day_bases k on k.game_uid = w.game_uid
      join public.world_city_newest n
        on n.map_server_id = k.map_server_id and n.game_uid = k.game_uid
     where k.fight_starts_at <= p_now
       and exists (select 1 from internal.push_subscriptions s where s.user_id = w.user_id)
       -- Somebody who has left the alliance since is told nothing.
       and (exists (select 1 from public.app_users u
                     where u.user_id = w.user_id and u.role in ('member', 'officer', 'admin'))
            or exists (select 1 from public.alliance_memberships m
                         join public.alliances a on a.alliance_id = m.alliance_id and a.is_own
                        where m.user_id = w.user_id))
     order by w.user_id, w.game_uid, k.seen_at desc
  ),
  due as (
    select m.*, 'enemy_down' as kind, m.open_since as at
      from marked m
     -- Fresh by the sighting that settled it: two scans can be further apart than this.
     where m.open_confirmed_at > p_now - interval '15 minutes'
       and (m.told_down_at is null
            or abs(extract(epoch from m.told_down_at - m.shield_end_at)) > 120)
    union all
    select m.*, 'enemy_moved', m.moved_at
      from marked m
     where m.moved_at > p_now - interval '15 minutes'
       and m.told_moved_at is distinct from m.moved_at
  ),
  noted as (
    update public.kill_day_watches w
       set told_down_at = coalesce(d.down, w.told_down_at),
           told_moved_at = coalesce(d.moved, w.told_moved_at)
      from (select x.user_id, x.game_uid,
                   max(x.shield_end_at) filter (where x.kind = 'enemy_down') as down,
                   max(x.moved_at) filter (where x.kind = 'enemy_moved') as moved
              from due x group by x.user_id, x.game_uid) d
     where w.user_id = d.user_id and w.game_uid = d.game_uid
  )
  insert into internal.push_messages
    (user_id, kind, idempotency_key, data, anchor_at, created_at, expires_at)
  select d.user_id, d.kind,
         d.kind || ':' || d.user_id || ':' || d.game_uid || ':'
           || extract(epoch from d.at)::bigint,
         jsonb_build_object(
           'name', d.name, 'at', extract(epoch from d.at)::bigint,
           'by', internal.alert_coords(d.map_server_id, d.x, d.y), 'url', '#/kill-day'),
         d.at, p_now, p_now + interval '15 minutes'
    from due d
  on conflict (idempotency_key) do nothing;

  get diagnostics v_written = row_count;
  return v_written;
end;
$$;

comment on column public.kill_day_watches.told_ending_at is
  'Not written since 0444: the ten minutes'' warning it was for is gone.';

-- ------------------------------------------------------- the one-base alarm

comment on table internal.kill_day_shield_alarms is
  'Alarms members set for one enemy base being seen without its shield. Gone once it rang, '
  'or after eight days (0426, 0444).';
comment on column internal.kill_day_shield_alarms.told_ending_at is
  'Not written since 0444.';

-- 0426's. A shield is one that was up when the base was seen, however long ago; how long
-- it lasts is not known, so nothing is refused for lasting too long. p_late is ignored.
create or replace function public.set_kill_day_alarm(
  p_game_uid text, p_on boolean, p_late boolean default false)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_base bigint := p_game_uid::bigint;
  v_end timestamptz;
  v_seen timestamptz;
begin
  if v_uid is null or public.current_app_role() not in ('member', 'officer', 'admin') then
    raise exception 'members only' using errcode = '42501';
  end if;
  if not p_on then
    delete from internal.kill_day_shield_alarms a where a.user_id = v_uid and a.game_uid = v_base;
    return 'off';
  end if;
  select f.shield_end_at, f.captured_at into v_end, v_seen
    from internal.kill_day_find(v_base) f;
  if v_seen is null then
    return 'not_there';
  end if;
  if v_end is null or v_end <= v_seen then
    return 'no_shield';
  end if;
  -- Two taps at once must not both find room.
  perform pg_advisory_xact_lock(hashtextextended('kill_day_alarm:' || v_uid, 0));
  if (select count(*) from internal.kill_day_shield_alarms a
       where a.user_id = v_uid and a.game_uid <> v_base) >= 50 then
    return 'full';
  end if;
  insert into internal.kill_day_shield_alarms (user_id, game_uid, shield_end_at, seen_at)
  values (v_uid, v_base, v_end, v_seen)
  on conflict do nothing;
  return 'on';
end;
$$;

comment on function public.set_kill_day_alarm(text, boolean, boolean) is
  'Sets or clears an alarm for an enemy base being seen without its shield: on, off, no_shield, '
  'full or not_there (0426, 0444).';

-- Rings once, when a later scan has seen the base without its shield: at once when the
-- tile says the shield is over, at the second in a row when the field is only missing.
-- Told however late the scan came in: open is open. The key is 0423's, so a base both
-- marked and set gives one push.
create or replace function internal.detect_kill_day_alarms(p_now timestamptz default now())
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_written int := 0;
begin
  -- As the marks (0423): this week's opponents are not next week's.
  delete from internal.kill_day_shield_alarms a where a.created_at < p_now - interval '8 days';

  update internal.kill_day_shield_alarms a
     set seen_at = f.captured_at,
         shield_end_at = case when v.up then f.shield_end_at else a.shield_end_at end,
         doubt_at = case when not v.up then coalesce(a.doubt_at, f.captured_at) end,
         open_since = case
           when v.up then null
           when f.shield_end_at is not null then f.captured_at
           else a.doubt_at end
    from internal.kill_day_shield_alarms b
    cross join lateral internal.kill_day_find(b.game_uid) f
    cross join lateral (
      select coalesce(f.shield_end_at > f.captured_at, false) as up) v
   where a.user_id = b.user_id and a.game_uid = b.game_uid
     and f.captured_at > a.seen_at;

  with rung as (
    delete from internal.kill_day_shield_alarms a
     where a.open_since is not null
    returning a.user_id, a.game_uid, a.open_since
  )
  insert into internal.push_messages
    (user_id, kind, idempotency_key, data, anchor_at, created_at, expires_at)
  select r.user_id, 'enemy_down',
         'enemy_down:' || r.user_id || ':' || r.game_uid || ':'
           || extract(epoch from r.open_since)::bigint,
         jsonb_build_object(
           'name', f.name, 'at', extract(epoch from r.open_since)::bigint,
           'by', internal.alert_coords(f.map_server_id, f.x, f.y), 'url', '#/kill-day'),
         r.open_since, p_now, p_now + interval '15 minutes'
    from rung r
    cross join lateral internal.kill_day_find(r.game_uid) f
   where internal.kill_day_may_tell(r.user_id)
  on conflict (idempotency_key) do nothing;

  get diagnostics v_written = row_count;
  return v_written;
end;
$$;

comment on column public.shield_alerts.steps is
  'Minutes before the shield''s end. Read by nothing since 0444: the end is not known.';
comment on column public.world_city_snapshots.shield_end_at is
  'The shield end the map tile carries. NOT the real end, which is not known: later than it by '
  'days (0444). Good only for "up when seen" (shield_end_at > captured_at) and to tell one '
  'shield from the next.';
