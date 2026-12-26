-- 0446: oni_king_times - the hour each server's president picked for Oni King.
--
-- Home listed Oni King Descends as "All day". The event calendar carries only
-- its week; the fight is half an hour on the Sunday, at one of three hours the
-- server's president picks. The client asks get.ghost.king.activity.info at
-- every login, and normalize/oni_king_times.py writes the hour it answers.
--
-- One row per collector, server and hour, however many logins read it. captured_at is the
-- FIRST reading, so the newest row is the newest choice. NO ROW is what "not
-- picked yet" looks like: the game answers 0 then, and a 0 is not stored.
--
-- What this cannot see: an hour moved from A to B and back to A. The second A is
-- the first one's row, and B still reads as the newest.
--
-- NOT HERE: the fight's result, and picking the hour.

create table public.oni_king_times (
  snapshot_id uuid primary key,
  observation_id uuid not null,
  source_command text not null,
  parser_version text not null,
  idempotency_key text not null unique,
  captured_at timestamptz not null,
  collector_id uuid not null references public.collectors (collector_id),
  collected_from_server_id int not null references public.servers (server_id),
  raw jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),

  server_id int not null references public.servers (server_id),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  check (ends_at > starts_at)
);

create index oni_king_times_server_idx on public.oni_king_times (server_id, captured_at desc);

comment on table public.oni_king_times is
  'When each server fights the Oni King (0446): one row per collector, server and '
  'hour picked, from get.ghost.king.activity.info. No row means no hour has been picked.';

alter table public.oni_king_times enable row level security;
revoke all on public.oni_king_times from anon, authenticated;
grant select on public.oni_king_times to authenticated;
grant all on public.oni_king_times to service_role;

-- Not community (0283): when our server fights is ours to know.
create policy member_read on public.oni_king_times
  for select to authenticated
  using ((select public.current_app_role()) in ('member', 'officer', 'admin'));
