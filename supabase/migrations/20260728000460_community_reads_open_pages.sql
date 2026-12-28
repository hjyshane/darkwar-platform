-- 0460: community_reads_open_pages - what the pages open to community read
--
-- The community role (0282) got its reads in 0283. Pages it may open have since
-- started reading tables that list only members, so they showed gaps: the
-- season in the header, Large Treasure Spots on the map, the packs a purchase
-- can turn into, and the two season boards, which are open to it from now on.
-- season_sites_live is an invoker view over season_site_snapshots.

do $$
declare
  v_table text;
  v_policy record;
  v_new text;
  v_changed int;
begin
  foreach v_table in array array[
    'seasons', 'season_buildings', 'season_site_snapshots', 'game_pack_variants',
    'alliance_season_score_snapshots', 'player_season_force_snapshots'
  ] loop
    v_changed := 0;
    for v_policy in
      select policyname, qual from pg_policies
       where schemaname = 'public' and tablename = v_table and cmd = 'SELECT'
         and permissive = 'PERMISSIVE' and qual like '%app_role%'
    loop
      if v_policy.qual like '%''community''%' then
        v_changed := v_changed + 1;
        continue;
      end if;
      v_new := regexp_replace(v_policy.qual, '''member''::((public\.)?app_role)',
                              '''member''::\1, ''community''::\1');
      if v_new = v_policy.qual then
        continue;
      end if;
      execute format('alter policy %I on public.%I using (%s)',
                     v_policy.policyname, v_table, v_new);
      v_changed := v_changed + 1;
    end loop;
    if v_changed = 0 then
      raise exception '0460: % has no SELECT policy to widen for community', v_table;
    end if;
  end loop;
end;
$$;

-- The site's own values (settings registry, all named site.*): the ruby rate,
-- pack categories, calendar categories and default language an admin set. The
-- alliance's settings in the same table keep to members.
create policy community_read_site on public.app_settings
  for select to authenticated
  using ((select public.current_app_role()) = 'community' and key like 'site.%');

-- ---------------------------------------------------------------------------
-- An alliance's settings are its members'. The database's own callers (the rank
-- rebuilds run by cron and by the collector) have no account and read as before.

create or replace function public.alliance_setting(p_key text, p_alliance uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select s.value from public.alliance_settings s
      where s.key = p_key
        and s.alliance_id = coalesce(p_alliance, public.active_alliance())),
    (select a.value from public.app_settings a where a.key = p_key))
  where (select auth.uid()) is null
     or (select public.current_app_role()) in ('member', 'officer', 'admin')
$$;

alter policy member_read on public.alliance_settings
  using ((select public.current_app_role()) in ('member', 'officer', 'admin'));

-- ---------------------------------------------------------------------------
-- Gift codes: 0357's body, with our own people's codes sent before those of
-- community accounts. One request at a time and seconds apart, so the order is
-- what decides who waits.

create or replace function internal.gift_send_next()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  r internal.gift_runner%rowtype;
  v_claim record;
  v_request bigint;
begin
  select * into r from internal.gift_runner for update;
  if not r.enabled
     or (r.paused_until is not null and r.paused_until > now())
     or (r.last_sent_at is not null
         and r.last_sent_at > now() - make_interval(secs => r.min_interval_seconds)) then
    return 0;
  end if;

  -- One request in the air at a time.
  if exists (select 1 from internal.gift_inflight
             where sent_at > now() - interval '2 minutes') then
    return 0;
  end if;

  -- An expired key is not sent with: that player's claims wait for a new one.
  select c.claim_id, c.game_uid, g.code, k.player_uuid into v_claim
  from public.gift_code_claims c
  join public.gift_codes g on g.code_id = c.code_id
  join public.gift_player_keys k
    on k.alliance_id = c.alliance_id and k.game_uid = c.game_uid
   and k.expired_at is null
  where c.status = 'queued'
    and c.next_attempt_at <= now()
    and g.status in ('unverified', 'working')
  order by (c.game_uid in (
             select p.game_uid
               from public.app_users u
               join public.user_players up on up.user_id = u.user_id
               join public.players p on p.player_id = up.player_id
              where u.role = 'community'
                and not exists (select 1 from public.alliance_memberships m
                                 where m.user_id = u.user_id))),
           c.created_at
  limit 1
  for update of c skip locked;
  if not found then
    return 0;
  end if;

  v_request := internal.gift_http_get(v_claim.game_uid, v_claim.code, v_claim.player_uuid);
  update public.gift_code_claims
     set status = 'running', started_at = now(), attempt_count = attempt_count + 1
   where claim_id = v_claim.claim_id;
  insert into internal.gift_inflight (claim_id, request_id) values (v_claim.claim_id, v_request);
  update internal.gift_runner set last_sent_at = now() where singleton;
  return 1;
end;
$$;
