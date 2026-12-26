import { useQuery } from '@tanstack/react-query';
import { type Translate, english } from '../../lib/i18n/core';
import { type RankPeriod, rankPeriodReadingEnds, useRecentRankPeriods } from '../../lib/rankPeriod';
import { supabase } from '../../lib/supabase';
import type { RosterRow } from './RosterTable';

/** Which period's rank the Members table shows.
 *
 * `member_roster` carries the rank of the NEWEST period anybody built,
 * finished or not (0281). Rank Rebuild defaults to the period in progress, so
 * one press of it after 11-30 swapped the finished 11-16 → 11-29 answer on the
 * Members tab for the fortnight that had just opened — graded before any of
 * its weekly readings existed. The owner asked (2026-12-02) for the table to
 * show the last FINISHED period by default, and any other on request.
 *
 * Done here rather than by reversing 0281 in SQL: the player page, the
 * Discord report and `member_roster_current` all read `player_current_rank`,
 * and only this screen was asked about. The rank columns are swapped for the
 * chosen period's answer from `rank_period_latest`; everything else on the
 * row (power, today's donation, presence) is the live roster, as before.
 */

/** One member's answer for one period, at its newest scoring version. */
export interface PeriodRank {
  player_id: string;
  tier: string | null;
  activity_score: number | null;
  below_minimum: boolean | null;
  computed_at: string;
}

/** How far back the picker reaches: twelve periods is about half a year of
 * fortnights, which is past any argument about a rank anybody still has. */
export const MEMBER_PERIOD_COUNT = 12;

/** A period's start as the picker keys it. The database prints `+00:00`, the
 * browser `.000Z`; both go through Date so the two spellings compare equal. */
export function periodKey(at: Date | string): string {
  return new Date(at).toISOString();
}

/** The newest period that has FINISHED and been built.
 *
 * Read from the table rather than worked out from the period list, so it runs
 * beside that list instead of after it — one fewer round trip in front of the
 * table. `period_end` travels with every row (0316, backfilled), so "finished"
 * is the period's own recorded end and not a fortnight assumed.
 *
 * Null when nothing finished has been built: a young alliance, or a reader the
 * member-only policy turns away (zero rows, not an error).
 */
export async function fetchNewestFinishedPeriod(now: Date): Promise<string | null> {
  const { data, error } = await supabase
    .from('rank_period_snapshots')
    .select('period_start')
    .lte('period_end', now.toISOString())
    .order('period_start', { ascending: false })
    .limit(1);
  if (error) {
    if (error.code === '42501') {
      return null;
    }
    throw new Error(`finished period query failed: ${error.message}`);
  }
  const found = data?.[0]?.period_start;
  return found === undefined ? null : periodKey(found);
}

/** Every member's answer for one period. The view, not the table: a rebuilt
 * period holds a row per scoring version and the table would show people
 * twice. One row a member, so the 1,000-row cap is nowhere near. */
export async function fetchPeriodRanks(start: string): Promise<PeriodRank[]> {
  const { data, error } = await supabase
    .from('rank_period_latest')
    .select('player_id, tier, activity_score, below_minimum, computed_at')
    .eq('period_start', start);
  if (error) {
    if (error.code === '42501') {
      return [];
    }
    throw new Error(`period rank query failed: ${error.message}`);
  }
  return (data ?? []) as PeriodRank[];
}

/** The roster with its rank columns taken from one period.
 *
 * A member the period has no row for — joined after it, or never measured —
 * gets no rank rather than keeping the newest one: a figure from a different
 * fortnight under this period's heading would be the bug this file fixes.
 * `assigned_rank` is left alone; a hand-set rank is not a period's answer.
 */
export function overlayPeriodRanks(
  rows: readonly RosterRow[],
  ranks: readonly PeriodRank[],
): RosterRow[] {
  const byPlayer = new Map(ranks.map((rank) => [rank.player_id, rank]));
  return rows.map((row) => {
    const rank = byPlayer.get(row.player_id);
    return {
      ...row,
      computed_rank: rank?.tier ?? null,
      rank_score: rank?.activity_score ?? null,
      below_minimum: rank?.below_minimum ?? false,
    };
  });
}

/** What to say when the chosen period's ranks could not be read, or null.
 *
 * Two cases that look alike and are not. With nothing cached, the screen
 * falls back to the newest period worked out, and `fallback` says where the
 * figures now come from. With an earlier answer for this period still cached
 * — a failed refresh, React Query keeps the old data beside the error — the
 * figures ARE the chosen period's, only possibly stale, and claiming they
 * came from another period would be the false statement (#691 review).
 *
 * `fallback` is a whole sentence the caller has already translated.
 */
export function periodFailureNote(
  error: Error | null,
  cached: boolean,
  fallback: string,
  t: Translate = english,
): string | null {
  if (error === null) {
    return null;
  }
  return cached
    ? t("Could not refresh that period's ranks: {error}. Showing what was loaded for it earlier.", {
        error: error.message,
      })
    : t("Could not load that period's ranks: {error}. {fallback}", {
        error: error.message,
        fallback,
      });
}

/** What the chosen period's answer is worth.
 *
 * - `running`: the period has not ended; later weekly readings are missing.
 * - `partial`: it has ended, but was last built before its final weekly
 *   reading (00:00Z on the closing Monday), so that week reads as nothing.
 * - `final`: built after every reading — the answer the period will keep.
 * - `unbuilt`: nobody has worked it out.
 */
export type PeriodState = 'running' | 'partial' | 'final' | 'unbuilt';

export interface PeriodStatus {
  state: PeriodState;
  builtAt: Date | null;
  lastReading: Date | null;
}

export function periodStatus(
  period: { start: Date; end: Date },
  ranks: readonly PeriodRank[],
  now: Date,
): PeriodStatus {
  const readings = rankPeriodReadingEnds(period.start, period.end);
  const lastReading = readings[readings.length - 1] ?? null;
  const builtAt =
    ranks.length === 0
      ? null
      : new Date(Math.max(...ranks.map((rank) => Date.parse(rank.computed_at))));
  if (builtAt === null) {
    return { state: 'unbuilt', builtAt, lastReading };
  }
  if (period.end.getTime() > now.getTime()) {
    return { state: 'running', builtAt, lastReading };
  }
  if (lastReading !== null && builtAt.getTime() < lastReading.getTime()) {
    return { state: 'partial', builtAt, lastReading };
  }
  return { state: 'final', builtAt, lastReading };
}

/** The picker's list: the periods the database resolves, plus the default
 * when it is not among them (older than the list reaches, or built under
 * bounds that were since changed by hand). Newest first. */
export function periodOptions(
  periods: readonly RankPeriod[],
  newestFinished: string | null,
): RankPeriod[] {
  if (newestFinished === null || periods.some((p) => periodKey(p.start) === newestFinished)) {
    return [...periods];
  }
  const start = new Date(newestFinished);
  // Its end is not in hand here; a fortnight is what every period without a
  // hand-set override is, and the label only prints the dates.
  const extra: RankPeriod = {
    start,
    end: new Date(start.getTime() + 14 * 86_400_000),
    overridden: false,
    inProgress: false,
  };
  return [...periods, extra].sort((a, b) => b.start.getTime() - a.start.getTime());
}

/** The period the table opens on: the newest finished one that was built,
 * else the newest period at all (a young alliance has only the running one). */
export function defaultPeriod(
  periods: readonly RankPeriod[],
  newestFinished: string | null,
): string | null {
  if (newestFinished !== null) {
    return newestFinished;
  }
  const first = periods[0];
  return first === undefined ? null : periodKey(first.start);
}

/** Everything the Members tab and the player page need to show one period's
 * rank. Both pages share the queries, so the second to open is free.
 *
 * `allowed` is whether this reader can see rank figures at all: false for a
 * viewer or a signed-out reader (rank figures are member-only, and
 * `recent_rank_periods` is for signed-in users), undefined while the session
 * is still loading. False makes the result `unavailable` at once, and the
 * page shows what it already had — which for such a reader has no rank anyway.
 */
export function useMemberRankPeriod(chosen: string | null, allowed: boolean | undefined = true) {
  const enabled = allowed === true;
  const periods = useRecentRankPeriods(MEMBER_PERIOD_COUNT, enabled);
  const newest = useQuery({
    queryKey: ['rank-period-newest-finished'],
    queryFn: () => fetchNewestFinishedPeriod(new Date()),
    enabled,
  });
  // A failed lookup of the default is not a failed screen: fall back to the
  // newest period, which is what the table showed before there was a choice.
  const newestFinished = newest.error === null ? (newest.data ?? null) : null;
  const newestSettled = newest.data !== undefined || newest.error !== null;
  const options = periods.data === undefined ? [] : periodOptions(periods.data, newestFinished);
  const start =
    chosen ??
    (periods.data === undefined || !newestSettled
      ? null
      : defaultPeriod(periods.data, newestFinished));
  const ranks = useQuery({
    queryKey: ['rank-period-ranks', start],
    queryFn: () => fetchPeriodRanks(start as string),
    enabled: enabled && start !== null,
  });
  const period = options.find((p) => periodKey(p.start) === start);
  const unavailable = allowed === false || periods.error !== null;
  return {
    options,
    start,
    newestFinished,
    period,
    ranks: ranks.data,
    error: ranks.error,
    status:
      period === undefined || ranks.data === undefined
        ? null
        : periodStatus(period, ranks.data, new Date()),
    unavailable,
    // Settled: either there is nothing to choose from, or the chosen period's
    // answer is in hand. Until then the table waits rather than drawing the
    // newest-built ranks and swapping them a moment later.
    ready:
      unavailable ||
      (periods.data !== undefined && newestSettled && start === null) ||
      ranks.data !== undefined ||
      ranks.error !== null,
  };
}
