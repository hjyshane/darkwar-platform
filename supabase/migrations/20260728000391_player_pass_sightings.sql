-- 0391: player_pass_sightings - the monthly pass, read from what it puts on a
-- player.
--
-- WHY. Since 2026-10-13 03:48 UTC the game sends monthCardEndTime as 0 for
-- every player but the account's own (19 responses carry the field; the
-- 24,452 the iPhone journal took on 2026-12-11 were all 0), so
-- player_month_cards stopped moving and the roster's Monthly pass column is
-- two months stale. What the game still sends is the cosmetics the pass comes
-- with, and they expire with it:
--   * the avatar frame "Monthly Pass Exclusive" (decoration 20002) as
--     headSkinId / headSkinET on every player entry - member lists, marches,
--     help requests. In the 2026-08 roster fixture all 17 members wearing it
--     had headSkinET = monthCardEndTime * 1000 exactly;
--   * the march vehicle "Revenge" (decoration 40016, a 30-day skin) as
--     skinId / skinExpireTime on world marches.
-- The owner's own frame, vehicle and pass (golloesMonthCard in init) all end
-- 2026-12-23 02:00 UTC. A player shows them only while wearing or driving
-- them, so an absence says nothing: the owner has the pass and wears another
-- frame. On 2026-12-11 the journal showed 24 of CBFW's 91 with a running pass
-- this way (16 by frame, 14 by vehicle, 6 by both).
--
-- WHAT.
-- 1. player_pass_sightings: what a world march (push.world.march.new,
--    push.world.march.world.get.new) shows of its owner's pass - one row per
--    collector, owner, evidence and end date; a renewal is a new row.
-- 2. Its insert trigger carries the newest sighting into player_month_cards
--    under 0016's rule: newer observation wins, a missing one never erases.
-- 3. al.rank (parser 1.2.0) fills alliance_member_snapshots.
--    month_card_expires_at from the frame when monthCardEndTime is 0, which
--    reaches player_month_cards through apply_roster_summary unchanged.
-- 4. Once, here: player_month_cards from the newest frame each player wore in
--    the stored rosters (their raw kept headSkinId/headSkinET all along;
--    41,140 rows on 2026-12-11). The history rows' own month_card_expires_at
--    stays as it was: only the current state is corrected.
--
-- PRIVACY. The pass is officer-read (0092: who pays is finance), and these
-- rows are nothing but the pass, so they are officer-read too. Not touched on
-- purpose: alliance_march_snapshots.month_card_until stays monthCardEndTime
-- only, because that table is member-readable (0386).
--
-- No change to siege_member_lineups: its pass_until already reads
-- player_month_cards (0390), so the simulator's fourth-squad evidence and the
-- roster column both pick this up.

create table public.player_pass_sightings (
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

  -- The owner's server (the uid's last six digits), not the collector's.
  server_id int not null references public.servers (server_id),
  player_id uuid references public.players (player_id),
  game_uid bigint not null,
  -- frame: avatar frame 20002; vehicle: march vehicle 40016.
  evidence text not null check (evidence in ('frame', 'vehicle')),
  -- When the pass ends, as the frame or vehicle says.
  expires_at timestamptz not null
);

-- server_id leads: the group grows to 12/16/32/64 servers.
create index player_pass_sightings_player_idx
  on public.player_pass_sightings (server_id, game_uid, captured_at desc);

comment on table public.player_pass_sightings is
  'The monthly pass a world march shows its owner holds (0391): the pass frame '
  '(20002) or the pass vehicle (40016), which expire with the pass. One row per '
  'collector, owner, evidence and end date. Feeds player_month_cards.';

alter table public.player_pass_sightings enable row level security;
-- revoke-then-grant: hosted default privileges give authenticated all (0207).
revoke all on public.player_pass_sightings from anon, authenticated;
grant select on public.player_pass_sightings to authenticated;
grant all on public.player_pass_sightings to service_role;

-- As player_month_cards (0092): officers and admins only.
create policy officer_read on public.player_pass_sightings
  for select to authenticated
  using ((select public.current_app_role()) in ('officer', 'admin'));

-- The newest sighting per player becomes the current pass, under the same
-- newer-wins gate the roster and player summaries use (0016, 0032).
create function public.apply_pass_sightings()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.player_month_cards (player_id, expires_at, observed_at)
  select distinct on (player_id) player_id, expires_at, captured_at
  from new_rows
  where player_id is not null
  order by player_id, captured_at desc, expires_at desc
  on conflict (player_id) do update
    set expires_at = excluded.expires_at, observed_at = excluded.observed_at
    where public.player_month_cards.observed_at < excluded.observed_at;
  return null;
end;
$$;

revoke all on function public.apply_pass_sightings() from public, anon, authenticated;

create trigger player_pass_sightings_apply
  after insert on public.player_pass_sightings
  referencing new table as new_rows
  for each statement execute function public.apply_pass_sightings();

-- Once: the newest pass frame each player wore in the stored rosters. The
-- cast is guarded first, so a raw value that is not a millisecond epoch is
-- skipped rather than failing the migration.
with frames as (
  select s.player_id, s.captured_at,
         case when s.raw ->> 'headSkinET' ~ '^[0-9]{13}$'
              then (s.raw ->> 'headSkinET')::bigint end as ends_ms
  from public.alliance_member_snapshots s
  where s.player_id is not null
    and s.raw ->> 'headSkinId' = '20002'
)
insert into public.player_month_cards (player_id, expires_at, observed_at)
select distinct on (player_id) player_id, to_timestamp(ends_ms / 1000.0), captured_at
from frames
where ends_ms between 1577836800000 and 4102444800000
order by player_id, captured_at desc
on conflict (player_id) do update
  set expires_at = excluded.expires_at, observed_at = excluded.observed_at
  where public.player_month_cards.observed_at < excluded.observed_at;
