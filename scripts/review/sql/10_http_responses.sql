-- Evidence 10: outcomes of the HTTP calls pg_net made (gift sender, Discord
-- feed, site feed, invite verify), grouped by status and error.
--
-- pg_net keeps responses for a few hours only (pg_net.ttl, default 6 h), so
-- this is a recent snapshot, not history; first_seen says how far back.
-- Request URLs and headers are not selected (net.http_request_queue holds
-- auth headers and is not read at all). A body sample is kept for non-2xx
-- responses only, cut to 120 characters.
--
-- Read-only; one aggregate over a short table.
select
  r.status_code,
  r.timed_out,
  left(regexp_replace(coalesce(r.error_msg, ''), '\s+', ' ', 'g'), 160) as error,
  count(*) as responses,
  min(r.created) as first_seen,
  max(r.created) as last_seen,
  case when r.status_code is null or r.status_code >= 300
       then min(left(regexp_replace(coalesce(r.content, ''), '\s+', ' ', 'g'), 120)) end as body_sample
from net._http_response r
group by r.status_code, r.timed_out, left(regexp_replace(coalesce(r.error_msg, ''), '\s+', ' ', 'g'), 160)
order by count(*) desc
limit 40;
