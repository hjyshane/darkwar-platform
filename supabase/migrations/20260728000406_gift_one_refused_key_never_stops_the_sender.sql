-- 0406: one player's refused key never stops the sender. Two different
-- players refused in a row, with nothing taken between, does.
--
-- 0357 stopped the sender for everyone when a global key saved less than a
-- day ago got 10006, and 0405 kept that unless another character's key had
-- been taken in the last half hour. Both guessed at the Gift Center from ONE
-- key, and on 2026-12-20 that guess kept everyone's codes back for hours:
--
--   * One member's key was refused twice (saved 12-18, saved again 12-20).
--     Every other key was being taken.
--   * A stop leaves the claim queued and the key as it was. The queue sends the
--     oldest claim first, so each "Turn on" sent that same claim first, got the
--     same 10006, and stopped again, until the key was a day old.
--   * 0405's half-hour window is empty whenever the sender has nothing else to
--     send, which is exactly when a member links a new key.
--
-- Now the sender asks the other players instead. Any refused key (10006,
-- fresh or old, global or VN) is that player's own: the key is marked expired,
-- the member is told to link again (0379's alert), and the claims for every
-- other player keep going out. Their answers say what kind of failure it was:
--
--   * someone else's key taken (ok or E006): the Gift Center is fine. The
--     refusal is forgotten.
--   * a DIFFERENT player's key refused next, nothing taken between, both
--     within an hour: the Gift Center has probably changed what it wants
--     (2026-10-10). The sender stops, as 0357 meant. The second key is not
--     marked expired and its claim is sent again first after "Turn on" - that
--     is the check by hand.
--
-- The hour keeps two unrelated bad keys, linked days apart while the sender
-- had nothing else to do, from reading as a change. A real change shows up
-- within seconds: a new code goes to every player, one every 5 seconds.
--
-- Turning the sender on or off forgets the refusal (set_gift_runner writes
-- updated_at, and only it does), so "Turn on" after a stop starts clean and
-- cannot loop on the same claim.
--
-- E004/E005 (code unknown / expired) neither count as taken nor as refused:
-- whether the Gift Center checks the key before the code is not known.
--
-- What this gives up: when the Gift Center really has changed, the first
-- player's key is marked expired before the second refusal stops the sender.
-- That one member is told to link again needlessly; linking again clears it.
-- 0405's "fresh key" test is gone: a fresh key's 10006 has been one bad key
-- every time it was seen, and the two-player check covers what it guarded.
--
-- Every UPDATE has a WHERE (hosted pg_safeupdate, 0253; checked by test 254).

alter table internal.gift_runner
  add column refused_game_uid bigint,
  add column refused_at timestamptz;

comment on column internal.gift_runner.refused_game_uid is
  'The player whose key was refused last, while no key has been taken since (0406). '
  'Counts only within an hour and since the sender was last turned on or off.';

create or replace function internal.gift_apply_answer(
  p_claim_id uuid, p_kind text, p_raw jsonb, p_error text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_claim public.gift_code_claims%rowtype;
  v_runner internal.gift_runner%rowtype;
  v_nonanswers int;
  v_key_saved timestamptz;
  v_fresh boolean;
  v_other_refused boolean;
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
    -- A key was taken: the Gift Center is fine, so an earlier refusal was
    -- that player's own (0406).
    update internal.gift_runner
       set consecutive_non_answers = 0, refused_game_uid = null, refused_at = null
     where singleton;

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
    -- (Through the alias r on purpose: test 254 pairs each bare singleton
    -- filter in this source with an UPDATE of this row.)
    select r.* into v_runner from internal.gift_runner r where r.singleton;
    select k.updated_at into v_key_saved
      from public.gift_player_keys k
     where k.alliance_id = v_claim.alliance_id and k.game_uid = v_claim.game_uid;
    v_fresh := coalesce(v_key_saved > now() - interval '1 day', false);
    -- Another player was refused just before this one, and no key has been
    -- taken since: two players at once is the Gift Center, not two keys.
    v_other_refused := v_runner.refused_game_uid is not null
      and v_runner.refused_game_uid <> v_claim.game_uid
      and v_runner.refused_at > now() - interval '1 hour'
      and v_runner.refused_at > v_runner.updated_at;
    -- Either way not an attempt: the claim goes back as it was, and is sent
    -- again once the key works.
    update public.gift_code_claims
       set status = 'queued', attempt_count = greatest(attempt_count - 1, 0),
           result = p_raw,
           last_error = case
             when v_other_refused then p_error
             when v_fresh then 'the Gift Center refused this new key: link it again'
             else 'key expired: link it again'
           end
     where claim_id = p_claim_id;
    if v_other_refused then
      perform internal.set_gift_runner(false,
        coalesce(p_error, '10006') || ' for two different players in a row, with no key '
        || 'taken between: the Gift Center may want something new. The first one''s key '
        || 'was marked expired. Check one request by hand before turning the sender on.');
    else
      update public.gift_player_keys
         set expired_at = now()
       where alliance_id = v_claim.alliance_id and game_uid = v_claim.game_uid;
      update internal.gift_runner
         set consecutive_non_answers = 0,
             refused_game_uid = v_claim.game_uid, refused_at = now()
       where singleton;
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
  'Settles one Gift Center answer. A refused key (10006) is that player''s own and is '
  'marked expired; the sender stops only when a different player is refused next, '
  'within an hour, with no key taken between (0406).';
