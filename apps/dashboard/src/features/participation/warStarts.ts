// When the Soul Stone war starts (2026-12-11), for the war-hours column on
// who to count on (activity.ts says why the hours are the war's own).
//
// The war has no single start. The record screens (0388, `furnace_fury_wars`)
// put the season group's 12-08 battles at 04:00, 13:00 and 22:00 UTC, and
// CBFW fought at 13:00 on 12-01 and 04:00 on 12-08. So the screen offers every
// start seen lately — this alliance's and the rest of the group's, which is
// what an officer weighs when choosing a time to avoid — and opens on the one
// this alliance last fought at.

import { supabase } from '../../lib/supabase';

/** How far back to look for starts: four weekly wars, and a day to spare. */
const LOOKBACK_DAYS = 29;

export interface WarStarts {
  /** The UTC hours wars started at lately, earliest hour first. */
  starts: number[];
  /** The UTC hour this alliance's latest war started at; null when none of
   * its wars is recorded. */
  last: number | null;
}

export function utcHour(at: string): number {
  return new Date(at).getUTCHours();
}

/** The starts from this alliance's wars, newest first (as
 * `furnace_fury_war_history` returns them), and every war's start lately. */
export function warStartsFrom(
  ours: readonly { started_at: string }[],
  lately: readonly { started_at: string }[],
): WarStarts {
  const newest = ours[0];
  const last = newest === undefined ? null : utcHour(newest.started_at);
  const hours = new Set(lately.map((row) => utcHour(row.started_at)));
  if (last !== null) hours.add(last);
  return { starts: [...hours].sort((a, b) => a - b), last };
}

export async function fetchWarStarts(now: Date): Promise<WarStarts> {
  const since = new Date(now.getTime() - LOOKBACK_DAYS * 86_400_000).toISOString();
  const [ours, lately] = await Promise.all([
    supabase.rpc('furnace_fury_war_history'),
    supabase.from('furnace_fury_wars').select('started_at').gte('started_at', since),
  ]);
  if (ours.error) {
    throw new Error(`war history query failed: ${ours.error.message}`);
  }
  if (lately.error) {
    throw new Error(`war times query failed: ${lately.error.message}`);
  }
  return warStartsFrom(ours.data ?? [], lately.data ?? []);
}

/** "04:00" for 4. */
export function startLabel(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`;
}
