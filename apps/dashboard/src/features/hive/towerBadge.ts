// The tower level on a hive tile, the way the game marks a base: a small badge
// under the name, dark for a plain level and red for an industry tier (35 and
// up, i1 to i10).
//
// THE TIER IS READ, NOT WORKED OUT. Which levels carry one comes from the
// game's own step table (planner/levels.ts), under the same query key the
// planner and the calculator use, so it is fetched once. Until it arrives, or
// if it never does, a badge shows the plain level: less, but not wrong.

import { useQuery } from '@tanstack/react-query';
import { fetchTiers } from '../planner/data';
import { type Tiers, WATCHTOWER, levelLabel, levelText } from '../planner/levels';

const HOUR = 60 * 60_000;
const NO_TIERS: Tiers = new Map();

export interface TowerBadge {
  /** On the tile: "29", or "i7". The i keeps a tier readable without its
   * colour (NFR-011). */
  text: string;
  /** In the tile's title: "29", or "i7 · 65". */
  full: string;
  /** An industry tier: drawn red. */
  industry: boolean;
}

/** The badge for a member's tower level; none when the level is not known. */
export function towerBadge(tiers: Tiers, level: number | null | undefined): TowerBadge | undefined {
  if (level === null || level === undefined || level <= 0) {
    return undefined;
  }
  const { main, sub } = levelLabel(tiers, WATCHTOWER, level);
  return { text: main, full: levelText(tiers, WATCHTOWER, level), industry: sub !== null };
}

/** `towerBadge` with the game's tiers, for a map that shows levels. */
export function useTowerBadge(
  shown: boolean,
): (level: number | null | undefined) => TowerBadge | undefined {
  const { data } = useQuery({
    queryKey: ['planner-tiers'],
    queryFn: fetchTiers,
    staleTime: HOUR,
    enabled: shown,
  });
  return (level) => (shown ? towerBadge(data ?? NO_TIERS, level) : undefined);
}
