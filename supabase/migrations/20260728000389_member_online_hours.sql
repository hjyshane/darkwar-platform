-- 0389: member_online_hours - the hours of the day each member is seen online.
-- One row per current member.
--
-- Asked for on 2026-12-10, after "can we predict who turns up to Capital Clash,
-- the Soul Stone war and the trade war? Time zone is often the problem". It
-- can, partly. Capital Clash has started at 14:00 UTC every time (10-17, 10-31,
-- 11-14, 11-29) and ran to about 15:20. Checked against the two of them with
-- evidence (CBFW, 10-17 and 11-14): of the members in the weaker half by power
-- who were seen online between 13:00 and 16:00 UTC on fewer than three of the
-- fourteen days before, NONE took part (0 of 25; five were seen outside the
-- capital during the battle). Of those seen in those hours on three days or
-- more, 56% of the weaker half took part and 92% of the stronger. The hour a
-- member plays is the signal.
--
-- WHAT COUNTS AS ONLINE. The roster sweep (al.rank, 0024) says of each member
-- either "online now" or the instant they last went offline. Both put the
-- member in the game at a known instant: the sweep's own time, or just before
-- the logout. Nothing else does. So this is a FLOOR: a session the member
-- ended before logging in again ahead of the next sweep leaves no mark, and
-- sweeps bunch up between 23:00 and 04:00 UTC. A member with few marks in an
-- hour may still play then; one with many certainly does.
--
-- THE SHAPE. For each UTC date with a mark, a 24-bit mask, bit h set when the
-- member was online at some point in hour h (UTC). Hours, not instants: the
-- screen asks "which days was this member on around the event", and any
-- event's window is a set of hours. Dates, not game days: a window like
-- 13:00-16:00 sits inside one date. Folded into one jsonb per member, so the
-- row count is the member count (CLAUDE.md: a screen counting people).
--
-- A separate function, not more columns on member_activity (0381): that one
-- is the standing, this one only adds a column to the screen, and the screen
-- keeps the standings if this one fails or has not been pushed yet.
--
-- OFFICERS ONLY, SECURITY DEFINER, for 0381's reasons: `offline_since` is
-- outside the column grant 0016 gave `authenticated` (it came in 0024), and a
-- member reads only their own roster history (0066). This says more than
-- 0381's last login -- the hours a member keeps -- which is exactly what an
-- officer planning a battle asked for, and why nobody else gets it. Being
-- definer it narrows by hand: the caller's role, and the members of the
-- alliance being viewed from `alliance_roster_latest` (never
-- players.current_alliance_id).

create function public.member_online_hours(p_from timestamptz, p_to timestamptz)
returns table (
  player_id uuid,
  -- {"2026-12-01": 16640, ...}: UTC date -> bit h set for each hour h (UTC)
  -- the member was seen online. {} when never seen online in the range.
  hours jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  with
  bounds as (
    select p_from as f, p_to as t
    where p_from is not null
      and p_to is not null
      and p_to > p_from
      -- Roster history is kept three months (0299), as in 0381.
      and p_to - p_from <= interval '92 days'
      and (select public.current_app_role()) in ('officer', 'admin')
  ),
  members as (
    select r.player_id
      from public.alliance_roster_latest r
     where r.alliance_id = (select public.active_alliance())
       and exists (select 1 from bounds)
  ),
  -- Every instant a sighting puts the member in the game: the sweep itself
  -- when it found them online, the logout it reported either way. From any
  -- alliance's roster: a member who joined mid-range kept their hours.
  marks as (
    select s.player_id,
           case when s.online_state = 'online' then s.captured_at end as seen_at,
           s.offline_since
      from members m
      join public.alliance_member_snapshots s on s.player_id = m.player_id
      cross join bounds b
     where s.captured_at >= b.f
       and s.captured_at < b.t
       and not s.presence_redacted
  ),
  instants as (
    select x.player_id, i.at
      from marks x
      cross join lateral (values (x.seen_at), (x.offline_since)) as i(at)
      cross join bounds b
     where i.at >= b.f
       and i.at < b.t
  ),
  by_date as (
    select i.player_id,
           to_char((i.at at time zone 'UTC')::date, 'YYYY-MM-DD') as day,
           bit_or(1 << extract(hour from i.at at time zone 'UTC')::int) as mask
      from instants i
     group by i.player_id, day
  ),
  folded as (
    select d.player_id, jsonb_object_agg(d.day, d.mask) as hours
      from by_date d
     group by d.player_id
  )
  select m.player_id, coalesce(f.hours, '{}'::jsonb)
    from members m
    left join folded f on f.player_id = m.player_id;
$$;

comment on function public.member_online_hours(timestamptz, timestamptz) is
  'One row per current member over [p_from, p_to): for each UTC date, a 24-bit '
  'mask of the hours (UTC) the roster sweep saw them online or reported them '
  'going offline (0389). A floor: sessions between sweeps leave no mark. '
  'Officers and admins only; anybody else, a reversed range or one over 92 '
  'days gets nothing.';

revoke all on function public.member_online_hours(timestamptz, timestamptz) from public, anon;
grant execute on function public.member_online_hours(timestamptz, timestamptz) to authenticated;
