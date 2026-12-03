-- 0355: the rank announcement can be sent for a chosen period — finished ones only.
--
-- `announce_rank_period()` always sent the newest FINISHED period, because it
-- read `rank_period_movement` (0132, bounded by 0316). The owner asked
-- (2026-12-02) for the Discord report to keep that default and to offer a
-- choice, the way the Members tab and the player page now do. So the function
-- takes an optional start:
--
--   * null (the default, and what every existing caller sends) — the newest
--     period whose recorded end has passed, exactly as before;
--   * a period start — that period, provided it has been built for the
--     alliance being viewed AND has ended. A period still running is refused
--     in words, not posted: its later weekly readings are missing, and the
--     outbox key is per period and version, so posting it early would spend
--     the key the settled answer needs.
--
-- WHY THE MOVEMENT IS COMPUTED HERE rather than read from the view. The view
-- answers for one period only — the newest finished — and a chosen period needs
-- the same comparison against ITS predecessor. The rule is the view's, copied
-- in one place: the newest EARLIER period built under the SAME scoring version
-- (0100), each side at its newest computed row, tier change signed by
-- `tier_rank` so positive is a climb (0087).
--
-- The title now prints the period's last game day from its own recorded end.
-- It used to add fourteen days to the start, which printed the boundary (a
-- fortnight and a day) and was wrong for any hand-set period (0316).
--
-- The outbox key is unchanged in form — `rank_period:<start>:v<version>` with
-- the alliance suffix for a non-primary alliance — so a period already sent
-- under the old function is "already sent" under this one.
--
-- A changed argument list is a new function, and `create or replace` would
-- leave the old one beside it: `announce_rank_period()` would then be
-- ambiguous between the two. Dropped and created, and re-granted, because the
-- grants belonged to the old signature.

drop function public.announce_rank_period();

create function public.announce_rank_period(p_period_start timestamptz default null)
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

  -- Once per period per scoring version, as the settings screen has always
  -- promised. A rebuild under the same version does not re-announce; a rebuild
  -- under a NEW version is a different answer and may.
  v_key := 'rank_period:' || to_char(v_period at time zone 'UTC', 'YYYY-MM-DD')
    || ':v' || v_version
    -- The primary keeps the key it always had, so nothing already sent is
    -- sent again; any other alliance's period is its own announcement.
    || case when v_alliance is distinct from public.primary_own_alliance()
            then ':' || v_alliance::text else '' end;
  if exists (select 1 from public.notification_outbox where idempotency_key = v_key) then
    return 'Already sent for this period under scoring version ' || v_version || '.';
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
  'running or before it has been built (0355). Compares against the newest '
  'earlier period of the same scoring version (0100). Once per period and '
  'version. Officer and up.';

-- Explicitly from anon as well as public: on the hosted project a new
-- function is callable by anon despite a revoke from public alone.
revoke execute on function public.announce_rank_period(timestamptz) from public, anon;
grant execute on function public.announce_rank_period(timestamptz) to authenticated;
