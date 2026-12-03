-- 0362: Auto and Leave out for many players at once.
--
-- The Gift codes members table selects players (by hand, everyone, or a rank
-- group) and Claim already works on the selection. Owner, 2026-12-03: Auto
-- (0360) and Leave out (0251) should too. One call per action, not one per
-- player: an alliance is 80-odd people.
--
--   * set_gift_auto_claim_players(uids, on): tick or untick them all. Ticking
--     queues the codes live now for those who have a key, like 0360's one-player
--     version. Returns how many claims were queued.
--   * set_gift_exclusions(uids, out): leave them all out (their waiting claims
--     are cancelled, as 0251's one-player version does) or take them back in.
--     Returns how many players changed.
--
-- Both need giftcodes.manage, act on the alliance on screen, and take 1 to 500
-- player IDs. Every UPDATE/DELETE has a WHERE (hosted pg_safeupdate, 0253).

create function public.set_gift_auto_claim_players(p_uids bigint[], p_enabled boolean)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_alliance uuid := public.active_alliance();
  v_queued int := 0;
  v_uid bigint;
begin
  if not public.has_permission('giftcodes.manage') then
    raise exception 'not allowed to manage gift codes' using errcode = '42501';
  end if;
  if v_alliance is null then
    raise exception 'no alliance on screen' using errcode = '22023';
  end if;
  if coalesce(array_length(p_uids, 1), 0) = 0 or array_length(p_uids, 1) > 500 then
    raise exception 'give 1 to 500 player IDs' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(p_uids) u where u is null or u < 1000000000) then
    raise exception 'a player ID is at least 10 digits' using errcode = '22023';
  end if;

  if coalesce(p_enabled, false) then
    insert into public.gift_auto_claim_players (alliance_id, game_uid, added_by)
    select distinct v_alliance, u, auth.uid() from unnest(p_uids) u
    on conflict (alliance_id, game_uid) do nothing;
    -- What is live now, for each of them who has a key.
    for v_uid in select distinct u from unnest(p_uids) u loop
      v_queued := v_queued + internal.gift_auto_enqueue(null, v_alliance, v_uid);
    end loop;
    return v_queued;
  end if;

  delete from public.gift_auto_claim_players
   where alliance_id = v_alliance and game_uid = any (p_uids);
  return 0;
end;
$$;

create function public.set_gift_exclusions(p_uids bigint[], p_excluded boolean)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_alliance uuid := public.active_alliance();
  v_count int;
begin
  if not public.has_permission('giftcodes.manage') then
    raise exception 'not allowed to manage gift codes' using errcode = '42501';
  end if;
  if v_alliance is null then
    raise exception 'no alliance on screen' using errcode = '22023';
  end if;
  if coalesce(array_length(p_uids, 1), 0) = 0 or array_length(p_uids, 1) > 500 then
    raise exception 'give 1 to 500 player IDs' using errcode = '22023';
  end if;

  if coalesce(p_excluded, false) then
    with added as (
      insert into public.gift_claim_exclusions (alliance_id, game_uid)
      select distinct v_alliance, u from unnest(p_uids) u where u is not null
      on conflict (alliance_id, game_uid) do nothing
      returning 1
    )
    select count(*)::int into v_count from added;
    -- Whatever of theirs is still waiting goes with it.
    update public.gift_code_claims
       set status = 'cancelled', finished_at = now()
     where alliance_id = v_alliance and game_uid = any (p_uids) and status = 'queued';
    return v_count;
  end if;

  with removed as (
    delete from public.gift_claim_exclusions
     where alliance_id = v_alliance and game_uid = any (p_uids)
    returning 1
  )
  select count(*)::int into v_count from removed;
  return v_count;
end;
$$;

revoke all on function public.set_gift_auto_claim_players(bigint[], boolean) from public, anon, authenticated;
revoke all on function public.set_gift_exclusions(bigint[], boolean) from public, anon, authenticated;
grant execute on function public.set_gift_auto_claim_players(bigint[], boolean) to authenticated, service_role;
grant execute on function public.set_gift_exclusions(bigint[], boolean) to authenticated, service_role;
