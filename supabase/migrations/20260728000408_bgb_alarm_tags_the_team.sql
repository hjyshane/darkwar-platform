-- 0408: bgb_alarm_tags_the_team - a Black Gold team battle's last alarms
-- mention the members picked for that team.
--
-- WHY. Owner, 2026-12-21: "tag the selected members when the BGB battle alarm
-- goes to Discord". A team battle (board game_black_gold, entries keyed
-- black_gold:<slot>:<day> by 0344) pinged a role or @everyone at most, so the
-- 20 starters and their substitutes read the same message as the 60 members
-- who were not playing. The owner's answers, same day:
--
--   * WHO: the team's starters AND substitutes (state 1 and 2 of the signup
--     reading, 0178). Substitutes enter after the start, so they must be there.
--   * WHEN: only the alarms in the last hour - a start step of 60 minutes or
--     fewer (the default 1 h and 5 min). The 12 h alarm, one-off sends and the
--     moved notice ping as before and mention nobody by name.
--   * NOT ON DISCORD: a picked member whose account has no Discord identity
--     cannot be mentioned; their game name is listed under the alarm instead,
--     so an officer can chase them by hand.
--   * A SWITCH: schedule_categories.ping_roster, on by default, set on the
--     board in the Alarms tab. An entry whose own ping is 'none' (0380) still
--     pings nobody, its team included.
--
-- WHICH TEAM LIST. The rules already stated twice are reused, not restated:
--   * ours (0332): a reading on the alliance's server is the alliance's when
--     more than half of the players it names are on the alliance's newest
--     roster batch - another own alliance on the server reads its own list;
--   * this battle's (0181): taken at or before the battle starts and no more
--     than 7 days before it. The event is fortnightly, so an older reading is
--     the previous event's list. With no such reading nobody is mentioned and
--     the alarm goes out as it did before 0408.
-- The newest such reading wins: officers edit the list up to the start.
--
-- WHOM A MEMBER IS ON DISCORD. user_players (one account per player, 0193),
-- then internal.discord_user_id (0367), the one place that decides it: only an
-- identity Discord's OAuth proved, so nobody can make the bot mention someone
-- else.
--
-- THE PAYLOAD. notification_outbox.ping_user_ids carries the list. Discord
-- notifies a user only when content carries <@id> AND allowed_mentions.users
-- names them, so alert_payload grows the list in both. The mentions go on a
-- line of their own AFTER the existing content, so every row without a list
-- is posted byte for byte as before. At most 60 are mentioned: content is
-- capped at 2,000 characters and a mention is up to 23; anyone past 60 is
-- named under the alarm instead of being dropped in silence.
--
-- Changed, each copied whole from its latest body: alert_payload and
-- next_alerts (0380), detect_schedule_reminders (0380). The view
-- schedule_reminders_due is NOT changed: the detector reads the entry's key
-- and the board's switch itself, so nothing the tab reads moves.
--
-- No policy or grant changes: ping_roster sits on schedule_categories, whose
-- RLS (0124 + 0194) lets managers write and members read; the outbox column
-- is written only by the definer detector.

-- ------------------------------------------------------------------ columns

alter table public.schedule_categories
  add column ping_roster boolean not null default true;

comment on column public.schedule_categories.ping_roster is
  'Alarms in the last hour (start steps of 60 minutes or fewer) of a Black Gold team '
  'battle on this board mention the team''s starters and substitutes from the signup '
  'reading (0408). Only entries keyed black_gold:<team>:… have a team; others ignore it.';

alter table public.notification_outbox
  add column ping_user_ids text[] not null default '{}',
  add constraint notification_outbox_ping_user_ids check (
    cardinality(ping_user_ids) <= 60
    and array_position(ping_user_ids, null) is null
    and array_to_string(ping_user_ids, ',') ~ '^([0-9]{17,20}(,[0-9]{17,20})*)?$');

comment on column public.notification_outbox.ping_user_ids is
  'Discord users this message mentions besides ping_user_id: a Black Gold team''s '
  'picked members (0408). At most 60, each a user ID.';

-- ------------------------------------------------------------ the team list

-- Whom a Black Gold team battle of this alliance mentions, and whom it can
-- only name. Ordered starters first, then by power, as the signup screen is.
create function internal.bgb_battle_roster(p_alliance uuid, p_team int, p_starts_at timestamptz)
returns table (discord_ids text[], unlinked text[], overflow text[])
language sql
stable
security definer
set search_path = ''
as $$
  with srv as (
    select al.server_id from public.alliances al where al.alliance_id = p_alliance
  ),
  roster as (
    select m.player_id
      from public.alliance_member_snapshots m
     where m.alliance_id = p_alliance
       and m.captured_at = (select max(n.captured_at)
                              from public.alliance_member_snapshots n
                             where n.alliance_id = p_alliance)
       and m.player_id is not null
  ),
  reading as (
    select s.captured_at
      from public.black_money_signup_snapshots s
     where s.server_id = (select server_id from srv)
       and s.captured_at <= p_starts_at
       and s.captured_at > p_starts_at - interval '7 days'
       and s.player_id is not null
     group by s.captured_at
    having count(*) filter (where s.player_id in (select player_id from roster)) * 2 > count(*)
     order by s.captured_at desc
     limit 1
  ),
  picked as (
    select s.name,
           internal.discord_user_id(up.user_id) as discord_id,
           row_number() over (order by s.state, s.power desc nulls last, s.name) as n
      from public.black_money_signup_snapshots s
      left join public.user_players up on up.player_id = s.player_id
     where s.server_id = (select server_id from srv)
       and s.captured_at = (select captured_at from reading)
       and s.team_index = p_team
       and s.state in (1, 2)
       and s.player_id is not null
  ),
  -- Two characters of one account on one team are one mention.
  linked as (
    select discord_id, min(n) as n
      from picked
     where discord_id is not null
     group by discord_id
  ),
  ranked as (
    select discord_id, n, row_number() over (order by n) as k from linked
  )
  select
    coalesce((select array_agg(discord_id order by n) from ranked where k <= 60), '{}'),
    coalesce((select array_agg(name order by n) from picked where discord_id is null), '{}'),
    coalesce((select array_agg(p.name order by p.n)
                from picked p
                join ranked r on r.discord_id = p.discord_id and r.k > 60), '{}')
$$;

revoke execute on function internal.bgb_battle_roster(uuid, int, timestamptz)
  from public, anon, authenticated;

comment on function internal.bgb_battle_roster(uuid, int, timestamptz) is
  'A Black Gold team''s starters and substitutes for a battle starting at p_starts_at '
  '(0408): the newest reading that is the alliance''s (0332''s majority rule) taken in '
  'the 7 days up to the start (0181''s bound). discord_ids are the ones with a Discord '
  'identity (at most 60), unlinked the game names of those without, overflow the names '
  'past 60. All empty when no such reading exists.';

-- ------------------------------------------------------------- the payload

create function internal.alert_payload(
  p_title text, p_body text, p_ping_role_id text, p_ping_user_id text,
  p_ping_everyone boolean, p_ping_user_ids text[])
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case
    when p_ping_role_id is null and p_ping_user_id is null
         and not coalesce(p_ping_everyone, false)
         and coalesce(cardinality(p_ping_user_ids), 0) = 0 then
      jsonb_build_object(
        'embeds', jsonb_build_array(
          jsonb_build_object('title', p_title, 'description', p_body)),
        'allowed_mentions', jsonb_build_object('parse', jsonb_build_array()))
    else
      jsonb_build_object(
        'content', left(concat_ws(E'\n',
                                  nullif(concat_ws(' ',
                                    case when coalesce(p_ping_everyone, false) then '@everyone' end,
                                    '<@&' || p_ping_role_id || '>',
                                    '<@' || p_ping_user_id || '>', p_title), ''),
                                  (select string_agg('<@' || u || '>', ' ' order by o)
                                     from unnest(p_ping_user_ids) with ordinality as x(u, o))),
                        2000),
        'embeds', jsonb_build_array(
          jsonb_build_object('title', p_title, 'description', p_body)),
        'allowed_mentions', jsonb_build_object(
            'parse', case when coalesce(p_ping_everyone, false)
                          then jsonb_build_array('everyone')
                          else jsonb_build_array() end)
          || case when p_ping_role_id is null then '{}'::jsonb
                  else jsonb_build_object('roles', jsonb_build_array(p_ping_role_id)) end
          || case when p_ping_user_id is null and coalesce(cardinality(p_ping_user_ids), 0) = 0
                  then '{}'::jsonb
                  else jsonb_build_object('users', (
                    select jsonb_agg(u order by o)
                      from (select u, min(o) as o
                              from unnest(array_prepend(p_ping_user_id, coalesce(p_ping_user_ids, '{}')))
                                   with ordinality as x(u, o)
                             where u is not null
                             group by u) d)) end)
  end
$$;

comment on function internal.alert_payload(text, text, text, text, boolean, text[]) is
  'The JSON posted to a Discord webhook (0408). content carries the mentions - '
  '@everyone, the role, the user, then the title, and on a line of its own any further '
  'users - and allowed_mentions opens exactly those, by ID. Nothing typed in a title or '
  'message can notify anybody else.';

revoke execute on function internal.alert_payload(text, text, text, text, boolean, text[])
  from public, anon, authenticated;

-- 0380's five-argument form, kept as the six with no further users, so its
-- callers and tests do not move.
create or replace function internal.alert_payload(
  p_title text, p_body text, p_ping_role_id text, p_ping_user_id text, p_ping_everyone boolean)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select internal.alert_payload(p_title, p_body, p_ping_role_id, p_ping_user_id,
                                p_ping_everyone, '{}'::text[])
$$;

-- 0380's selection with the further users passed through.
create or replace function internal.next_alerts(p_limit int)
returns table (notification_id bigint, url text, payload jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  select o.notification_id,
         ch.webhook_url,
         internal.alert_payload(o.title, o.body, o.ping_role_id, o.ping_user_id,
                                o.ping_everyone, o.ping_user_ids)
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

-- ------------------------------------------------------------ the detector

-- 0380's body. A Black Gold team battle's step in the last hour carries the
-- team's mentions, and the names it cannot mention go under the time line,
-- which alarm_description never cuts.
create or replace function internal.detect_schedule_reminders()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_written int := 0;
begin
  insert into public.notification_outbox
    (channel, event, idempotency_key, title, body, ping_role_id, ping_everyone, ping_user_ids,
     expires_at, schedule_event_id, alarm_step, anchor_at)
  select
    rt.channel,
    'schedule_reminder',
    'alarm:' || d.schedule_event_id || ':' || d.anchor || ':'
      || coalesce(d.minutes_before::text, extract(epoch from d.send_at)::bigint::text)
      || ':' || extract(epoch from d.anchor_at)::bigint,
    left(d.title, 256),
    internal.alarm_description(
      internal.alarm_render(coalesce(d.alarm_message, d.message_template), d.starts_at, d.ends_at),
      internal.alarm_line(d.kind, d.anchor, d.minutes_before, d.send_at, d.starts_at, d.ends_at)
        || coalesce(E'\nNo Discord linked: ' || array_to_string(nullif(tm.unlinked, '{}'), ', '), '')
        || coalesce(E'\nAlso on the team: ' || array_to_string(nullif(tm.overflow, '{}'), ', '), '')),
    d.ping_role_id,
    coalesce(d.ping_everyone, false),
    coalesce(tm.discord_ids, '{}'),
    d.fire_at + interval '15 minutes',
    d.schedule_event_id,
    st.step,
    d.anchor_at
  from public.schedule_reminders_due d
  cross join lateral (
    select internal.alarm_route(d.alliance_id, d.channel) as channel
  ) rt
  cross join lateral (
    select case when d.send_at is not null
                then 'once:' || extract(epoch from d.send_at)::bigint
                else d.anchor || ':' || d.minutes_before end as step
  ) st
  -- The team, only for a Black Gold battle's start step in the last hour, on
  -- a board that has it switched on, for an entry not told to ping nobody.
  left join lateral (
    select r.discord_ids, r.unlinked, r.overflow
      from public.schedule_events e
      join public.schedule_categories c
        on c.category = e.category
       and c.alliance_id is not distinct from e.alliance_id
      cross join lateral (
        select (regexp_match(e.source_key, '^black_gold:([12]):'))[1]::int as team
      ) t
      cross join lateral internal.bgb_battle_roster(e.alliance_id, t.team, e.starts_at) r
     where e.schedule_event_id = d.schedule_event_id
       and t.team is not null
       and c.ping_roster
       and e.ping is distinct from 'none'
       and d.send_at is null
       and d.anchor = 'start'
       and d.minutes_before between 0 and 60
  ) tm on true
  where d.enabled
    and not d.hidden
    and d.anchor_at is not null
    and d.fire_at <= now()
    and d.fire_at > now() - interval '15 minutes'
    and rt.channel is not null
    -- Sent already for (nearly) this time: a move under 2 minutes is jitter.
    -- A one-off is sent once, full stop: its fire_at is send_at, which does
    -- not move with the entry, so after a move it would still be in the grace.
    and not exists (
      select 1 from public.notification_outbox o
       where o.schedule_event_id = d.schedule_event_id
         and o.alarm_step = st.step
         and (st.step like 'once:%'
              or (o.anchor_at > d.anchor_at - interval '2 minutes'
                  and o.anchor_at < d.anchor_at + interval '2 minutes')))
  on conflict (idempotency_key) do nothing;

  get diagnostics v_written = row_count;
  return v_written;
end;
$$;
