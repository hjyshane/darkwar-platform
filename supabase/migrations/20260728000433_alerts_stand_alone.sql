-- 0433: alerts_stand_alone - one broken detector no longer silences the rest,
-- failed jobs and refused rows are announced, and two rights are narrowed
--
-- 1. DETECTORS. `alerts-detect` ran eight detectors and the delivery in one
--    statement, and `push_tick` and `kill_day_tick` ran theirs in one body: an
--    error in any of them rolled back all of them, and nothing was delivered
--    until it was fixed. Each now runs in its own subtransaction
--    (internal.run_steps). A failure is written to internal.step_failures and
--    the next one runs. A statement timeout ends the list, since it fires once
--    per statement, but what was found is still delivered.
--
-- 2. TWO NEW MESSAGES. Retention failed every day for six weeks and nothing
--    said so. `job_failed`: a cron job whose latest finished run failed, or a
--    step from (1), once per job per UTC day. `sync_rejected`: a collector
--    holding rows the database refused after every retry (dead letters), once
--    per collector per UTC day. Both start on the disk alert's route, when
--    that is set; an existing route of their own is left alone.
--
-- 3. retention_report is the admin's, as its test always said, and cannot be
--    asked to keep less than the policy does. It had its own copy of the
--    rules, stale since 0302; it reads the shared ones now.
--
-- 4. The three precomputed tables are written by the refresh functions, which
--    only the collector's writes reach (0352). Signed-in users only read them.

-- ---------------------------------------------------------------------------
-- 1. Steps that fail alone.

create table internal.step_failures (
  step text primary key,
  error text not null,
  failures bigint not null default 1,
  first_failed_at timestamptz not null default now(),
  last_failed_at timestamptz not null default now()
);
alter table internal.step_failures enable row level security;
revoke all on internal.step_failures from public, anon, authenticated;
grant select on internal.step_failures to service_role;

comment on table internal.step_failures is
  'Detectors that raised an error (0433). A row goes away when the step next succeeds.';

-- Names come from the callers below, never from a request.
create function internal.run_steps(p_steps text[])
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_step text;
  v_result text;
  v_total bigint := 0;
begin
  foreach v_step in array p_steps loop
    begin
      execute format('select internal.%I()::text', v_step) into v_result;
      if v_result ~ '^[0-9]+$' then
        v_total := v_total + v_result::bigint;
      end if;
      delete from internal.step_failures f where f.step = v_step;
    exception
    when query_canceled then
      insert into internal.step_failures as f (step, error)
      values (v_step, sqlstate || ' ' || sqlerrm)
      on conflict (step) do update
        set error = excluded.error, failures = f.failures + 1, last_failed_at = now();
      return v_total;
    when others then
      insert into internal.step_failures as f (step, error)
      values (v_step, sqlstate || ' ' || sqlerrm)
      on conflict (step) do update
        set error = excluded.error, failures = f.failures + 1, last_failed_at = now();
    end;
  end loop;
  return v_total;
end;
$$;
revoke all on function internal.run_steps(text[]) from public, anon, authenticated;

create function internal.alerts_tick()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform internal.run_steps(array[
    'detect_sync_stalled', 'detect_player_claims', 'detect_new_signups',
    'detect_schedule_reminders', 'detect_shield_alerts', 'detect_gift_key_expiry',
    'detect_member_attacks', 'detect_shield_down', 'detect_sync_rejected']);
  perform internal.deliver_owned_alerts();
end;
$$;
revoke all on function internal.alerts_tick() from public, anon, authenticated;

-- 0419's body, each detector on its own.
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
    'detect_push_attacks', 'detect_push_shield_ending', 'detect_push_shield_down',
    'detect_push_gift_keys']);
  perform internal.push_kick();
end;
$$;

-- 0426's body, each step on its own.
create or replace function internal.kill_day_tick()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.kill_day_watches w where w.created_at < now() - interval '8 days';
  perform internal.run_steps(array['kill_day_track']);
  if internal.run_steps(array[
       'detect_kill_day_pushes', 'detect_kill_day_scans', 'detect_kill_day_alarms']) > 0 then
    perform internal.push_kick();
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Two messages.

create function internal.detect_job_failures()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_channel text := internal.alert_channel('job_failed');
  v_written int := 0;
begin
  if v_channel is null then
    return 0;
  end if;

  with recent as (
    -- By runid, the only index the log has: the fastest job writes 720 rows an
    -- hour, so this reaches back over an hour.
    select j.jobname, d.status, d.return_message, d.end_time,
           row_number() over (partition by d.jobid order by d.runid desc) as nth
      from cron.job_run_details d
      join cron.job j on j.jobid = d.jobid
     where d.runid > (select max(x.runid) - 2000 from cron.job_run_details x)
       and d.end_time > now() - interval '30 minutes'
       and d.status in ('succeeded', 'failed')
  ),
  failed as (
    -- Only a job whose latest run failed: one that recovered is not news.
    select r.jobname as job, coalesce(r.return_message, '') as error, r.end_time as at
      from recent r where r.nth = 1 and r.status = 'failed'
    union all
    select f.step, f.error, f.last_failed_at
      from internal.step_failures f where f.last_failed_at > now() - interval '30 minutes'
  )
  insert into public.notification_outbox (channel, event, idempotency_key, title, body, vars)
  select v_channel, 'job_failed',
         'job_failed:' || f.job || ':' || to_char(now() at time zone 'UTC', 'YYYY-MM-DD'),
         'Database job failed',
         '**' || f.job || '** failed at ' || to_char(f.at at time zone 'UTC', 'YYYY-MM-DD HH24:MI')
           || 'Z.' || chr(10) || chr(10) || left(f.error, 300),
         jsonb_build_object('job', f.job, 'error', left(f.error, 300))
    from failed f
  on conflict (idempotency_key) do nothing;

  get diagnostics v_written = row_count;
  return v_written;
end;
$$;
revoke all on function internal.detect_job_failures() from public, anon, authenticated;

create function internal.detect_sync_rejected()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_channel text := internal.alert_channel('sync_rejected');
  v_written int := 0;
begin
  if v_channel is null then
    return 0;
  end if;

  -- Several processes may beat for one collector and only the one with the
  -- journal knows the count, so the largest recent figure speaks.
  insert into public.notification_outbox (channel, event, idempotency_key, title, body, vars)
  select v_channel, 'sync_rejected',
         'sync_rejected:' || c.collector_id || ':'
           || to_char(now() at time zone 'UTC', 'YYYY-MM-DD'),
         'Rows the site refused',
         '**' || coalesce(c.name, left(c.collector_id::text, 8)) || '** holds ' || h.dead
           || ' rows the database refused after every retry.' || chr(10) || chr(10)
           || 'They are kept on the collector and are not sent again by themselves.',
         jsonb_build_object('collector', coalesce(c.name, left(c.collector_id::text, 8)),
                            'count', h.dead::text)
    from public.collectors c
    cross join lateral (
      select max(case when b.details ->> 'dead_letters' ~ '^[0-9]+$'
                      then (b.details ->> 'dead_letters')::bigint end) as dead
        from public.collector_heartbeats b
       where b.collector_id = c.collector_id
         and b.reported_at > now() - interval '5 minutes'
    ) h
   where h.dead > 0
  on conflict (idempotency_key) do nothing;

  get diagnostics v_written = row_count;
  return v_written;
end;
$$;
revoke all on function internal.detect_sync_rejected() from public, anon, authenticated;

-- 0410's list with the two.
create or replace function internal.database_owned_events()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['sync_stalled', 'player_claim', 'new_signup', 'schedule_reminder',
               'disk_high', 'shield_alert', 'gift_key_expired',
               'gift_key_expired_officers', 'member_attacked', 'message_test',
               'job_failed', 'sync_rejected']::text[]
$$;

-- 0412's catalogue with the two.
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
     '{"collector": "PC-1", "count": "12"}'::jsonb, 160)
$$;

update public.app_settings s
   set value = jsonb_build_object('job_failed', s.value -> 'disk_high',
                                  'sync_rejected', s.value -> 'disk_high') || s.value
 where s.key = 'discord_notifications' and s.value ? 'disk_high';

select cron.unschedule('alerts-detect');
select cron.schedule('alerts-detect', '* * * * *', $$ select internal.alerts_tick(); $$);
select cron.schedule('job-failures', '6-59/10 * * * *', $$ select internal.detect_job_failures(); $$);

-- ---------------------------------------------------------------------------
-- 3. The report.

create or replace function public.retention_report(
  p_confirm boolean default false,
  p_keep_ours interval default interval '3 months',
  p_keep_others interval default interval '7 days'
)
returns table (relation text, rows bigint)
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Not is_service_request(): inside a definer function that is always true.
  -- The service role has retention_purge.
  if public.current_app_role() is distinct from 'admin' then
    raise exception 'only an admin runs retention' using errcode = '42501';
  end if;
  return query
    select p.relation, p.rows
      from public.retention_purge(
             p_confirm,
             greatest(p_keep_ours, interval '3 months'),
             greatest(p_keep_others, interval '7 days')) p;
end;
$$;
revoke execute on function public.retention_report(boolean, interval, interval) from public, anon;

comment on function public.retention_report(boolean, interval, interval) is
  'retention_purge for a signed-in admin: a count, or with p_confirm one batch a table. '
  'Never keeps less than the policy (0433).';

-- ---------------------------------------------------------------------------
-- 4. Read-only summaries.

do $$
declare
  t text;
begin
  foreach t in array array['member_roster_current', 'alliance_latest_current',
                           'alliance_growth_current'] loop
    execute format('drop policy member_write_insert on public.%I', t);
    execute format('drop policy member_write_update on public.%I', t);
    execute format('drop policy member_write_delete on public.%I', t);
    execute format('revoke all on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end;
$$;
