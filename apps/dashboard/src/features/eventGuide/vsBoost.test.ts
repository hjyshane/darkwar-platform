import { describe, expect, it } from 'vitest';
import type { EventGuide } from './data';
import { DUEL, SURVIVAL, type ScoreSource } from './guide';
import { actionKey, boostGrid, boostedSlotsOn, nextBoost, sharedRows } from './vsBoost';

function score(
  activity: string,
  eventId: string,
  scoreId: string,
  action: string | null,
  points = 10,
  perValue = 1,
): ScoreSource {
  return {
    activity_id: activity,
    event_id: eventId,
    score_id: scoreId,
    action,
    per_value: perValue,
    points,
    sort_order: 0,
  };
}

function theme(activity: string, eventId: string, day: number | null, name: string) {
  return {
    activity_id: activity,
    event_id: eventId,
    day,
    name,
    name_ko: null,
    min_day_score: null,
    min_week_score: null,
  };
}

// Two Survival Preparedness themes alternating by slot, and two Duel days.
// Building (P1) shares "Use {0} Precision Parts" with Monday's Duel (by
// sentence, the ids differ as they do in the game) and nothing with Tuesday's;
// Heroes (P2) shares a row with Tuesday's Duel by id only.
const GUIDE: EventGuide = {
  themes: [
    theme(SURVIVAL, 'P1', null, 'Building'),
    theme(SURVIVAL, 'P2', null, 'Heroes'),
    theme(DUEL, 'D1', 1, 'Shelter Expansion'),
    theme(DUEL, 'D2', 2, 'Hero Initiative'),
  ],
  scores: [
    score(SURVIVAL, 'P1', '1000020101', 'Use {0} Precision Parts in building upgrades', 300),
    score(SURVIVAL, 'P1', '1000020102', 'Use {0} Precision Parts.', 5),
    score(SURVIVAL, 'P1', '1000020103', 'Increase Structure CP by {0} Points', 10, 100),
    score(SURVIVAL, 'P2', '1000020201', 'Perform {0} Prime Recruits', 400),
    score(SURVIVAL, 'P2', '777', null, 1),
    score(DUEL, 'D1', '411001', 'use {0} precision parts', 200, 1),
    score(DUEL, 'D1', '411002', 'Buy Packs to Get {0} Rubies'),
    score(DUEL, 'D2', '777', 'Something else entirely'),
    score(DUEL, 'D2', '421001', null),
  ],
  // Slot 1, 3, 5: P1; slot 2, 4, 6: P2; every day of the week.
  calendar: [1, 2, 3, 4, 5, 6, 7].flatMap((day) =>
    [1, 2, 3, 4, 5, 6].map((slot) => ({
      activity_id: SURVIVAL,
      day,
      slot,
      event_id: slot % 2 === 1 ? 'P1' : 'P2',
    })),
  ),
};

describe('actionKey', () => {
  it('reads the same sentence as one action, whatever its case, amount or full stop', () => {
    expect(actionKey('Use {0} Gears.')).toBe(actionKey('use {0}  gears'));
    expect(actionKey('Use {0} Gears')).not.toBe(actionKey('Use {0} Gears in research'));
  });
  it('has no key for a row with no sentence', () => {
    expect(actionKey(null)).toBeNull();
    expect(actionKey('{0} …')).toBeNull();
  });
});

describe('sharedRows', () => {
  it('matches on the sentence, not on the amount or the id', () => {
    const rows = sharedRows(GUIDE.scores, 'P1', 'D1');
    expect(rows.map((row) => row.score_id)).toEqual(['1000020102']);
  });
  it('also matches on a shared id, even without a sentence', () => {
    expect(sharedRows(GUIDE.scores, 'P2', 'D2').map((row) => row.score_id)).toEqual(['777']);
  });
  it('finds nothing where the two themes pay for different things', () => {
    expect(sharedRows(GUIDE.scores, 'P1', 'D2')).toEqual([]);
    expect(sharedRows(GUIDE.scores, 'P2', 'D1')).toEqual([]);
  });
});

describe('boostGrid', () => {
  const boosts = boostGrid(GUIDE);
  const marked = (day: number) =>
    boosts.flatMap((row, slot) => ((row[day - 1]?.length ?? 0) > 0 ? [slot + 1] : []));

  it("marks the slots whose theme shares a row with that day's Duel", () => {
    expect(marked(1)).toEqual([1, 3, 5]);
    expect(marked(2)).toEqual([2, 4, 6]);
  });
  it('marks nothing on a day with no Duel theme loaded, Sunday included', () => {
    for (const day of [3, 4, 5, 6, 7]) expect(marked(day)).toEqual([]);
  });
  it('marks nothing where the calendar has a gap', () => {
    const gappy = { ...GUIDE, calendar: GUIDE.calendar.filter((cell) => cell.day !== 1) };
    expect(boostGrid(gappy).every((row) => (row[0]?.length ?? 0) === 0)).toBe(true);
  });
});

describe('nextBoost', () => {
  const boosts = boostGrid(GUIDE);

  it('is the next boosted slot after the one running now, the same day', () => {
    expect(nextBoost(GUIDE, boosts, { weekday: 1, slot: 1 })).toMatchObject({
      weekday: 1,
      slot: 3,
      inDays: 0,
      eventId: 'P1',
    });
  });
  it('rolls into the next day', () => {
    expect(nextBoost(GUIDE, boosts, { weekday: 1, slot: 6 })).toMatchObject({
      weekday: 2,
      slot: 2,
      inDays: 1,
    });
  });
  it('wraps past Sunday into next week', () => {
    expect(nextBoost(GUIDE, boosts, { weekday: 3, slot: 1 })).toMatchObject({
      weekday: 1,
      slot: 1,
      inDays: 5,
    });
    expect(nextBoost(GUIDE, boosts, { weekday: 7, slot: 6 })).toMatchObject({
      weekday: 1,
      slot: 1,
      inDays: 1,
    });
  });
  it('comes back to the slot now, a week on, when it is the only one', () => {
    const once = {
      ...GUIDE,
      calendar: GUIDE.calendar.map((cell) => ({
        ...cell,
        event_id: cell.day === 1 && cell.slot === 3 ? 'P1' : 'P2',
      })),
      themes: GUIDE.themes.filter((row) => row.event_id !== 'D2'),
    };
    expect(nextBoost(once, boostGrid(once), { weekday: 1, slot: 3 })).toMatchObject({
      weekday: 1,
      slot: 3,
      inDays: 7,
    });
  });
  it('is null when no slot of the week is boosted', () => {
    const none = { ...GUIDE, themes: GUIDE.themes.filter((row) => row.activity_id !== DUEL) };
    expect(nextBoost(none, boostGrid(none), { weekday: 1, slot: 1 })).toBeNull();
  });
});

describe('boostedSlotsOn', () => {
  it("lists one day's boosted slots, earliest first, with what they share", () => {
    const slots = boostedSlotsOn(GUIDE, boostGrid(GUIDE), 1);
    expect(slots.map((slot) => slot.slot)).toEqual([1, 3, 5]);
    expect(slots[0]?.shared.map((row) => row.score_id)).toEqual(['1000020102']);
  });
  it('is empty on a day with no Duel', () => {
    expect(boostedSlotsOn(GUIDE, boostGrid(GUIDE), 7)).toEqual([]);
  });
});
