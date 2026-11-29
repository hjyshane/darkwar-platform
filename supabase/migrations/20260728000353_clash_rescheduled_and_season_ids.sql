-- 0353: a Capital Clash the game moved, and the one it lists under another id.
--
-- Reported 2026-11-28: the dashboard showed a Capital Clash on 11-28. There was
-- none. 11-28 was Server Clash and the Capital Clash is 11-29. Two things, both
-- from the game doing something 0291 and 0322 had not seen it do.
--
-- 1. THE GAME MOVED THE START. get.king.info said the term ends 11-28 14:00
--    from 11-14 to 11-18, and 11-29 14:00 from 11-21 on. Each is a fact in
--    capital_clash_times and nothing retires one, so 11-28 kept its start. Then
--    Server Clash was fought over the capital on 11-28 and the game pushed
--    push.kingdom.fight.finish at 15:25:47: a finish within 12 hours of the
--    stale start, which is 0291's definition of a window. event_verdicts (0290)
--    counts every window as a Capital Clash held, and with a window it also
--    marks a member seen outside the capital in the last 15 minutes ABSENT. So
--    a clash that was never fought was on the page with absences on it.
--
--    A start is now dropped once the game has named a DIFFERENT start, read
--    after this one was last read and before this one was due. The next term's
--    start is only ever read after the clash it follows has begun, so a clash
--    that was fought keeps its start. Nothing is deleted: the facts stay.
--
--    NOT handled: the game moving a start and then moving it BACK to an instant
--    it named before. A fact is one row however often it is seen, so the return
--    leaves no newer row and the older one stays dropped. A typed row in
--    capital_clash_window_overrides covers that day.
--
-- 2. THE CALENDAR LISTS IT AS 111105. The alarm board follows activity 111001
--    (0322). The season 4 calendar carries the 11-29 clash as 111105; the game
--    data names twelve ids "Capital Clash", all activity type 54. The join was
--    on the id alone, so the board got no entry and no reminder was queued.
--    A board now follows its own activity and any other the names table gives
--    the SAME name and the SAME activity type. Both, because type 71 is Black
--    Gold Battlefield and also "Alliance Clash - Alliance Battlefield".
--    The entry's source_key still carries the board's own id, so an entry made
--    under 111001 and one made under 111105 for the same start are one row.
--
-- The rest of sync_calendar_alarms is 0344's body, unchanged.

create or replace view public.capital_clash_windows
with (security_invoker = true) as
select o.held_on, o.starts_at, o.ends_at, o.note
  from public.capital_clash_window_overrides o
union all
select s.held_on, s.starts_at, f.ends_at, 'read from the game'::text
  from (
    select distinct on (t.held_on) t.held_on, t.at as starts_at
      from public.capital_clash_times t
     where t.kind = 'start'
       -- Not a start the game has since moved (0353).
       and not exists (
         select 1
           from public.capital_clash_times moved
          where moved.kind = 'start'
            and moved.at <> t.at
            and moved.captured_at < t.at
            and moved.captured_at > (
              select max(same.captured_at)
                from public.capital_clash_times same
               where same.kind = 'start' and same.at = t.at))
     order by t.held_on, t.captured_at desc
  ) s
  cross join lateral (
    select min(t.at) as ends_at
      from public.capital_clash_times t
     where t.kind = 'finish'
       and t.at > s.starts_at
       and t.at <= s.starts_at + interval '12 hours'
  ) f
 where f.ends_at is not null
   and not exists (select 1 from public.capital_clash_window_overrides o
                    where o.held_on = s.held_on);

comment on view public.capital_clash_windows is
  'When each Capital Clash was fought (0289, 0291): a typed override, else the '
  'latest start and the first finish after it from the game. A start the game '
  'later moved to another instant is not a start (0353). A day without both '
  'has no row.';

-- ------------------------------------------------------------ the calendar job

create or replace function internal.sync_calendar_alarms(p_now timestamptz default now())
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_start timestamptz;
  v_end timestamptz;
  v_n int;
  v_total int := 0;
begin
  for r in
    select cat.alliance_id, cat.category, cat.label, cat.kind, cat.activity_id,
           cat.activity_stage, c.starts_at as c_start, c.ends_at as c_end, c.detail
      from public.schedule_categories cat
      join public.alliances a
        on a.alliance_id = cat.alliance_id and a.is_own
      join public.event_schedule_current c
        on c.server_id = a.server_id
       -- The board's own activity, or one the game data gives the same name
       -- and type: a season lists Capital Clash under another id (0353).
       and (c.activity_id = cat.activity_id
            or exists (
              select 1 from public.event_names own
               where own.activity_id = cat.activity_id
                 and own.name = c.name
                 and own.activity_type = c.activity_type))
     where cat.activity_id is not null
       and c.starts_at is not null
  loop
    begin
      if r.activity_stage = 'signup' then
        -- Time selection: from the week's start to the roster window.
        v_start := r.c_start;
        v_end := public.epoch_ms_to_timestamptz(r.detail -> 'startSignUpTime');
      elsif r.activity_stage = 'roster' then
        v_start := public.epoch_ms_to_timestamptz(r.detail -> 'startSignUpTime');
        v_end := public.epoch_ms_to_timestamptz(r.detail -> 'stopSignUpTime');
      else
        v_start := r.c_start;
        v_end := coalesce(public.epoch_ms_to_timestamptz(r.detail -> 'battleEndTime'), r.c_end);
      end if;

      if v_start is null or v_end is null
         or (case when r.kind = 'point' then v_start else v_end end) <= p_now
         or v_start > p_now + interval '14 days' then
        continue;
      end if;

      insert into public.schedule_events
        (alliance_id, title, category, starts_at, ends_at, source, source_key)
      values
        (r.alliance_id, r.label, r.category, v_start, v_end, 'captured',
         'cal:' || r.activity_id || ':' || r.activity_stage || ':'
           || floor(extract(epoch from r.c_start))::bigint)
      on conflict (alliance_id, source_key) where source_key is not null
      do update set starts_at = excluded.starts_at,
                    ends_at = excluded.ends_at,
                    updated_at = now()
       where not schedule_events.times_locked
         and (schedule_events.starts_at, schedule_events.ends_at)
             is distinct from (excluded.starts_at, excluded.ends_at);
      get diagnostics v_n = row_count;
      v_total := v_total + v_n;
    exception when others then
      raise warning 'sync_calendar_alarms: skipped % % (%: %)',
        r.activity_id, r.activity_stage, sqlstate, sqlerrm;
    end;
  end loop;
  return v_total;
end;
$$;

revoke execute on function internal.sync_calendar_alarms(timestamptz) from public, anon, authenticated;
