-- 0377: Frankie (Bio-Mutant) is one event a day again, not two rounds.
--
-- Asked for on 2026-12-09: "just put round 1 and 2 together and show them as
-- one." Since 0288 every captured Frankie day was two units, one per battle:
-- the Overview listed "Frankie" and "Frankie · round 2" on the same day, and
-- Participation counted each event twice (held 2, and a member who hit only
-- one battle "missed" the other).
--
-- Now a day is one unit, judged from the board the way 0288 judged a round,
-- with the event as the window:
--   * Damage on the board by the end, above zero: present. The board is
--     cumulative for the event (0277), so this is round 1, round 2 or both.
--   * None, once the board was opened after the last battle ended (round 2's
--     end, or round 1's on a day whose second time was never seen): absent.
--   * Otherwise, not known.
-- Folding 0288's two round verdicts would lose that: a member who hit only in
-- round 2, on a day nobody opened the board between the battles, is "not
-- known" in both rounds and plainly present on the final board.
--
-- An officer's tick wins again, as it does for every other event. 0288 set it
-- aside only because a tick is per day and a round was not a day.
--
-- `round` stays in event_verdicts' shape (the Overview and event_board read
-- it) and is always 0. frankie_rounds (0288) is left as it is: nothing reads
-- it now, and its test still says what a round was.
--
-- Only event_verdicts changes. member_participation and event_board read it.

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
  -- Frankie, one unit per event day (0377). Its two battles are judged as
  -- one: the board is cumulative for the event (0277), so whoever has damage
  -- on it by the end hit the boss in round 1, round 2 or both. The battles'
  -- times are 0288's: the latest seen for each slot of each game day.
  frankie_slots as (
    select distinct on (t.day, t.slot) t.day, t.slot, t.starts_at, t.ends_at
      from (
        select e.slot, e.starts_at, e.ends_at, e.captured_at,
               ((e.starts_at at time zone 'UTC') - interval '2 hours')::date as day
          from public.alliance_event_times e
         where e.event_key = 'bio_mutant'
           and e.alliance_id = (select public.active_alliance())
      ) t
     order by t.day, t.slot, t.captured_at desc
  ),
  frankie_events as (
    select s1.day as held_on,
           s1.starts_at as opens,
           -- The last battle's end: round 2's when it is known.
           case when s2.day is null then s1.ends_at else s2.ends_at end as closes,
           s1.starts_at + interval '24 hours' as horizon
      from frankie_slots s1
      left join frankie_slots s2 on s2.day = s1.day and s2.slot = 2
      cross join bounds b
     where s1.slot = 1
       and s1.day >= b.first_day and s1.day < b.end_day
  ),
  -- A day counts from the board only when it was opened inside the event. Not
  -- hitting is known only once it was opened after the last battle ended: a
  -- read before that says who has hit so far, not who never will.
  frankie_reads as (
    select fe.held_on, fe.opens, fe.horizon,
           fe.closes is not null
             and exists (select 1 from public.boss_damage_reads r
                          where r.captured_at >= fe.closes
                            and r.captured_at < fe.horizon) as complete
      from frankie_events fe
     where exists (select 1 from public.boss_damage_reads r
                    where r.captured_at >= fe.opens
                      and r.captured_at < fe.horizon)
  ),
  frankie_board as (
    select fr.held_on, m.player_id,
           case when d.damage > 0 then true
                when fr.complete then false end as attended,
           case when d.damage > 0 then d.damage end as damage
      from frankie_reads fr
      cross join members m
      left join lateral (
        select s.damage from public.boss_damage_scores s
         where s.player_id = m.player_id
           and s.captured_at >= fr.opens
           and s.captured_at < fr.horizon
         order by s.captured_at desc
         limit 1
      ) d on true
  ),
  -- Every day each event was held in the range: declared (0212), ticked by
  -- an officer, or captured. Each is enough on its own.
  event_days as (
    select d.kind, d.held_on, 0 as round
      from public.attendance_event_days d
      cross join bounds b
     where d.held_on >= b.first_day and d.held_on < b.end_day
    union
    select a.kind, a.held_on, 0
      from public.event_attendance a
      cross join bounds b
     where a.held_on >= b.first_day and a.held_on < b.end_day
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
    -- One day, whatever its battles: `round` stays in the shape and is 0.
    select 'frankie', f.held_on, 0
      from frankie_reads f
  ),
  -- One verdict per member per event day. An officer's tick wins: it is a
  -- person correcting the record. Otherwise a captured board decides: on it
  -- is present, missing from it is absent. Capital Clash is different (0287):
  -- its board is only the top 100 and the relocations are only the ones that
  -- reached the collector, so being on the board or having teleported to the
  -- capital is present, and anything else is NOT KNOWN, never absent. Server
  -- Clash likewise (0364): a move is present, no move is not known.
  -- Frankie is its board, both battles as one (0377). Otherwise nothing is
  -- known.
  verdicts as (
    select
      m.player_id, e.kind, e.held_on, e.round,
      coalesce(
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
          when e.kind = 'frankie'
            then fk.attended
        end) as attended,
      -- Present: the typed score, else the scanned one (a tick with no number
      -- typed must not throw away what the board read). Absent: none, whatever
      -- is stored or scanned -- somebody who did not take part has no score.
      -- No typed row: the board's. Frankie's board figure is the day's damage,
      -- carried as its score as 0288 did for each round.
      case a.attended
        when true then coalesce(a.score, ff.score, cs.score, fk.damage)
        when false then null
        else coalesce(ff.score, cs.score, fk.damage)
      end as score,
      -- Damage rides only with a tick (0274): there is no scanned one.
      case a.attended when true then a.damage end as damage
    from members m
    cross join event_days e
    left join public.event_attendance a
      on a.player_id = m.player_id and a.kind = e.kind and a.held_on = e.held_on
    left join furnace_boards fb
      on e.kind = 'furnace_fury' and fb.held_on = e.held_on
    left join furnace_fought ff
      on e.kind = 'furnace_fury' and ff.held_on = e.held_on and ff.game_uid = m.game_uid
    left join capital_scored cs
      on e.kind = 'capital_clash' and cs.held_on = e.held_on and cs.game_uid = m.game_uid
    left join capital_moved cm
      on e.kind = 'capital_clash' and cm.held_on = e.held_on and cm.game_uid = m.game_uid
    left join frankie_board fk
      on e.kind = 'frankie' and fk.held_on = e.held_on and fk.player_id = m.player_id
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
  'One row per current member per event day over game time [p_from, p_to): '
  'present, absent or not known, with '
  'the score and damage. The event half of member_participation (0289), '
  'taken out so a page can read one event across many days (0290). Capital '
  'Clash reads our server''s windows and our group''s boards; Server Clash is '
  'present from a teleport into a capital on a day that is not a Capital Clash '
  '(0364). Frankie is one day, not two rounds: present with damage on its '
  'board by the end, absent once the board was opened after the last battle, '
  'and an officer''s tick wins (0377). round is always 0. Ranges over 190 '
  'days return nothing.';

revoke all on function public.event_verdicts(timestamptz, timestamptz) from public, anon;
grant execute on function public.event_verdicts(timestamptz, timestamptz) to authenticated;
