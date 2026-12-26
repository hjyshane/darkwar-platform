-- 0439: automation_stopped_alert - say so when a collector's automation cannot
-- reach its game window
--
-- On 2026-12-24 it stopped 136 times in five and a half hours, because its
-- window was not found, and only a log file on that PC knew. The PC now writes
-- down since when, its heartbeat carries it in details.automation, and this says
-- it on Discord: after 30 minutes, once per collector per UTC day.
--
-- It starts on the refused-rows alert's route when that is set; an existing
-- route of its own is left alone.

create function internal.detect_automation_stopped()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_channel text := internal.alert_channel('automation_stopped');
  v_written int := 0;
begin
  if v_channel is null then
    return 0;
  end if;

  insert into public.notification_outbox (channel, event, idempotency_key, title, body, vars)
  select v_channel, 'automation_stopped',
         'automation_stopped:' || s.collector_id || ':'
           || to_char(now() at time zone 'UTC', 'YYYY-MM-DD'),
         'Automation stopped',
         'Automation on **' || s.name || '** has not reached **' || s.windows || '** since '
           || s.since || '.' || chr(10) || chr(10)
           || case when s.reason <> '' then s.reason || chr(10) || chr(10) else '' end
           || 'Open that BlueStacks window. It goes on by itself once the window answers.',
         jsonb_build_object('collector', s.name, 'windows', s.windows, 'since', s.since,
                            'reason', s.reason)
    from (
      select c.collector_id, coalesce(c.name, left(c.collector_id::text, 8)) as name,
             left(coalesce(h.automation ->> 'windows', '?'), 100) as windows,
             '<t:' || (h.automation ->> 'since') || ':R>' as since,
             left(coalesce(h.automation ->> 'reason', ''), 200) as reason,
             (h.automation ->> 'since')::bigint as at
        from public.collectors c
        cross join lateral (
          -- The newest beat decides: a window that is back is not in it.
          select b.details -> 'automation' as automation
            from public.collector_heartbeats b
           where b.collector_id = c.collector_id
             and b.reported_at > now() - interval '5 minutes'
           order by b.reported_at desc
           limit 1
        ) h
       -- Seconds since 1970, written by the collector: anything else is not read.
       where h.automation ->> 'since' ~ '^[0-9]{1,12}$'
    ) s
   where to_timestamp(s.at) < now() - interval '30 minutes'
  on conflict (idempotency_key) do nothing;

  get diagnostics v_written = row_count;
  return v_written;
end;
$$;
revoke all on function internal.detect_automation_stopped() from public, anon, authenticated;

-- 0433's three with it added.
create or replace function internal.alerts_tick()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform internal.run_steps(array[
    'detect_sync_stalled', 'detect_player_claims', 'detect_new_signups',
    'detect_schedule_reminders', 'detect_shield_alerts', 'detect_gift_key_expiry',
    'detect_member_attacks', 'detect_shield_down', 'detect_sync_rejected',
    'detect_automation_stopped']);
  perform internal.deliver_owned_alerts();
end;
$$;

create or replace function internal.database_owned_events()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['sync_stalled', 'player_claim', 'new_signup', 'schedule_reminder',
               'disk_high', 'shield_alert', 'gift_key_expired',
               'gift_key_expired_officers', 'member_attacked', 'message_test',
               'job_failed', 'sync_rejected', 'automation_stopped']::text[]
$$;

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

update public.app_settings s
   set value = jsonb_build_object('automation_stopped', s.value -> 'sync_rejected') || s.value
 where s.key = 'discord_notifications' and s.value ? 'sync_rejected';
