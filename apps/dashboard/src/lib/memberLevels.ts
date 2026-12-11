import { useQuery } from '@tanstack/react-query';
import { supabase } from './supabase';

/** Each current member's tower (Watchtower / HQ) level, by player id.
 *
 * FROM `member_roster`, which joins through the roster view, so it holds the
 * members the alliance has now and nobody who has left (`players.current_alliance_id`
 * never clears, CLAUDE.md). One row per member: far under PostgREST's 1,000.
 *
 * The event boards carry a rank but no level; this is what lets their member
 * filter (memberFilter.ts) ask for one. A member with no level reading is
 * simply absent from the map — not a level of zero.
 */
export async function fetchMemberLevels(): Promise<ReadonlyMap<string, number>> {
  const { data, error } = await supabase
    .from('member_roster')
    .select('player_id, hq_level')
    .limit(500);
  if (error) {
    // The roster's gate turns some readers away with nothing; that is "no
    // level known", which the filter bar says, not an error page.
    if (error.code === '42501') {
      return new Map();
    }
    throw new Error(`tower level query failed: ${error.message}`);
  }
  const levels = new Map<string, number>();
  for (const row of data ?? []) {
    if (row.player_id !== null && row.hq_level !== null) {
      levels.set(row.player_id, row.hq_level);
    }
  }
  return levels;
}

export function useMemberLevels() {
  return useQuery({
    queryKey: ['member-levels'],
    queryFn: fetchMemberLevels,
    // A level changes when somebody upgrades, not by the minute.
    staleTime: 5 * 60_000,
  });
}
