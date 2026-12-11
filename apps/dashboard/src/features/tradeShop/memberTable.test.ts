import { describe, expect, it } from 'vitest';
import { sortRows } from '../../lib/tableControls';
import {
  MEMBER_SORT,
  NO_MEMBER_FILTER,
  chipsOn,
  filterMembers,
  isFiltering,
  memberRows,
  tierCounts,
  tierScore,
  toggleTier,
} from './memberTable';
import type { Candidate, Tier } from './tradeShop';

function member(name: string, over: Partial<Candidate> = {}): Candidate {
  return {
    playerId: `p-${name}`,
    gameUid: 1,
    name,
    memberRank: 2,
    hqLevel: 50,
    power: 100,
    arenaPower: 100,
    arenaSeenAt: '2026-12-01T00:00:00+00:00',
    joinedAt: '2026-11-01T00:00:00+00:00',
    daysSeen: 20,
    windowDates: [],
    ...over,
  };
}

const candidates = [
  member('Ace', { hqLevel: 55, arenaPower: 3000, windowDates: ['2026-12-04', '2026-12-07'] }),
  member('Bee', { arenaPower: 900, windowDates: ['2026-12-04'] }),
  member('Cid', { arenaPower: 2000 }),
  member('Dot', { arenaPower: null, daysSeen: 0 }),
];
const tiers = new Map<string, Tier>([
  ['p-Ace', 'always'],
  ['p-Bee', 'often'],
  ['p-Cid', 'rarely'],
  // Dot has no tier on record at all.
]);
const rows = memberRows({
  candidates,
  tiers,
  covered: ['2026-12-04', '2026-12-07'],
  absent: new Set(['p-Bee']),
  seats: [{ playerId: 'p-Ace', team: 1, isLeader: true, dx: 0, dy: 0 }],
});

describe('the member table', () => {
  it('reads a missing tier as unknown, ranked under new and above rarely', () => {
    expect(rows.find((r) => r.name === 'Dot')?.tier).toBe('unknown');
    expect(tierScore('new')).toBeGreaterThan(tierScore('unknown'));
    expect(tierScore('unknown')).toBeGreaterThan(tierScore('rarely'));
  });

  it('carries what each column shows', () => {
    expect(rows[0]).toMatchObject({ seen: 2, team: 2, i5: true, absent: false });
    expect(rows[1]).toMatchObject({ seen: 1, team: null, i5: false, absent: true });
  });

  it('opens most often there first, strongest first within a tier', () => {
    expect(sortRows(rows, MEMBER_SORT).map((r) => r.name)).toEqual(['Ace', 'Bee', 'Dot', 'Cid']);
    // Any column sorts; an unknown power stays last both ways.
    expect(sortRows(rows, { key: 'arena', direction: 'asc' }).map((r) => r.name)).toEqual([
      'Bee',
      'Cid',
      'Ace',
      'Dot',
    ]);
  });

  it('filters by name, tier, i5, being in no team and saying they cannot come', () => {
    const names = (f = NO_MEMBER_FILTER) => filterMembers(rows, f).map((r) => r.name);
    expect(names()).toEqual(['Ace', 'Bee', 'Cid', 'Dot']);
    expect(names({ ...NO_MEMBER_FILTER, query: 'ci' })).toEqual(['Cid']);
    expect(names(toggleTier(toggleTier(NO_MEMBER_FILTER, 'often'), 'unknown'))).toEqual([
      'Bee',
      'Dot',
    ]);
    expect(names({ ...NO_MEMBER_FILTER, i5Only: true })).toEqual(['Ace']);
    expect(names({ ...NO_MEMBER_FILTER, unplacedOnly: true })).toEqual(['Bee', 'Cid', 'Dot']);
    expect(names({ ...NO_MEMBER_FILTER, absentOnly: true })).toEqual(['Bee']);
    // A second click on a tier takes it off again.
    expect(toggleTier(toggleTier(NO_MEMBER_FILTER, 'often'), 'often').tiers).toEqual([]);
  });

  it('knows when the count must say "of"', () => {
    expect(isFiltering(NO_MEMBER_FILTER)).toBe(false);
    expect(chipsOn({ ...NO_MEMBER_FILTER, query: 'a' })).toBe(false);
    expect(isFiltering({ ...NO_MEMBER_FILTER, query: 'a' })).toBe(true);
    expect(chipsOn({ ...NO_MEMBER_FILTER, i5Only: true })).toBe(true);
  });

  it('counts each tier for its chip', () => {
    expect(Object.fromEntries(tierCounts(rows))).toEqual({
      always: 1,
      often: 1,
      rarely: 1,
      unknown: 1,
    });
  });
});
