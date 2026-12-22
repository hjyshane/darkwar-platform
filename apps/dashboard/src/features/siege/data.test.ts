import { describe, expect, it } from 'vitest';
import {
  type SiegeDay,
  type SiegeMember,
  onlineDuring,
  onlineRange,
  siegeDays,
  siegeRows,
  siegeWindow,
  streamSeen,
  summariseSiege,
  waves,
  windowHours,
} from './data';

const member = (playerId: string, score: number | null): SiegeMember => ({
  playerId,
  name: playerId,
  memberRank: 1,
  score,
  rank: null,
  wavesHeld: null,
  fellAt: null,
  reinforcedMembers: null,
  reinforcedWaves: null,
});

describe('siegeDays', () => {
  it('is each siege day once, newest first', () => {
    expect(
      siegeDays([
        { heldOn: '2026-11-05', capturedAt: '2026-11-05T14:00:00Z' },
        { heldOn: '2026-12-10', capturedAt: '2026-12-10T16:11:00Z' },
        { heldOn: '2026-12-10', capturedAt: '2026-12-10T16:23:00Z' },
      ]),
    ).toEqual(['2026-12-10', '2026-11-05']);
  });
});

describe('siegeWindow', () => {
  const reads = [
    { heldOn: '2026-12-10', capturedAt: '2026-12-10T16:23:00Z' },
    { heldOn: '2026-12-10', capturedAt: '2026-12-10T16:11:00Z' },
    { heldOn: '2026-11-05', capturedAt: '2026-11-05T14:00:00Z' },
  ];

  it('runs an hour from the start the alliance set when the game gave no end', () => {
    const window = siegeWindow(
      { startsAt: '2026-12-10T15:30:00Z', endsAt: null },
      reads,
      '2026-12-10',
    );
    expect(window).toEqual({
      from: Date.parse('2026-12-10T15:30:00Z'),
      to: Date.parse('2026-12-10T16:30:00Z'),
      source: 'schedule',
    });
  });

  it('takes the end the game gave, and ignores one that is not after the start', () => {
    const start = '2026-12-10T15:30:00Z';
    expect(
      siegeWindow({ startsAt: start, endsAt: '2026-12-10T16:00:00Z' }, reads, '2026-12-10')?.to,
    ).toBe(Date.parse('2026-12-10T16:00:00Z'));
    expect(siegeWindow({ startsAt: start, endsAt: start }, reads, '2026-12-10')?.to).toBe(
      Date.parse('2026-12-10T16:30:00Z'),
    );
  });

  it("falls back to the span of that day's board reads, and to nothing without any", () => {
    expect(siegeWindow(null, reads, '2026-12-10')).toMatchObject({
      from: Date.parse('2026-12-10T16:11:00Z'),
      source: 'reads',
    });
    expect(siegeWindow(null, reads, '2026-10-08')).toBeNull();
  });
});

describe('windowHours and onlineRange', () => {
  it('names every UTC hour the window touches, across midnight', () => {
    const window = {
      from: Date.parse('2026-12-10T23:30:00Z'),
      to: Date.parse('2026-12-11T00:10:00Z'),
      source: 'schedule' as const,
    };
    expect(windowHours(window)).toEqual([
      ['2026-12-10', 23],
      ['2026-12-11', 0],
    ]);
    expect(onlineRange(window)).toEqual({
      from: '2026-12-10T23:00:00.000Z',
      to: '2026-12-11T01:00:00.000Z',
    });
  });

  it('asks for a whole hour when the reads fall inside one', () => {
    const at = Date.parse('2026-12-10T16:11:00Z');
    expect(onlineRange({ from: at, to: at + 1, source: 'reads' })).toEqual({
      from: '2026-12-10T16:00:00.000Z',
      to: '2026-12-10T17:00:00.000Z',
    });
  });
});

describe('onlineDuring', () => {
  const window = {
    from: Date.parse('2026-12-10T15:30:00Z'),
    to: Date.parse('2026-12-10T16:30:00Z'),
    source: 'schedule' as const,
  };

  it("is seen when a mark falls in one of the siege's hours, and only then", () => {
    const seen = onlineDuring(
      [
        { player_id: 'at-16', hours: { '2026-12-10': 1 << 16 } },
        { player_id: 'at-15', hours: { '2026-12-10': 1 << 15 } },
        { player_id: 'morning', hours: { '2026-12-10': 1 << 9 } },
        { player_id: 'other-day', hours: { '2026-12-09': 1 << 16 } },
        { player_id: 'never', hours: {} },
      ],
      window,
    );
    expect(Object.fromEntries(seen)).toEqual({
      'at-16': true,
      'at-15': true,
      morning: false,
      'other-day': false,
      never: false,
    });
  });
});

describe('summariseSiege', () => {
  it('counts the members on the board and totals only real scores', () => {
    const day: SiegeDay = {
      heldOn: '2026-12-10',
      lastReadAt: '2026-12-10T16:23:00Z',
      members: [member('a', 962_379), member('b', 514_833), member('c', null)],
    };
    expect(summariseSiege(day)).toEqual({
      heldOn: '2026-12-10',
      scored: 2,
      members: 3,
      total: 1_477_212,
      top: 962_379,
    });
  });

  it('is a null total, not zero, when nobody scored, and nothing without a siege', () => {
    const day: SiegeDay = { heldOn: '2026-12-10', lastReadAt: null, members: [member('c', null)] };
    expect(summariseSiege(day)).toMatchObject({ scored: 0, total: null, top: null });
    expect(summariseSiege({ heldOn: null, lastReadAt: null, members: [] })).toBeNull();
  });
});

describe('waves', () => {
  it('reads a fall at the first wave as nothing held', () => {
    expect(waves(null, 1)).toEqual({ wavesHeld: 0, fellAt: 1 });
  });

  it('keeps a later fall with nothing seen held before it unknown', () => {
    expect(waves(null, 5)).toEqual({ wavesHeld: null, fellAt: 5 });
  });

  it('passes a held wave and its fall through', () => {
    expect(waves(23, 24)).toEqual({ wavesHeld: 23, fellAt: 24 });
    expect(waves(14, null)).toEqual({ wavesHeld: 14, fellAt: null });
  });
});

describe('streamSeen', () => {
  it('is whether any member has a reinforcement count, 0 included', () => {
    const day = (counts: Array<number | null>): SiegeDay => ({
      heldOn: '2026-12-10',
      lastReadAt: null,
      members: counts.map((count, index) => ({
        ...member(`m${index}`, 1),
        reinforcedWaves: count,
      })),
    });
    expect(streamSeen(day([null, null]))).toBe(false);
    expect(streamSeen(day([0, 0]))).toBe(true);
  });
});

describe('siegeRows', () => {
  const held = (playerId: string, wavesHeld: number | null): SiegeMember => ({
    ...member(playerId, 10),
    wavesHeld,
  });
  const members = [held('Kova', 21), held('Lio', null), held('Mira', 24), held('Dex', 14)];

  it('sorts by waves held, the unseen city last either way', () => {
    const desc = siegeRows(members, null, '', [{ key: 'wavesHeld', direction: 'desc' }]);
    expect(desc.map((row) => row.playerId)).toEqual(['Mira', 'Kova', 'Dex', 'Lio']);
    const asc = siegeRows(members, null, '', [{ key: 'wavesHeld', direction: 'asc' }]);
    expect(asc.map((row) => row.playerId)).toEqual(['Dex', 'Kova', 'Mira', 'Lio']);
  });

  it('filters by name', () => {
    expect(siegeRows(members, null, 'mi', null).map((row) => row.playerId)).toEqual(['Mira']);
  });

  it('carries whether the member was seen online, null when the column is hidden', () => {
    const online = new Map([['Kova', true]]);
    const rows = siegeRows(members, online, '', null);
    expect(rows.find((row) => row.playerId === 'Kova')?.online).toBe(true);
    expect(rows.find((row) => row.playerId === 'Lio')?.online).toBeNull();
    expect(siegeRows(members, null, '', null).every((row) => row.online === null)).toBe(true);
  });
});
