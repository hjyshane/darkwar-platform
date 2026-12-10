-- 0379: alarms_ping_everyone - an alarm can ping @everyone, and an entry can
-- choose its own ping.
--
-- WHY. Owner, 2026-12-10: "let an alarm carry an @everyone tag or a role tag".
-- Until now a board could ping one role (0322's ping_role_id) and nothing
-- else, and every entry on the board pinged that role. A Server Clash typed in
-- by hand that the whole alliance must see had no way to say so, and the spec
-- (2026-11-14 §4) had deliberately shut @everyone out: allowed_mentions named
-- only the board's role, so "@everyone" typed in a message notifies nobody.
-- That safety stays. @everyone is now a SETTING an officer picks, never text:
--
--   * A BOARD can ping @everyone (ping_everyone), with or without its role.
--   * An ENTRY can override its board (schedule_events.ping): null follows the
--     board, 'none' pings nobody, 'everyone' pings @everyone, a role ID pings
--     that role. The board stays the default, so nothing already filed changes.
--   * The OUTBOX remembers whether a row pings @everyone, and the payload puts
--     "@everyone" in content with allowed_mentions.parse = ['everyone'] for
--     that row alone. Every other row is posted exactly as before.
--
-- Changed, each copied whole from its latest body with the ping resolved:
-- schedule_reminders_due (0323), detect_schedule_reminders (0323),
-- announce_alarm_move (0327), alert_payload + next_alerts (0367).
--
-- ALSO: putting a deleted game board's entries back on it. Owner, same day:
-- the Black Gold alarm was deleted by mistake. Deleting a board clears its
-- entries' category (0203: on delete set null) and nothing sets it back —
-- the pick trigger (0344) re-creates the board on its next reading but only
-- moves the entries' times. public.reattach_alarm_entries puts the game's
-- entries back WITHOUT the step seeding an `update of category` fires (0322):
-- an entry keeps the steps it already has (codex review on #737 — re-seeding
-- would add a restored board's default 12 h / 1 h / 5 min to every entry).
--
-- NOT done: @here, and more than one role per alarm. Nothing else reads the
-- new columns. Existing RLS (0124 + 0194) covers them: managers write, members
-- read; no policy changes.

-- ------------------------------------------------------------------ columns

alter table public.schedule_categories
  add column ping_everyone boolean not null default false;

comment on column public.schedule_categories.ping_everyone is
  'Every alarm from this board pings @everyone (0379), as well as ping_role_id '
  'when that is set. An entry''s own ping (schedule_events.ping) overrides both.';

alter table public.schedule_events
  add column ping text,
  add constraint schedule_events_ping
    check (ping is null or ping in ('none', 'everyone') or ping ~ '^[0-9]{17,20}$');

comment on column public.schedule_events.ping is
  'Whom this entry''s alarms ping (0379). Null: its board''s ping_role_id and '
  'ping_everyone. ''none'': nobody. ''everyone'': @everyone. Digits: that role ID.';

alter table public.notification_outbox
  add column ping_everyone boolean not null default false;

comment on column public.notification_outbox.ping_everyone is
  'The message mentions @everyone and allowed_mentions lets it notify (0379).';

-- ---------------------------------------------------------------- the view

-- 0323's body. ping_role_id is now the RESOLVED role (the entry's choice, else
-- the board's), and ping_everyone is added at the end. Inline rather than a
-- helper: the view is security_invoker and members cannot call internal.*.
create or replace view public.schedule_reminders_due
with (security_invoker = true) as
select
  r.reminder_id,
  r.schedule_event_id,
  r.anchor,
  r.minutes_before,
  r.send_at,
  r.enabled,
  e.title,
  e.alarm_message,
  e.starts_at,
  e.ends_at,
  case r.anchor when 'start' then e.starts_at else e.ends_at end as anchor_at,
  coalesce(r.send_at,
           case r.anchor when 'start' then e.starts_at else e.ends_at end
             - make_interval(mins => r.minutes_before)) as fire_at,
  e.category,
  c.label as category_label,
  c.channel,
  c.kind,
  c.message_template,
  case
    when e.ping is null then c.ping_role_id
    when e.ping ~ '^[0-9]+$' then e.ping
  end as ping_role_id,
  e.alliance_id,
  e.hidden,
  case
    when e.ping is null then coalesce(c.ping_everyone, false)
    else e.ping = 'everyone'
  end as ping_everyone
from public.schedule_reminders r
join public.schedule_events e using (schedule_event_id)
left join public.schedule_categories c
  on c.category = e.category
 and c.alliance_id is not distinct from e.alliance_id;

comment on view public.schedule_reminders_due is
  'Every reminder with the time it is anchored to (anchor_at: the entry''s '
  'start or end), the moment it should be said (fire_at), its board''s channel '
  'and alarm settings, and whom it pings (the entry''s ping, else the board''s; '
  '0379). Does NOT decide which are due. security_invoker because the tables '
  'under it carry real RLS policies (0124).';

-- ------------------------------------------------------------ the detector

-- 0323's body, with ping_everyone carried to the outbox.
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
    (channel, event, idempotency_key, title, body, ping_role_id, ping_everyone, expires_at,
     schedule_event_id, alarm_step, anchor_at)
  select
    rt.channel,
    'schedule_reminder',
    'alarm:' || d.schedule_event_id || ':' || d.anchor || ':'
      || coalesce(d.minutes_before::text, extract(epoch from d.send_at)::bigint::text)
      || ':' || extract(epoch from d.anchor_at)::bigint,
    left(d.title, 256),
    internal.alarm_description(
      internal.alarm_render(coalesce(d.alarm_message, d.message_template), d.starts_at, d.ends_at),
      internal.alarm_line(d.kind, d.anchor, d.minutes_before, d.send_at, d.starts_at, d.ends_at)),
    d.ping_role_id,
    coalesce(d.ping_everyone, false),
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

-- ---------------------------------------------------------- the moved notice

-- 0327's body. The notice pings whom the entry's alarms ping (0379), not the
-- board's role alone.
create or replace function internal.announce_alarm_move()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cat public.schedule_categories%rowtype;
  v_window boolean;
  v_channel text;
  v_s bigint;
  v_e bigint;
begin
  begin
    if new.hidden then
      return null;
    end if;

    select * into v_cat
      from public.schedule_categories c
     where c.category = new.category
       and c.alliance_id is not distinct from new.alliance_id;
    -- No board reads as a point. Not `v_cat.kind = 'window'` bare: null there
    -- would make the test below null, and a null IF falls through to the send.
    v_window := coalesce(v_cat.kind = 'window', false);

    -- Under 2 minutes is calendar jitter. The close counts only on a window.
    if not (abs(extract(epoch from new.starts_at - old.starts_at)) >= 120
            or (v_window
                and new.ends_at is distinct from old.ends_at
                and (new.ends_at is null or old.ends_at is null
                     or abs(extract(epoch from new.ends_at - old.ends_at)) >= 120))) then
      return null;
    end if;

    if not exists (
      select 1 from public.notification_outbox o
       where o.schedule_event_id = new.schedule_event_id
         and o.alarm_step is not null
         and o.delivered_at is not null) then
      return null;
    end if;

    v_channel := internal.alarm_route(new.alliance_id, v_cat.channel);
    if v_channel is null then
      return null;
    end if;

    v_s := extract(epoch from new.starts_at)::bigint;
    v_e := extract(epoch from new.ends_at)::bigint;

    insert into public.notification_outbox
      (channel, event, idempotency_key, title, body, ping_role_id, ping_everyone, expires_at,
       schedule_event_id)
    values (
      v_channel,
      'schedule_reminder',
      'alarm-moved:' || new.schedule_event_id || ':' || v_s || ':' || coalesce(v_e::text, 'none'),
      left(new.title, 256),
      '**' || new.title || ' moved** — now <t:' || v_s || ':F>'
        || case when v_window and v_e is not null
                then ' to <t:' || v_e || ':F>'
                else ' (<t:' || v_s || ':R>)' end,
      case
        when new.ping is null then v_cat.ping_role_id
        when new.ping ~ '^[0-9]+$' then new.ping
      end,
      case
        when new.ping is null then coalesce(v_cat.ping_everyone, false)
        else new.ping = 'everyone'
      end,
      now() + interval '15 minutes',
      new.schedule_event_id)
    on conflict (idempotency_key) do nothing;
  exception when others then
    raise warning 'announce_alarm_move failed for %: %', new.schedule_event_id, sqlerrm;
  end;
  return null;
end;
$$;

-- ------------------------------------------------------------- the payload

create function internal.alert_payload(
  p_title text, p_body text, p_ping_role_id text, p_ping_user_id text, p_ping_everyone boolean)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case
    when p_ping_role_id is null and p_ping_user_id is null
         and not coalesce(p_ping_everyone, false) then
      jsonb_build_object(
        'embeds', jsonb_build_array(
          jsonb_build_object('title', p_title, 'description', p_body)),
        'allowed_mentions', jsonb_build_object('parse', jsonb_build_array()))
    else
      jsonb_build_object(
        'content', left(concat_ws(' ',
                                  case when coalesce(p_ping_everyone, false) then '@everyone' end,
                                  '<@&' || p_ping_role_id || '>',
                                  '<@' || p_ping_user_id || '>', p_title), 2000),
        'embeds', jsonb_build_array(
          jsonb_build_object('title', p_title, 'description', p_body)),
        'allowed_mentions', jsonb_build_object(
            'parse', case when coalesce(p_ping_everyone, false)
                          then jsonb_build_array('everyone')
                          else jsonb_build_array() end)
          || case when p_ping_role_id is null then '{}'::jsonb
                  else jsonb_build_object('roles', jsonb_build_array(p_ping_role_id)) end
          || case when p_ping_user_id is null then '{}'::jsonb
                  else jsonb_build_object('users', jsonb_build_array(p_ping_user_id)) end)
  end
$$;

comment on function internal.alert_payload(text, text, text, text, boolean) is
  'The JSON posted to a Discord webhook (0379). content carries the mentions, and '
  'allowed_mentions opens exactly those: @everyone only when the row says so, the '
  'role and the user only by ID. Nothing typed in a title or message can notify '
  'anybody else.';

revoke execute on function internal.alert_payload(text, text, text, text, boolean)
  from public, anon, authenticated;

-- 0367's four-argument form, kept as the five with no @everyone.
create or replace function internal.alert_payload(
  p_title text, p_body text, p_ping_role_id text, p_ping_user_id text)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select internal.alert_payload(p_title, p_body, p_ping_role_id, p_ping_user_id, false)
$$;

-- 0367's selection with @everyone passed through.
create or replace function internal.next_alerts(p_limit int)
returns table (notification_id bigint, url text, payload jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  select o.notification_id,
         ch.webhook_url,
         internal.alert_payload(o.title, o.body, o.ping_role_id, o.ping_user_id, o.ping_everyone)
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

-- ------------------------------------------- a game board's entries put back

-- 0322's trigger function, which now leaves an entry's steps alone while
-- reattach_alarm_entries runs. Every other insert or board change seeds as
-- before.
create or replace function internal.schedule_events_seed_alarm_steps()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and current_setting('dw.alarm_reattach', true) = 'on' then
    return new;
  end if;
  perform internal.seed_alarm_steps(new.schedule_event_id);
  return new;
exception when others then
  raise warning 'seed_alarm_steps: % (%)', sqlerrm, sqlstate;
  return new;
end;
$$;

-- SECURITY INVOKER: RLS decides, as for any write from the tab. An officer
-- reaches the alliance being viewed (0194); a member's update matches no row.
-- The game's own key says which entries are the board's: a calendar board's
-- are cal:<activity>:<stage>:… (0325), a pick board game_<event>'s are
-- <event>:… (0344). Only captured entries with no board are touched — never
-- a manual one, never one an officer filed elsewhere.
create function public.reattach_alarm_entries(p_category text)
returns int
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_cat record;
  v_prefix text;
  v_n int;
  v_total int := 0;
begin
  perform set_config('dw.alarm_reattach', 'on', true);
  for v_cat in
    select c.alliance_id, c.category, c.activity_id, c.activity_stage
      from public.schedule_categories c
     where c.category = p_category
  loop
    v_prefix := case
      when v_cat.activity_id is not null
        then 'cal:' || v_cat.activity_id || ':' || v_cat.activity_stage || ':'
      when v_cat.category like 'game\_%'
        then substr(v_cat.category, 6) || ':'
    end;
    continue when v_prefix is null;

    update public.schedule_events e
       set category = v_cat.category,
           updated_at = now()
     where e.category is null
       and e.source = 'captured'
       and e.alliance_id is not distinct from v_cat.alliance_id
       and left(e.source_key, length(v_prefix)) = v_prefix;
    get diagnostics v_n = row_count;
    v_total := v_total + v_n;
  end loop;
  perform set_config('dw.alarm_reattach', 'off', true);
  return v_total;
end;
$$;

comment on function public.reattach_alarm_entries(text) is
  'Puts the game''s entries for a game board that lost it (deleted, then '
  'restored or re-made by the next reading) back on it, keeping each entry''s '
  'steps (0379). Captured entries with no board only. Returns how many.';

revoke all on function public.reattach_alarm_entries(text) from public, anon;
grant execute on function public.reattach_alarm_entries(text) to authenticated;
