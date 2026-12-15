-- Evidence 09: every pg_cron job and how its runs went, over whatever
-- history cron.job_run_details still holds (0304 trims it to 3 days;
-- window_start says how far back this really reaches).
--
-- The job's command is NOT selected: a job body can carry a literal the
-- review has no use for. Failure text is cut to 200 characters.
--
-- Read-only. job_run_details is a few hundred thousand rows at most after
-- the trim; one aggregate pass.
with runs as (
  select
    d.jobid,
    count(*) as runs,
    count(*) filter (where d.status = 'succeeded') as succeeded,
    count(*) filter (where d.status = 'failed') as failed,
    count(*) filter (where d.status not in ('succeeded', 'failed')) as other_status,
    min(d.start_time) as window_start,
    max(d.start_time) as last_start,
    max(d.start_time) filter (where d.status = 'succeeded') as last_success,
    max(d.start_time) filter (where d.status = 'failed') as last_failure,
    round((percentile_cont(0.95) within group (
            order by extract(epoch from d.end_time - d.start_time)))::numeric, 2) as p95_seconds,
    round(max(extract(epoch from d.end_time - d.start_time))::numeric, 2) as max_seconds
  from cron.job_run_details d
  group by d.jobid
),
last_failure as (
  select distinct on (d.jobid)
    d.jobid,
    left(regexp_replace(coalesce(d.return_message, ''), '\s+', ' ', 'g'), 200) as message
  from cron.job_run_details d
  where d.status = 'failed'
  order by d.jobid, d.start_time desc
)
select
  j.jobid,
  j.jobname,
  j.schedule,
  j.active,
  j.username,
  r.runs,
  r.succeeded,
  r.failed,
  r.other_status,
  round(100.0 * r.failed / nullif(r.runs, 0), 2) as failed_pct,
  r.last_start,
  now() - r.last_start as since_last_start,
  r.last_success,
  r.last_failure,
  f.message as last_failure_message,
  r.p95_seconds,
  r.max_seconds,
  r.window_start
from cron.job j
left join runs r on r.jobid = j.jobid
left join last_failure f on f.jobid = j.jobid
order by r.failed desc nulls last, j.jobname;
