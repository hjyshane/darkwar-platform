-- 0368: a member's Gift Center key is filed where the character is.
--
-- Codes go out per alliance: gift_auto_enqueue (0360) and enqueue_gift_claims
-- (0255) take an alliance's latest roster plus its saved IDs
-- (gift_extra_players), and the sender (0357) looks the key up under the
-- claim's alliance. But save_my_gift_key (0273, 0361) filed the key under the
-- alliance ON SCREEN. A CBFW member saving the key of their alt in our other
-- alliance ACE got (CBFW, alt): ACE has no key for the alt, CBFW never targets
-- it, so it was never used - while my_gift_keys, joining on the alliance on
-- screen too, told them "key saved". (Found 2026-12-04, checked in a throwaway
-- database; several characters in the SAME alliance already worked.)
--
--   * internal.gift_key_home(uid, screen): where a member's key for that
--     character belongs. The own alliance whose latest roster holds it (the
--     primary first); else an own alliance that already keeps it as a saved
--     ID (the one on screen first); else the alliance on screen.
--   * save_my_gift_key files the key there. When that alliance's roster does
--     not hold the character (a farm account in someone else's alliance), it is
--     added to that alliance's saved IDs first, as an invite link does (0363)
--     - first, so the key's auto-claim trigger (0358) already finds it.
--   * my_gift_keys reads each character's key from that same place, so "key
--     saved" means a key that is used. It gains alliance_code (that alliance's
--     tag) and alliance_on_screen, so the page can say where it is sent from.
--   * remove_my_gift_key is NOT changed: since 0273 it deletes the character's
--     key in every alliance, which is already right.
--   * Claims follow the key (internal.gift_rehome_claims; Codex review on
--     #712). A claim is unique per (code, player), not per alliance, and the
--     sender takes the key from the claim's alliance. So a claim still QUEUED
--     under an alliance with no usable key for that player (none, or expired)
--     is never sent, and blocks the alliance holding the key from queuing that
--     code at all (0360 only re-queues its own alliance's row). Saving a key
--     and moving one both move such claims to where the key now is. Finished,
--     failed, cancelled and in-flight claims stay where they are.
--
-- What this migration MOVES (internal.gift_refile_member_keys, run once below):
-- a key that a member saved for their own character (added_by holds that
-- character in user_players), under an alliance whose latest roster and saved
-- IDs do not hold it - so a key nothing sends with - is moved to the own
-- alliance gift_key_home names, ONLY when that alliance has no key for the
-- character yet, together with that character's claims still waiting under an
-- alliance without a usable key. Codes live now are then queued for it there,
-- as a save would (only where that alliance claims automatically). Nothing else
-- moves: a
-- copy whose target already has a key stays where it is, unused; a key whose
-- character is on no own roster and no saved-ID list stays too (that is the
-- owner's call, docs/runbooks/gift-codes.md has the counting query). Keys an
-- officer typed in (set_gift_player_keys) and invite-link keys are untouched.
--
-- Every UPDATE has a WHERE (hosted pg_safeupdate, 0253; checked by test 254).

-- -------------------------------------------------------- where a key belongs
create function internal.gift_key_home(p_game_uid bigint, p_screen uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    -- An own alliance whose latest roster holds the character. Two rosters
    -- can both hold it while one of them is stale: the primary wins, then
    -- the roster captured last.
    (select r.alliance_id
       from public.alliance_roster_latest r
       join public.alliances a on a.alliance_id = r.alliance_id and a.is_own
      where r.game_uid = p_game_uid
      order by (r.alliance_id = public.primary_own_alliance()) desc nulls last,
               r.captured_at desc, r.alliance_id
      limit 1),
    -- An own alliance that already keeps it as a saved ID: where it is sent
    -- from today, so saving again does not start a second list.
    (select e.alliance_id
       from public.gift_extra_players e
       join public.alliances a on a.alliance_id = e.alliance_id and a.is_own
      where e.game_uid = p_game_uid
      order by (e.alliance_id = p_screen) desc nulls last, e.created_at, e.alliance_id
      limit 1),
    p_screen);
$$;

comment on function internal.gift_key_home(bigint, uuid) is
  'The alliance a member''s Gift Center key for this character is filed under (0368): '
  'the own alliance whose latest roster holds it (primary first), else an own alliance '
  'keeping it as a saved ID (p_screen first), else p_screen.';

-- ------------------------------------------------------- claims follow the key
create function internal.gift_rehome_claims(p_game_uid bigint, p_to uuid)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count int;
begin
  -- Only what is still waiting, and only from an alliance that could never
  -- send it: no key there for this player, or one the Gift Center refused.
  update public.gift_code_claims c
     set alliance_id = p_to
   where c.game_uid = p_game_uid
     and c.status = 'queued'
     and c.alliance_id is distinct from p_to
     and not exists (select 1 from public.gift_player_keys k
                      where k.alliance_id = c.alliance_id
                        and k.game_uid = c.game_uid
                        and k.expired_at is null);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

comment on function internal.gift_rehome_claims(bigint, uuid) is
  'Moves a player''s still-queued gift claims to p_to from alliances holding no usable '
  'key for them, where they could never be sent (0368). Finished claims stay.';

-- ------------------------------------------------------------------- saving
create or replace function public.save_my_gift_key(
  p_game_uid bigint, p_uuid uuid, p_store text default 'global')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
  v_alliance uuid;
begin
  if auth.uid() is null then
    raise exception 'sign in first' using errcode = '42501';
  end if;
  if p_uuid is null then
    raise exception 'a key is required' using errcode = '22023';
  end if;
  if coalesce(p_store, 'global') not in ('global', 'vn') then
    raise exception 'a store is global or vn' using errcode = '22023';
  end if;
  -- Only a character linked to THIS account.
  select p.current_name into v_name
    from public.user_players up
    join public.players p on p.player_id = up.player_id
   where up.user_id = auth.uid() and p.game_uid = p_game_uid
   limit 1;
  if not found then
    raise exception 'that character is not linked to your account' using errcode = '42501';
  end if;

  v_alliance := internal.gift_key_home(p_game_uid, public.active_alliance());
  if v_alliance is null then
    raise exception 'no alliance on screen' using errcode = '22023';
  end if;

  -- Not on that alliance's roster: a saved ID there, so its codes reach it.
  insert into public.gift_extra_players (alliance_id, game_uid, label, added_by)
  select v_alliance, p_game_uid, left(v_name, 40), auth.uid()
   where not exists (select 1 from public.alliance_roster_latest r
                      where r.alliance_id = v_alliance and r.game_uid = p_game_uid)
  on conflict (alliance_id, game_uid) do nothing;

  insert into public.gift_player_keys (alliance_id, game_uid, player_uuid, added_by, store)
  values (v_alliance, p_game_uid, p_uuid, auth.uid(), coalesce(p_store, 'global'))
  on conflict (alliance_id, game_uid) do update
    set player_uuid = excluded.player_uuid, updated_at = now(), added_by = auth.uid(),
        expired_at = null, store = excluded.store
    where public.gift_player_keys.alliance_id = v_alliance;

  -- Codes still waiting under another alliance with no usable key (the one the
  -- character left, an expired key being linked again) are sent with this one.
  perform internal.gift_rehome_claims(p_game_uid, v_alliance);
end;
$$;

comment on function public.save_my_gift_key(bigint, uuid, text) is
  'Saves the Gift Center key of a character linked to the calling account (0273), with '
  'the store it came from (0361), under the alliance that sends that character''s codes '
  '(0368, internal.gift_key_home). The key is a store login token: write-only.';

-- ------------------------------------------------------------------ reading
drop function public.my_gift_keys();
create function public.my_gift_keys()
returns table (
  game_uid bigint,
  name text,
  has_key boolean,
  updated_at timestamptz,
  expired_at timestamptz,
  store text,
  alliance_code text,
  alliance_on_screen boolean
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
         k.store,
         coalesce(a.current_code, a.current_name),
         h.alliance_id is not distinct from s.alliance_id
    from public.user_players up
    join public.players p on p.player_id = up.player_id
    cross join (select public.active_alliance() as alliance_id) s
    cross join lateral (
      select internal.gift_key_home(p.game_uid, s.alliance_id) as alliance_id
    ) h
    left join public.alliances a on a.alliance_id = h.alliance_id
    left join public.gift_player_keys k
           on k.alliance_id = h.alliance_id and k.game_uid = p.game_uid
   where up.user_id = auth.uid()
   order by p.current_name;
$$;

comment on function public.my_gift_keys() is
  'The calling account''s characters and whether each has a Gift Center key where its '
  'codes are sent from (0368): never the key itself. alliance_code names that alliance.';

-- --------------------------------------------------- keys filed in the wrong place
create function internal.gift_refile_member_keys()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_moved int := 0;
begin
  for r in
    select k.alliance_id as from_alliance, k.game_uid,
           internal.gift_key_home(k.game_uid, k.alliance_id) as to_alliance
      from public.gift_player_keys k
     -- Saved by the account holding that character: a member's own key.
     where exists (select 1
                     from public.user_players up
                     join public.players p on p.player_id = up.player_id
                    where up.user_id = k.added_by and p.game_uid = k.game_uid)
       -- And never sent with where it is.
       and not exists (select 1 from public.alliance_roster_latest rl
                        where rl.alliance_id = k.alliance_id and rl.game_uid = k.game_uid)
       and not exists (select 1 from public.gift_extra_players e
                        where e.alliance_id = k.alliance_id and e.game_uid = k.game_uid)
     order by k.updated_at desc
  loop
    continue when r.to_alliance is null or r.to_alliance = r.from_alliance;
    -- Never over a key the target already has.
    continue when exists (select 1 from public.gift_player_keys t
                           where t.alliance_id = r.to_alliance and t.game_uid = r.game_uid);
    update public.gift_player_keys
       set alliance_id = r.to_alliance
     where alliance_id = r.from_alliance and game_uid = r.game_uid;
    -- Its waiting claims go with it, then what a save there would have queued
    -- (moving the row is not a save, so the key trigger does not fire).
    perform internal.gift_rehome_claims(r.game_uid, r.to_alliance);
    perform internal.gift_auto_enqueue(null, r.to_alliance, r.game_uid);
    v_moved := v_moved + 1;
  end loop;
  return v_moved;
end;
$$;

comment on function internal.gift_refile_member_keys() is
  'Moves member-saved Gift Center keys that nothing sends with to the alliance '
  'gift_key_home names, only where it has no key for that character yet (0368).';

-- ---------------------------------------------------------------------- grants
revoke all on function internal.gift_key_home(bigint, uuid) from public, anon, authenticated;
revoke all on function internal.gift_refile_member_keys() from public, anon, authenticated;
revoke all on function internal.gift_rehome_claims(bigint, uuid) from public, anon, authenticated;
revoke all on function public.save_my_gift_key(bigint, uuid, text) from public, anon, authenticated;
revoke all on function public.my_gift_keys() from public, anon, authenticated;
grant execute on function public.save_my_gift_key(bigint, uuid, text) to authenticated, service_role;
grant execute on function public.my_gift_keys() to authenticated, service_role;

-- ------------------------------------------------------------------ the move
select internal.gift_refile_member_keys();
