import { describe, expect, it } from 'vitest';
import {
  type MemberFilter,
  NO_MEMBER_FILTER,
  applyMemberFilter,
  exportName,
  filterSlug,
  isFiltering,
  matchesMember,
  parseLevel,
  rankCounts,
  rankLabel,
  toggleRank,
} from './memberFilter';

interface Row {
  name: string;
  rank: number | null;
  level: number | null;
}

const ROWS: Row[] = [
  { name: 'Leader', rank: 5, level: 40 },
  { name: 'Officer', rank: 4, level: 32 },
  { name: 'Low officer', rank: 4, level: 25 },
  { name: 'Unseen officer', rank: 4, level: null },
  { name: 'Member', rank: 3, level: 30 },
  { name: 'Newcomer', rank: null, level: 12 },
];

const rankOf = (row: Row) => row.rank;
const levelOf = (row: Row) => row.level;
const names = (rows: readonly Row[]) => rows.map((row) => row.name);

function filter(partial: Partial<MemberFilter>): MemberFilter {
  return { ...NO_MEMBER_FILTER, ...partial };
}

describe('applyMemberFilter', () => {
  it('keeps every row, in order, with no filter', () => {
    const outcome = applyMemberFilter(ROWS, NO_MEMBER_FILTER, rankOf, levelOf);
    expect(names(outcome.rows)).toEqual(names(ROWS));
    expect(outcome.total).toBe(6);
    expect(outcome.unknownLevel).toBe(0);
  });

  it('keeps only the chosen ranks', () => {
    const outcome = applyMemberFilter(ROWS, filter({ ranks: [5, 4] }), rankOf, levelOf);
    expect(names(outcome.rows)).toEqual(['Leader', 'Officer', 'Low officer', 'Unseen officer']);
  });

  it('treats an unknown rank as its own choice, not as R1', () => {
    expect(names(applyMemberFilter(ROWS, filter({ ranks: [1] }), rankOf, levelOf).rows)).toEqual(
      [],
    );
    expect(names(applyMemberFilter(ROWS, filter({ ranks: [null] }), rankOf, levelOf).rows)).toEqual(
      ['Newcomer'],
    );
  });

  it('bounds the tower level inclusively at both ends', () => {
    const outcome = applyMemberFilter(
      ROWS,
      filter({ minLevel: 30, maxLevel: 32 }),
      rankOf,
      levelOf,
    );
    expect(names(outcome.rows)).toEqual(['Officer', 'Member']);
  });

  it('leaves out an unknown level under a bound, and counts it', () => {
    const outcome = applyMemberFilter(ROWS, filter({ minLevel: 30 }), rankOf, levelOf);
    expect(names(outcome.rows)).toEqual(['Leader', 'Officer', 'Member']);
    expect(outcome.unknownLevel).toBe(1);
  });

  it('counts unknown levels only among the chosen ranks', () => {
    const outcome = applyMemberFilter(ROWS, filter({ ranks: [5], minLevel: 30 }), rankOf, levelOf);
    expect(names(outcome.rows)).toEqual(['Leader']);
    expect(outcome.unknownLevel).toBe(0);
  });

  it('combines rank and level: R4 at 30 or higher', () => {
    const outcome = applyMemberFilter(ROWS, filter({ ranks: [4], minLevel: 30 }), rankOf, levelOf);
    expect(names(outcome.rows)).toEqual(['Officer']);
    expect(outcome.unknownLevel).toBe(1);
  });

  it('keeps an unknown level when no level bound is set', () => {
    expect(matchesMember(filter({ ranks: [4] }), 4, null)).toBe(true);
  });
});

describe('toggleRank', () => {
  it('switches a rank on and off without touching the old filter', () => {
    const on = toggleRank(NO_MEMBER_FILTER, 4);
    expect(on.ranks).toEqual([4]);
    expect(NO_MEMBER_FILTER.ranks).toEqual([]);
    expect(toggleRank(on, 4).ranks).toEqual([]);
  });

  it('keeps the level bounds', () => {
    expect(toggleRank(filter({ minLevel: 20 }), null)).toEqual(
      filter({ ranks: [null], minLevel: 20 }),
    );
  });
});

describe('isFiltering', () => {
  it('is false for no filter and true for any rank or bound', () => {
    expect(isFiltering(NO_MEMBER_FILTER)).toBe(false);
    expect(isFiltering(filter({ ranks: [3] }))).toBe(true);
    expect(isFiltering(filter({ maxLevel: 10 }))).toBe(true);
  });
});

describe('rankCounts', () => {
  it('counts each rank, the unknown one included', () => {
    const counts = rankCounts(ROWS, rankOf);
    expect(counts.get(4)).toBe(3);
    expect(counts.get(null)).toBe(1);
    expect(counts.get(1)).toBeUndefined();
  });
});

describe('rankLabel', () => {
  it('writes R1-R5, and ? for an unknown rank', () => {
    expect(rankLabel(4)).toBe('R4');
    expect(rankLabel(null)).toBe('?');
  });
});

describe('parseLevel', () => {
  it('reads a whole number of at least 1', () => {
    expect(parseLevel('30')).toBe(30);
    expect(parseLevel(' 7 ')).toBe(7);
  });

  it('reads anything else as no bound', () => {
    expect(parseLevel('')).toBeNull();
    expect(parseLevel('0')).toBeNull();
    expect(parseLevel('-3')).toBeNull();
    expect(parseLevel('2.5')).toBeNull();
    expect(parseLevel('abc')).toBeNull();
  });
});

describe('filterSlug and exportName', () => {
  it('is empty with no filter, so the file keeps its plain name', () => {
    expect(filterSlug(NO_MEMBER_FILTER)).toBe('');
    expect(exportName('frankie', NO_MEMBER_FILTER)).toBe('frankie');
  });

  it('names the ranks highest first, whatever order they were picked in', () => {
    expect(filterSlug(filter({ ranks: [4, null, 5] }))).toBe('R5R4Rx');
  });

  it('writes each shape of level bound', () => {
    expect(filterSlug(filter({ minLevel: 30, maxLevel: 55 }))).toBe('lv30-55');
    expect(filterSlug(filter({ minLevel: 30 }))).toBe('lv30+');
    expect(filterSlug(filter({ maxLevel: 25 }))).toBe('lv1-25');
  });

  it('joins rank and level', () => {
    expect(exportName('capital-clash', filter({ ranks: [4], minLevel: 30 }))).toBe(
      'capital-clash-R4_lv30+',
    );
  });
});
