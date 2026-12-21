import type { EventGuide } from './data';
import { DUEL, SURVIVAL, type ScoreSource, scoresOf, themesOf, weekGrid } from './guide';

// VS boost: a Survival Preparedness slot whose theme pays for something the
// same day's Alliance Duel also pays for, so one action scores twice. Computed
// from the game's own tables (0248), never typed: when a theme changes, so do
// the marks.
//
// The two activities number their scoring rows apart (Survival Preparedness
// 1000020101…, the Duel 411000…; the 2026-12 journal), so a shared id alone
// finds almost nothing. What they share is the action: both rows are the
// client's same sentence ("Use {0} Precision Parts"), so rows match on the
// sentence, with the amount it is paid per left out. A shared id still counts.
//
// Both clocks are server time: the Duel day turns at 00:00 (Monday 02:00 UTC is
// the week's reset), the hour slot 1 opens at.

/** The sentence a row matches on: lower case, the `{0}` amount and anything
 * that is not a letter or digit dropped, so "Use {0} Gears." and "use {0}
 * gears" are one action. Null for a row the client has no sentence for. */
export function actionKey(action: string | null): string | null {
  if (action === null) return null;
  const key = action
    .toLocaleLowerCase('en')
    .replace(/\{0\}/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  return key === '' ? null : key;
}

/** The Survival Preparedness rows of `prepEventId` that the Duel theme
 * `duelEventId` also pays for, best first (as `scoresOf`). */
export function sharedRows(
  scores: readonly ScoreSource[],
  prepEventId: string,
  duelEventId: string,
): ScoreSource[] {
  const duel = scoresOf(scores, DUEL, duelEventId);
  const ids = new Set(duel.map((row) => row.score_id));
  const keys = new Set(duel.map((row) => actionKey(row.action)).filter((key) => key !== null));
  return scoresOf(scores, SURVIVAL, prepEventId).filter((row) => {
    const key = actionKey(row.action);
    return ids.has(row.score_id) || (key !== null && keys.has(key));
  });
}

/** The week as `weekGrid` lays it out, `boosts[slot - 1][day - 1]`: the rows a
 * slot shares with that day's Duel, empty where it shares none and where the
 * game has not told us the slot or the Duel theme (Sunday has none). */
export function boostGrid(guide: EventGuide): ScoreSource[][][] {
  const grid = weekGrid(guide.calendar, SURVIVAL);
  const duelOn = new Map(
    themesOf(guide.themes, DUEL)
      .filter((theme) => theme.day !== null)
      .map((theme) => [theme.day, theme.event_id]),
  );
  const memo = new Map<string, ScoreSource[]>();
  return grid.map((row) =>
    row.map((eventId, dayIndex) => {
      const duel = duelOn.get(dayIndex + 1);
      if (eventId === null || duel === undefined) return [];
      const key = `${eventId}|${duel}`;
      let shared = memo.get(key);
      if (shared === undefined) {
        shared = sharedRows(guide.scores, eventId, duel);
        memo.set(key, shared);
      }
      return shared;
    }),
  );
}

export interface BoostSlot {
  /** Monday = 1, server time. */
  weekday: number;
  /** 1 = 00:00-04:00 server time. */
  slot: number;
  /** Days from now: 0 today, 1 tomorrow… up to 7, the same weekday next week. */
  inDays: number;
  eventId: string;
  shared: ScoreSource[];
}

/** The first boosted slot AFTER the one running at `here`, looking a full week
 * ahead (the calendar repeats weekly), so the slot now itself comes back as
 * next week's when it is the only one. Null when no slot in the week is
 * boosted. */
export function nextBoost(
  guide: EventGuide,
  boosts: readonly (readonly (readonly ScoreSource[])[])[],
  here: { weekday: number; slot: number },
): BoostSlot | null {
  const grid = weekGrid(guide.calendar, SURVIVAL);
  const slots = grid.length;
  const start = (here.weekday - 1) * slots + (here.slot - 1);
  for (let step = 1; step <= 7 * slots; step += 1) {
    const at = start + step;
    const dayIndex = Math.floor(at / slots) % 7;
    const slotIndex = at % slots;
    const shared = boosts[slotIndex]?.[dayIndex] ?? [];
    const eventId = grid[slotIndex]?.[dayIndex] ?? null;
    if (shared.length > 0 && eventId !== null) {
      return {
        weekday: dayIndex + 1,
        slot: slotIndex + 1,
        inDays: Math.floor(at / slots) - (here.weekday - 1),
        eventId,
        shared: [...shared],
      };
    }
  }
  return null;
}

/** One Duel day's boosted slots, earliest first: what the Duel tab lists
 * under the day. */
export function boostedSlotsOn(
  guide: EventGuide,
  boosts: readonly (readonly (readonly ScoreSource[])[])[],
  weekday: number,
): { slot: number; eventId: string; shared: ScoreSource[] }[] {
  const grid = weekGrid(guide.calendar, SURVIVAL);
  return grid.flatMap((row, slotIndex) => {
    const eventId = row[weekday - 1] ?? null;
    const shared = boosts[slotIndex]?.[weekday - 1] ?? [];
    return eventId !== null && shared.length > 0
      ? [{ slot: slotIndex + 1, eventId, shared: [...shared] }]
      : [];
  });
}
