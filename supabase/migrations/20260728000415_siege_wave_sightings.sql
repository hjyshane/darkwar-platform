-- 0415: siege_wave_sightings - the Zombie Siege battle stream, and the two
-- columns of the siege tab it fills.
--
-- Asked for on 2026-12-21: the siege tab had "Waves survived" and "Reinforced"
-- columns that were always empty, because the only place the game says either
-- is the battle stream (`push.battle.round.batch`), which was not promoted.
-- The parser (siege_rounds 1.0.0) keeps the siege's rounds and nothing else;
-- its docstring and docs/runbooks/capture-sweep.md hold the evidence, read off
-- the 2026-12-10 siege on the Mac journal: 1,542 batches, 84 cities.
--
-- ONE ROW PER WAVE PER BATCH. A batch shows a few ticks of a fight, so a wave
-- at one city is seen across several batches (21,084 rows for 1,470 waves on
-- 12-10). Each row keeps the least the wave and the city's garrison squad had
-- left in that batch, and the reinforcing marches; the read takes the least of
-- all of them. Folding here rather than in the collector keeps the parser to
-- one observation at a time, as every other parser is.
--
-- WHAT THE READ DECIDES, and why here and not in the parser:
--   * the wave's NUMBER. `wave_seq` counts waves (one per wave, consecutive)
--     but says nothing of which one was first. Only waves at the alliance's
--     own members' cities count (another alliance's siege on the same server
--     runs on its own clock). Each wave's first sighting is
--     placed against the siege's start (alliance_event_times, the game's
--     `siegeST`; a round lasts 90.2 s: the game's own nextRoundTime moved by
--     90.21 s a round on 12-10), and the offset most waves agree on wins --
--     22 of 23 waves on 12-10; the one that did not was first seen late, in a
--     gap of the iPhone's capture. No siege start that day: no wave numbers.
--   * whether a wave was LOST. A garrison squad is never seen at exactly 0;
--     the fight ends a little above. A wave still standing when the garrison
--     is under 5% of its start is counted as a fall. On 12-10 no wave was ever
--     cleared once its garrison had gone under 5% (the lowest that still won
--     kept 5.8%), and 97 waves stood with the squad under it. Between 5% and
--     10% both happened, so that band stays unknown. A wave seen at 0 left
--     was held.
--   * "waves held" is the last wave held before the first fall. A city whose
--     end was never seen has no fall, and its number is a floor.
--   * "reinforced" counts the OTHER members' cities, and the waves, at which a
--     member's march was seen fighting. A march with no slot is a
--     reinforcement; slot 3 is the owner's own garrison squad.
--
-- Coverage is what the client saw: on 12-10 the iPhone saw 1,363 of the
-- 2,100 city waves (84 cities x 25) to an end, none of wave 1. A member is null where their city was never seen, and
-- reinforced is null for every member on a day with no battle stream at all,
-- so "none seen" (0) and "not captured" stay apart.
--
-- NOT here: damage per march (the effect logs), PvP and every other monster
-- round. The battle report pipeline (spec §15) is still not built.

create table public.siege_wave_sightings (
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

  -- The server the city stands on: the one being watched. Not the owner's
  -- uid suffix, which is their home server (migrants keep it).
  server_id int not null references public.servers (server_id),
  -- The game day (02:00 UTC turnover). A siege runs inside one.
  held_on date not null,
  -- One monster per city per wave.
  wave_uuid bigint not null,
  -- wave_uuid >> 24: the same for every city's monster of one wave, one more
  -- for the next wave.
  wave_seq bigint not null,
  wave_start bigint not null check (wave_start >= 0),
  -- The least the wave had left in this batch; 0 = the city cleared it.
  wave_left bigint not null check (wave_left >= 0),
  -- The city's owner.
  player_id uuid references public.players (player_id),
  city_game_uid bigint,
  -- The owner's own garrison squad (march slot 3), when this batch showed it.
  garrison_start bigint check (garrison_start is null or garrison_start >= 0),
  garrison_left bigint check (garrison_left is null or garrison_left >= 0),
  -- Other members' marches fighting this wave: [{march, uid, start, left}],
  -- march and uid as text (past what a JSON number holds exactly).
  reinforcements jsonb not null default '[]'::jsonb
    check (jsonb_typeof(reinforcements) = 'array')
);

create index siege_wave_sightings_day_idx
  on public.siege_wave_sightings (server_id, held_on, wave_uuid);

comment on table public.siege_wave_sightings is
  'Zombie Siege rounds from the battle stream (push.battle.round.batch, 0415): '
  'one row per wave per batch -- the wave''s strength and least left, the city''s '
  'owner, their garrison squad and every reinforcing march. siege_member_scores '
  'folds them into waves held and reinforcements per member.';

alter table public.siege_wave_sightings enable row level security;

-- revoke-then-grant: hosted default privileges give authenticated all (0207).
revoke all on public.siege_wave_sightings from anon, authenticated;
grant select on public.siege_wave_sightings to authenticated;
grant all on public.siege_wave_sightings to service_role;

-- The same readers as the siege board itself (0383).
create policy member_read on public.siege_wave_sightings
  for select to authenticated
  using ((select public.current_app_role()) in ('member', 'officer', 'admin'));

-- ---------------------------------------------------------------------------
-- The page's read, with the battle stream's four columns. Its result type
-- changes, so it is dropped and made again (with its grants).

drop function public.siege_member_scores(date);

create function public.siege_member_scores(p_held_on date default null)
returns table (
  held_on date,
  player_id uuid,
  game_uid bigint,
  current_name text,
  member_rank int,
  score bigint,
  rank int,
  captured_at timestamptz,
  last_read_at timestamptz,
  -- The last wave the member's city held before its first fall. Null: the
  -- city was never seen, or no siege start was captured to number waves.
  waves_held int,
  -- The first wave seen to break the city. Null: no fall was seen.
  fell_at_wave int,
  -- Other members' cities, and waves, the member's marches were seen
  -- fighting at. Null for everyone on a day with no battle stream.
  reinforced_members int,
  reinforced_waves int
)
language sql
stable
security invoker
set search_path = ''
as $$
  with alliance as (
    select a.alliance_id, a.server_id
      from public.alliances a
     where a.alliance_id = (select public.active_alliance())
  ),
  members as (
    select r.player_id, r.game_uid, r.member_rank
      from public.alliance_roster_latest r
      join alliance a on a.alliance_id = r.alliance_id
  ),
  day as (
    select coalesce(
      p_held_on,
      (select max(s.held_on)
         from public.siege_scores s
         join members m on m.game_uid = s.game_uid
        where s.server_id = (select a.server_id from alliance a))
    ) as held_on
  ),
  latest as (
    select distinct on (s.game_uid) s.game_uid, s.score, s.rank, s.captured_at
      from public.siege_scores s
      join members m on m.game_uid = s.game_uid
     where s.server_id = (select a.server_id from alliance a)
       and s.held_on = (select d.held_on from day d)
     order by s.game_uid, s.captured_at desc, s.score desc
  ),
  -- The siege start the alliance set inside that game day, newest capture
  -- first (a moved siege is a new row, 0326): what the page shows, too.
  siege_start as (
    select t.starts_at
      from public.alliance_event_times t
     where t.alliance_id = (select a.alliance_id from alliance a)
       and t.event_key = 'zombie_siege'
       and t.starts_at >= (select d.held_on from day d) + interval '2 hours'
       and t.starts_at < (select d.held_on from day d) + interval '26 hours'
     order by t.captured_at desc
     limit 1
  ),
  sightings as (
    select s.wave_uuid, s.wave_seq, s.captured_at, s.wave_left, s.city_game_uid,
           s.garrison_start, s.garrison_left, s.reinforcements
      from public.siege_wave_sightings s
     where s.server_id = (select a.server_id from alliance a)
       and s.held_on = (select d.held_on from day d)
  ),
  -- One row per wave at one city: the least left over every sighting.
  -- Only the alliance's own members' cities. Another alliance's siege on the
  -- same server and day is in the stream too when the client saw it, and its
  -- waves count from its own start: let them vote below and they can move
  -- every number on this page. A wave whose city was never named cannot be
  -- told apart, so it is left out with them; so are the cities and waves a
  -- member reinforced outside the alliance, which "reinforced" does not count.
  waves as (
    select s.wave_uuid,
           min(s.wave_seq) as wave_seq,
           min(s.captured_at) as first_seen,
           min(s.wave_left) as wave_left,
           max(s.city_game_uid) as city_game_uid,
           max(s.garrison_start) as garrison_start,
           min(s.garrison_left) as garrison_left
      from sightings s
     group by s.wave_uuid
    having max(s.city_game_uid) in (select m.game_uid from members m)
  ),
  -- wave number = wave_seq + delta. Each wave guesses its number from when it
  -- was first seen; the delta most of them agree on is taken.
  numbering as (
    select mode() within group (order by v.guess - v.wave_seq) as delta
      from (
        select w.wave_seq,
               floor(extract(epoch from min(w.first_seen) - st.starts_at) / 90.2)::bigint + 1
                 as guess
          from waves w
         cross join siege_start st
         group by w.wave_seq, st.starts_at
      ) v
     where v.guess >= 1
  ),
  outcomes as (
    select w.city_game_uid,
           (w.wave_seq + n.delta)::int as wave,
           case
             when w.wave_left = 0 then 'held'
             when w.garrison_start > 0 and w.garrison_left < w.garrison_start * 0.05 then 'fell'
           end as outcome
      from waves w
     cross join numbering n
     where n.delta is not null
       and w.city_game_uid is not null
  ),
  falls as (
    select o.city_game_uid, min(o.wave) as fell_at
      from outcomes o
     where o.outcome = 'fell'
     group by o.city_game_uid
  ),
  holds as (
    select o.city_game_uid, max(o.wave) as held_to
      from outcomes o
      left join falls f on f.city_game_uid = o.city_game_uid
     where o.outcome = 'held'
       and (f.fell_at is null or o.wave < f.fell_at)
     group by o.city_game_uid
  ),
  helps as (
    select (r.value ->> 'uid')::bigint as game_uid,
           count(distinct w.city_game_uid) as cities,
           count(distinct w.wave_uuid) as waves
      from sightings s
      join waves w on w.wave_uuid = s.wave_uuid
     cross join lateral jsonb_array_elements(s.reinforcements) r
     where r.value ->> 'uid' ~ '^[0-9]+$'
       and (r.value ->> 'uid')::bigint is distinct from w.city_game_uid
     group by 1
  ),
  stream as (
    select exists (select 1 from sightings) as seen
  )
  select d.held_on, m.player_id, m.game_uid, p.current_name, m.member_rank::int,
         l.score, l.rank, l.captured_at,
         (select max(r.captured_at)
            from public.siege_score_reads r
           where r.held_on = d.held_on
             and r.collected_from_server_id = (select a.server_id from alliance a)),
         h.held_to,
         f.fell_at,
         case when st.seen then coalesce(hp.cities, 0)::int end,
         case when st.seen then coalesce(hp.waves, 0)::int end
    from day d
    cross join members m
    cross join stream st
    join public.players p on p.player_id = m.player_id
    left join latest l on l.game_uid = m.game_uid
    left join holds h on h.city_game_uid = m.game_uid
    left join falls f on f.city_game_uid = m.game_uid
    left join helps hp on hp.game_uid = m.game_uid
   where d.held_on is not null
   order by l.score desc nulls last, p.current_name;
$$;

comment on function public.siege_member_scores(date) is
  'Zombie Siege per current member on one siege day (0383, 0415): the latest '
  'captured board read and when the board was last read, and from the battle '
  'stream the last wave their city held, the first it fell at, and the other '
  'members'' cities and waves they reinforced. Scoped to the alliance being '
  'viewed. One row per member.';

revoke all on function public.siege_member_scores(date) from public, anon;
grant execute on function public.siege_member_scores(date) to authenticated;
