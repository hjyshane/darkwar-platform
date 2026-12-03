// The Members table shows one rank period's answer, the newest FINISHED one
// by default (2026-12-02). The choice of period, the swap of the rank columns
// and the "is this answer final" line are pure, and pinned here; the queries
// behind them are not re-implemented.
import { describe, expect, test } from 'vitest';
import type { RosterRow } from '../src/features/roster/RosterTable';
import {
  type PeriodRank,
  defaultPeriod,
  overlayPeriodRanks,
  periodFailureNote,
  periodKey,
  periodOptions,
  periodStatus,
} from '../src/features/roster/periodRanks';
import type { RankPeriod } from '../src/lib/rankPeriod';

const row = (over: Partial<RosterRow>): RosterRow =>
  ({
    player_id: 'p1',
    assigned_rank: null,
    computed_rank: 'R3',
    rank_score: 88,
    below_minimum: false,
    power: 1,
    ...over,
  }) as unknown as RosterRow;

const rank = (over: Partial<PeriodRank>): PeriodRank => ({
  player_id: 'p1',
  tier: 'R1',
  activity_score: 12.5,
  below_minimum: true,
  computed_at: '2026-11-30T03:00:00+00:00',
  ...over,
});

const period = (start: string, end: string, inProgress = false): RankPeriod => ({
  start: new Date(start),
  end: new Date(end),
  overridden: false,
  inProgress,
});

// The fortnight the owner was looking for, and the one that replaced it.
const FINISHED = period('2026-11-16T02:00:00Z', '2026-11-30T02:00:00Z');
const RUNNING = period('2026-11-30T02:00:00Z', '2026-12-14T02:00:00Z', true);

describe('periodKey', () => {
  test('spells the database and the browser the same way', () => {
    expect(periodKey('2026-11-16T02:00:00+00:00')).toBe(periodKey(FINISHED.start));
  });
});

describe('overlayPeriodRanks', () => {
  test('takes rank, score and the minimum flag from the chosen period', () => {
    const [shown] = overlayPeriodRanks([row({})], [rank({})]);
    expect(shown).toMatchObject({ computed_rank: 'R1', rank_score: 12.5, below_minimum: true });
  });

  test('blanks a member the period has no answer for, never keeps the newest one', () => {
    // A rank from another fortnight under this period's heading is the bug.
    const [shown] = overlayPeriodRanks([row({ player_id: 'joined-later' })], [rank({})]);
    expect(shown).toMatchObject({ computed_rank: null, rank_score: null, below_minimum: false });
  });

  test('leaves the hand-set rank and the live figures alone', () => {
    const [shown] = overlayPeriodRanks([row({ assigned_rank: 'R4', power: 7 })], [rank({})]);
    expect(shown).toMatchObject({ assigned_rank: 'R4', power: 7 });
  });

  test('does not change the rows it was given', () => {
    const input = [row({})];
    overlayPeriodRanks(input, [rank({})]);
    expect(input[0]?.computed_rank).toBe('R3');
  });
});

describe('defaultPeriod', () => {
  test('is the newest finished period that was built, not the one running', () => {
    expect(defaultPeriod([RUNNING, FINISHED], periodKey(FINISHED.start))).toBe(
      periodKey(FINISHED.start),
    );
  });

  test('falls back to the newest period when nothing finished was built', () => {
    expect(defaultPeriod([RUNNING, FINISHED], null)).toBe(periodKey(RUNNING.start));
  });

  test('is nothing when there are no periods at all', () => {
    expect(defaultPeriod([], null)).toBeNull();
  });
});

describe('periodOptions', () => {
  test('is the resolved list when the default is already in it', () => {
    expect(periodOptions([RUNNING, FINISHED], periodKey(FINISHED.start))).toHaveLength(2);
  });

  test('adds a default the list does not reach, in date order', () => {
    const older = '2026-06-01T02:00:00.000Z';
    const options = periodOptions([RUNNING, FINISHED], older);
    expect(options.map((p) => periodKey(p.start))).toEqual([
      periodKey(RUNNING.start),
      periodKey(FINISHED.start),
      older,
    ]);
  });
});

describe('periodStatus', () => {
  const after = new Date('2026-12-02T12:00:00Z');

  test('is final when built after the last weekly reading', () => {
    // The last reading is 00:00Z on the closing Monday, 30 Nov.
    const status = periodStatus(FINISHED, [rank({ computed_at: '2026-11-30T03:00:00Z' })], after);
    expect(status.state).toBe('final');
    expect(status.lastReading?.toISOString()).toBe('2026-11-30T00:00:00.000Z');
  });

  test('is partial when it closed but was last built before that reading', () => {
    const status = periodStatus(FINISHED, [rank({ computed_at: '2026-11-28T10:00:00Z' })], after);
    expect(status.state).toBe('partial');
  });

  test('takes the newest build when rows carry different times', () => {
    const status = periodStatus(
      FINISHED,
      [
        rank({ computed_at: '2026-11-28T10:00:00Z' }),
        rank({ computed_at: '2026-12-01T09:00:00Z' }),
      ],
      after,
    );
    expect(status).toMatchObject({ state: 'final' });
    expect(status.builtAt?.toISOString()).toBe('2026-12-01T09:00:00.000Z');
  });

  test('is running for a period that has not ended', () => {
    const status = periodStatus(RUNNING, [rank({ computed_at: '2026-12-01T09:00:00Z' })], after);
    expect(status.state).toBe('running');
  });

  test('is unbuilt with no rows, whatever the dates', () => {
    expect(periodStatus(FINISHED, [], after)).toMatchObject({ state: 'unbuilt', builtAt: null });
  });
});

describe('periodFailureNote', () => {
  const fallback = 'The rank column shows the newest period worked out instead.';

  test('says nothing when nothing failed', () => {
    expect(periodFailureNote(null, false, fallback)).toBeNull();
  });

  test('names the fallback when no answer for the period was ever loaded', () => {
    expect(periodFailureNote(new Error('timeout'), false, fallback)).toBe(
      `Could not load that period's ranks: timeout. ${fallback}`,
    );
  });

  test('does not claim a fallback when the period is still shown from cache', () => {
    // A failed refresh keeps the earlier data: the figures ARE this period's.
    const note = periodFailureNote(new Error('timeout'), true, fallback);
    expect(note).toContain('Could not refresh');
    expect(note).not.toContain('newest period');
  });
});
