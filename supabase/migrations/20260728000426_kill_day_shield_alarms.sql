-- 0426: an alarm for the end of one enemy base's shield.
--
-- Owner, 2026-12-24: beside asking for a base's place, a button in the list that asks
-- for an alarm when that base's shield runs out.
--
-- NOT THE MARK. A mark (0423) speaks only for the kill day, and of moves too. This is
-- one alarm for one shield, on any day: ten minutes before it ends and when it has
-- (the owner's times for the mark), and then it is gone.
--
-- WHICH END. The one last seen: a longer shield seen since moves the alarm with it.
-- Between scans a base may have shielded anew or lost it, and nothing here can know.
--
-- LOST EARLY. A later scan that sees the base without its shield ends the alarm with a
-- push of its own. 0423's rule for it: a sighting whose shield is over says so at once,
-- one without the field only when the next has none either.
--
-- PAST THE KILL DAY. A shield that outlasts it is no use to wait for, so its end is
-- never told, and setting one answers 'after' (the owner, the same day). The member is
-- asked whether they want to hear if it is lost early; p_late is their yes.
--
-- NOT TWICE. The keys are 0423's: a base both marked and set gives one warning, one loss.

create table internal.kill_day_shield_alarms (
  user_id uuid not null references auth.users (id) on delete cascade,
  game_uid bigint not null check (game_uid > 0),
  shield_end_at timestamptz not null,
  -- The sighting that end is from.
  seen_at timestamptz not null,
  created_at timestamptz not null default now(),
  told_ending_at timestamptz,
  -- First of the sightings without the shield; and, once settled, since when it is gone.
  doubt_at timestamptz,
  open_since timestamptz,
  primary key (user_id, game_uid)
);
comment on table internal.kill_day_shield_alarms is
  'Alarms members set for the end of one enemy base''s shield. Gone once it rang (0426).';
alter table internal.kill_day_shield_alarms enable row level security;
revoke all on internal.kill_day_shield_alarms from public, anon, authenticated;

-- A base of this week's opponents where it was last seen, by uid.
create function internal.kill_day_find(p_game_uid bigint)
returns table (name text, map_server_id int, x int, y int, captured_at timestamptz,
               shield_end_at timestamptz, fight_ends_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce('[' || nullif(btrim(n.alliance_code), '') || '] ', '')
           || coalesce(nullif(btrim(n.name), ''), 'UID ' || n.game_uid),
         n.map_server_id, n.x, n.y, n.captured_at, n.shield_end_at, t.ends_at
    from public.world_city_newest n
    join internal.kill_day_targets() t on n.map_server_id in (t.server_id, t.home_server_id)
   where n.game_uid = p_game_uid
   order by n.captured_at desc, t.ends_at desc
   limit 1
$$;

create function public.set_kill_day_alarm(
  p_game_uid text, p_on boolean, p_late boolean default false)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_base bigint := p_game_uid::bigint;
  v_end timestamptz;
  v_seen timestamptz;
  v_over timestamptz;
begin
  if v_uid is null or public.current_app_role() not in ('member', 'officer', 'admin') then
    raise exception 'members only' using errcode = '42501';
  end if;
  if not p_on then
    delete from internal.kill_day_shield_alarms a where a.user_id = v_uid and a.game_uid = v_base;
    return 'off';
  end if;
  select f.shield_end_at, f.captured_at, f.fight_ends_at into v_end, v_seen, v_over
    from internal.kill_day_find(v_base) f;
  if v_seen is null then
    return 'not_there';
  end if;
  if v_end is null or v_end <= now() then
    return 'no_shield';
  end if;
  if v_end >= v_over and not p_late then
    return 'after';
  end if;
  -- Two taps at once must not both find room.
  perform pg_advisory_xact_lock(hashtextextended('kill_day_alarm:' || v_uid, 0));
  if (select count(*) from internal.kill_day_shield_alarms a
       where a.user_id = v_uid and a.game_uid <> v_base) >= 50 then
    return 'full';
  end if;
  insert into internal.kill_day_shield_alarms (user_id, game_uid, shield_end_at, seen_at)
  values (v_uid, v_base, v_end, v_seen)
  on conflict do nothing;
  return 'on';
end;
$$;

-- The bases the caller has an alarm on. Text: these uids are past what a JavaScript
-- number holds exactly.
create function public.kill_day_alarms()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(a.game_uid::text order by a.shield_end_at), '[]'::jsonb)
    from internal.kill_day_shield_alarms a
   where a.user_id = (select auth.uid())
     and public.current_app_role() in ('member', 'officer', 'admin')
$$;

create function internal.detect_kill_day_alarms(p_now timestamptz default now())
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_written int := 0;
begin
  update internal.kill_day_shield_alarms a
     set seen_at = f.captured_at,
         shield_end_at = case when v.up then f.shield_end_at else a.shield_end_at end,
         told_ending_at = case
           when not v.up or abs(extract(epoch from f.shield_end_at - a.shield_end_at)) <= 120
           then a.told_ending_at end,
         doubt_at = case when not v.up then coalesce(a.doubt_at, f.captured_at) end,
         open_since = case
           when v.up then null
           when f.shield_end_at is not null then f.captured_at
           else a.doubt_at end
    from internal.kill_day_shield_alarms b
    cross join lateral internal.kill_day_find(b.game_uid) f
    cross join lateral (
      select coalesce(f.shield_end_at > f.captured_at, false) as up) v
   where a.user_id = b.user_id and a.game_uid = b.game_uid
     and f.captured_at > a.seen_at;

  with due as (
    select a.user_id, a.game_uid, f.name, f.map_server_id, f.x, f.y,
           case when a.shield_end_at <= p_now then 'ended'
                when a.open_since is not null then 'down'
                else 'ending' end as what,
           a.shield_end_at, a.open_since, f.fight_ends_at
      from internal.kill_day_shield_alarms a
      left join lateral internal.kill_day_find(a.game_uid) f on true
     where a.shield_end_at <= p_now
        or a.open_since is not null
        or (a.shield_end_at <= p_now + interval '10 minutes' and a.told_ending_at is null)
  ),
  rung as (
    delete from internal.kill_day_shield_alarms a using due d
     where a.user_id = d.user_id and a.game_uid = d.game_uid and d.what <> 'ending'
  ),
  noted as (
    update internal.kill_day_shield_alarms a set told_ending_at = p_now from due d
     where a.user_id = d.user_id and a.game_uid = d.game_uid and d.what = 'ending'
  )
  insert into internal.push_messages
    (user_id, kind, idempotency_key, data, anchor_at, created_at, expires_at)
  select d.user_id, v.kind,
         case when d.what = 'ended' then 'enemy_ended' else v.kind end
           || ':' || d.user_id || ':' || d.game_uid || ':' || extract(epoch from v.at)::bigint,
         -- enemy_ending with its end behind it is drawn as "should have just run out".
         jsonb_build_object(
           'name', d.name, 'at', extract(epoch from v.at)::bigint,
           'by', internal.alert_coords(d.map_server_id, d.x, d.y), 'url', '#/kill-day'),
         v.at, p_now,
         case when d.what = 'ending' then d.shield_end_at else p_now + interval '15 minutes' end
    from due d
    cross join lateral (
      select case when d.what = 'down' then 'enemy_down' else 'enemy_ending' end as kind,
             case when d.what = 'down' then d.open_since else d.shield_end_at end as at) v
   where d.name is not null
     -- The clock stood still for an hour: too late to be of use.
     and d.shield_end_at > p_now - interval '30 minutes'
     and (d.what = 'down' or d.shield_end_at < d.fight_ends_at)
     and internal.kill_day_may_tell(d.user_id)
  on conflict (idempotency_key) do nothing;

  get diagnostics v_written = row_count;
  return v_written;
end;
$$;

-- 0425's body with the alarms.
create or replace function internal.kill_day_tick()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.kill_day_watches w where w.created_at < now() - interval '8 days';
  perform internal.kill_day_track();
  if internal.detect_kill_day_pushes() + internal.detect_kill_day_scans()
     + internal.detect_kill_day_alarms() > 0 then
    perform internal.push_kick();
  end if;
end;
$$;

comment on function public.set_kill_day_alarm(text, boolean, boolean) is
  'Sets or clears an alarm for the end of an enemy base''s shield: on, off, no_shield, after (the '
  'kill day), full or not_there (0426).';
comment on function public.kill_day_alarms() is
  'The uids of the bases the caller has a shield alarm on (0426).';

revoke execute on function internal.kill_day_find(bigint) from public, anon, authenticated;
revoke execute on function internal.detect_kill_day_alarms(timestamptz)
  from public, anon, authenticated;
revoke all on function public.set_kill_day_alarm(text, boolean, boolean) from public, anon, authenticated;
revoke all on function public.kill_day_alarms() from public, anon, authenticated;
grant execute on function public.set_kill_day_alarm(text, boolean, boolean) to authenticated, service_role;
grant execute on function public.kill_day_alarms() to authenticated, service_role;
