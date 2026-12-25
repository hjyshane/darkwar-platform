-- 0429: an event's time belongs to the account logged in on ITS server
--
-- Owner, 2026-12-24: our Zombie Siege alert came at another server's hour. The
-- siege and Frankie responses name no alliance, so 0249 asked which account had
-- logged in last on that collector. That was one account then. Since 2026-11-24
-- the capture reads every BlueStacks window, 579, 580 and 629 side by side, and
-- the last login is often somebody else: at 00:00:21 UTC on 12-25 a siege read
-- from 629 was filed as ours because our 580 account had logged in after it. In
-- the main PC's journal since November, 13 of 131 siege and Frankie readings went
-- to the wrong alliance (12 from 579, 1 from 629).
--
--   * THE SAME SERVER. Both rows already carry collected_from_server_id, taken
--     from the login on the response's own connection. The login must have the
--     same one. A server with no login of its own stays unplaced.
--   * A DAY, NOT TEN MINUTES. The short window stood in for the server check, and
--     cost 37 of the same 131 readings: the siege screen is opened hours after the
--     login. Our own siege of 12-24 was one, so no alert came at its real hour.
--     The war keeps its one minute (0420): it comes with the login itself, and its
--     stamp answers the rest.
--   * THE ROSTER OF THAT DAY, so that filing an old row again does not use the
--     alliance its account has moved to since.
--
-- internal.refile_event_times() puts right what is already stored, and runs here
-- once. The collectors may keep running: the parser change that goes with this
-- (the server in the row's key) needs nothing from the schema.

create function internal.event_time_login_alliance(
  p_collector uuid, p_server int, p_at timestamptz, p_within interval)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.alliance_id
    from (select a.player_id
            from public.account_state_snapshots a
           where a.collector_id = p_collector
             and a.collected_from_server_id = p_server
             and a.player_id is not null
             and a.captured_at <= p_at
             and a.captured_at > p_at - p_within
           order by a.captured_at desc
           limit 1) login
    cross join lateral (
      select s.alliance_id
        from public.alliance_member_snapshots s
       where s.player_id = login.player_id
       order by (s.captured_at <= p_at) desc, s.captured_at desc
       limit 1) m;
$$;

revoke all on function internal.event_time_login_alliance(uuid, int, timestamptz, interval)
  from public, anon, authenticated;

comment on function internal.event_time_login_alliance(uuid, int, timestamptz, interval) is
  'The alliance of the account that last logged in on this server, on this '
  'collector, within the interval before the instant (0429). Null when none did.';

-- 0421's body, with the login looked up on the response's own server.
create or replace function internal.event_time_alliance()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.alliance_id is not null then
    return new;
  end if;
  -- A city declaration says who declared it, and most are somebody else's: the
  -- account that was logged in must never answer for it.
  if new.event_key = 'city_war' then
    select a.alliance_id into new.alliance_id
      from public.alliances a
     where a.external_id = new.alliance_external_id
     order by a.is_own desc, (a.server_id = new.collected_from_server_id) desc, a.alliance_id
     limit 1;
    return new;
  end if;
  new.alliance_id := internal.event_time_login_alliance(
    new.collector_id, new.collected_from_server_id, new.captured_at,
    case when new.event_key = 'alliance_war' then interval '1 minute'
         else interval '24 hours' end);
  if new.event_key <> 'alliance_war' or new.raw ->> 'avoid_set_at' is null then
    return new;
  end if;
  if new.alliance_id is null then
    select t.alliance_id into new.alliance_id
      from public.alliance_event_times t
     where t.event_key = 'alliance_war'
       and t.alliance_id is not null
       and t.raw ->> 'avoid_set_at' = new.raw ->> 'avoid_set_at'
     order by t.captured_at desc
     limit 1;
  end if;
  return new;
end;
$$;

revoke all on function internal.event_time_alliance() from public, anon, authenticated;

-- Sieges and Frankies filed by the old rule, filed again by the new one.
--
-- A past row only changes hands: the siege page and Frankie's rounds read it, and
-- no board entry or alert follows. A row still ahead is placed afresh, which puts
-- it on its board (alliance_event_times_apply_placed, 0420). An entry still ahead
-- that no row of its alliance supports any more is then taken off.
--
-- Old logins are deleted in time, so a row with no login left is touched only
-- when another server's login shows that the old rule had answered with it.
create function internal.refile_event_times()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_alliance uuid;
  v_other boolean;
begin
  for r in
    select t.snapshot_id, t.collector_id, t.collected_from_server_id as server_id,
           t.captured_at, t.alliance_id
      from public.alliance_event_times t
     where t.event_key in ('zombie_siege', 'bio_mutant')
       and (t.alliance_id is not null or t.starts_at > now())
     order by t.captured_at
  loop
    v_alliance := internal.event_time_login_alliance(
      r.collector_id, r.server_id, r.captured_at, interval '24 hours');
    if v_alliance is null then
      select a.collected_from_server_id <> r.server_id into v_other
        from public.account_state_snapshots a
       where a.collector_id = r.collector_id
         and a.player_id is not null
         and a.captured_at <= r.captured_at
         and a.captured_at > r.captured_at - interval '10 minutes'
       order by a.captured_at desc
       limit 1;
      if not coalesce(v_other, false) then
        v_alliance := r.alliance_id;
      end if;
    end if;

    if v_alliance is distinct from r.alliance_id then
      update public.alliance_event_times
         set alliance_id = v_alliance where snapshot_id = r.snapshot_id;
    end if;
  end loop;

  -- Only now, with every row in the right hands: the newest reading of an
  -- alliance is the one its board takes, and a misfiled one would still count.
  -- Through null, so that the placing trigger runs.
  for r in
    select t.snapshot_id, t.alliance_id
      from public.alliance_event_times t
     where t.event_key in ('zombie_siege', 'bio_mutant')
       and t.alliance_id is not null
       and t.starts_at > now()
     order by t.captured_at
  loop
    update public.alliance_event_times
       set alliance_id = null where snapshot_id = r.snapshot_id;
    update public.alliance_event_times
       set alliance_id = r.alliance_id where snapshot_id = r.snapshot_id;
  end loop;

  delete from public.schedule_events e
   where e.source = 'captured'
     and not e.times_locked
     and e.category in ('game_zombie_siege', 'game_bio_mutant')
     and (e.source_key like 'zombie_siege:%' or e.source_key like 'bio_mutant:%')
     and e.starts_at > now()
     and not exists (
       select 1 from public.alliance_event_times t
        where t.alliance_id = e.alliance_id
          and t.event_key = split_part(e.source_key, ':', 1)
          and t.slot::text = split_part(e.source_key, ':', 2)
          and t.starts_at = e.starts_at);
end;
$$;

revoke all on function internal.refile_event_times() from public, anon, authenticated;

comment on function internal.refile_event_times() is
  'Files stored siege and Frankie times again by the login on their own server '
  '(0429). Safe to run again.';

select internal.refile_event_times();
