-- 0357: a Gift Center key that has run out stops ONE player, not the sender.
--
-- Decided 2026-12-02 (docs/vantera-gap-plan.md 6-4, reversed): members link
-- their key the way Vantera does it. The dashboard shows the official store's
-- own login QR (pay.darkwar-survival.com `getindex.php` -> token), the player
-- scans it with the game's scanner, and `getuser.php?uuid=<token>` answers with
-- the player. That token IS the `uuid` code.php wants (0272). The QR flow runs in
-- the member's browser - the store answers CORS `*` - and saves through
-- save_my_gift_key (0273), so nothing new runs on the server for it.
--
-- A store login lasts about a week (Vantera asks for a rescan weekly; not yet
-- measured here). Until now 10006 ("token expired") switched the whole sender
-- off (0271), which was right on 2026-10-10 when EVERY request was refused. With
-- keys running out weekly it would stop everyone's claims each time one
-- member's key did. Now:
--
--   * gift_player_keys.expired_at: set when the Gift Center answers 10006 for
--     that key, cleared when a new key is saved.
--   * gift_classify: 10006 is 'key_expired' (10020/10022 still stop).
--   * gift_apply_answer('key_expired'): the claim goes back to the queue as it
--     was (not an attempt), the key is marked expired, the sender goes on.
--     EXCEPT when the key was saved less than a day ago: a fresh key refused is
--     not a key running out, it is the Gift Center wanting something new (as on
--     2026-10-10), and that still stops the sender for a person to look.
--   * gift_send_next skips players whose key has expired. Their claims stay
--     queued and go out once a new key is saved - no second Claim needed.
--   * gift_member_status gains key_expired; my_gift_keys gains expired_at.
--
-- Every UPDATE has a WHERE (hosted pg_safeupdate, 0253; checked by test 254).

alter table public.gift_player_keys add column expired_at timestamptz;
grant select (expired_at) on public.gift_player_keys to authenticated;

comment on column public.gift_player_keys.expired_at is
  'When the Gift Center refused this key as expired (10006). Null while it works; '
  'saving a new key clears it (0357).';

-- -------------------------------------------------------------- classification
create or replace function internal.gift_classify(
  p_status int, p_content text, p_timed_out boolean, p_error text)
returns table (kind text, raw jsonb, error text)
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_body jsonb;
  v_code text;
  v_num bigint;
begin
  if p_timed_out or p_status is null then
    return query select 'retry', jsonb_build_object('timed_out', coalesce(p_timed_out, false),
                                                   'error', p_error),
                        coalesce(p_error, 'no answer');
    return;
  end if;

  -- A block, not a verdict on this code: do not retry around it.
  if p_status in (403, 429, 503) then
    return query select 'stop', jsonb_build_object('http_status', p_status,
                                                   'body', left(coalesce(p_content, ''), 500)),
                        'the Gift Center answered HTTP ' || p_status;
    return;
  end if;

  begin
    v_body := p_content::jsonb;
  exception when others then
    return query select 'stop', jsonb_build_object('http_status', p_status,
                                                   'body', left(coalesce(p_content, ''), 500)),
                        'the Gift Center answered something that is not JSON';
    return;
  end;

  if jsonb_typeof(v_body) <> 'object' then
    return query select 'retry', jsonb_build_object('body', v_body), 'unexpected answer shape';
    return;
  end if;

  v_code := v_body ->> 'errorCode';
  if v_code is not null then
    return query select
      case v_code
        when 'ok' then 'done'
        when 'E004' then 'invalid'
        when 'E005' then 'expired'
        when 'E006' then 'already'
        -- E007 (a limit) is left as retry: whether it is per player or for the
        -- code is unknown, and it must not retire the code for everyone.
        else 'retry'
      end,
      v_body,
      case
        when v_code in ('ok', 'E006') then null
        when v_code in ('E004', 'E005', 'E007', 'E009', 'E001', 'E002', 'E003', 'E008')
          then v_code || ': ' || coalesce(v_body ->> 'message', '')
        else 'unrecognised errorCode ' || v_code
      end;
    return;
  end if;

  if (v_body ->> 'code') ~ '^[0-9]{1,9}$' then
    v_num := (v_body ->> 'code')::bigint;
    -- 10006 is "token expired": about THIS player's key (gift_apply_answer
    -- decides whether it is really the key). 10020 too frequent, 10022 account
    -- alert: ours to stop for. 10018 is about this player's id.
    if v_num = 10006 then
      return query select 'key_expired', v_body, v_num || ': ' || coalesce(v_body ->> 'message', '');
      return;
    elsif v_num in (10020, 10022) then
      return query select 'stop', v_body, v_num || ': ' || coalesce(v_body ->> 'message', '');
      return;
    elsif v_num in (10018, 10007) then
      return query select 'retry', v_body, v_num || ': ' || coalesce(v_body ->> 'message', '');
      return;
    end if;
  end if;

  return query select 'retry', v_body, 'unrecognised answer';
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
    select k.updated_at into v_key_saved
      from public.gift_player_keys k
     where k.alliance_id = v_claim.alliance_id and k.game_uid = v_claim.game_uid;
    -- Either way not an attempt: the claim goes back as it was, and is sent
    -- again once the key works.
    update public.gift_code_claims
       set status = 'queued', attempt_count = greatest(attempt_count - 1, 0),
           result = p_raw,
           last_error = case
             when v_key_saved > now() - interval '1 day' then p_error
             else 'key expired: link it again'
           end
     where claim_id = p_claim_id;
    if v_key_saved > now() - interval '1 day' then
      -- A key saved today being refused is not a key running out.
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

-- -------------------------------------------------------------------- sending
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
  order by c.created_at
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

-- ---------------------------------------------- saving a key clears its expiry
create or replace function public.set_gift_player_keys(p_uids bigint[], p_uuids uuid[])
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_alliance uuid := public.active_alliance();
  v_count int := 0;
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

  for i in 1 .. array_length(p_uids, 1) loop
    if p_uids[i] is null or p_uids[i] < 1000000000 then
      raise exception 'a player ID is at least 10 digits' using errcode = '22023';
    end if;
    if p_uuids[i] is null then
      delete from public.gift_player_keys
       where alliance_id = v_alliance and game_uid = p_uids[i];
    else
      insert into public.gift_player_keys (alliance_id, game_uid, player_uuid, added_by)
      values (v_alliance, p_uids[i], p_uuids[i], auth.uid())
      on conflict (alliance_id, game_uid) do update
        set player_uuid = excluded.player_uuid, updated_at = now(), added_by = auth.uid(),
            expired_at = null
        where public.gift_player_keys.alliance_id = v_alliance;
    end if;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

create or replace function public.save_my_gift_key(p_game_uid bigint, p_uuid uuid)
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
  -- Only a character linked to THIS account.
  if not exists (
    select 1
      from public.user_players up
      join public.players p on p.player_id = up.player_id
     where up.user_id = auth.uid() and p.game_uid = p_game_uid
  ) then
    raise exception 'that character is not linked to your account' using errcode = '42501';
  end if;

  insert into public.gift_player_keys (alliance_id, game_uid, player_uuid, added_by)
  values (v_alliance, p_game_uid, p_uuid, auth.uid())
  on conflict (alliance_id, game_uid) do update
    set player_uuid = excluded.player_uuid, updated_at = now(), added_by = auth.uid(),
        expired_at = null
    where public.gift_player_keys.alliance_id = v_alliance;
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
  expired_at timestamptz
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
         k.expired_at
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
  key_expired boolean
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
                    and k.expired_at is not null)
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

revoke execute on function internal.gift_apply_answer(uuid, text, jsonb, text) from public, anon, authenticated;
revoke execute on function internal.gift_send_next() from public, anon, authenticated;
revoke all on function public.my_gift_keys() from public, anon, authenticated;
revoke all on function public.gift_member_status() from public, anon, authenticated;
grant execute on function public.my_gift_keys() to authenticated, service_role;
grant execute on function public.gift_member_status() to authenticated, service_role;
