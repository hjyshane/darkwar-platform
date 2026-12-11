-- 0391: command_payload_samples - a few real payloads per command and day, so any
-- machine can judge a command another machine captured.
--
-- WHY. schema_observations (0004) and command_request_shapes (0307) carry the
-- SHAPE of what the game says and asks - keys and types, never a value - and
-- the values stay in the SQLite journal of whichever collector caught them. On
-- 2026-12-11 the Soul Stone war history screens (domain.al.*) were opened on the
-- Windows PC; a session on the Mac could see their keys and had to stop: whether
-- a time is seconds or milliseconds, what `ko` means, which request names the war
-- a board belongs to - all of that is in the values.
--
-- WHAT COMES UP (the collector decides, services/collector/src/dw_collector/samples.py):
--   - inbound: a response that produced no rows - an unknown command, or a known
--     one whose parser skipped this variant (rank.get board 18, a system mail);
--   - outbound: the client's requests, after request_log's masking (uid, _sig,
--     token... are `<masked:str>` before the journal ever sees them);
--   - the first 5 per (UTC day, direction, command, payload `type`) per collector.
-- Never: commands whose name says login/account/payment/credentials, chat
-- (al.msg, chat.room.send...: the account's own typed text and private rooms),
-- mail commands other than push.mail and the inbox page, and a player's mail
-- unless it is a known alliance mail type (45, 111). System mail and alliance
-- mail do come up; battle reports are already stored by 0206.
--
-- WHAT IT IS NOT. A workbench for judging commands, not an archive: rows go
-- after 30 days (job below), and a command worth keeping gets a parser and a
-- table of its own. Nothing in the dashboard reads this.
--
-- WHO READS IT. Admins only, like the two shape tables beside it - a payload
-- names players and carries mail. No write policy: the collector writes with
-- the secret key, which bypasses RLS, and nobody else should.
--
-- SIZE. The Mac's phone journal, 11-26 to 12-10: 177 unparsed commands, 61 MB
-- of responses in three capture days; capped as above, 2.8 MB of responses and
-- 0.14 MB of requests. With the Windows collectors, tens of MB over 30 days.

create table public.command_payload_samples (
  command_payload_sample_id uuid primary key default gen_random_uuid(),
  collector_id uuid references public.collectors (collector_id),
  -- The journal row it came from, on that collector's machine.
  observation_id uuid not null,
  direction text not null check (direction in ('inbound', 'outbound')),
  source_command text not null,
  -- The payload's own `type` as text ('' when it has none): rank.get's board,
  -- a mail's kind. The daily cap counts per bucket.
  bucket text not null default '',
  captured_at timestamptz not null,
  collected_from_server_id int,
  payload jsonb not null,
  -- sha256 of the RAW payload (CLAUDE.md), so a live sample and a backfilled
  -- one are the same row.
  idempotency_key text not null unique,
  created_at timestamptz not null default now()
);

create index command_payload_samples_command_idx
  on public.command_payload_samples (source_command, captured_at desc);
create index command_payload_samples_captured_idx
  on public.command_payload_samples (captured_at);

alter table public.command_payload_samples enable row level security;

-- 0065 inverted the default: authenticated gets nothing unless a table grants it.
grant select on public.command_payload_samples to authenticated;
revoke all on public.command_payload_samples from anon;

create policy admin_read on public.command_payload_samples
  for select to authenticated
  using ((select public.current_app_role()) = 'admin');

comment on table public.command_payload_samples is
  'A few real payloads per command and day that produced no rows, and masked '
  'requests, for judging commands from any machine (0391). Admin only; 30 days.';

-- ---------------------------------------------------------------------------
-- 30 days, on captured_at: the wire clock, not when sync delivered it.

create function internal.purge_command_payload_samples()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_removed integer;
begin
  delete from public.command_payload_samples
   where captured_at < now() - interval '30 days';
  get diagnostics v_removed = row_count;
  return v_removed;
end;
$$;

revoke all on function internal.purge_command_payload_samples() from public, anon, authenticated;

comment on function internal.purge_command_payload_samples() is
  'Removes payload samples captured more than 30 days ago (0391). Daily.';

select cron.schedule(
  'command-payload-samples-purge',
  '47 3 * * *',
  $$ select internal.purge_command_payload_samples(); $$);
