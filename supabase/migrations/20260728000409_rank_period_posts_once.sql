-- 0409: rank_period_posts_once - the rank announcement and the collector's
-- automatic report share one key, so a period posts to Discord once.
--
-- Two paths announce a finished rank period into the same channel:
--
--   * dw-notify's automatic report (compose.py `rank_period_message`), keyed
--     `rank_period:<period start>:<scoring version>[:<alliance>]`;
--   * this function, behind Settings › Rank report › Send to Discord (0355,
--     0356), keyed `rank_period:<period start>:v<scoring version>[:<alliance>]`.
--
-- Each was unique on its own and blind to the other, so whichever went
-- second posted the same period again under a different title. The owner's
-- rule (2026-12-21): a period posts once.
--
-- The collector's form wins: it is the one most rows already carry, and a
-- running collector needs no change to keep honouring it. This function now
-- writes that form, and refuses when EITHER form is already in the outbox, so
-- a period announced by hand before 0409 is not posted again by the button.
-- The collector checks the old `v` form itself (worker.py), for the same
-- reason.
--
-- Same signature, so `create or replace` keeps 0355's grants. The body is
-- 0356's with only the key block changed.
--
-- Not done here: the two paths still word the period differently ("Rank
-- period built" against "Rank period <start> — <end>"). Whichever posts first
-- is the one the channel sees. One wording for both is the message-settings
-- work that follows.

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
      c.name,
      c.tier,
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
      where u.label is not null)
    into v_counts, v_promoted, v_demoted, v_gainers, v_ungraded;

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

  insert into public.notification_outbox (channel, event, idempotency_key, title, body)
  values (
    v_channel,
    'rank_period',
    v_key,
    'Rank period ' || to_char(v_period at time zone 'UTC', 'YYYY-MM-DD')
      || ' — ' || to_char((v_period_end - interval '1 day') at time zone 'UTC', 'YYYY-MM-DD'),
    v_body);

  return 'Queued for #' || v_channel || '. It posts on the collector''s next pass.';
end;
$$;

comment on function public.announce_rank_period(timestamptz) is
  'Queues the rank-period announcement for the alliance being viewed into its '
  'own Discord routing (0199). With no argument, the newest FINISHED period, '
  'as before; with a period start, that period, refused while it is still '
  'running or before it has been built (0355). Finished and the end in the '
  'title are judged on the period''s NEWEST scoring version (0356). Compares '
  'against the newest earlier period of the same scoring version (0100). Once '
  'per period and version, shared with the collector''s automatic report: '
  'keyed as the collector keys it, and refused when either form is already '
  'queued (0409). Officer and up.';
