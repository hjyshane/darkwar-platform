-- 0381: member_activity - who is actually playing, read off the roster's own
-- power, kills and presence. One row per current member.
--
-- Asked for on 2026-12-10: the members to count on when planning an event,
-- judged by what they do. The participation report (0204, 0290) already says
-- who took part in each event; what it cannot say is whether somebody plays at
-- all between events. The roster can: every al.rank sweep carries each
-- member's power, kills (armyKill) and when they last went offline (0024).
--
-- POWER IN EITHER DIRECTION. Power rises with building, research and training,
-- and falls when troops die or go to the hospital: on a kill day or in an
-- event, which is play too. So a step counts when power or kills CHANGED, not
-- when they rose. The rank's growth percentile (0053) reads only the rise; this
-- does not replace it.
--
-- BUT NOT WHILE OFFLINE. A city hit while its owner sleeps loses power as well.
-- In production (CBFW, 2026-11-26 to 12-10) two members each lost about 160
-- million over a fortnight in which neither logged in. So a change counts as
-- play only when the member was online between the two sightings: seen online,
-- or carrying an offLineTime later than the earlier sighting. Where presence is
-- not known (presence_redacted, 0024: the server reports everyone online with
-- offLineTime 0), the change counts on its own -- there is nothing better -- and
-- steps_presence_known says how often that happened.
--
-- A STEP, NOT A DAY. Each game day (02:00 UTC) a member was seen folds to its
-- last sighting, and each consecutive pair of seen days is a step. A day the
-- collector never swept is not a step, so a gap in our capture never counts
-- against anybody (0071, 0204).
--
-- OFFICERS ONLY. A member reads only their own roster history (0066), so the
-- same call from a member would answer with everyone's name and nobody's
-- figures, which reads as "nobody plays". It answers with nothing instead.
--
-- SECURITY DEFINER, like the rank build that reads the same column (0335):
-- `offline_since` is not in the column grant 0016 gave `authenticated` -- it
-- came later (0024) and only definer functions read it. What leaves here is a
-- derived last login, which officers already see as the rank report's offline
-- hours. Being definer, it narrows by hand what RLS would have narrowed: the
-- caller's role, and the members of the alliance being viewed, from
-- `alliance_roster_latest` (CLAUDE.md: never players.current_alliance_id).
--
-- The verdict (core / active / low / dormant) is the screen's
-- (apps/dashboard/src/features/participation/activity.ts): it combines these
-- figures with member_participation's, and where its lines sit is judgement
-- that should move without a migration.

create function public.member_activity(p_from timestamptz, p_to timestamptz)
returns table (
  player_id uuid,
  current_name text,
  game_uid bigint,
  member_rank int,
  -- Game days with at least one sighting in the range.
  days_seen int,
  -- Consecutive pairs of seen days.
  steps int,
  -- Steps across which power or kills changed.
  steps_moved int,
  -- Of those, the ones the member was online for (or presence was not known).
  steps_played int,
  -- Steps the member was online for, whether or not anything moved.
  steps_online int,
  -- Steps with any unredacted presence to judge by.
  steps_presence_known int,
  power_rose int,
  power_fell int,
  power_first bigint,
  power_last bigint,
  -- The biggest fall across one step.
  largest_fall bigint,
  kills_gained bigint,
  -- The newest evidence of being online at or before p_to: the sighting's own
  -- time when seen online, else the offLineTime it carried. Null when no
  -- unredacted sighting exists.
  last_online_at timestamptz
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
      -- Roster history is kept three months (0299); longer is all gaps.
      and p_to - p_from <= interval '92 days'
      and (select public.current_app_role()) in ('officer', 'admin')
  ),
  -- The join through players drops a roster row whose player was never
  -- resolved; it has no history to read anyway.
  members as (
    select r.player_id, p.current_name, p.game_uid, r.member_rank
      from public.alliance_roster_latest r
      join public.players p on p.player_id = r.player_id
     where r.alliance_id = (select public.active_alliance())
       and exists (select 1 from bounds)
  ),
  -- Every sighting in the range, from any alliance's roster: a member who
  -- joined mid-range was still playing before.
  sightings as (
    select
      s.player_id,
      s.captured_at,
      s.power,
      s.kills,
      -- The GAME day, in UTC whatever the session's zone.
      ((s.captured_at at time zone 'UTC') - interval '2 hours')::date as game_day,
      case when not s.presence_redacted and s.online_state is not null
           then s.online_state = 'online' end as online,
      case when not s.presence_redacted then s.offline_since end as offline_since
    from members m
    join public.alliance_member_snapshots s on s.player_id = m.player_id
    cross join bounds b
    where s.captured_at >= b.f
      and s.captured_at < b.t
      and s.power is not null
  ),
  days as (
    select
      x.player_id,
      x.game_day,
      max(x.captured_at) as last_at,
      (array_agg(x.power order by x.captured_at desc))[1] as power,
      (array_agg(x.kills order by x.captured_at desc))[1] as kills,
      count(x.online)::int as presence_known,
      bool_or(x.online) as seen_online,
      max(x.offline_since) as went_offline
    from sightings x
    group by x.player_id, x.game_day
  ),
  paired as (
    select
      d.*,
      lag(d.last_at) over w as prev_at,
      lag(d.power) over w as prev_power,
      lag(d.kills) over w as prev_kills
    from days d
    window w as (partition by d.player_id order by d.game_day)
  ),
  stepped as (
    select
      p.player_id,
      p.power,
      p.prev_power,
      p.power <> p.prev_power or coalesce(p.kills <> p.prev_kills, false) as moved,
      -- Online at some point after the earlier day's last sighting: seen
      -- online, or gone offline since. Null when nothing was unredacted.
      case when p.presence_known > 0
           then coalesce(p.seen_online, false)
                or coalesce(p.went_offline > p.prev_at, false)
      end as online
    from paired p
    where p.prev_at is not null
  ),
  folded as (
    select
      s.player_id,
      count(*)::int as steps,
      count(*) filter (where s.moved)::int as moved,
      count(*) filter (where s.moved and s.online is not false)::int as played,
      count(*) filter (where s.online)::int as online,
      count(s.online)::int as presence_known,
      count(*) filter (where s.power > s.prev_power)::int as rose,
      count(*) filter (where s.power < s.prev_power)::int as fell,
      max(s.prev_power - s.power) filter (where s.power < s.prev_power) as largest_fall
    from stepped s
    group by s.player_id
  ),
  ends as (
    select
      d.player_id,
      count(*)::int as days_seen,
      (array_agg(d.power order by d.game_day))[1] as power_first,
      (array_agg(d.power order by d.game_day desc))[1] as power_last,
      (array_agg(d.kills order by d.game_day desc) filter (where d.kills is not null))[1]
        - (array_agg(d.kills order by d.game_day) filter (where d.kills is not null))[1]
        as kills_gained
    from days d
    group by d.player_id
  ),
  -- Not limited to the range: somebody last online a month ago has a last
  -- login, and it is the answer.
  presence as (
    select
      m.player_id,
      case when x.online_state = 'online' then x.captured_at else x.offline_since end
        as last_online_at
    from members m
    cross join bounds b
    left join lateral (
      select s.online_state, s.offline_since, s.captured_at
        from public.alliance_member_snapshots s
       where s.player_id = m.player_id
         and s.captured_at < b.t
         and not s.presence_redacted
         and s.online_state is not null
       order by s.captured_at desc
       limit 1
    ) x on true
  )
  select
    m.player_id,
    m.current_name,
    m.game_uid,
    m.member_rank::int,
    coalesce(e.days_seen, 0),
    coalesce(f.steps, 0),
    coalesce(f.moved, 0),
    coalesce(f.played, 0),
    coalesce(f.online, 0),
    coalesce(f.presence_known, 0),
    coalesce(f.rose, 0),
    coalesce(f.fell, 0),
    e.power_first,
    e.power_last,
    f.largest_fall,
    e.kills_gained,
    pr.last_online_at
  from members m
  left join ends e on e.player_id = m.player_id
  left join folded f on f.player_id = m.player_id
  left join presence pr on pr.player_id = m.player_id
  order by m.current_name;
$$;

comment on function public.member_activity(timestamptz, timestamptz) is
  'One row per current member over [p_from, p_to): game days seen on the '
  'roster, steps between them across which power or kills changed in either '
  'direction, and how many of those the member was online for, with the last '
  'evidence of being online (0381). Officers and admins only; anybody else, a '
  'reversed range or one over 92 days gets nothing.';

revoke all on function public.member_activity(timestamptz, timestamptz) from public, anon;
grant execute on function public.member_activity(timestamptz, timestamptz) to authenticated;
