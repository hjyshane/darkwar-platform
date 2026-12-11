// Narrowing a member table to some ranks and a tower level, for reading and
// for export (Participation, Capital Clash, Server Clash, Frankie).
//
// RANK is the in-game R1-R5 the page already carries. A member whose rank is
// not known is a choice of its own ("?"), never folded into R1.
//
// TOWER LEVEL is the member's current Watchtower (HQ) level, from the roster
// (see memberLevels.ts) — the same number on every page, whatever range the
// page is showing. A level bound LEAVES OUT a member whose level is not known:
// an unknown is not "at least 30". The outcome counts how many went that way,
// so a short table is never read as the whole answer.
//
// Pure, so it is tested alone; the bar that drives it is MemberFilterBar.

/** 1-5 for R1-R5, null for a member whose rank is not known. */
export type RankChoice = number | null;

export interface MemberFilter {
  /** Ranks to keep. Empty keeps every rank, the unknown one included. */
  ranks: readonly RankChoice[];
  /** Inclusive bounds on the tower level; null is no bound. */
  minLevel: number | null;
  maxLevel: number | null;
}

export const NO_MEMBER_FILTER: MemberFilter = { ranks: [], minLevel: null, maxLevel: null };

/** The chips, highest rank first, the unknown one last. */
export const RANK_CHOICES: readonly RankChoice[] = [5, 4, 3, 2, 1, null];

export function hasLevelBound(filter: MemberFilter): boolean {
  return filter.minLevel !== null || filter.maxLevel !== null;
}

export function isFiltering(filter: MemberFilter): boolean {
  return filter.ranks.length > 0 || hasLevelBound(filter);
}

/** The filter with `rank` switched on or off. A new object; the old is kept. */
export function toggleRank(filter: MemberFilter, rank: RankChoice): MemberFilter {
  const ranks = filter.ranks.includes(rank)
    ? filter.ranks.filter((kept) => kept !== rank)
    : [...filter.ranks, rank];
  return { ...filter, ranks };
}

function levelPasses(filter: MemberFilter, level: number | null): boolean {
  if (!hasLevelBound(filter)) return true;
  if (level === null) return false;
  if (filter.minLevel !== null && level < filter.minLevel) return false;
  if (filter.maxLevel !== null && level > filter.maxLevel) return false;
  return true;
}

function rankPasses(filter: MemberFilter, rank: RankChoice): boolean {
  return filter.ranks.length === 0 || filter.ranks.includes(rank);
}

export function matchesMember(
  filter: MemberFilter,
  rank: RankChoice,
  level: number | null,
): boolean {
  return rankPasses(filter, rank) && levelPasses(filter, level);
}

export interface FilterOutcome<Row> {
  /** The rows kept, in the order they came. */
  rows: Row[];
  /** Every row handed in. */
  total: number;
  /** Rows of a chosen rank left out only because their tower level is not
   * known. Zero without a level bound. */
  unknownLevel: number;
}

export function applyMemberFilter<Row>(
  rows: readonly Row[],
  filter: MemberFilter,
  rankOf: (row: Row) => RankChoice,
  levelOf: (row: Row) => number | null,
): FilterOutcome<Row> {
  const kept: Row[] = [];
  let unknownLevel = 0;
  for (const row of rows) {
    if (!rankPasses(filter, rankOf(row))) continue;
    const level = levelOf(row);
    if (levelPasses(filter, level)) {
      kept.push(row);
    } else if (level === null) {
      unknownLevel += 1;
    }
  }
  return { rows: kept, total: rows.length, unknownLevel };
}

/** How many rows hold each rank, for the counts on the chips. */
export function rankCounts<Row>(
  rows: readonly Row[],
  rankOf: (row: Row) => RankChoice,
): Map<RankChoice, number> {
  const counts = new Map<RankChoice, number>();
  for (const row of rows) {
    const rank = rankOf(row);
    counts.set(rank, (counts.get(rank) ?? 0) + 1);
  }
  return counts;
}

/** "R4", or "?" for a rank nobody knows. */
export function rankLabel(rank: RankChoice): string {
  return rank === null ? '?' : `R${rank}`;
}

/** What an officer typed into a level box: a whole number of at least 1, or
 * no bound. Anything else is no bound rather than an error — the box shows
 * what was typed, and the count beside it shows what it did. */
export function parseLevel(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const level = Number(trimmed);
  return level >= 1 ? level : null;
}

/** The filter, short enough for a file name: "R5R4_lv30-55", "lv30+", "".
 * A spreadsheet opened next week should say whom it holds without the page
 * that made it. */
export function filterSlug(filter: MemberFilter): string {
  const parts: string[] = [];
  if (filter.ranks.length > 0) {
    const ordered = RANK_CHOICES.filter((rank) => filter.ranks.includes(rank));
    parts.push(ordered.map((rank) => (rank === null ? 'Rx' : `R${rank}`)).join(''));
  }
  const { minLevel, maxLevel } = filter;
  if (minLevel !== null && maxLevel !== null) {
    parts.push(`lv${minLevel}-${maxLevel}`);
  } else if (minLevel !== null) {
    parts.push(`lv${minLevel}+`);
  } else if (maxLevel !== null) {
    parts.push(`lv1-${maxLevel}`);
  }
  return parts.join('_');
}

/** `base`, with the filter appended when there is one. */
export function exportName(base: string, filter: MemberFilter): string {
  const slug = filterSlug(filter);
  return slug === '' ? base : `${base}-${slug}`;
}
