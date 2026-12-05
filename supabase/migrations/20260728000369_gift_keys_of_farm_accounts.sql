-- 0369: farm accounts' gift keys, already saved, are put to use.
--
-- 0368 left one kind of misfiled key where it was: a key a member saved for
-- their own character that is on NONE of our rosters and no saved-ID list of
-- ours - a farm account in somebody else's alliance. Before 0368 the key went
-- under the alliance on screen, which never sends to that character, so it was
-- never used. Since 0368 a NEW save of such a character adds it to that
-- alliance's saved IDs (gift_extra_players), as an invite link does (0363).
-- The owner chose (2026-12-04) to do the same for the keys already saved.
--
-- What this migration CHANGES (internal.gift_list_member_farm_keys, run once
-- below), for each such key, newest first:
--   * the character is added to the saved IDs of the alliance its key is under
--     (that alliance must be ours), labelled with its name, added_by the member
--     who saved the key - so officers see it in their Gift codes list and whose
--     it is;
--   * its claims still waiting under an alliance with no usable key for it move
--     there (internal.gift_rehome_claims, 0368);
--   * codes live now are queued for it there, as a save would (only where that
--     alliance claims automatically).
-- A character with such keys in two of our alliances is listed once, under the
-- newest key; the other copy stays unused. Untouched: keys an officer typed in,
-- invite-link keys (0363 already listed those), keys under an alliance that is
-- no longer ours, and characters on one of our rosters or already a saved ID
-- (0368's business).
--
-- Every UPDATE has a WHERE (hosted pg_safeupdate, 0253; checked by test 254).

create function internal.gift_list_member_farm_keys()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_listed int := 0;
begin
  for r in
    select k.alliance_id, k.game_uid, k.added_by
      from public.gift_player_keys k
      join public.alliances a on a.alliance_id = k.alliance_id and a.is_own
     -- Saved by the account holding that character: a member's own key.
     where exists (select 1
                     from public.user_players up
                     join public.players p on p.player_id = up.player_id
                    where up.user_id = k.added_by and p.game_uid = k.game_uid)
     order by k.updated_at desc, k.alliance_id
  loop
    -- Checked here, not in the loop's query, so a character listed a moment
    -- ago under its newest key is not listed again under an older one.
    continue when exists (select 1 from public.alliance_roster_latest rl
                            join public.alliances a on a.alliance_id = rl.alliance_id and a.is_own
                           where rl.game_uid = r.game_uid);
    continue when exists (select 1 from public.gift_extra_players e
                            join public.alliances a on a.alliance_id = e.alliance_id and a.is_own
                           where e.game_uid = r.game_uid);

    insert into public.gift_extra_players (alliance_id, game_uid, label, added_by)
    select r.alliance_id, r.game_uid, left(p.current_name, 40), r.added_by
      from (select 1) one
      left join lateral (select pl.current_name from public.players pl
                          where pl.game_uid = r.game_uid
                          order by pl.current_name nulls last limit 1) p on true
    on conflict (alliance_id, game_uid) do nothing;

    perform internal.gift_rehome_claims(r.game_uid, r.alliance_id);
    perform internal.gift_auto_enqueue(null, r.alliance_id, r.game_uid);
    v_listed := v_listed + 1;
  end loop;
  return v_listed;
end;
$$;

comment on function internal.gift_list_member_farm_keys() is
  'Adds characters on none of our rosters, whose member-saved gift key sits under one of '
  'our alliances, to that alliance''s saved IDs, so the key is used (0369).';

revoke all on function internal.gift_list_member_farm_keys() from public, anon, authenticated;

select internal.gift_list_member_farm_keys();
