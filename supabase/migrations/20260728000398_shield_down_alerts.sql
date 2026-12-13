-- 0398: shield down on the kill day - a member who turned shield alerts on is
-- mentioned when their base is seen without the shield it had.
--
-- WHY. 0367 warns before a shield ENDS, and on prod it has never fired: from
-- 12-05 to 12-13 five members had it on and not one alert was queued (only the
-- two test sends). Replaying that week through the detector gives the same
-- zero, so nothing is broken - the moment never comes. Shields do not run out
-- here; they are renewed early or broken. One member's shield end changed 9
-- times in the week and another's 10; the two that did end on camera (12-13
-- 02:10, 02:11) were first seen 12 and 76 seconds before. What a member needs on
-- the kill day is the other message: your base is open.
--
-- WHAT IT SENDS, each minute (alerts-detect), on the kill day only (0397's
-- internal.is_kill_day: Saturday 02:00 to Sunday 02:00 UTC):
--   * for each enabled shield_alerts setting whose character is still linked to
--     the setting's account (0367's rules, so the same opt-in covers it);
--   * the base's newest sighting shows no shield (shield_end_at null or not
--     after the sighting - a broken shield reads as ended) and is under 15
--     minutes old, so a base last seen on Friday is not reported as open now;
--   * the base was seen WITH a shield earlier, within the week - a member who
--     never shields is not told so every Saturday. The map does not keep a
--     week: retention (0395) keeps a base's last day of sightings and its
--     newest, so a shield seen on Thursday is gone by Saturday. The detector
--     therefore runs every minute of every day, and outside the kill day only
--     writes down each watched base's newest shielded sighting
--     (internal.shield_last_up, one row per character); the kill day reads
--     the newer of that and what the map still holds;
--   * and seen without it at least twice since: one tile without the field is
--     not enough (0262's decoder does drop it now and then - one base in 91
--     flipped shield, none, the same shield in three days of captures);
--   * once per shield: the key is the end of the shield that was lost, and a
--     step-0 "shield down" for the same end (0367, within its two-minute
--     jitter) counts as told;
--   * at most one every ten minutes per character: a fighter breaks and renews
--     a shield over and over on the kill day.
-- Routed like 0367: the alliance of ours whose newest roster holds the
-- character, its 'shield_alert' channel, the account's Discord id mentioned.
-- Event 'shield_alert' and alarm_step 'down', so it is already the database's
-- to deliver (database_owned_events, DATABASE_OWNED) - nothing in dw-notify moves.
--
-- Not here: telling anybody about a base other than their own, the other
-- six days of the week, and using a shield (not on ADR-0003's list).
--
-- Every UPDATE has a WHERE (hosted pg_safeupdate, 0253): the record's only
-- update is an ON CONFLICT with one.

-- --------------------------------------------------------------- the text

-- The embed text. Times are Discord timestamps, in each reader's zone.
create function internal.shield_down_body(
  p_name text, p_down_at timestamptz, p_end timestamptz,
  p_map_server int, p_x int, p_y int)
returns text
language sql
immutable
set search_path = ''
as $$
  select internal.shield_alert_name(p_name) || '''s base was seen without a shield <t:'
    || extract(epoch from p_down_at)::bigint || ':R>, on the kill day.'
    || chr(10)
    || case
         when p_end > p_down_at then
           'The shield it had was to last until <t:' || extract(epoch from p_end)::bigint
             || ':F>: it was broken or taken off.'
         else
           'Its shield ended <t:' || extract(epoch from p_end)::bigint || ':F>.'
       end
    || coalesce(chr(10) || 'Base: #' || p_map_server || ' X:' || p_x || ' Y:' || p_y, '')
    || chr(10) || 'If you dropped it yourself by attacking, ignore this.';
$$;

-- ------------------------------------------------------------ the record

-- The newest sighting of a watched base WITH its shield up, kept past the map's
-- one-day retention. Written only by detect_shield_down.
create table internal.shield_last_up (
  player_id uuid primary key references public.players (player_id) on delete cascade,
  shield_end_at timestamptz not null,
  seen_at timestamptz not null
);

comment on table internal.shield_last_up is
  'Per character with shield alerts on, the newest map sighting that showed its shield up '
  '(0398). world_city_snapshots keeps a day (0395); the kill-day "shield down" alert needs '
  'the shield the base had, however long ago within the week it was seen.';

-- Hosted default privileges hand new tables more than this: say it outright.
revoke all on internal.shield_last_up from public, anon, authenticated;

-- ------------------------------------------------------------ the detector

create function internal.detect_shield_down(p_now timestamptz default now())
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_written int := 0;
begin
  -- Every minute, every day: remember the newest shielded sighting of each
  -- watched base. A repeat of the same sighting writes nothing.
  insert into internal.shield_last_up as k (player_id, shield_end_at, seen_at)
  select s.player_id, n.shield_end_at, n.captured_at
    from public.shield_alerts s
    join public.players p on p.player_id = s.player_id
    cross join lateral (
      select x.captured_at, x.shield_end_at
        from public.world_city_snapshots x
       where x.game_uid = p.game_uid
         and x.captured_at <= p_now
       order by x.captured_at desc
       limit 1
    ) n
   where s.enabled
     and n.shield_end_at > n.captured_at
  on conflict (player_id) do update
     set shield_end_at = excluded.shield_end_at,
         seen_at = excluded.seen_at
   where k.seen_at < excluded.seen_at;

  if not internal.is_kill_day(p_now) then
    return 0;
  end if;

  with watched as materialized (
    -- Still this account's character: a link moved elsewhere sends nothing.
    select s.player_id, s.user_id, p.game_uid, p.current_name as name
      from public.shield_alerts s
      join public.user_players up on up.player_id = s.player_id and up.user_id = s.user_id
      join public.players p on p.player_id = s.player_id
     where s.enabled
  ),
  open_now as materialized (
    -- The newest sighting: no shield, and recent.
    select w.*, n.captured_at as seen_at, n.map_server, n.x, n.y
      from watched w
      cross join lateral (
        select x.captured_at, x.shield_end_at, x.x, x.y,
               coalesce(x.map_server_id, x.server_id) as map_server
          from public.world_city_snapshots x
         where x.game_uid = w.game_uid
           and x.captured_at <= p_now
         order by x.captured_at desc
         limit 1
      ) n
     where (n.shield_end_at is null or n.shield_end_at <= n.captured_at)
       and n.captured_at > p_now - interval '15 minutes'
  ),
  lost as materialized (
    -- The last sighting before it with a shield up, within the week: the newer
    -- of what the map still holds and what the record kept.
    select o.*, u.captured_at as up_at, u.shield_end_at
      from open_now o
      cross join lateral (
        select h.captured_at, h.shield_end_at
          from (
            select x.captured_at, x.shield_end_at
              from public.world_city_snapshots x
             where x.game_uid = o.game_uid
               and x.captured_at < o.seen_at
               and x.captured_at > p_now - interval '7 days'
               and x.shield_end_at > x.captured_at
             order by x.captured_at desc
             limit 1
          ) h
        union all
        select k.seen_at, k.shield_end_at
          from internal.shield_last_up k
         where k.player_id = o.player_id
           and k.seen_at < o.seen_at
           and k.seen_at > p_now - interval '7 days'
        order by 1 desc
        limit 1
      ) u
  ),
  confirmed as materialized (
    -- Every sighting after the last shielded one is unshielded; ask for two.
    select l.*, d.down_at
      from lost l
      cross join lateral (
        select min(x.captured_at) as down_at, count(distinct x.captured_at) as sightings
          from public.world_city_snapshots x
         where x.game_uid = l.game_uid
           and x.captured_at > l.up_at
           and x.captured_at <= l.seen_at
      ) d
     where d.sightings >= 2
  ),
  routed as materialized (
    select c.*,
           -- alert_channel reads a null alliance as the primary's (0199): no
           -- roster of ours must mean no channel, not the primary's.
           case when ro.alliance_id is not null
                then internal.alert_channel('shield_alert', ro.alliance_id) end as channel,
           internal.discord_user_id(c.user_id) as discord_id
      from confirmed c
      cross join lateral (select internal.shield_alert_alliance(c.player_id) as alliance_id) ro
     -- This shield's loss is told already: by this alert, or by 0367's step 0.
     where not exists (
       select 1 from public.notification_outbox o
        where o.player_id = c.player_id
          and o.event = 'shield_alert'
          and o.alarm_step in ('down', '0')
          and o.anchor_at > c.shield_end_at - interval '2 minutes'
          and o.anchor_at < c.shield_end_at + interval '2 minutes')
       -- At most one every ten minutes.
       and not exists (
       select 1 from public.notification_outbox o
        where o.player_id = c.player_id
          and o.event = 'shield_alert'
          and o.alarm_step = 'down'
          and o.created_at > p_now - interval '10 minutes'
          and o.created_at <= p_now)
  )
  insert into public.notification_outbox
    (channel, event, idempotency_key, title, body, ping_user_id, player_id,
     alarm_step, anchor_at, expires_at, created_at)
  select r.channel,
         'shield_alert',
         'shield_down:' || r.player_id || ':' || extract(epoch from r.shield_end_at)::bigint,
         internal.shield_alert_title(r.name, 0),
         internal.shield_down_body(r.name, r.down_at, r.shield_end_at,
                                   r.map_server, r.x, r.y),
         r.discord_id,
         r.player_id,
         'down',
         r.shield_end_at,
         -- An open base half an hour on is news the member has had or missed.
         p_now + interval '30 minutes',
         -- The throttle reads created_at against the same clock (p_now is
         -- now() in production; a test passes its own).
         p_now
    from routed r
   where r.channel is not null
     and r.discord_id is not null
  on conflict (idempotency_key) do nothing;

  get diagnostics v_written = row_count;
  return v_written;
end;
$$;

comment on function internal.detect_shield_down(timestamptz) is
  'Each minute records the newest shielded sighting of every watched base; on the kill '
  'day queues a "shield down" alert (0398) for a member with shield alerts on whose '
  'base, seen with a shield in the past week, is now seen twice without one; once per '
  'shield, at most every ten minutes, routed by the roster like 0367.';

revoke execute on function internal.shield_down_body(text, timestamptz, timestamptz, int, int, int)
  from public, anon, authenticated;
revoke execute on function internal.detect_shield_down(timestamptz)
  from public, anon, authenticated;

-- The record starts from what the map still holds, so the first kill day after
-- this is pushed already knows the shields seen in the last day.
insert into internal.shield_last_up (player_id, shield_end_at, seen_at)
select s.player_id, u.shield_end_at, u.captured_at
  from public.shield_alerts s
  join public.players p on p.player_id = s.player_id
  cross join lateral (
    select x.captured_at, x.shield_end_at
      from public.world_city_snapshots x
     where x.game_uid = p.game_uid
       and x.shield_end_at > x.captured_at
     order by x.captured_at desc
     limit 1
  ) u
 where s.enabled
on conflict (player_id) do nothing;

-- ------------------------------------------------------------------- clock
-- 0397's minute tick, one detector longer, delivery still last so a row queued
-- this tick leaves this tick.
select cron.unschedule('alerts-detect');

select cron.schedule(
  'alerts-detect',
  '* * * * *',
  $$ select internal.detect_sync_stalled(),
            internal.detect_player_claims(),
            internal.detect_new_signups(),
            internal.detect_schedule_reminders(),
            internal.detect_shield_alerts(),
            internal.detect_gift_key_expiry(),
            internal.detect_member_attacks(),
            internal.detect_shield_down(),
            internal.deliver_owned_alerts(); $$);
