-- 0367: shield expiry alerts - a member is mentioned in the alliance's Discord
-- before their own base's shield ends.
--
-- Owner, 2026-12-04 (docs/superpowers/specs/2026-12-04-shield-expiry-alerts-design.md):
-- a member turns it on for a character of theirs on the account page; an hour
-- and ten minutes before the shield ends (their choice), the alliance channel
-- picked for 'shield_alert' gets a message that mentions them.
--
-- WHERE THE SHIELD COMES FROM. world_city_snapshots.shield_end_at (0262), the
-- game's own protectEndTime from the map tile. It is the value AT THE SIGHTING:
-- using a shield item restarts the timer, so a base last seen hours ago may have
-- been shielded again since. Owner's call: send anyway and say when the base
-- was last seen - for one's own base a wrong alert costs a glance, a right one
-- saves the base.
--
-- WHOM IT MENTIONS. The account's Discord user id, from auth.identities: only
-- an account that signed in with Discord, or linked it from the account page
-- (Supabase manual linking - the owner turns that on in the Auth settings),
-- has one. Discord's OAuth proved it, so a member cannot have the bot mention
-- somebody else. An admin-matched link is a later step (PR 2 of the design);
-- internal.discord_user_id() is the one place that will learn about it.
--
-- WHAT IT SENDS AND WHEN, each minute (alerts-detect):
--   * for each enabled setting whose character is still linked to the
--     setting's account, the newest sighting of that character's base;
--   * only a shield that was up when seen (shield_end_at > captured_at);
--   * the steps whose moment (end minus N minutes) fell in the last 15 minutes,
--     and of those only the LATEST - a base first seen with 5 minutes left
--     gets the 10-minute alert, not the hour one as well;
--   * routed like every other alert (0199): the alliance of ours whose newest
--     roster holds the character, its 'shield_alert' channel. Not on a roster
--     of ours - nothing, so a departed member's shield is never posted;
--   * once: the key names the character, the step and the end time, so a
--     renewed shield (a new end) alerts again; an end moving by under two
--     minutes is the same shield (0323's jitter rule).
--
-- THE PING. Discord notifies a user only when `content` carries <@id> AND
-- allowed_mentions names that user. alert_payload grows a user argument; the
-- three-argument form stays, as the four with no user, so 0324's callers and
-- tests do not move.
--
-- dw-notify skips the database's events by a list of its own
-- (notify/worker.py DATABASE_OWNED). 'shield_alert' is added to both: two
-- deliverers on one row is two Discord messages.
--
-- Not here: alerts about other alliances' shields (the design's option 2),
-- direct messages, an officer turning it on for someone else, and using a
-- shield automatically (not on ADR-0003's list).
--
-- Every UPDATE has a WHERE (hosted pg_safeupdate, 0253).

-- ------------------------------------------------------------- the setting

create table public.shield_alerts (
  -- One account per player (user_players), so one setting per character.
  player_id uuid primary key references public.players (player_id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  enabled boolean not null default true,
  -- Minutes before the end; 0 is the moment it ends. Kept in descending order
  -- by set_shield_alert.
  steps int[] not null default '{60,10}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint shield_alerts_steps check (
    cardinality(steps) between 1 and 4 and 0 <= all (steps) and 1440 >= all (steps))
);

create index shield_alerts_user_idx on public.shield_alerts (user_id);

create trigger shield_alerts_set_updated_at
  before update on public.shield_alerts
  for each row execute function public.set_updated_at();

comment on table public.shield_alerts is
  'A member''s own shield alert for one of their characters (0367). Written only by '
  'set_shield_alert; the detector also checks the character is still linked to user_id.';

alter table public.shield_alerts enable row level security;
-- Hosted default privileges hand new tables more than this: say it outright.
revoke all on public.shield_alerts from anon, authenticated;
grant select on public.shield_alerts to authenticated;
grant all on public.shield_alerts to service_role;

create policy own_read on public.shield_alerts
  for select to authenticated
  using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------- the outbox

alter table public.notification_outbox
  -- The Discord user the message mentions.
  add column ping_user_id text,
  -- The character a shield alert is about. No foreign key, as with
  -- schedule_event_id (0322): what was said outlives the player row.
  add column player_id uuid,
  add constraint notification_outbox_ping_user check (ping_user_id ~ '^[0-9]{17,20}$');

create index notification_outbox_player_idx
  on public.notification_outbox (player_id, created_at desc)
  where player_id is not null;

-- ---------------------------------------------------------------- helpers

-- The Discord user id behind an account: the identity Discord's OAuth proved.
-- The newest sign-in first when there is more than one.
create function internal.discord_user_id(p_user uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select i.provider_id
    from auth.identities i
   where i.user_id = p_user
     and i.provider = 'discord'
     and i.provider_id ~ '^[0-9]{17,20}$'
   order by i.last_sign_in_at desc nulls last, i.created_at desc
   limit 1;
$$;

comment on function internal.discord_user_id(uuid) is
  'The Discord user an account''s alerts mention (0367): its Discord identity, proved by '
  'Discord''s OAuth. The one place that decides it.';

-- The alliance of ours whose newest roster batch holds the player, the primary
-- first (as game_login_roster, 0365). Membership from the roster, never from
-- players.current_alliance_id.
create function internal.shield_alert_alliance(p_player_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select r.alliance_id
    from public.alliances a
    join public.alliance_roster_latest r on r.alliance_id = a.alliance_id
   where a.is_own and r.player_id = p_player_id
   order by (r.alliance_id = public.primary_own_alliance()) desc, r.captured_at desc
   limit 1;
$$;

-- A character name in an embed: Discord markdown characters escaped, so a
-- name like _dark_knight_ is not drawn in italics.
create function internal.shield_alert_name(p_name text)
returns text
language sql
immutable
set search_path = ''
as $$
  select regexp_replace(coalesce(nullif(btrim(p_name), ''), 'Your base'),
                        '([\\*_~`|>])', '\\\1', 'g');
$$;

-- The embed title. p_step null is the account page's test.
create function internal.shield_alert_title(p_name text, p_step int)
returns text
language sql
immutable
set search_path = ''
as $$
  select left(
    case
      when p_step is null then 'Test: shield alert — '
      when p_step = 0 then 'Shield down — '
      else 'Shield ending — '
    end || internal.shield_alert_name(p_name), 256);
$$;

-- The embed text. Times are Discord timestamps, drawn in each reader's zone, R
-- as a live countdown. The last line is always there: how old the reading is.
create function internal.shield_alert_body(
  p_name text, p_step int, p_end timestamptz, p_seen timestamptz,
  p_map_server int, p_x int, p_y int)
returns text
language sql
immutable
set search_path = ''
as $$
  select
    case
      when p_step is null then
        'This is a test. When ' || internal.shield_alert_name(p_name)
          || '''s shield is about to end, a message like this mentions you here.'
          || coalesce(chr(10) || 'Shield as last seen: ends <t:'
                        || extract(epoch from p_end)::bigint || ':F>.', '')
      when p_step = 0 then
        internal.shield_alert_name(p_name) || '''s shield ended <t:'
          || extract(epoch from p_end)::bigint || ':F> (<t:'
          || extract(epoch from p_end)::bigint || ':R>).'
      else
        internal.shield_alert_name(p_name) || '''s shield ends <t:'
          || extract(epoch from p_end)::bigint || ':F> (<t:'
          || extract(epoch from p_end)::bigint || ':R>).'
    end
    || coalesce(chr(10) || 'Base: #' || p_map_server || ' X:' || p_x || ' Y:' || p_y, '')
    || chr(10)
    || coalesce('Last seen <t:' || extract(epoch from p_seen)::bigint
                  || ':R>. If you have shielded again since then, ignore this.',
                'Not seen on the map yet.');
$$;

-- ------------------------------------------------------------- the payload

create function internal.alert_payload(
  p_title text, p_body text, p_ping_role_id text, p_ping_user_id text)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case
    when p_ping_role_id is null and p_ping_user_id is null then
      jsonb_build_object(
        'embeds', jsonb_build_array(
          jsonb_build_object('title', p_title, 'description', p_body)),
        'allowed_mentions', jsonb_build_object('parse', jsonb_build_array()))
    else
      jsonb_build_object(
        'content', left(concat_ws(' ', '<@&' || p_ping_role_id || '>',
                                       '<@' || p_ping_user_id || '>', p_title), 2000),
        'embeds', jsonb_build_array(
          jsonb_build_object('title', p_title, 'description', p_body)),
        'allowed_mentions', jsonb_build_object('parse', jsonb_build_array())
          || case when p_ping_role_id is null then '{}'::jsonb
                  else jsonb_build_object('roles', jsonb_build_array(p_ping_role_id)) end
          || case when p_ping_user_id is null then '{}'::jsonb
                  else jsonb_build_object('users', jsonb_build_array(p_ping_user_id)) end)
  end
$$;

comment on function internal.alert_payload(text, text, text, text) is
  'The JSON posted to a Discord webhook (0367). content carries the role and user '
  'mentions, and allowed_mentions opens exactly those; nothing in the text can notify '
  'anybody else.';

revoke execute on function internal.alert_payload(text, text, text, text)
  from public, anon, authenticated;

-- 0324's three-argument form, kept as the four with no user.
create or replace function internal.alert_payload(p_title text, p_body text, p_ping_role_id text)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select internal.alert_payload(p_title, p_body, p_ping_role_id, null::text)
$$;

-- 0324's selection with the user mention passed through.
create or replace function internal.next_alerts(p_limit int)
returns table (notification_id bigint, url text, payload jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  select o.notification_id,
         ch.webhook_url,
         internal.alert_payload(o.title, o.body, o.ping_role_id, o.ping_user_id)
  from public.notification_outbox o
  join public.notification_channels ch on ch.channel = o.channel and ch.enabled
  where o.delivered_at is null
    and o.transport_request_id is null
    and o.attempts < 5
    and o.expired_at is null
    and (o.expires_at is null or o.expires_at > now())
    and o.event = any (internal.database_owned_events())
  order by o.created_at, o.notification_id
  limit p_limit
$$;

-- The same list as DATABASE_OWNED in services/collector/.../notify/worker.py.
create or replace function internal.database_owned_events()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['sync_stalled', 'player_claim', 'new_signup', 'schedule_reminder',
               'disk_high', 'shield_alert']::text[]
$$;

-- ------------------------------------------------------------ the detector

create function internal.detect_shield_alerts()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_written int := 0;
begin
  with due as materialized (
    -- Per character, the latest step that came due in the last 15 minutes.
    select distinct on (s.player_id)
           s.player_id, s.user_id, p.current_name as name,
           w.shield_end_at, w.captured_at as seen_at, w.map_server, w.x, w.y,
           st.step,
           w.shield_end_at - make_interval(mins => st.step) as fire_at
      from public.shield_alerts s
      -- Still this account's character: a link moved elsewhere sends nothing.
      join public.user_players up on up.player_id = s.player_id and up.user_id = s.user_id
      join public.players p on p.player_id = s.player_id
      cross join lateral (
        select x.shield_end_at, x.captured_at, x.x, x.y,
               coalesce(x.map_server_id, x.server_id) as map_server
          from public.world_city_snapshots x
         where x.game_uid = p.game_uid
         order by x.captured_at desc
         limit 1
      ) w
      cross join lateral unnest(s.steps) as st(step)
     where s.enabled
       and w.shield_end_at > w.captured_at
       and w.shield_end_at - make_interval(mins => st.step) <= now()
       and w.shield_end_at - make_interval(mins => st.step) > now() - interval '15 minutes'
       and (st.step = 0 or w.shield_end_at > now())
     order by s.player_id, w.shield_end_at - make_interval(mins => st.step) desc
  ),
  routed as materialized (
    select d.*,
           -- alert_channel reads a null alliance as the primary's (0199): no
           -- roster of ours must mean no channel, not the primary's.
           case when ro.alliance_id is not null
                then internal.alert_channel('shield_alert', ro.alliance_id) end as channel,
           internal.discord_user_id(d.user_id) as discord_id
      from due d
      cross join lateral (select internal.shield_alert_alliance(d.player_id) as alliance_id) ro
     -- Sent already for (nearly) this end: under 2 minutes is the same shield.
     where not exists (
       select 1 from public.notification_outbox o
        where o.player_id = d.player_id
          and o.event = 'shield_alert'
          and o.alarm_step = d.step::text
          and o.anchor_at > d.shield_end_at - interval '2 minutes'
          and o.anchor_at < d.shield_end_at + interval '2 minutes')
  )
  insert into public.notification_outbox
    (channel, event, idempotency_key, title, body, ping_user_id, player_id,
     alarm_step, anchor_at, expires_at)
  select r.channel,
         'shield_alert',
         'shield_alert:' || r.player_id || ':' || r.step || ':'
           || extract(epoch from r.shield_end_at)::bigint,
         internal.shield_alert_title(r.name, r.step),
         internal.shield_alert_body(r.name, r.step, r.shield_end_at, r.seen_at,
                                    r.map_server, r.x, r.y),
         r.discord_id,
         r.player_id,
         r.step::text,
         r.shield_end_at,
         -- "Ends in 10 minutes" is noise once it has ended.
         case when r.step = 0 then r.fire_at + interval '15 minutes'
              else least(r.fire_at + interval '15 minutes', r.shield_end_at) end
    from routed r
   where r.channel is not null
     and r.discord_id is not null
  on conflict (idempotency_key) do nothing;

  get diagnostics v_written = row_count;
  return v_written;
end;
$$;

comment on function internal.detect_shield_alerts() is
  'Queues the shield alerts that came due in the last 15 minutes (0367): one per '
  'character per step per shield end, the latest due step only, routed by the roster.';

-- ------------------------------------------------------- the member's side

-- Each character of this account: its setting (or the defaults, off), the base
-- as last seen, and what would stop an alert, so the page can say which.
create function public.my_shield_alerts()
returns table (
  player_id uuid, game_uid bigint, name text, enabled boolean, steps int[],
  shield_end_at timestamptz, seen_at timestamptz, alliance_code text,
  channel_ready boolean, discord_linked boolean,
  last_queued_at timestamptz, last_delivered_at timestamptz, last_error text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.player_id,
         p.game_uid,
         p.current_name,
         coalesce(s.enabled, false),
         -- The table's default, for a character not set up yet.
         coalesce(s.steps, '{60,10}'::int[]),
         w.shield_end_at,
         w.captured_at,
         al.current_code,
         ro.alliance_id is not null
           and internal.alert_channel('shield_alert', ro.alliance_id) is not null,
         internal.discord_user_id(auth.uid()) is not null,
         o.created_at,
         o.delivered_at,
         o.last_error
    from public.user_players up
    join public.players p on p.player_id = up.player_id
    left join public.shield_alerts s
      on s.player_id = up.player_id and s.user_id = up.user_id
    left join lateral (
      select x.shield_end_at, x.captured_at
        from public.world_city_snapshots x
       where x.game_uid = p.game_uid
       order by x.captured_at desc
       limit 1
    ) w on true
    left join lateral (select internal.shield_alert_alliance(p.player_id) as alliance_id) ro on true
    left join public.alliances al on al.alliance_id = ro.alliance_id
    left join lateral (
      select n.created_at, n.delivered_at, n.last_error
        from public.notification_outbox n
       where n.player_id = p.player_id and n.event = 'shield_alert'
       order by n.created_at desc
       limit 1
    ) o on true
   where up.user_id = auth.uid()
   order by p.current_name, p.player_id;
$$;

comment on function public.my_shield_alerts() is
  'The caller''s characters with their shield alert setting, the base as last seen, '
  'and whether an alert could go out: on a roster of ours, a channel, a Discord id (0367).';

-- Turn one of your own characters' alerts on or off, and pick the steps. A null
-- p_steps keeps what was there (or the default).
create function public.set_shield_alert(p_player_id uuid, p_enabled boolean, p_steps int[] default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_steps int[];
begin
  if v_uid is null then
    raise exception 'sign in first' using errcode = '42501';
  end if;
  if not exists (select 1 from public.user_players up
                  where up.player_id = p_player_id and up.user_id = v_uid) then
    raise exception 'that character is not linked to your account' using errcode = '42501';
  end if;

  if p_steps is not null then
    v_steps := array(select distinct x from unnest(p_steps) as x
                      where x is not null order by x desc);
    if cardinality(v_steps) = 0 then
      raise exception 'pick at least one time' using errcode = '22023';
    end if;
    if cardinality(v_steps) > 4 or exists (select 1 from unnest(v_steps) as x
                                            where x < 0 or x > 1440) then
      raise exception 'up to four times, each 0 to 1440 minutes before the end'
        using errcode = '22023';
    end if;
  end if;

  insert into public.shield_alerts (player_id, user_id, enabled, steps)
  values (p_player_id, v_uid, coalesce(p_enabled, false), coalesce(v_steps, '{60,10}'::int[]))
  on conflict (player_id) do update
    set user_id = excluded.user_id,
        enabled = excluded.enabled,
        steps = coalesce(v_steps, public.shield_alerts.steps)
    where public.shield_alerts.player_id = p_player_id;
end;
$$;

comment on function public.set_shield_alert(uuid, boolean, int[]) is
  'Turns the caller''s own character''s shield alert on or off and sets its steps (0367).';

-- Mention me now, in the channel a real alert would use: the first time a
-- member can see the whole path work. Once per ten minutes per account; the
-- answer says what stopped it otherwise. Returns rather than raises, so the
-- page can say why without a stack of errors.
create function public.send_shield_alert_test(p_player_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_discord text;
  v_alliance uuid;
  v_channel text;
  v_written int;
begin
  if v_uid is null or not exists (select 1 from public.user_players up
                                   where up.player_id = p_player_id and up.user_id = v_uid) then
    return 'not_yours';
  end if;
  v_discord := internal.discord_user_id(v_uid);
  if v_discord is null then
    return 'no_discord';
  end if;
  v_alliance := internal.shield_alert_alliance(p_player_id);
  if v_alliance is null then
    return 'not_on_roster';
  end if;
  v_channel := internal.alert_channel('shield_alert', v_alliance);
  if v_channel is null then
    return 'no_channel';
  end if;

  insert into public.notification_outbox
    (channel, event, idempotency_key, title, body, ping_user_id, player_id,
     alarm_step, expires_at)
  select v_channel,
         'shield_alert',
         'shield_alert_test:' || v_uid || ':' || floor(extract(epoch from now()) / 600)::bigint,
         internal.shield_alert_title(p.current_name, null),
         internal.shield_alert_body(p.current_name, null,
                                    case when w.shield_end_at > now() then w.shield_end_at end,
                                    w.captured_at, w.map_server, w.x, w.y),
         v_discord,
         p.player_id,
         'test',
         now() + interval '15 minutes'
    from public.players p
    left join lateral (
      select x.shield_end_at, x.captured_at, x.x, x.y,
             coalesce(x.map_server_id, x.server_id) as map_server
        from public.world_city_snapshots x
       where x.game_uid = p.game_uid
       order by x.captured_at desc
       limit 1
    ) w on true
   where p.player_id = p_player_id
  on conflict (idempotency_key) do nothing;

  get diagnostics v_written = row_count;
  return case when v_written = 0 then 'too_soon' else 'queued' end;
end;
$$;

comment on function public.send_shield_alert_test(uuid) is
  'Queues a test mention for the caller''s character (0367): queued, too_soon, '
  'not_yours, no_discord, not_on_roster or no_channel.';

-- ------------------------------------------------------------------ grants

revoke execute on function internal.discord_user_id(uuid) from public, anon, authenticated;
revoke execute on function internal.shield_alert_alliance(uuid) from public, anon, authenticated;
revoke execute on function internal.shield_alert_name(text) from public, anon, authenticated;
revoke execute on function internal.shield_alert_title(text, int) from public, anon, authenticated;
revoke execute on function internal.shield_alert_body(text, int, timestamptz, timestamptz, int, int, int)
  from public, anon, authenticated;
revoke execute on function internal.detect_shield_alerts() from public, anon, authenticated;

revoke all on function public.my_shield_alerts() from public, anon, authenticated;
revoke all on function public.set_shield_alert(uuid, boolean, int[]) from public, anon, authenticated;
revoke all on function public.send_shield_alert_test(uuid) from public, anon, authenticated;
grant execute on function public.my_shield_alerts() to authenticated, service_role;
grant execute on function public.set_shield_alert(uuid, boolean, int[]) to authenticated, service_role;
grant execute on function public.send_shield_alert_test(uuid) to authenticated, service_role;

-- ------------------------------------------------------------------- clock
-- The same minute tick as 0131, one detector longer, delivery still last so a
-- row queued this tick leaves this tick.
select cron.unschedule('alerts-detect');

select cron.schedule(
  'alerts-detect',
  '* * * * *',
  $$ select internal.detect_sync_stalled(),
            internal.detect_player_claims(),
            internal.detect_new_signups(),
            internal.detect_schedule_reminders(),
            internal.detect_shield_alerts(),
            internal.deliver_owned_alerts(); $$);
