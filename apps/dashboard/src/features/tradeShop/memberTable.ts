// The Merchant builder's two tables — the member list and a team's seats —
// as rows the shared sort and search can work on (owner, 2026-12-11: every
// table on the dashboard sorts and filters).
import { type SortState, searchRows } from '../../lib/tableControls';
import { type Candidate, type Seat, TIER_ORDER, type Tier, isI5 } from './tradeShop';

/** Higher is more often there, so the first click on the column (descending,
 * like every sort here) puts the almost-always on top and unknown below new. */
export const tierScore = (tier: Tier): number => TIER_ORDER.length - TIER_ORDER.indexOf(tier);

export interface MemberRow {
  playerId: string;
  name: string;
  tier: Tier;
  tierScore: number;
  /** Watched days they were seen on, out of the alliance's watched days. */
  seen: number;
  hq: number | null;
  arena: number | null;
  absent: boolean;
  /** The team's number from 1, or null in none: unplaced sort last. */
  team: number | null;
  i5: boolean;
}

export function memberRows(input: {
  candidates: readonly Candidate[];
  tiers: ReadonlyMap<string, Tier>;
  covered: readonly string[];
  absent: ReadonlySet<string>;
  seats: readonly Seat[];
}): MemberRow[] {
  const covered = new Set(input.covered);
  const teamOf = new Map(input.seats.map((s) => [s.playerId, s.team + 1]));
  return input.candidates.map((c) => {
    const tier = input.tiers.get(c.playerId) ?? 'unknown';
    return {
      playerId: c.playerId,
      name: c.name,
      tier,
      tierScore: tierScore(tier),
      seen: c.windowDates.filter((d) => covered.has(d)).length,
      hq: c.hqLevel,
      arena: c.arenaPower,
      absent: input.absent.has(c.playerId),
      team: teamOf.get(c.playerId) ?? null,
      i5: isI5(c),
    };
  });
}

/** The member list opens the way the planner reads it: most often there
 * first, strongest first within that. */
export const MEMBER_SORT: readonly SortState[] = [
  { key: 'tierScore', direction: 'desc' },
  { key: 'arena', direction: 'desc' },
];

export interface MemberFilter {
  query: string;
  /** Empty = every tier. */
  tiers: readonly Tier[];
  i5Only: boolean;
  unplacedOnly: boolean;
  absentOnly: boolean;
}

export const NO_MEMBER_FILTER: MemberFilter = {
  query: '',
  tiers: [],
  i5Only: false,
  unplacedOnly: false,
  absentOnly: false,
};

/** Whether anything besides the search box narrows the list — what the count
 * beside the box needs to know to say "12 of 84" rather than "84". */
export const chipsOn = (f: MemberFilter): boolean =>
  f.tiers.length > 0 || f.i5Only || f.unplacedOnly || f.absentOnly;

export const isFiltering = (f: MemberFilter): boolean => f.query.trim() !== '' || chipsOn(f);

export function toggleTier(f: MemberFilter, tier: Tier): MemberFilter {
  return {
    ...f,
    tiers: f.tiers.includes(tier) ? f.tiers.filter((x) => x !== tier) : [...f.tiers, tier],
  };
}

export function filterMembers(rows: readonly MemberRow[], f: MemberFilter): MemberRow[] {
  return searchRows(rows, f.query, ['name']).filter(
    (row) =>
      (f.tiers.length === 0 || f.tiers.includes(row.tier)) &&
      (!f.i5Only || row.i5) &&
      (!f.unplacedOnly || row.team === null) &&
      (!f.absentOnly || row.absent),
  );
}

export function tierCounts(rows: readonly MemberRow[]): Map<Tier, number> {
  const counts = new Map<Tier, number>();
  for (const row of rows) counts.set(row.tier, (counts.get(row.tier) ?? 0) + 1);
  return counts;
}
