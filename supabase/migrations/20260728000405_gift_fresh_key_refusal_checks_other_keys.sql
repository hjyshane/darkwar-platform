-- 0405: a key refused on the day it was saved stops the sender only when no
-- other key has been taken lately.
--
-- 0357's rule: the Gift Center answering 10006 for a global key saved less than
-- a day ago is not that key running out - it looks like 2026-10-10, when the
-- Gift Center started wanting something new - so the sender stops for everyone
-- until a person checks one request by hand.
--
-- What it caught on 2026-12-18 was one bad key. A member saved a key at
-- 16:57:07Z; auto-claim sent it five seconds later and got 10006; the sender
-- stopped. Seven minutes earlier another character's key had answered `ok`
-- and then E006, so the requests were the right shape: the new key was wrong
-- (the paste box cannot check a key belongs to the character it is saved for).
-- The sender then sat off for about 31 hours.
--
-- Now: if another character's key got a real answer (ok or E006: a request the
-- Gift Center took) in the last 30 minutes, a fresh key's 10006 is that key's
-- own. It is marked expired like any other, the member is told to link again
-- (0379's alert), and the sender goes on. Only when nothing else has been taken
-- in that half hour does the sender stop, as before.
--
-- E004/E005 (code unknown / expired) are not counted as "taken": whether the
-- Gift Center checks the key before the code is not known.
--
-- Not changed: a key older than a day refused is that player's expiry and has
-- never stopped the sender, so a real change at the Gift Center still marks
-- every older key expired one by one. Stopping on a run of refusals across
-- different keys would guard that; it is not built.
--
-- Every UPDATE has a WHERE (hosted pg_safeupdate, 0253; checked by test 254).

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
  v_global boolean;
  v_others_taken boolean;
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
    v_global := coalesce(v_key_store, 'global') = 'global';
    -- Another character's key the Gift Center took in the last half hour: the
    -- requests are still the right shape, so this key is the bad one (0405).
    -- Another character only: the same one may have just changed its key.
    v_others_taken := exists (
      select 1 from public.gift_code_claims c
       where c.status in ('done', 'already')
         and c.finished_at > now() - interval '30 minutes'
         and c.game_uid <> v_claim.game_uid);
    -- A GLOBAL key saved today being refused, with nothing else taken lately:
    -- the Gift Center wants something new, so the sender stops for everyone
    -- (0357). A VN-store key is not proven to be accepted there at all (0361):
    -- its refusal is that player's own.
    v_halt := v_fresh and v_global and not v_others_taken;
    -- Either way not an attempt: the claim goes back as it was, and is sent
    -- again once the key works.
    update public.gift_code_claims
       set status = 'queued', attempt_count = greatest(attempt_count - 1, 0),
           result = p_raw,
           last_error = case
             when v_halt then p_error
             when v_fresh and not v_global
               then 'the Gift Center refused this VN-store key: it may not take VN keys'
             when v_fresh
               then 'the Gift Center refused this new key while taking others: link it again'
             else 'key expired: link it again'
           end
     where claim_id = p_claim_id;
    if v_halt then
      perform internal.set_gift_runner(false,
        coalesce(p_error, '10006') || ' for a key saved less than a day ago, and no other '
        || 'key was taken in the last 30 minutes: the Gift Center may want something new. '
        || 'Check one request by hand before turning the sender on.');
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

comment on function internal.gift_apply_answer(uuid, text, jsonb, text) is
  'Settles one Gift Center answer. A 10006 for a global key saved less than a day ago '
  'stops the sender only when no other character''s key was taken (ok/E006) in the '
  'last 30 minutes; otherwise that key is marked expired (0405).';
