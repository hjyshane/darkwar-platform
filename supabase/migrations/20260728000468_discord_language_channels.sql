-- 0468: Discord messages in eight more languages - the copies
--
-- 0467 has the words; this sends them. The owner's decision (2026-12-31):
-- English posts exactly as before, and each other language has one channel per
-- alliance that every member alert also goes to.
--
--   * A trigger on the outbox adds one translated row per language channel of the
--     alliance that owns the message's channel. Both senders (dw-notify and this
--     database's cron) post it as they post any row, and each copy has its own
--     tries and its own line in the log.
--   * A copy mentions nobody, and leaves out player_id, schedule_event_id,
--     alarm_step and anchor_at: the detectors look those up to see what was
--     already said, and a copy is not another alert.
--   * Nothing here may lose the English row. A translation that fails posts the
--     English text; a copy that fails is a warning.
--   * With no language channel, nothing changes.
--
-- Not sent to language channels: officer alerts and the collector's and
-- database's own (internal.discord_language_events).

-- ----------------------------------------------------- one channel a language

-- alliance_id null is the primary (0199), which this index cannot tell from the
-- primary's own id; the trigger below takes one channel per language anyway.
create unique index notification_channels_language_key
  on public.notification_channels (alliance_id, language) nulls not distinct
  where language is not null;

-- Whether a message is routed to a channel name, switched on or not. Removing a
-- channel leaves its name in the routing (boards and posts drop it, 0124/0133),
-- so a language channel made under that name would be sent the English message
-- too, mentions and all.
create function internal.discord_routes_to(p_alliance uuid, p_channel text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from (select case
              when p_alliance is not distinct from public.primary_own_alliance()
                then (select s.value from public.app_settings s
                       where s.key = 'discord_notifications')
              else (select o.value from public.alliance_settings o
                     where o.alliance_id = p_alliance and o.key = 'discord_notifications')
            end as value) r
     cross join lateral jsonb_each(
       case when jsonb_typeof(r.value) = 'object' then r.value else '{}'::jsonb end) e
     where e.value ->> 'channel' = p_channel)
$$;

revoke execute on function internal.discord_routes_to(uuid, text) from public, anon, authenticated;

-- Held on the table, so a pasted webhook and one the bot made meet the same rule.
create function internal.language_channel_is_its_own()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if internal.discord_routes_to(
       coalesce(new.alliance_id, public.primary_own_alliance()), new.channel) then
    raise exception 'messages are still sent to a channel called %: give this one another name',
      new.channel using errcode = '22023';
  end if;
  return new;
end;
$$;

revoke execute on function internal.language_channel_is_its_own() from public, anon, authenticated;

create trigger language_channel_is_its_own
  before insert or update of language, channel on public.notification_channels
  for each row when (new.language is not null)
  execute function internal.language_channel_is_its_own();

-- 0199's view, plus the language, so a picker can leave these channels out and
-- an officer, who cannot read the table, sees which languages have one. Still
-- no URL.
create or replace view public.notification_channel_names
with (security_invoker = false) as
select
  channel,
  enabled,
  language
from public.notification_channels
where (
    public.has_permission('schedule.manage')
    or public.has_permission('announcement.write')
    or public.has_permission('guide.write')
    or public.current_app_role() = 'admin'
  )
  and coalesce(alliance_id, public.primary_own_alliance())
      is not distinct from public.active_alliance()
  or public.is_service_request();

grant select on public.notification_channel_names to authenticated;

-- ---------------------------------------------------------------- the copies

create function internal.copy_to_language_channels()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_alliance uuid;
  v_key text := new.idempotency_key;
  v_channel record;
  o public.notification_outbox;
begin
  select coalesce(c.alliance_id, public.primary_own_alliance()) into v_alliance
    from public.notification_channels c where c.channel = new.channel;
  if v_alliance is null then
    return null;
  end if;

  -- One post in several English channels is one key per channel (0133), and one
  -- copy per language.
  if new.event in ('notices', 'guides', 'treasure_spots')
     and right(v_key, length(new.channel) + 1) = ':' || new.channel then
    v_key := left(v_key, length(v_key) - length(new.channel) - 1);
  end if;

  for v_channel in
    select distinct on (c.language) c.language, c.channel
      from public.notification_channels c
     where c.language is not null
       and c.enabled
       and coalesce(c.alliance_id, public.primary_own_alliance()) = v_alliance
     order by c.language, c.channel
  loop
    begin
      begin
        o := internal.discord_translate(new, v_channel.language);
      exception when others then
        raise warning 'copy_to_language_channels: % stays English in %: %',
          new.idempotency_key, v_channel.language, sqlerrm;
        o := new;
      end;
      insert into public.notification_outbox
        (channel, event, language, idempotency_key, title, body, vars, image_url,
         expires_at, created_at)
      values (v_channel.channel, new.event, v_channel.language,
              'lang:' || v_channel.language || ':' || v_alliance || ':' || v_key,
              o.title, o.body, o.vars, new.image_url, new.expires_at, new.created_at)
      on conflict (idempotency_key) do nothing;
    exception when others then
      raise warning 'copy_to_language_channels: no % copy of %: %',
        v_channel.language, new.idempotency_key, sqlerrm;
    end;
  end loop;
  return null;
exception when others then
  raise warning 'copy_to_language_channels: %: %', new.idempotency_key, sqlerrm;
  return null;
end;
$$;

revoke execute on function internal.copy_to_language_channels() from public, anon, authenticated;

create trigger copy_to_language_channels
  after insert on public.notification_outbox
  for each row
  -- alarm_step 'test': a member's own shield test (0367) is for that member.
  when (new.language is null and new.alarm_step is distinct from 'test'
        and new.event in ('rank_period', 'departures', 'treasure_spots', 'member_attacked',
                          'shield_alert', 'gift_key_expired', 'schedule_reminder',
                          'notices', 'guides'))
  execute function internal.copy_to_language_channels();

-- -------------------------------------------------------------- posting them

-- 0412's body; a copy mentions nobody.
create or replace function internal.discord_dress(
  o public.notification_outbox, s public.discord_message_settings, p_quiet boolean)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_vars jsonb := coalesce(o.vars, '{}'::jsonb)
                  || jsonb_build_object('title', o.title, 'body', o.body);
  v_title text := o.title;
  v_body text := o.body;
  v_everyone boolean := coalesce(o.ping_everyone, false) or coalesce(s.mention_everyone, false);
  v_roles text[];
  v_users jsonb;
  v_mentions text;
  v_embed jsonb;
  v_payload jsonb;
begin
  -- A copy for a language channel mentions nobody (0468): the English message
  -- does, and a member would be pinged once per language.
  if o.language is not null then
    o.ping_role_id := null;
    o.ping_user_id := null;
    o.ping_user_ids := '{}';
    s.mention_roles := null;
    s.mention_everyone := false;
    v_everyone := false;
  end if;

  -- A member's own test (send_shield_alert_test, 0367) says it is a test and
  -- mentions that member: the alliance's look, but not its wording or its
  -- role and @everyone mentions (0412).
  if o.alarm_step = 'test' then
    s.title_template := null;
    s.body_template := null;
    s.mention_roles := null;
    s.mention_everyone := false;
    -- Worked out in the declarations, from the settings as they came in.
    v_everyone := coalesce(o.ping_everyone, false);
  end if;

  if s.title_template is not null then
    v_title := internal.discord_fill(s.title_template, v_vars);
  end if;
  if s.body_template is not null then
    v_body := internal.discord_fill(s.body_template, v_vars);
  end if;
  -- Discord's caps, cut here only where the database posts the row itself.
  -- dw-notify posts everything else and cuts after it has stripped the
  -- board's colour markup and flattened its tables (finish_dressed_payload),
  -- with a "(truncated)" marker, as it did before 0410. Cutting the raw text
  -- here would spend the 4096 on markup that never reaches the channel and
  -- drop a guide's closing link (Codex on #791).
  if o.event = any (internal.database_owned_events()) then
    v_title := left(v_title, 256);
    v_body := left(v_body, 4096);
  end if;
  v_title := nullif(v_title, '');
  v_body := nullif(v_body, '');

  -- The board's role (an alarm) first, then the settings', each once.
  select coalesce(array_agg(d.r order by d.n), '{}') into v_roles
  from (select x.r, min(x.n) as n
          from unnest(array_prepend(o.ping_role_id, coalesce(s.mention_roles, '{}')))
               with ordinality as x(r, n)
         where x.r is not null
         group by x.r) d;

  select jsonb_agg(d.u order by d.n) into v_users
  from (select x.u, min(x.n) as n
          from unnest(array_prepend(o.ping_user_id, coalesce(o.ping_user_ids, '{}')))
               with ordinality as x(u, n)
         where x.u is not null
         group by x.u) d;

  v_embed := jsonb_build_object('title', v_title, 'description', v_body);
  if v_title is null then v_embed := v_embed - 'title'; end if;
  if v_body is null then v_embed := v_embed - 'description'; end if;
  if v_title is null and v_body is null then
    v_embed := jsonb_build_object('description', U&'\200B');
  end if;
  if s.color is not null then
    v_embed := v_embed || jsonb_build_object('color', s.color);
  end if;

  -- The mention line, in alert_payload's order: @everyone, roles, the one
  -- user, then (on the same line) the title, and further users on a line of
  -- their own.
  v_mentions := nullif(concat_ws(' ',
      case when v_everyone then '@everyone' end,
      (select string_agg('<@&' || r || '>', ' ' order by i)
         from unnest(v_roles) with ordinality as x(r, i)),
      '<@' || o.ping_user_id || '>'), '');

  if p_quiet then
    v_payload := jsonb_build_object(
      'content', left('**Test** — how this message will look'
                        || coalesce(' · would mention ' || nullif(concat_ws(' ', v_mentions,
                             (select string_agg('<@' || u || '>', ' ' order by i)
                                from unnest(o.ping_user_ids) with ordinality as x(u, i))), ''), ''),
                      2000),
      'embeds', jsonb_build_array(v_embed),
      'allowed_mentions', jsonb_build_object('parse', jsonb_build_array()));
  elsif v_mentions is null and coalesce(cardinality(o.ping_user_ids), 0) = 0 then
    v_payload := jsonb_build_object(
      'embeds', jsonb_build_array(v_embed),
      'allowed_mentions', jsonb_build_object('parse', jsonb_build_array()));
  else
    v_payload := jsonb_build_object(
      'content', left(concat_ws(E'\n',
                                nullif(concat_ws(' ', v_mentions, v_title), ''),
                                (select string_agg('<@' || u || '>', ' ' order by i)
                                   from unnest(o.ping_user_ids) with ordinality as x(u, i))),
                      2000),
      'embeds', jsonb_build_array(v_embed),
      'allowed_mentions', jsonb_build_object(
          'parse', case when v_everyone then jsonb_build_array('everyone')
                        else jsonb_build_array() end)
        || case when cardinality(v_roles) = 0 then '{}'::jsonb
                else jsonb_build_object('roles', to_jsonb(v_roles)) end
        || case when v_users is null then '{}'::jsonb
                else jsonb_build_object('users', v_users) end);
  end if;

  if s.username is not null then
    v_payload := v_payload || jsonb_build_object('username', s.username);
  end if;
  if s.avatar_url is not null then
    v_payload := v_payload || jsonb_build_object('avatar_url', s.avatar_url);
  end if;
  return v_payload;
end;
$$;

-- 0410's body; English first.
create or replace function internal.next_alerts(p_limit int)
returns table (notification_id bigint, url text, payload jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  select o.notification_id,
         ch.webhook_url,
         public.discord_payload(o)
  from public.notification_outbox o
  join public.notification_channels ch on ch.channel = o.channel and ch.enabled
  where o.delivered_at is null
    and o.transport_request_id is null
    and o.attempts < 5
    and o.expired_at is null
    and (o.expires_at is null or o.expires_at > now())
    and o.event = any (internal.database_owned_events())
  -- English first: with eight languages one alert is nine rows, and the next
  -- English alert must not wait behind copies (0468).
  order by (o.language is not null), o.created_at, o.notification_id
  limit p_limit
$$;

-- 0324's body; 40 rows a pass instead of 10, since one alert can be nine rows.
create or replace function internal.deliver_owned_alerts(p_limit int default 40)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row record;
  v_sent int := 0;
begin
  perform internal.expire_stale_alerts();

  for v_row in select * from internal.next_alerts(p_limit)
  loop
    begin
      update public.notification_outbox o
      set transport_request_id = (
            select net.http_post(
              url := v_row.url,
              body := v_row.payload,
              headers := '{"Content-Type": "application/json"}'::jsonb)),
          attempts = o.attempts + 1
      where o.notification_id = v_row.notification_id;

      v_sent := v_sent + 1;
    exception when others then
      update public.notification_outbox o
      set attempts = o.attempts + 1,
          last_error = 'not queued: ' || sqlerrm
      where o.notification_id = v_row.notification_id;

      raise warning 'deliver_owned_alerts: notification % not queued: % (%)',
        v_row.notification_id, sqlerrm, sqlstate;
    end;
  end loop;
  return v_sent;
end;
$$;

-- -------------------------------------------------------------- the calendar

-- 0408's body, plus vars.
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
     expires_at, schedule_event_id, alarm_step, anchor_at, vars)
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
    d.anchor_at,
    -- The parts of the text above, for a copy in another language (0468).
    jsonb_build_object(
      'line', internal.alarm_line_key(
                d.kind, d.anchor, d.minutes_before, d.send_at, d.starts_at, d.ends_at),
      'message', internal.alarm_render(
                   coalesce(d.alarm_message, d.message_template), d.starts_at, d.ends_at),
      'own', case when d.alarm_message is null then '' else 'yes' end,
      'at', internal.discord_time(d.starts_at, 'F'),
      'in', internal.discord_time(d.starts_at, 'R'),
      'end', internal.discord_time(d.ends_at, 'F'),
      'end_in', internal.discord_time(d.ends_at, 'R'),
      'unlinked', coalesce(array_to_string(tm.unlinked, ', '), ''),
      'also', coalesce(array_to_string(tm.overflow, ', '), ''))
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

-- 0380's body, plus vars.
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
       schedule_event_id, vars)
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
      new.schedule_event_id,
      -- The line's parts, for a copy in another language (0468).
      jsonb_build_object(
        'line', case when v_window and v_e is not null then 'alarm_moved_window'
                     else 'alarm_moved' end,
        'at', '<t:' || v_s || ':F>',
        'in', '<t:' || v_s || ':R>',
        'end', '<t:' || v_e || ':F>'))
    on conflict (idempotency_key) do nothing;
  exception when others then
    raise warning 'announce_alarm_move failed for %: %', new.schedule_event_id, sqlerrm;
  end;
  return null;
end;
$$;

-- ----------------------------------------------------------- the rank period

-- 0410's body, plus how many are ungraded.
create or replace function public.announce_rank_period(p_period_start timestamptz default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_channel text;
  v_period timestamptz;
  v_period_end timestamptz;
  v_version int;
  v_prior timestamptz;
  v_key text;
  v_suffix text;
  v_counts text;
  v_promoted text;
  v_demoted text;
  v_gainers text;
  v_ungraded text;
  v_body text;
  v_tiers text;
  v_changes text;
  v_moved int;
  v_blank int;
  v_alliance uuid := public.active_alliance();
begin
  -- Same gate as build_rank_period (0112). An announcement over the
  -- collector's name into the alliance channel is officer business.
  if public.current_app_role() not in ('officer', 'admin') then
    raise exception 'officers only' using errcode = '42501';
  end if;

  -- The alliance being viewed announces into ITS channel (0199).
  v_channel := internal.alert_channel('rank_period', v_alliance);
  if v_channel is null then
    return 'The rank period announcement is switched off, or has no channel. '
      || 'Turn it on under Notifications.';
  end if;

  -- Which period. Security definer, so the alliance filter is explicit here:
  -- no policy narrows what this function reads.
  --
  -- "Finished" is judged on each period's NEWEST version. 0316 keeps an older
  -- version's rows with the bounds they were built under, so one start can
  -- carry two ends: a fortnight later cut to a week, or a week later stretched
  -- to three. Any row's end would pick a period whose current answer is still
  -- running, or skip one whose current answer is done.
  if p_period_start is null then
    select n.period_start into v_period
    from (
      select distinct on (s.period_start)
        s.period_start,
        coalesce(s.period_end, s.period_start + interval '14 days') as period_end
      from public.rank_period_snapshots s
      where coalesce(s.alliance_id, public.primary_own_alliance()) is not distinct from v_alliance
      order by s.period_start, s.scoring_version desc, s.computed_at desc
    ) n
    where n.period_end <= now()
    order by n.period_start desc
    limit 1;
    if v_period is null then
      return 'No finished period to announce yet.';
    end if;
  else
    v_period := p_period_start;
  end if;

  -- Its newest version, and that version's own end — not the latest end of
  -- any version, for the reason above. Rows older than `period_end` (0316)
  -- are fortnights, as every other reader treats them.
  select max(s.scoring_version) into v_version
  from public.rank_period_snapshots s
  where s.period_start = v_period
    and coalesce(s.alliance_id, public.primary_own_alliance()) is not distinct from v_alliance;
  select max(coalesce(s.period_end, s.period_start + interval '14 days')) into v_period_end
  from public.rank_period_snapshots s
  where s.period_start = v_period
    and s.scoring_version = v_version
    and coalesce(s.alliance_id, public.primary_own_alliance()) is not distinct from v_alliance;
  if v_version is null then
    return 'Nothing has been worked out for the period starting '
      || to_char(v_period at time zone 'UTC', 'YYYY-MM-DD') || ' yet. Build it first.';
  end if;
  if v_period_end > now() then
    return 'The period starting ' || to_char(v_period at time zone 'UTC', 'YYYY-MM-DD')
      || ' is still running, so its ranks are partial. Announce it after it closes on '
      || to_char((v_period_end - interval '1 day') at time zone 'UTC', 'YYYY-MM-DD') || '.';
  end if;

  -- Once per period per scoring version, whichever path posts it (0409). The
  -- collector's automatic report (compose.py) has always keyed a period
  -- `rank_period:<day>:<version>`; this button keyed it `…:v<version>`, so
  -- each was blind to the other and one period could post twice. Both now
  -- write the collector's form, and this checks the old `v` form too, for
  -- periods announced by hand before 0409. A rebuild under the same version
  -- still does not re-announce; one under a NEW version is a different
  -- answer and may.
  --
  -- The primary keeps the key it always had; any other alliance's period is
  -- its own announcement.
  v_suffix := case when v_alliance is distinct from public.primary_own_alliance()
                   then ':' || v_alliance::text else '' end;
  v_key := 'rank_period:' || to_char(v_period at time zone 'UTC', 'YYYY-MM-DD')
    || ':' || v_version || v_suffix;
  if exists (
    select 1 from public.notification_outbox
    where idempotency_key in (
      v_key,
      'rank_period:' || to_char(v_period at time zone 'UTC', 'YYYY-MM-DD')
        || ':v' || v_version || v_suffix)
  ) then
    return 'Already sent for this period under scoring version ' || v_version
      || ', by the automatic report or by hand. A period posts once.';
  end if;

  -- The period to compare against: the newest earlier one built under the
  -- SAME version (0100). Null is a first period, not "nobody moved".
  select s.period_start into v_prior
  from public.rank_period_snapshots s
  where s.period_start < v_period
    and s.scoring_version = v_version
    and coalesce(s.alliance_id, public.primary_own_alliance()) is not distinct from v_alliance
  order by s.period_start desc
  limit 1;

  with cur as (
    select distinct on (s.player_id)
      s.player_id, s.name, s.tier, s.tier_reason, s.activity_score
    from public.rank_period_snapshots s
    where s.period_start = v_period
      and s.scoring_version = v_version
      and coalesce(s.alliance_id, public.primary_own_alliance()) is not distinct from v_alliance
    order by s.player_id, s.computed_at desc
  ),
  prev as (
    select distinct on (s.player_id)
      s.player_id, s.tier, s.activity_score
    from public.rank_period_snapshots s
    where s.period_start = v_prior
      and s.scoring_version = v_version
      and coalesce(s.alliance_id, public.primary_own_alliance()) is not distinct from v_alliance
    order by s.player_id, s.computed_at desc
  ),
  moved as (
    select
      c.player_id,
      c.name,
      c.tier,
      p.tier as was_tier,
      case
        when c.tier is null or p.tier is null then null
        else public.tier_rank(c.tier) - public.tier_rank(p.tier)
      end as tier_change,
      case
        when c.activity_score is null or p.activity_score is null then null
        else c.activity_score - p.activity_score
      end as score_change
    from cur c
    left join prev p using (player_id)
  )
  select
    (select string_agg(t.tier || ' ' || t.n, '  ·  ' order by t.tier desc)
       from (select tier, count(*) as n from cur where tier is not null group by tier) t),
    (select string_agg(coalesce(m.name, 'a member') || ' → ' || m.tier, ', ' order by m.name)
       from moved m where m.tier_change > 0),
    (select string_agg(coalesce(m.name, 'a member') || ' → ' || m.tier, ', ' order by m.name)
       from moved m where m.tier_change < 0),
    (select string_agg('· ' || coalesce(g.name, 'a member') || '  +' || round(g.score_change, 1),
                       chr(10) order by g.score_change desc)
       from (select m.name, m.score_change from moved m
              where m.score_change > 0
              order by m.score_change desc
              limit 3) g),
    -- The blanks are not failures and the screen already explains them; the
    -- announcement should not leave the alliance wondering why the numbers do
    -- not add up to the roster.
    (select string_agg(u.label || ' ' || u.n, ', ' order by u.label)
       from (select case
                      when tier_reason like 'measured but not ranked%' then 'officers'
                      when tier_reason like 'not measured%' then 'too new'
                      when tier_reason like 'nothing was captured%' then 'never seen'
                    end as label,
                    count(*) as n
               from cur where tier is null
              group by 1) u
      where u.label is not null),
    -- The placeholders' values, as the collector writes them
    -- (compose.rank_period_message): tiers low to high, two spaces apart;
    -- a change only where both periods graded the member.
    (select string_agg(t.tier || ' ' || t.n, '  ' order by t.tier collate "C")
       from (select tier, count(*) as n from cur where tier is not null group by tier) t),
    (select string_agg(x.line, chr(10) order by x.who collate "C", x.was_tier collate "C",
                                                x.tier collate "C")
       from (select '· ' || w.who || ': ' || w.was_tier || ' → ' || w.tier as line,
                    w.who, w.was_tier, w.tier
               from (select coalesce(m.name, left(m.player_id::text, 8)) as who,
                            m.was_tier, m.tier
                       from moved m
                      where m.was_tier is not null and m.tier is not null
                        and m.was_tier <> m.tier) w
              order by w.who collate "C", w.was_tier collate "C", w.tier collate "C"
              limit 25) x),
    (select count(*)::int from moved m
      where m.was_tier is not null and m.tier is not null and m.was_tier <> m.tier),
    (select count(*)::int from cur where tier is null)
    into v_counts, v_promoted, v_demoted, v_gainers, v_ungraded, v_tiers, v_changes, v_moved,
         v_blank;

  v_body :=
    coalesce('**Tiers** ' || v_counts, '**Tiers** none')
    || case when v_ungraded is null then '' else
         chr(10) || 'Ungraded: ' || v_ungraded end
    || chr(10) || chr(10)
    || case
         when v_prior is null then
           '_First period scored under version ' || v_version
           || ', so there is nothing to compare it against yet. Movement will '
           || 'appear from the next period._'
         else
           coalesce('**Up** ' || v_promoted, '**Up** nobody')
           || chr(10) || coalesce('**Down** ' || v_demoted, '**Down** nobody')
           || case when v_gainers is null then '' else
                chr(10) || chr(10) || '**Biggest gains**' || chr(10) || v_gainers end
       end;

  insert into public.notification_outbox (channel, event, idempotency_key, title, body, vars)
  values (
    v_channel,
    'rank_period',
    v_key,
    'Rank period ' || to_char(v_period at time zone 'UTC', 'YYYY-MM-DD')
      || ' — ' || to_char((v_period_end - interval '1 day') at time zone 'UTC', 'YYYY-MM-DD'),
    v_body,
    jsonb_build_object(
      'period', to_char(v_period at time zone 'UTC', 'YYYY-MM-DD')
        || ' → ' || to_char(v_period_end at time zone 'UTC', 'YYYY-MM-DD'),
      'version', v_version::text,
      'tiers', coalesce(v_tiers, 'no tiers assigned'),
      'ungraded', case when v_blank > 0 then v_blank::text else '' end,
      'changes', case
        when v_changes is null then 'Nobody changed rank.'
        when v_moved > 25 then v_changes || chr(10) || '… and ' || (v_moved - 25) || ' more'
        else v_changes
      end));

  return 'Queued for #' || v_channel || '. It posts on the collector''s next pass.';
end;
$$;

-- 0447's list; rank_period offers {ungraded}.
create or replace function internal.discord_message_catalog()
returns table (
  event text, sender text, placeholders text[],
  sample_title text, sample_body text, sample_vars jsonb, sort_order int)
language sql
immutable
set search_path = ''
as $$
  values
    ('notices', 'collector', array['title', 'body', 'text', 'link'],
     'Bear hunt tonight',
     E'Gather at 20:00 UTC by the north gate. Bring your best marchers.\n\n' ||
       '[Read it on the dashboard](https://cbfw.us/#/notices/1)',
     '{"text": "Gather at 20:00 UTC by the north gate. Bring your best marchers.", "link": "https://cbfw.us/#/notices/1"}'::jsonb, 10),
    ('guides', 'collector', array['title', 'body', 'text', 'category', 'link'],
     'Black Gold: where to stand',
     E'_Events_\n\nStarters hold the left gate; substitutes wait at home.\n\n' ||
       '[Read it on the dashboard](https://cbfw.us/#/guides/1)',
     '{"text": "Starters hold the left gate; substitutes wait at home.", "category": "Events", "link": "https://cbfw.us/#/guides/1"}'::jsonb, 20),
    ('rank_period', 'collector', array['title', 'body', 'period', 'version', 'tiers', 'ungraded', 'changes'],
     'Rank period built',
     E'**2026-12-01 → 2026-12-14**  ·  scoring v7\n\nR3 12  R4 30  R5 40\n\n' ||
       E'**Rank changes (2)**\n· Ann: R3 → R4\n· Ben: R4 → R3',
     jsonb_build_object('period', '2026-12-01 → 2026-12-14', 'version', '7',
                        'tiers', 'R3 12  R4 30  R5 40', 'ungraded', '',
                        'changes', E'· Ann: R3 → R4\n· Ben: R4 → R3'), 30),
    ('departures', 'collector', array['title', 'body', 'name', 'alliance', 'last_seen', 'power'],
     'Member left the alliance',
     E'**Ann** is no longer in the alliance roster.\n' ||
       E'Last seen in Alpha: 2026-12-20 18:04Z\nPower at the time: 41,200,000',
     '{"name": "Ann", "alliance": "Alpha", "last_seen": "2026-12-20 18:04Z", "power": "41,200,000"}'::jsonb, 40),
    ('treasure_spots', 'collector', array['title', 'body', 'server', 'count', 'spots'],
     'Large Treasure Spots · #580 · 2',
     E'_Lanterns still hiding a Large Treasure Spot, and spots already open. ' ||
       E'Light-bearing troops near a lantern reveal it; scouts explore the spot._\n\n' ||
       E'`#580[X:456 Y:261]` · unlit lantern · 41m left\n' ||
       '`#580[X:470 Y:233]` · open · 3 exploring',
     jsonb_build_object('server', '580', 'count', '2',
                        'spots', E'`#580[X:456 Y:261]` · unlit lantern · 41m left\n' ||
                                 '`#580[X:470 Y:233]` · open · 3 exploring'), 50),
    ('member_attacked', 'database',
     array['title', 'body', 'name', 'coords', 'attacks', 'last_attack', 'rallies', 'rally_by',
           'rally_at', 'scouts', 'attackers'],
     'Under attack — Ann',
     E'Ann was attacked 2 times, last <t:1766340000:R>.\nScouted 1 time.\n' ||
       E'By: Raider [ENM] #585 ×2.\nBase: #580 X:456 Y:261',
     jsonb_build_object('name', 'Ann', 'coords', '#580 X:456 Y:261', 'attacks', '2',
                        'last_attack', '<t:1766340000:R>', 'rallies', '0', 'rally_by', '',
                        'rally_at', '', 'scouts', '1', 'attackers', 'Raider [ENM] #585 ×2'), 60),
    ('shield_alert', 'database',
     array['title', 'body', 'name', 'status', 'coords', 'seen'],
     'Shield down — Ann',
     E'Ann''s base was seen without its shield <t:1766340000:R>, on the kill day.\n' ||
       E'Base: #580 X:456 Y:261\nIf you dropped it yourself by attacking, ignore this.',
     jsonb_build_object('name', 'Ann', 'status', 'down', 'coords', '#580 X:456 Y:261',
                        'seen', '<t:1766340000:R>'), 70),
    ('gift_key_expired', 'database', array['title', 'body', 'name', 'expired', 'link'],
     'Gift Center key expired — Ann',
     E'Ann''s Gift Center key stopped working <t:1766336400:R>, so gift codes for this ' ||
       E'character are waiting.\n[Link it again](https://cbfw.us/#/account/gift-key): show ' ||
       'the QR there and scan it in the game (Settings › Scan). Codes that are still live ' ||
       'go out by themselves once it is linked.',
     jsonb_build_object('name', 'Ann', 'expired', '<t:1766336400:R>',
                        'link', 'https://cbfw.us/#/account/gift-key'), 80),
    ('gift_key_expired_officers', 'database', array['title', 'body', 'count', 'names', 'link'],
     'Gift Center keys expired — 2 members to remind',
     E'These keys stopped working and nobody was mentioned for them, so their gift codes ' ||
       E'are waiting:\n• Ann — Discord not linked\n• Ben — no site account\n\n' ||
       'Send each a new invite link (Gift codes › Members), or ask them to scan the QR again ' ||
       'at https://cbfw.us/#/account/gift-key.',
     jsonb_build_object('count', '2', 'names', E'• Ann — Discord not linked\n• Ben — no site account',
                        'link', 'https://cbfw.us/#/account/gift-key'), 90),
    ('player_claim', 'database', array['title', 'body', 'member', 'name', 'filed'],
     'Player link requested',
     E'**annie** is asking to be linked to **Ann**.\n\nFiled: 2026-12-21 09:15Z',
     '{"member": "annie", "name": "Ann", "filed": "2026-12-21 09:15Z"}'::jsonb, 100),
    ('new_signup', 'database', array['title', 'body', 'account', 'signed_up'],
     'Someone is waiting for access',
     E'Somebody signed in and has no access yet (`1a2b3c4d`).\n\nSigned up: 2026-12-21 09:15Z' ||
       E'\n\nThey need a join code before they can see anything.',
     '{"account": "1a2b3c4d", "signed_up": "2026-12-21 09:15Z"}'::jsonb, 110),
    ('data_stalled', 'collector', array['title', 'body', 'collector', 'since'],
     'Collection stopped',
     E'**PC-1** is running, but has not seen a packet in a long time.\n' ||
       E'Last seen: 2026-12-21 08:00Z\n\nThe dashboard will keep showing the last figures it received.',
     '{"collector": "PC-1", "since": "2026-12-21 08:00Z"}'::jsonb, 120),
    ('sync_stalled', 'database', array['title', 'body', 'collector', 'since'],
     'Collection stopped',
     E'**PC-1** has stopped checking in.\n\nLast seen: 2026-12-21 08:00Z\n' ||
       'Nothing is being collected or synced until it comes back.',
     '{"collector": "PC-1", "since": "2026-12-21 08:00Z"}'::jsonb, 130),
    ('disk_high', 'database', array['title', 'body', 'size', 'limit'],
     'Database is nearly full',
     E'The database is **7782 MB** against an 8 GB disk (alert line 7680 MB).\n\n' ||
       'The last retention pass kept up, so what is left is data retention does not cover.',
     '{"size": "7782 MB", "limit": "7680 MB"}'::jsonb, 140),
    ('job_failed', 'database', array['title', 'body', 'job', 'error'],
     'Database job failed',
     E'**retention-tick** failed at 2026-12-25 15:22Z.\n\n' ||
       'canceling statement due to statement timeout',
     '{"job": "retention-tick", "error": "canceling statement due to statement timeout"}'::jsonb, 150),
    ('sync_rejected', 'database', array['title', 'body', 'collector', 'count'],
     'Rows the site refused',
     E'**PC-1** holds 12 rows the database refused after every retry.\n\n' ||
       'They are kept on the collector and are not sent again by themselves.',
     '{"collector": "PC-1", "count": "12"}'::jsonb, 160),
    ('automation_stopped', 'database', array['title', 'body', 'collector', 'windows', 'since', 'reason'],
     'Automation stopped',
     E'Automation on **PC-1** has not reached **collector** since <t:1766340000:R>.\n\n' ||
       E'no single window ''collector'' answering adb was found\n\n' ||
       'Open that BlueStacks window. It goes on by itself once the window answers.',
     jsonb_build_object('collector', 'PC-1', 'windows', 'collector', 'since', '<t:1766340000:R>',
                        'reason', 'no single window ''collector'' answering adb was found'), 170),
    ('collector_disk_low', 'database', array['title', 'body', 'collector', 'free', 'total'],
     'Collector disk nearly full',
     E'**PC-1** has 12.4 GB free of 931.5 GB on the disk it writes to.\n\n' ||
       'When it is full, nothing more is collected there.',
     '{"collector": "PC-1", "free": "12.4 GB", "total": "931.5 GB"}'::jsonb, 180)
$$;

-- ------------------------------------------------- making a language channel

-- 0437's body; a language channel is saved with its language.
create or replace function internal.discord_take(
  p_request bigint, p_status int, p_content text, p_timed_out boolean, p_error text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  q internal.discord_requests;
  d internal.discord_directory;
  v_json jsonb;
  v_err text;
  v_url text;
  v_kept int;
begin
  select * into q from internal.discord_requests where request_id = p_request for update;
  if not found or q.answered_at is not null then
    return;
  end if;
  begin
    v_json := p_content::jsonb;
  exception when others then
    v_json := null;
  end;
  v_err := internal.discord_error_text(p_status, v_json, p_timed_out, p_error);
  select * into d from internal.discord_directory where alliance_id = q.alliance_id for update;

  if q.kind = 'webhook' then
    update internal.discord_requests
       set answered_at = now(),
           result = case
             when v_err is null and v_json ->> 'guild_id' ~ '^[0-9]{15,25}$' then
               jsonb_build_object('guild', v_json ->> 'guild_id',
                                  'channel_id', v_json ->> 'channel_id')
             else jsonb_build_object('error', coalesce(v_err, 'no server in the answer'))
           end
     where request_id = p_request;
    perform internal.discord_webhooks_done(q.alliance_id);
    return;
  end if;

  if q.kind = 'create' then
    if v_err is null and v_json ->> 'id' ~ '^[0-9]+$' and v_json ->> 'token' is not null then
      v_url := 'https://discord.com/api/webhooks/' || (v_json ->> 'id') || '/'
               || (v_json ->> 'token');
      -- A language channel (0468) is a new row or nothing: it neither takes over
      -- an ordinary channel of that name nor joins another in its language. Nor
      -- does an ordinary request replace a language channel's webhook.
      begin
        insert into public.notification_channels as n
          (channel, webhook_url, enabled, alliance_id, updated_by, language)
        values (q.detail ->> 'channel', v_url, true, q.alliance_id,
                (select u.id from auth.users u where u.id = (q.detail ->> 'by')::uuid),
                q.detail ->> 'language')
        on conflict (channel) do update
           set webhook_url = excluded.webhook_url, enabled = true, last_error = null,
               updated_at = now(), updated_by = excluded.updated_by
         where coalesce(n.alliance_id, public.primary_own_alliance()) = excluded.alliance_id
           and excluded.language is null and n.language is null;
        get diagnostics v_kept = row_count;
      exception when unique_violation or invalid_parameter_value then
        v_kept := 0;
      end;
      if v_kept = 0 and q.detail ->> 'language' is not null then
        v_err := 'The name "' || (q.detail ->> 'channel') || '" or this language was taken '
                 || 'meanwhile. The webhook was made in Discord but is not used: '
                 || 'delete it there and add the channel again.';
      elsif v_kept = 0 then
        v_err := 'Another alliance or a language took the name "' || (q.detail ->> 'channel')
                 || '" meanwhile. The webhook was made in Discord but is not used: '
                 || 'delete it there and pick another name.';
      else
        update internal.discord_directory
           set webhooks = webhooks || jsonb_build_object(q.detail ->> 'channel',
                                                         q.detail ->> 'discord_channel'),
               updated_at = now()
         where alliance_id = q.alliance_id;
      end if;
    end if;
    update internal.discord_requests
       set answered_at = now(),
           result = case when v_err is null then '{"ok": true}'::jsonb
                         else jsonb_build_object('error', v_err) end
     where request_id = p_request;
    return;
  end if;

  -- The rest are read and forgotten.
  delete from internal.discord_requests where request_id = p_request;

  -- 0437: the member list keeps its own state, so a refusal there says nothing
  -- about the roles and channels.
  if q.kind = 'members' then
    perform internal.discord_members_take(q, d.guild_id, v_err, p_status, v_json);
    return;
  end if;

  if q.kind = 'application' then
    if v_err is null and v_json ->> 'id' ~ '^[0-9]{15,25}$' then
      update internal.discord_directory
         set application_id = v_json ->> 'id', updated_at = now()
       where alliance_id = q.alliance_id;
    end if;
    return;
  end if;

  -- guild, roles, channels: an answer about a server this alliance no longer
  -- uses is stale.
  if d.guild_id is distinct from q.detail ->> 'guild' then
    return;
  end if;

  if v_err is not null then
    update internal.discord_directory
       set problem = case
             when p_status in (403, 404) then 'not-in-server'
             when p_status = 401 then 'no-bot'
             else 'error' end,
           last_error = case
             when p_status in (403, 404) then
               'The bot is not in this alliance''s Discord server, or cannot see it. '
               || 'Invite it with the link below.'
             else v_err end,
           roles = case when p_status in (401, 403, 404) then '[]'::jsonb else roles end,
           channels = case when p_status in (401, 403, 404) then '[]'::jsonb else channels end,
           updated_at = now()
     where alliance_id = q.alliance_id;
    return;
  end if;

  if q.kind = 'guild' then
    update internal.discord_directory
       set guild_name = v_json ->> 'name',
           problem = case when problem in ('not-in-server', 'no-bot', 'error') then null
                          else problem end,
           last_error = case when problem in ('not-in-server', 'no-bot', 'error') then null
                             else last_error end,
           updated_at = now()
     where alliance_id = q.alliance_id;
  elsif q.kind = 'roles' and jsonb_typeof(v_json) = 'array' then
    update internal.discord_directory
       set roles = coalesce((
             select jsonb_agg(jsonb_build_object(
                      'id', r ->> 'id', 'name', r ->> 'name',
                      'color', coalesce((r ->> 'color')::int, 0),
                      'position', coalesce((r ->> 'position')::int, 0),
                      'managed', coalesce((r ->> 'managed')::boolean, false),
                      'mentionable', coalesce((r ->> 'mentionable')::boolean, false))
                    order by coalesce((r ->> 'position')::int, 0) desc, r ->> 'name')
               from jsonb_array_elements(v_json) r
              -- The @everyone role has the server's own id; it is a checkbox.
              where r ->> 'id' is distinct from d.guild_id
                and r ->> 'id' ~ '^[0-9]{15,25}$'), '[]'::jsonb),
           read_at = now(), updated_at = now()
     where alliance_id = q.alliance_id;
  elsif q.kind = 'channels' and jsonb_typeof(v_json) = 'array' then
    update internal.discord_directory
       set channels = coalesce((
             select jsonb_agg(jsonb_build_object(
                      'id', c ->> 'id', 'name', c ->> 'name',
                      'type', (c ->> 'type')::int,
                      'parent_id', c ->> 'parent_id',
                      'position', coalesce((c ->> 'position')::int, 0))
                    order by coalesce((c ->> 'position')::int, 0), c ->> 'name')
               from jsonb_array_elements(v_json) c
              where (c ->> 'type') in ('0', '4', '5')
                and c ->> 'id' ~ '^[0-9]{15,25}$'), '[]'::jsonb),
           read_at = now(), updated_at = now()
     where alliance_id = q.alliance_id;
  end if;
end;
$$;

-- 0411's body, plus the language. Dropped first: another argument is another
-- function, and the old one would stay callable beside it.
drop function public.create_discord_webhook(text, text);
create function public.create_discord_webhook(p_channel text, p_discord_channel text, p_language text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_alliance uuid := public.active_alliance();
  v_token text := internal.discord_bot_token();
  v_name text := btrim(coalesce(p_channel, ''));
  d internal.discord_directory;
begin
  if public.current_app_role() is distinct from 'admin' then
    raise exception 'only an admin adds a Discord channel' using errcode = '42501';
  end if;
  if v_name = '' or length(v_name) > 64 then
    raise exception 'a channel name is 1 to 64 characters' using errcode = '22023';
  end if;
  if p_language is not null and p_language <> all (internal.discord_languages()) then
    raise exception 'not a language of this site: %', p_language using errcode = '22023';
  end if;
  if v_token is null then
    return 'no-bot';
  end if;
  select * into d from internal.discord_directory where alliance_id = v_alliance;
  if d.guild_id is null then
    raise exception 'this alliance''s Discord server is not known yet: refresh it first'
      using errcode = '22023';
  end if;
  if not exists (select 1 from jsonb_array_elements(d.channels) ch
                  where ch ->> 'id' = p_discord_channel and ch ->> 'type' in ('0', '5')) then
    raise exception 'not a text channel of this alliance''s Discord server'
      using errcode = '22023';
  end if;
  if exists (select 1 from public.notification_channels n
              where n.channel = v_name
                and coalesce(n.alliance_id, public.primary_own_alliance())
                    is distinct from v_alliance) then
    raise exception 'another alliance already has a channel called %', v_name
      using errcode = '22023';
  end if;
  if p_language is null then
    if exists (select 1 from public.notification_channels n
                where n.channel = v_name and n.language is not null) then
      raise exception '% is a language''s channel: pick another name', v_name
        using errcode = '22023';
    end if;
  else
    if exists (select 1 from public.notification_channels n where n.channel = v_name) then
      raise exception 'there is already a channel called %', v_name using errcode = '22023';
    end if;
    if internal.discord_routes_to(v_alliance, v_name) then
      raise exception 'messages are still sent to a channel called %: give this one another name',
        v_name using errcode = '22023';
    end if;
    if exists (select 1 from public.notification_channels n
                where n.language = p_language
                  and coalesce(n.alliance_id, public.primary_own_alliance())
                      is not distinct from v_alliance) then
      raise exception 'this language already has a channel' using errcode = '22023';
    end if;
  end if;
  if exists (select 1 from internal.discord_requests r
              where r.alliance_id = v_alliance and r.kind = 'create'
                and r.answered_at is null
                and (r.detail ->> 'channel' = v_name
                     or r.detail ->> 'language' = p_language)) then
    return 'wait';
  end if;

  perform internal.discord_send(
    v_alliance, 'create', 'POST',
    'https://discord.com/api/v10/channels/' || p_discord_channel || '/webhooks',
    jsonb_build_object('name', 'Dark War'), v_token,
    jsonb_build_object('channel', v_name, 'discord_channel', p_discord_channel,
                       'by', auth.uid(), 'language', p_language));
  return 'sent';
end;
$$;

revoke execute on function public.create_discord_webhook(text, text, text) from public, anon;
grant execute on function public.create_discord_webhook(text, text, text) to authenticated;

comment on function public.create_discord_webhook(text, text, text) is
  'Asks the bot for a webhook in a channel of the alliance''s server, saved under '
  'the given name (0411), and as a language''s channel when one is named (0468). Admins.';

-- --------------------------------------------------------------- the preview

-- 0410's body, plus the language.
drop function public.preview_discord_message(text, text, text, text[], boolean, int, text, text);
create function public.preview_discord_message(
  p_event text, p_title_template text, p_body_template text, p_mention_roles text[],
  p_mention_everyone boolean, p_color int, p_username text, p_avatar_url text,
  p_language text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  o public.notification_outbox := internal.discord_sample(p_event, null);
begin
  if not public.has_permission('discord.messages') then
    raise exception 'not allowed to word Discord messages' using errcode = '42501';
  end if;
  if p_language is not null then
    if p_event is null or p_event <> all (internal.discord_language_events()) then
      raise exception 'this message is only sent in English' using errcode = '22023';
    end if;
    o := internal.discord_translate(o, p_language);
  end if;
  return internal.discord_dress(
    o,
    internal.discord_settings_from(p_event, p_title_template, p_body_template,
      p_mention_roles, p_mention_everyone, p_color, p_username, p_avatar_url),
    false);
end;
$$;

revoke execute on function public.preview_discord_message(
  text, text, text, text[], boolean, int, text, text, text) from public, anon;
grant execute on function public.preview_discord_message(
  text, text, text, text[], boolean, int, text, text, text) to authenticated;

comment on function public.preview_discord_message(
  text, text, text, text[], boolean, int, text, text, text) is
  'The webhook JSON a sample of one message type would post under the given, '
  'unsaved settings (0410): the senders'' own renderer. In another language when one '
  'is named (0468). discord.messages only.';

-- ------------------------------------------------------ a language's own test

-- "Send test" on a language channel: a made-up alert in that language, posted at
-- once, as send_discord_message_test (0410) does for a message.
create function public.send_language_channel_test(p_language text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_alliance uuid := public.active_alliance();
  v_channel text;
  v_url text;
  o public.notification_outbox;
  v_id bigint;
begin
  if public.current_app_role() is distinct from 'admin' then
    raise exception 'only an admin tests a Discord channel' using errcode = '42501';
  end if;
  select c.channel, c.webhook_url into v_channel, v_url
    from public.notification_channels c
   where c.language = p_language and c.enabled
     and coalesce(c.alliance_id, public.primary_own_alliance()) is not distinct from v_alliance
   order by c.channel
   limit 1;
  if v_channel is null then
    return 'off';
  end if;

  o := internal.discord_translate(internal.discord_sample('member_attacked', v_channel), p_language);
  -- No dress_as: the words themselves, not the alliance's rewording of them.
  insert into public.notification_outbox
    (channel, event, language, idempotency_key, title, body, vars, expires_at)
  values (v_channel, 'message_test', p_language,
          'message_test:lang:' || p_language || ':' || v_channel || ':'
            || floor(extract(epoch from now()) / 60)::bigint,
          o.title, o.body, o.vars, now() + interval '10 minutes')
  on conflict (idempotency_key) do nothing
  returning notification_id into v_id;
  if v_id is null then
    return 'wait';
  end if;

  update public.notification_outbox t
  set transport_request_id = (
        select net.http_post(
          url := v_url,
          body := public.discord_payload(t),
          headers := '{"Content-Type": "application/json"}'::jsonb)),
      attempts = t.attempts + 1
  where t.notification_id = v_id;
  return 'sent';
end;
$$;

revoke execute on function public.send_language_channel_test(text) from public, anon;
grant execute on function public.send_language_channel_test(text) to authenticated;

comment on function public.send_language_channel_test(text) is
  'Posts a made-up alert to the alliance''s channel for a language (0468): sent, '
  'wait (one a minute) or off (no channel, or switched off). Admins.';
