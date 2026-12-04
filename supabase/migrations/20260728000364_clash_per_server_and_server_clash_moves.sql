-- 0364: whose capital a Capital Clash fact is about, and Server Clash read
-- from the teleports into a capital.
--
-- Reported 2026-12-03: "11-28 Server Clash and 11-29 Capital Clash data did
-- not go in". Read from the collector journal and production:
--
-- 1. capital_clash_times HAD NO SERVER. get.king.info answers for whichever
--    server's capital the account is looking at: between 11-14 and 11-29 the
--    580 account read 582's, 588's and 567's king, and since the port fix
--    (11-24) the 579 and 629 accounts are captured as well. Every one of those
--    facts was stored as if it were ours. 0291 takes the FIRST finish after the
--    start, so 11-14's window ended at 15:20:01 (582's and 567's battle) when
--    ours ended at 15:30:02 (the push naming HELLBOUND as the occupier), and the
--    "seen outside in the last 15 minutes" absences ran ten minutes early. The
--    11-28 finish push labelled 580 named SENTINELS (a 629 alliance) as the
--    occupier: 629's clash, from a connection labelled with the wrong server.
--
--    From the collector's parser 1.1.0 each fact carries `server_id`, the
--    server whose capital it is, and the server is part of the key. Rows from
--    before are filled here where the payload left a trace: a finish names its
--    occupying alliance, and that alliance's server is the capital's. A start
--    names nobody and keeps its reading account's server, which the view below
--    uses when `server_id` is null -- until the journal is read again
--    (`backfill --command get.king.info`): the replayed row names the server,
--    and the old row of the same reading gives way to it.
--
--    capital_clash_windows is now one window per server:
--      * FINISH facts are that server's own: each capital ends on its own.
--      * START facts are its own and its group's (`servers.server_group`,
--        not 'unknown'): the game schedules the clash for the group, and 11-29's
--        start reached us only from 582's king. Its own start wins a tie. A
--        server outside any known group (629) heeds only itself.
--      * 0353's rule (a start the game named differently later, before it was
--        due, is not a start) runs over the same set.
--    An override has no server and stands for every one, as before.
--    event_verdicts reads only the active alliance's server's windows, and
--    only score boards of its group.
--
-- 2. SERVER CLASH HAD NO READER. Its Saturday fight is over a capital, and on
--    11-28 the collector saw our members teleport into the capital block
--    (13:00-16:40 UTC, with 588's alliances). Nothing turned that into
--    attendance: Server Clash was only what an officer ticked, and before 0353
--    those moves were counted as a Capital Clash that was never fought.
--
--    Now a member who teleported into a capital block on a game day that is
--    not a Capital Clash (no board of our group, no window of our server, not
--    declared or ticked as one -- Capital Clash is often a Saturday too) took
--    part in that day's Server Clash. A SATURDAY with three or more of the
--    alliance's members doing so is a Server Clash held, even when nobody
--    declared it; one or two could be anything. A declared or ticked Server
--    Clash day counts its movers whatever the weekday. Nobody is ever ABSENT
--    from this: only the moves that reached the collector are seen, so not
--    moving is not known. An officer's tick still wins.
--
-- NOT RECOVERABLE HERE: the 11-29 Capital Clash. No collector was connected
-- while it was fought (the collector instance was stopped from 11-28 22:19 to
-- 11-29 18:35 EST); its window exists and every member is not known.

-- ------------------------------------------------------------ the facts

alter table public.capital_clash_times
  add column server_id int references public.servers (server_id);

comment on column public.capital_clash_times.server_id is
  'The server whose capital this fact is about (0364): get.king.info''s '
  'kingInfo.serverId, else occupyServerId, else the reading account''s server. '
  'Null on rows from before parser 1.1.0 that left no trace of it; '
  'capital_clash_windows reads collected_from_server_id for those.';

-- A finish names the alliance that holds the capital afterwards; the capital
-- is that alliance's server's. Only rows with no server, and only where the
-- alliance is known.
update public.capital_clash_times t
   set server_id = a.server_id
  from public.alliances a
 where t.server_id is null
   and t.kind = 'finish'
   and t.occupy_alliance_external_id is not null
   and a.external_id = t.occupy_alliance_external_id
   -- An external id names one alliance; a second row would be a re-pin, and
   -- guessing between them is worse than leaving the label.
   and (select count(*) from public.alliances same
         where same.external_id = t.occupy_alliance_external_id) = 1;

-- ------------------------------------------------------------ the windows

create or replace view public.capital_clash_windows
with (security_invoker = true) as
with
fact as (
  select t.kind, t.at, t.held_on, t.captured_at,
         coalesce(t.server_id, t.collected_from_server_id) as server_id
    from public.capital_clash_times t
   -- A row from before 1.1.0 with no server gives way once the journal has
   -- been read again: the same collector and label reading the same fact now
   -- has a row that names its server. Sync never updates a stored row, so the
   -- old one stays and would otherwise keep speaking for its label.
   where t.server_id is not null
      or not exists (
        select 1
          from public.capital_clash_times n
         where n.server_id is not null
           and n.kind = t.kind
           and n.at = t.at
           and n.collector_id = t.collector_id
           and n.collected_from_server_id = t.collected_from_server_id)
),
-- Every server a finish was read for, with the starts it heeds: its own and,
-- when it belongs to a known group, the group's.
heard as (
  select f.server_id, st.held_on, st.at, st.captured_at,
         st.server_id = f.server_id as own
    from (select distinct x.server_id from fact x where x.kind = 'finish') f
    left join public.servers fs
      on fs.server_id = f.server_id and fs.server_group <> 'unknown'
    join fact st
      on st.kind = 'start'
     and (st.server_id = f.server_id
          or st.server_id in (select g.server_id from public.servers g
                               where g.server_group = fs.server_group))
),
started as (
  select distinct on (h.server_id, h.held_on) h.server_id, h.held_on, h.at as starts_at
    from heard h
   -- Not a start the game has since moved (0353), within what this server heeds.
   where not exists (
     select 1
       from heard moved
      where moved.server_id = h.server_id
        and moved.at <> h.at
        and moved.captured_at < h.at
        and moved.captured_at > (
          select max(same.captured_at)
            from heard same
           where same.server_id = h.server_id and same.at = h.at))
   order by h.server_id, h.held_on, h.own desc, h.captured_at desc
)
select o.held_on, o.starts_at, o.ends_at, o.note, null::int as server_id
  from public.capital_clash_window_overrides o
union all
select s.held_on, s.starts_at, f.ends_at, 'read from the game'::text, s.server_id
  from started s
  cross join lateral (
    select min(t.at) as ends_at
      from fact t
     where t.kind = 'finish'
       and t.server_id = s.server_id
       and t.at > s.starts_at
       and t.at <= s.starts_at + interval '12 hours'
  ) f
 where f.ends_at is not null
   and not exists (select 1 from public.capital_clash_window_overrides o
                    where o.held_on = s.held_on);

comment on view public.capital_clash_windows is
  'When each server''s Capital Clash was fought (0289, 0291, 0364): a typed '
  'override (server_id null: every server), else per server the latest start '
  'told to it or its group and the first finish of ITS capital after it. A '
  'start the game later moved is not a start (0353). A fact stored with no '
  'server counts for its reader''s server until the same reading is stored '
  'again with one. A day without both has no row.';

-- ------------------------------------------------------------ the verdicts

create or replace function public.event_verdicts(p_from timestamptz, p_to timestamptz)
returns table (
  player_id uuid,
  kind text,
  held_on date,
  round int,
  attended boolean,
  score bigint,
  damage bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  with
  bounds as (
    select
      p_from as f,
      p_to as t,
      -- The first and last GAME dates in the range, for the typed rows.
      ((p_from at time zone 'UTC') - interval '2 hours')::date as first_day,
      ((p_to at time zone 'UTC') - interval '2 hours')::date as end_day
    where p_from is not null
      and p_to is not null
      and p_to > p_from
      -- A season is a handful of duel rounds; half a year is the most anybody
      -- should ask for in one call, and it keeps the probes below bounded.
      and p_to - p_from <= interval '190 days'
  ),
  members as (
    select r.player_id, p.current_name, p.game_uid, r.member_rank
      from public.member_roster_current r
      join public.players p on p.player_id = r.player_id
  ),
  -- The server this alliance plays on and the servers of its group (0364): a
  -- Capital Clash window is our capital's, a score board our group's.
  own as (
    select a.server_id, s.server_group
      from public.alliances a
      left join public.servers s on s.server_id = a.server_id
     where a.alliance_id = (select public.active_alliance())
  ),
  own_group as (
    select o.server_id from own o
    union
    select s.server_id
      from own o
      join public.servers s on s.server_group = o.server_group
     where o.server_group <> 'unknown'
  ),
  -- Furnace Fury days with this alliance's member board captured (0212).
  furnace_fought as (
    -- One row per member per day. The board can be read more than once a day
    -- and a score only grows, so the highest reading is the day's score (0241).
    select s.game_uid, s.held_on, max(s.score) as score
      from public.furnace_fury_scores s
      cross join bounds b
     where s.held_on >= b.first_day and s.held_on < b.end_day
       and s.alliance_id = (select public.active_alliance())
     group by s.game_uid, s.held_on
  ),
  furnace_boards as (
    select distinct f.held_on from furnace_fought f
  ),
  -- Capital Clash (0287). The score board is the top 100 of the server group,
  -- so being on it is proof of taking part and being off it proves nothing.
  -- Only entries of our group: another group's board is another clash (0364).
  capital_scored as (
    select s.game_uid, s.held_on, max(s.score) as score
      from public.capital_clash_scores s
      cross join bounds b
     where s.held_on >= b.first_day and s.held_on < b.end_day
       and s.server_id in (select g.server_id from own_group g)
     group by s.game_uid, s.held_on
  ),
  capital_boards as (
    select distinct c.held_on from capital_scored c
  ),
  -- The battle's own clock, where one is known (0289): our capital's (0364).
  capital_windows as (
    select w.held_on, w.starts_at, w.ends_at
      from public.capital_clash_windows w
      cross join bounds b
     where w.held_on >= b.first_day and w.held_on < b.end_day
       and (w.server_id is null or w.server_id = (select o.server_id from own o))
  ),
  -- Teleported into the capital's block of the map. With a window, only a move
  -- made while the battle ran counts: the capital is closed to entry for the
  -- two hours before it starts, so an earlier one proves nothing. Without a
  -- window, anywhere in the event's game day.
  capital_moved as (
    select distinct r.game_uid,
           ((r.captured_at at time zone 'UTC') - interval '2 hours')::date as held_on
      from public.player_relocations r
      cross join bounds b
      left join capital_windows cw
        on r.captured_at >= cw.starts_at and r.captured_at <= cw.ends_at
     where r.captured_at >= b.f - interval '1 day'
       and r.captured_at < b.t + interval '1 day'
       and public.in_capital_zone(r.point_id)
       and (cw.held_on is not null
            or not exists (select 1 from capital_windows any_w
                            where any_w.held_on =
                              ((r.captured_at at time zone 'UTC') - interval '2 hours')::date))
  ),
  -- Where each member's city was seen WHILE THE BATTLE RAN (0289). Sightings
  -- before the start are ignored whatever they show: anybody inside during the
  -- closed two hours was moved out, so those say nothing about the battle.
  capital_seen as (
    select cw.held_on, m.game_uid,
           bool_or(public.in_capital_zone(c.x, c.y)) as in_zone,
           max(c.captured_at) as last_seen
      from capital_windows cw
      cross join members m
      join public.world_city_snapshots c
        on c.player_id = m.player_id
       and c.captured_at >= cw.starts_at
       and c.captured_at <= cw.ends_at
     group by cw.held_on, m.game_uid
  ),
  -- Server Clash (0364): a member who teleported into a capital block on a
  -- game day that is not a Capital Clash. Which capital is not known (the
  -- point id carries no server) and does not matter: the fight is over one.
  server_moved as (
    select distinct r.game_uid,
           ((r.captured_at at time zone 'UTC') - interval '2 hours')::date as held_on
      from public.player_relocations r
      cross join bounds b
     where r.captured_at >= b.f - interval '1 day'
       and r.captured_at < b.t + interval '1 day'
       and public.in_capital_zone(r.point_id)
       and r.game_uid in (select m.game_uid from members m)
  ),
  -- Capital Clash is fought on Saturdays too (10-17, 10-31, 11-14), so a day
  -- an officer declared or ticked as one is not a Server Clash either, even
  -- when neither its board nor its finish ever reached us.
  server_moves as (
    select s.game_uid, s.held_on
      from server_moved s
      cross join bounds b
     where s.held_on >= b.first_day and s.held_on < b.end_day
       and s.held_on not in (select c.held_on from capital_boards c)
       and s.held_on not in (select w.held_on from capital_windows w)
       and s.held_on not in (select d.held_on from public.attendance_event_days d
                              where d.kind = 'capital_clash')
       and s.held_on not in (select a.held_on from public.event_attendance a
                              where a.kind = 'capital_clash')
  ),
  -- A Saturday with at least three of the alliance's members moving in is a
  -- Server Clash held, declared or not. Fewer could be anything.
  server_fought as (
    select s.held_on
      from server_moves s
     where extract(isodow from s.held_on) = 6
     group by s.held_on
    having count(*) >= 3
  ),
  -- Frankie, round by round (0288): each battle of a captured event day is
  -- its own unit, judged from the damage board.
  frankie_r as (
    select fr.*
      from bounds b
      cross join lateral public.frankie_rounds(b.first_day, b.end_day) fr
  ),
  frankie_days as (
    select distinct f.event_day from frankie_r f
  ),
  -- Every day each event was held in the range: declared (0212), ticked by
  -- an officer, or captured. Each is enough on its own.
  event_days as (
    select d.kind, d.held_on, 0 as round
      from public.attendance_event_days d
      cross join bounds b
     where d.held_on >= b.first_day and d.held_on < b.end_day
       -- A day with a captured board is counted by its rounds, not twice.
       and not (d.kind = 'frankie'
                and d.held_on in (select event_day from frankie_days))
    union
    select a.kind, a.held_on, 0
      from public.event_attendance a
      cross join bounds b
     where a.held_on >= b.first_day and a.held_on < b.end_day
       and not (a.kind = 'frankie'
                and a.held_on in (select event_day from frankie_days))
    union
    select 'furnace_fury', f.held_on, 0
      from furnace_boards f
    union
    select 'capital_clash', c.held_on, 0
      from capital_boards c
    union
    select 'capital_clash', w.held_on, 0
      from capital_windows w
    union
    select 'server_clash', s.held_on, 0
      from server_fought s
    union
    select 'frankie', f.event_day, f.round
      from (select distinct event_day, round from frankie_r) f
  ),
  -- One verdict per member per event day. An officer's tick wins: it is a
  -- person correcting the record. Otherwise a captured board decides: on it
  -- is present, missing from it is absent. Capital Clash is different (0287):
  -- its board is only the top 100 and the relocations are only the ones that
  -- reached the collector, so being on the board or having teleported to the
  -- capital is present, and anything else is NOT KNOWN, never absent. Server
  -- Clash likewise (0364): a move is present, no move is not known.
  -- Otherwise nothing is known.
  verdicts as (
    select
      m.player_id, e.kind, e.held_on, e.round,
      case
        -- A Frankie round is judged from the board alone (0288): an officer's
        -- tick is per day, and a round is not a day.
        when e.round > 0 then fk.attended
        else coalesce(
          a.attended,
          case
            when e.kind = 'furnace_fury' and fb.held_on is not null
              then ff.game_uid is not null
            when e.kind = 'capital_clash'
                 and (cs.game_uid is not null or cm.game_uid is not null
                      or sn.in_zone)
              then true
            -- Seen on the map outside the capital in the battle's last
            -- minutes, and on none of the three: not there (0289). Seen only
            -- earlier could still have teleported in afterwards.
            when e.kind = 'capital_clash'
                 and sn.game_uid is not null and not sn.in_zone
                 and sn.last_seen >= cwin.ends_at - interval '15 minutes'
              then false
            when e.kind = 'server_clash' and sm.game_uid is not null
              then true
          end)
      end as attended,
      -- Present: the typed score, else the scanned one (a tick with no number
      -- typed must not throw away what the board read). Absent: none, whatever
      -- is stored or scanned -- somebody who did not take part has no score.
      -- No typed row: the board's.
      case
        when e.round > 0 then fk.damage
        else case a.attended
          when true then coalesce(a.score, ff.score, cs.score)
          when false then null
          else coalesce(ff.score, cs.score)
        end
      end as score,
      -- Damage rides only with a tick (0274): there is no scanned one.
      case a.attended when true then a.damage end as damage
    from members m
    cross join event_days e
    left join public.event_attendance a
      on a.player_id = m.player_id and a.kind = e.kind and a.held_on = e.held_on
     and e.round = 0
    left join furnace_boards fb
      on e.kind = 'furnace_fury' and fb.held_on = e.held_on
    left join furnace_fought ff
      on e.kind = 'furnace_fury' and ff.held_on = e.held_on and ff.game_uid = m.game_uid
    left join capital_scored cs
      on e.kind = 'capital_clash' and cs.held_on = e.held_on and cs.game_uid = m.game_uid
    left join capital_moved cm
      on e.kind = 'capital_clash' and cm.held_on = e.held_on and cm.game_uid = m.game_uid
    left join frankie_r fk
      on e.kind = 'frankie' and fk.event_day = e.held_on and fk.round = e.round
     and fk.player_id = m.player_id
    left join capital_windows cwin
      on e.kind = 'capital_clash' and cwin.held_on = e.held_on
    left join capital_seen sn
      on e.kind = 'capital_clash' and sn.held_on = e.held_on and sn.game_uid = m.game_uid
    left join server_moves sm
      on e.kind = 'server_clash' and sm.held_on = e.held_on and sm.game_uid = m.game_uid
  )
  select v.player_id, v.kind, v.held_on, v.round, v.attended, v.score, v.damage
    from verdicts v
$$;

comment on function public.event_verdicts(timestamptz, timestamptz) is
  'One row per current member per event unit (an event day, or a Frankie '
  'round) over game time [p_from, p_to): present, absent or not known, with '
  'the score and damage. The event half of member_participation (0289), '
  'taken out so a page can read one event across many days (0290). Capital '
  'Clash reads our server''s windows and our group''s boards; Server Clash is '
  'present from a teleport into a capital on a day that is not a Capital Clash '
  '(0364). Ranges over 190 days return nothing.';

-- Server Clash has a reader now: its column loses the officer-only mark.
update public.attendance_event_kinds set captured = true where kind = 'server_clash';
