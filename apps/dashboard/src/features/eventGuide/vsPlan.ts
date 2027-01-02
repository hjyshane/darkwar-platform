import { DUEL, SURVIVAL, type ScoreSource, scoresOf } from './guide';
import type { ScoreItemMap } from './scoreItems';
import { type ItemRef, itemRefKey } from './sections/itemRef';

/** Same keys as the upgrade planner, with no account data in the address. */
export type VsStock = ReadonlyMap<string, { owned: number; reserve: number }>;

export interface VsRow {
  key: string;
  item: ItemRef;
  duel: ScoreSource;
  prep: ScoreSource | null;
}

const whole = (value: number) => Number.isSafeInteger(value) && value >= 0;
const positive = (value: number) => whole(value) && value > 0;

/** Only an officer's item mapping AND a matching client payment unit qualify.
 * Drop ambiguous items rather than budget the same stock twice or pick a rate
 * from two different actions. The guide's VS text match alone is insufficient. */
function mappedRows(scores: ScoreSource[], mappings: ScoreItemMap) {
  const byItem = new Map<string, { item: ItemRef; score: ScoreSource } | null>();
  for (const score of scores) {
    const mapping = mappings.get(score.score_id);
    if (!mapping) continue;
    const item = mapping.item_ref;
    if ((item.kind !== 'item' && item.kind !== 'resource') || !item.id.trim()) continue;
    const key = itemRefKey(item);
    if (
      byItem.has(key) ||
      mapping.assumedUnit ||
      !positive(mapping.per) ||
      mapping.per !== score.per_value ||
      !positive(score.points)
    ) {
      byItem.set(key, null);
    } else byItem.set(key, { item, score });
  }
  return byItem;
}

export function duelMaterials(
  scores: readonly ScoreSource[],
  mappings: ScoreItemMap,
  duelId: string,
  prepId: string | null,
): VsRow[] {
  const prep = mappedRows(prepId === null ? [] : scoresOf(scores, SURVIVAL, prepId), mappings);
  const rows: VsRow[] = [];
  for (const [key, entry] of mappedRows(scoresOf(scores, DUEL, duelId), mappings)) {
    if (!entry) continue;
    const { item, score: duel } = entry;
    const other = prep.get(key)?.score;
    const match =
      other &&
      other.per_value === duel.per_value &&
      (other.score_id === duel.score_id ||
        (duel.action?.trim() && duel.action.trim() === other.action?.trim()));
    rows.push({ key, item, duel, prep: match ? other : null });
  }
  return rows;
}

export interface VsInput {
  key: string;
  owned: number;
  reserve: number;
  /** Item units in one paid action. */
  per: number;
  points: number;
  /** Same action and item, different event and rate. */
  prepPoints: number | null;
}

export interface VsPlan {
  kind: 'plan';
  duel: number;
  prep: number | null;
  short: number;
  excess: number;
  rows: { used: number; left: number; points: number }[];
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

/** Find the smallest achievable Duel gain >= need. Try the preferred item
 * first, in ascending quantities. Retaining the first solution for each gain
 * therefore also minimizes consumption of that item. For the rest start with
 * the highest rates, which often finds an exact solution immediately.
 *
 * Each suffix can pay at most its stock and only multiples of its GCD. These
 * bounds skip impossible branches. Cap work, never scale down scores or pass
 * off an unfinished search as optimal. Memory depends on rows, not points. */
function choose(
  need: number,
  inputs: readonly VsInput[],
  limits: number[],
  preferred: string | null,
): number[] | null {
  const quantities = inputs.map(() => 0);
  if (need === 0) return quantities;
  const rows = inputs
    .map((item, index) => ({
      index,
      points: item.points,
      limit: limits[index] ?? 0,
      save: item.key === preferred,
      capacity: 0,
      step: 0,
    }))
    .filter((row) => row.limit > 0)
    .sort((a, b) => Number(b.save) - Number(a.save) || b.points - a.points);
  let capacity = 0;
  let step = 0;
  for (const row of [...rows].reverse()) {
    capacity += row.limit * row.points;
    step = gcd(step, row.points);
    row.capacity = capacity;
    row.step = step;
  }
  if (capacity <= need) return limits;
  let best: number[] | null = null;
  let excess = Number.POSITIVE_INFINITY;
  let budget = 150_000;
  function visit(i: number, remaining: number): void {
    if (--budget < 0) return;
    if (remaining <= 0) {
      if (-remaining < excess) {
        best = quantities.slice();
        excess = -remaining;
      }
      return;
    }
    const row = rows[i];
    if (!row || row.capacity < remaining) return;
    const lowerBound = (row.step - (remaining % row.step)) % row.step;
    if (lowerBound >= excess) return;

    const next = rows[i + 1];
    const low = Math.max(0, Math.ceil((remaining - (next?.capacity ?? 0)) / row.points));
    const high = Math.min(row.limit, Math.ceil(remaining / row.points));
    // With two rows left, the last row can fill the gap for every count in
    // [low, high]. The excess repeats after one period, except for the high
    // endpoint where this row alone may already exceed the target.
    const period = next && !rows[i + 2] ? next.points / row.step : high - low;
    const last = Math.min(high - low, period);
    for (let n = 0; n <= last && excess > lowerBound && budget >= 0; n++) {
      const count = row.save ? low + n : high - n;
      quantities[row.index] = count;
      visit(i + 1, remaining - count * row.points);
    }
    quantities[row.index] = 0;
  }
  visit(0, need);
  return budget < 0 ? null : best;
}

export function optimizeVs(
  current: number,
  target: number,
  inputs: readonly VsInput[],
  preferred: string | null = null,
): VsPlan | { kind: 'invalid' } | { kind: 'large' } {
  if (!whole(current) || !whole(target)) return { kind: 'invalid' };
  const need = Math.max(0, target - current);
  const seen = new Set<string>();
  const limits: number[] = [];
  let max = 0;
  for (const row of inputs) {
    const { key, owned, reserve, points, per, prepPoints } = row;
    if (
      seen.has(key) ||
      !whole(owned) ||
      !whole(reserve) ||
      !positive(per) ||
      !positive(points) ||
      (prepPoints !== null && !positive(prepPoints))
    )
      return { kind: 'invalid' };
    seen.add(key);
    // Extra stock past the first crossing can never improve a solution.
    const limit = Math.min(
      Math.floor(Math.max(0, owned - reserve) / per),
      Math.ceil(need / points),
    );
    max += limit * points;
    if (!whole(max)) return { kind: 'large' };
    limits.push(limit);
  }
  const counts = choose(need, inputs, limits, preferred);
  if (!counts) return { kind: 'large' };
  let duel = 0;
  let prep: number | null = null;
  const rows = inputs.map((row, i) => {
    const count = counts[i] ?? 0;
    const used = count * row.per;
    const points = count * row.points;
    duel += points;
    if (row.prepPoints !== null) prep = (prep ?? 0) + count * row.prepPoints;
    return { used, left: row.owned - used, points };
  });
  if (!whole(current + duel) || (prep !== null && !whole(prep))) return { kind: 'large' };
  return {
    kind: 'plan',
    duel,
    prep,
    short: Math.max(0, need - duel),
    excess: Math.max(0, duel - need),
    rows,
  };
}
