-- Evidence 11: each collector's current state, and how often its heartbeat
-- stopped over the last 14 days.
--
-- A gap is two consecutive heartbeats more than 15 minutes apart. dw-sync
-- beats after each outbox drain (0135), so a quiet game can stretch beats a
-- little; 15 minutes is well past that. Gaps are where collection, sync, or
-- the machine was down - the stability seat reads total_gap and longest_gap.
--
-- Read-only. Uses collector_heartbeats_collector_reported_idx.
with beats as (
  select
    h.collector_id,
    h.reported_at,
    h.reported_at - lag(h.reported_at) over (partition by h.collector_id order by h.reported_at) as since_previous
  from public.collector_heartbeats h
  where h.reported_at > now() - interval '14 days'
),
gaps as (
  select
    b.collector_id,
    count(*) as beats_14d,
    min(b.reported_at) as first_beat_14d,
    count(*) filter (where b.since_previous > interval '15 minutes') as gaps_over_15m,
    count(*) filter (where b.since_previous > interval '2 hours') as gaps_over_2h,
    sum(b.since_previous) filter (where b.since_previous > interval '15 minutes') as total_gap,
    max(b.since_previous) as longest_gap,
    (array_agg(b.reported_at order by b.since_previous desc nulls last))[1] as longest_gap_ended_at
  from beats b
  group by b.collector_id
)
select
  c.name,
  left(c.collector_id::text, 8) as collector_id_prefix,
  c.status,
  c.version,
  c.last_heartbeat_at,
  now() - c.last_heartbeat_at as since_heartbeat,
  c.last_packet_at,
  now() - c.last_packet_at as since_packet,
  c.last_sync_at,
  now() - c.last_sync_at as since_sync,
  c.outbox_depth,
  g.beats_14d,
  g.first_beat_14d,
  g.gaps_over_15m,
  g.gaps_over_2h,
  g.total_gap,
  g.longest_gap,
  g.longest_gap_ended_at
from public.collectors c
left join gaps g on g.collector_id = c.collector_id
order by c.last_heartbeat_at desc nulls last;
