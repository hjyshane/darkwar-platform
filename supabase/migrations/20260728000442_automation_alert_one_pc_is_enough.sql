-- 0442: automation_alert_one_pc_is_enough - no "Automation stopped" for a PC that
-- rests while another one collects
--
-- Two PCs take turns, and the one not in use has its BlueStacks window closed.
-- 0439 called that a stop, once a day for each PC. It now stays quiet while
-- another collector has received a game packet in the last 30 minutes. With
-- every collector stopped or silent it says so as before.
--
-- The packets do not say which window they came from, so a second scanning
-- window that is closed is not announced either while another PC collects.

create or replace function internal.detect_automation_stopped()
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
     and not exists (
       -- Another collector has the game: this one's window is closed on purpose.
       select 1
         from public.collectors o
         cross join lateral (
           select max(b.last_packet_at) as packet_at,
                  (array_agg(b.details -> 'automation' order by b.reported_at desc))[1] as automation
             from public.collector_heartbeats b
            where b.collector_id = o.collector_id
              and b.reported_at > now() - interval '5 minutes'
         ) h
        where o.collector_id <> s.collector_id
          and h.packet_at > now() - interval '30 minutes'
          -- Packets of another window prove nothing when its own collector window
          -- has been away as long. A shorter stop is the PCs changing over.
          and not coalesce(
            'collector' = any (string_to_array(h.automation ->> 'windows', ', '))
            and case when h.automation ->> 'since' ~ '^[0-9]{1,12}$'
                     then to_timestamp((h.automation ->> 'since')::bigint) < now() - interval '30 minutes'
                end, false))
  on conflict (idempotency_key) do nothing;

  get diagnostics v_written = row_count;
  return v_written;
end;
$$;

-- `create or replace` keeps 0439's revoke; said again so this file stands alone.
revoke all on function internal.detect_automation_stopped() from public, anon, authenticated;
