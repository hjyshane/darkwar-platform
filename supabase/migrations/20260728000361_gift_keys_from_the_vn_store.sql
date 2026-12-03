-- 0361: Gift Center keys from the Vietnam store.
--
-- Vietnam has its own build of the game (Dark War: Survival VN) and its own web
-- store, store-vn.darkwar-survival.com (seen 2026-12-03 in its public bundle,
-- assets_2026-12-3). Its "scan to log in" is the same as the global store's
-- (getindex.php -> token, getuser.php?uuid=<token> polled) on its own host, and
-- it answers CORS * like the global one. An account registered there links by
-- scanning the VN store's QR, not the global one. Its gift-code menu links to the
-- same global Gift Center, so codes are sent the same way (code.php).
--
-- NOT YET PROVEN: that the Gift Center accepts a VN-store key. Until it is, a
-- refusal (10006) of a VN key is that player's own: the key is marked expired
-- and the sender goes on. 0357's rule - a key saved less than a day ago being
-- refused stops the sender for everyone - stays for global keys only.
--
--   * gift_player_keys.store: 'global' or 'vn'.
--   * set_gift_player_keys(uids, uuids, stores default null) and
--     save_my_gift_key(uid, uuid, store default 'global'): the store is saved
--     with the key. Callers that pass no store keep working.
--   * my_gift_keys gains store; gift_member_status gains key_store.
--
-- Every UPDATE has a WHERE (hosted pg_safeupdate, 0253; checked by test 254).

alter table public.gift_player_keys
  add column store text not null default 'global' check (store in ('global', 'vn'));
grant select (store) on public.gift_player_keys to authenticated;

comment on column public.gift_player_keys.store is
  'Which web store the key came from (0361): global (pay.darkwar-survival.com) or vn '
  '(store-vn.darkwar-survival.com, the Dark War: Survival VN build).';

-- -------------------------------------------------------------- saving a key
drop function public.set_gift_player_keys(bigint[], uuid[]);
create function public.set_gift_player_keys(
  p_uids bigint[], p_uuids uuid[], p_stores text[] default null)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_alliance uuid := public.active_alliance();
  v_count int := 0;
  v_store text;
  i int;
begin
  if not public.has_permission('giftcodes.manage') then
    raise exception 'not allowed to manage gift codes' using errcode = '42501';
  end if;
  if v_alliance is null then
    raise exception 'no alliance on screen' using errcode = '22023';
  end if;
  if coalesce(array_length(p_uids, 1), 0) = 0
     or array_length(p_uids, 1) > 200
     or array_length(p_uids, 1) is distinct from array_length(p_uuids, 1) then
    raise exception 'give 1 to 200 player IDs, each with its key' using errcode = '22023';
  end if;
  if p_stores is not null and array_length(p_stores, 1) is distinct from array_length(p_uids, 1) then
    raise exception 'give a store for each player ID, or none' using errcode = '22023';
  end if;

  for i in 1 .. array_length(p_uids, 1) loop
    if p_uids[i] is null or p_uids[i] < 1000000000 then
      raise exception 'a player ID is at least 10 digits' using errcode = '22023';
    end if;
    v_store := coalesce(p_stores[i], 'global');
    if v_store not in ('global', 'vn') then
      raise exception 'a store is global or vn' using errcode = '22023';
    end if;
    if p_uuids[i] is null then
      delete from public.gift_player_keys
       where alliance_id = v_alliance and game_uid = p_uids[i];
    else
      insert into public.gift_player_keys (alliance_id, game_uid, player_uuid, added_by, store)
      values (v_alliance, p_uids[i], p_uuids[i], auth.uid(), v_store)
      on conflict (alliance_id, game_uid) do update
        set player_uuid = excluded.player_uuid, updated_at = now(), added_by = auth.uid(),
            expired_at = null, store = excluded.store
        where public.gift_player_keys.alliance_id = v_alliance;
    end if;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

drop function public.save_my_gift_key(bigint, uuid);
create function public.save_my_gift_key(p_game_uid bigint, p_uuid uuid, p_store text default 'global')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_alliance uuid := public.active_alliance();
begin
  if auth.uid() is null then
    raise exception 'sign in first' using errcode = '42501';
  end if;
  if v_alliance is null then
    raise exception 'no alliance on screen' using errcode = '22023';
  end if;
  if p_uuid is null then
    raise exception 'a key is required' using errcode = '22023';
  end if;
  if coalesce(p_store, 'global') not in ('global', 'vn') then
    raise exception 'a store is global or vn' using errcode = '22023';
  end if;
  -- Only a character linked to THIS account.
  if not exists (
    select 1
      from public.user_players up
      join public.players p on p.player_id = up.player_id
     where up.user_id = auth.uid() and p.game_uid = p_game_uid
  ) then
    raise exception 'that character is not linked to your account' using errcode = '42501';
  end if;

  insert into public.gift_player_keys (alliance_id, game_uid, player_uuid, added_by, store)
  values (v_alliance, p_game_uid, p_uuid, auth.uid(), coalesce(p_store, 'global'))
  on conflict (alliance_id, game_uid) do update
    set player_uuid = excluded.player_uuid, updated_at = now(), added_by = auth.uid(),
        expired_at = null, store = excluded.store
    where public.gift_player_keys.alliance_id = v_alliance;
end;
$$;

-- ------------------------------------------------------------------ settling
create or replace function internal.gift_apply_answer(
  p_claim_id uuid, p_kind text, p_raw jsonb, p_error text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_claim public.gift_code_claims%rowtype;
  v_nonanswers int;
  v_key_saved timestamptz;
  v_key_store text;
  v_fresh boolean;
  v_halt boolean;
begin
  select * into v_claim from public.gift_code_claims
  where claim_id = p_claim_id and status = 'running' for update;
  if not found then
    delete from internal.gift_inflight where claim_id = p_claim_id;
    return;
  end if;
  delete from internal.gift_inflight where claim_id = p_claim_id;

  if p_kind in ('done', 'already') then
    update public.gift_code_claims
       set status = p_kind, finished_at = now(), result = p_raw, last_error = null
     where claim_id = p_claim_id;
    if p_kind = 'done' then
      update public.gift_codes set status = 'working', checked_at = now()
       where code_id = v_claim.code_id;
    end if;
    update internal.gift_runner set consecutive_non_answers = 0 where singleton;

  elsif p_kind in ('expired', 'invalid') then
    update public.gift_code_claims
       set status = p_kind, finished_at = now(), result = p_raw
     where claim_id = p_claim_id;
    update public.gift_codes set status = p_kind, checked_at = now()
     where code_id = v_claim.code_id;
    update public.gift_code_claims
       set status = 'cancelled', finished_at = now()
     where code_id = v_claim.code_id and status = 'queued';
    update internal.gift_runner set consecutive_non_answers = 0 where singleton;

  elsif p_kind = 'key_expired' then
    select k.updated_at, k.store into v_key_saved, v_key_store
      from public.gift_player_keys k
     where k.alliance_id = v_claim.alliance_id and k.game_uid = v_claim.game_uid;
    v_fresh := coalesce(v_key_saved > now() - interval '1 day', false);
    -- A GLOBAL key saved today being refused is not a key running out: the Gift
    -- Center wants something new, so the sender stops for everyone (0357). A
    -- VN-store key is not proven to be accepted there at all (0361): its refusal
    -- is that player's own.
    v_halt := v_fresh and coalesce(v_key_store, 'global') = 'global';
    -- Either way not an attempt: the claim goes back as it was, and is sent
    -- again once the key works.
    update public.gift_code_claims
       set status = 'queued', attempt_count = greatest(attempt_count - 1, 0),
           result = p_raw,
           last_error = case
             when v_halt then p_error
             when v_fresh then 'the Gift Center refused this VN-store key: it may not take VN keys'
             else 'key expired: link it again'
           end
     where claim_id = p_claim_id;
    if v_halt then
      perform internal.set_gift_runner(false,
        coalesce(p_error, '10006') || ' for a key saved less than a day ago: the Gift Center '
        || 'may want something new. Check one request by hand before turning the sender on.');
    else
      update public.gift_player_keys
         set expired_at = now()
       where alliance_id = v_claim.alliance_id and game_uid = v_claim.game_uid;
      update internal.gift_runner set consecutive_non_answers = 0 where singleton;
    end if;

  elsif p_kind = 'stop' then
    -- Not an attempt: put back untouched, and switch the runner off until a
    -- person has looked.
    update public.gift_code_claims
       set status = 'queued', attempt_count = greatest(attempt_count - 1, 0),
           result = p_raw, last_error = p_error
     where claim_id = p_claim_id;
    perform internal.set_gift_runner(false, coalesce(p_error, 'the Gift Center asked to stop'));

  else  -- retry
    if v_claim.attempt_count >= 4 then
      update public.gift_code_claims
         set status = 'failed', finished_at = now(), result = p_raw, last_error = p_error
       where claim_id = p_claim_id;
    else
      update public.gift_code_claims
         set status = 'queued',
             next_attempt_at = now() + make_interval(
               secs => least(300 * power(2, v_claim.attempt_count - 1), 3600)),
             result = p_raw, last_error = p_error
       where claim_id = p_claim_id;
    end if;
    update internal.gift_runner
       set consecutive_non_answers = consecutive_non_answers + 1
     where singleton
    returning consecutive_non_answers into v_nonanswers;
    -- A run of non-answers: stop hammering a page that is telling us something.
    if v_nonanswers >= 5 then
      update internal.gift_runner
         set paused_until = now() + interval '15 minutes', consecutive_non_answers = 0
       where singleton;
    end if;
  end if;
end;
$$;

-- ------------------------------------------------------------------- reading
drop function public.my_gift_keys();
create function public.my_gift_keys()
returns table (
  game_uid bigint,
  name text,
  has_key boolean,
  updated_at timestamptz,
  expired_at timestamptz,
  store text
)
language sql
stable
security definer
set search_path = ''
as $$
  select p.game_uid,
         p.current_name,
         k.game_uid is not null,
         k.updated_at,
         k.expired_at,
         k.store
    from public.user_players up
    join public.players p on p.player_id = up.player_id
    left join public.gift_player_keys k
           on k.game_uid = p.game_uid
          and k.alliance_id is not distinct from (select public.active_alliance())
   where up.user_id = auth.uid()
   order by p.current_name;
$$;

drop function public.gift_member_status();
create function public.gift_member_status()
returns table (
  game_uid bigint,
  name text,
  excluded boolean,
  claims jsonb,
  extra boolean,
  has_key boolean,
  key_expired boolean,
  auto_claim boolean,
  key_store text
)
language sql
stable
security invoker
set search_path = ''
as $$
  select p.game_uid,
         p.name,
         exists (select 1 from public.gift_claim_exclusions x
                  where x.alliance_id = (select public.active_alliance())
                    and x.game_uid = p.game_uid),
         coalesce((select jsonb_object_agg(c.code_id::text, c.status)
                     from public.gift_code_claims c
                    where c.alliance_id = (select public.active_alliance())
                      and c.game_uid = p.game_uid),
                  '{}'::jsonb),
         p.extra,
         exists (select 1 from public.gift_player_keys k
                  where k.alliance_id = (select public.active_alliance())
                    and k.game_uid = p.game_uid),
         exists (select 1 from public.gift_player_keys k
                  where k.alliance_id = (select public.active_alliance())
                    and k.game_uid = p.game_uid
                    and k.expired_at is not null),
         exists (select 1 from public.gift_auto_claim_players o
                  where o.alliance_id = (select public.active_alliance())
                    and o.game_uid = p.game_uid),
         (select k.store from public.gift_player_keys k
           where k.alliance_id = (select public.active_alliance())
             and k.game_uid = p.game_uid)
    from (
      select r.game_uid, r.name, false as extra
        from public.alliance_roster_latest r
       where r.alliance_id = (select public.active_alliance())
      union all
      select e.game_uid, coalesce(e.label, 'UID ' || e.game_uid::text), true
        from public.gift_extra_players e
       where e.alliance_id = (select public.active_alliance())
         and not exists (
           select 1 from public.alliance_roster_latest r
            where r.alliance_id = e.alliance_id and r.game_uid = e.game_uid)
    ) p
   order by p.extra, p.name;
$$;

-- ---------------------------------------------------------------------- grants
revoke execute on function internal.gift_apply_answer(uuid, text, jsonb, text) from public, anon, authenticated;
revoke all on function public.set_gift_player_keys(bigint[], uuid[], text[]) from public, anon, authenticated;
revoke all on function public.save_my_gift_key(bigint, uuid, text) from public, anon, authenticated;
revoke all on function public.my_gift_keys() from public, anon, authenticated;
revoke all on function public.gift_member_status() from public, anon, authenticated;
grant execute on function public.set_gift_player_keys(bigint[], uuid[], text[]) to authenticated, service_role;
grant execute on function public.save_my_gift_key(bigint, uuid, text) to authenticated, service_role;
grant execute on function public.my_gift_keys() to authenticated, service_role;
grant execute on function public.gift_member_status() to authenticated, service_role;

comment on function public.save_my_gift_key(bigint, uuid, text) is
  'Saves the Gift Center key of a character linked to the calling account (0273), with '
  'the store it came from (0361). The key is a store login token: write-only.';
