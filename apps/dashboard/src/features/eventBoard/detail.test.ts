import { describe, expect, it } from 'vitest';
import { CSV_BOM, toCsv } from '../../lib/csv';
import { type BoardCell, foldEventBoard } from './data';
import {
  type EventDetailRow,
  boardDetail,
  bossDetail,
  detailTotals,
  eventDetailCsv,
  sortDetail,
} from './detail';

function cell(overrides: Partial<BoardCell>): BoardCell {
  return {
    event_day: '2026-12-06',
    round: 1,
    player_id: 'p1',
    game_uid: 1,
    current_name: 'Ava',
    member_rank: 4,
    attended: null,
    score: null,
    damage: null,
    ...overrides,
  };
}

const BOARD = foldEventBoard([
  cell({ player_id: 'p1', current_name: 'Ava', attended: true, score: 500 }),
  cell({ player_id: 'p2', current_name: 'Bo', member_rank: 3, attended: false }),
  cell({ player_id: 'p3', current_name: 'Cy', member_rank: null }),
  cell({ event_day: '2026-12-13', player_id: 'p1', current_name: 'Ava', attended: true }),
  cell({ event_day: '2026-12-13', player_id: 'p2', current_name: 'Bo', attended: true, score: 90 }),
  cell({ event_day: '2026-12-13', player_id: 'p3', current_name: 'Cy', attended: false }),
]);

describe('boardDetail', () => {
  it('lists every member on the chosen day with that day’s verdict and figures', () => {
    const rows = boardDetail(BOARD, '2026-12-06');
    const byName = new Map(rows.map((row) => [row.name, row]));
    expect(rows).toHaveLength(3);
    expect(byName.get('Ava')).toMatchObject({ attended: true, score: 500, member_rank: 4 });
    expect(byName.get('Bo')).toMatchObject({ attended: false, score: null, member_rank: 3 });
    expect(byName.get('Cy')).toMatchObject({ attended: null, score: null, member_rank: null });
  });

  it('reads the other day from its own column', () => {
    const byName = new Map(boardDetail(BOARD, '2026-12-13').map((row) => [row.name, row]));
    expect(byName.get('Ava')?.score).toBeNull();
    expect(byName.get('Bo')).toMatchObject({ attended: true, score: 90 });
    expect(byName.get('Cy')?.attended).toBe(false);
  });

  it('is empty for a day not on record', () => {
    expect(boardDetail(BOARD, '2026-01-01')).toEqual([]);
  });
});

describe('bossDetail', () => {
  const report = {
    days: ['2026-12-01', '2026-12-02'],
    members: [
      {
        player_id: 'p1',
        name: 'Ava',
        member_rank: 5,
        damages: [1000, null],
        present: [true, true],
      },
      {
        player_id: 'p2',
        name: 'Bo',
        member_rank: 2,
        damages: [null, 40],
        present: [true, true],
      },
      // Joined after the first event: not on that day's list at all.
      {
        player_id: 'p3',
        name: 'Cy',
        member_rank: 1,
        damages: [null, 70],
        present: [false, true],
      },
    ],
  } as unknown as Parameters<typeof bossDetail>[0];

  it('counts damage as taking part and no damage as not being there', () => {
    const rows = bossDetail(report, '2026-12-01');
    expect(rows.map((row) => [row.name, row.attended, row.damage])).toEqual([
      ['Ava', true, 1000],
      ['Bo', false, null],
    ]);
  });

  it('leaves out members who were not in the alliance that day', () => {
    expect(bossDetail(report, '2026-12-01').some((row) => row.name === 'Cy')).toBe(false);
    expect(bossDetail(report, '2026-12-02').map((row) => row.name)).toEqual(['Ava', 'Bo', 'Cy']);
  });

  it('never reports "not known" or a score', () => {
    const rows = bossDetail(report, '2026-12-02');
    expect(rows.every((row) => row.attended !== null && row.score === null)).toBe(true);
  });
});

function row(overrides: Partial<EventDetailRow>): EventDetailRow {
  return {
    player_id: overrides.name ?? 'x',
    name: 'x',
    member_rank: null,
    attended: null,
    score: null,
    damage: null,
    ...overrides,
  };
}

describe('detailTotals', () => {
  it('counts each verdict and sums only the figures on record', () => {
    const totals = detailTotals([
      row({ name: 'a', attended: true, score: 10, damage: 3 }),
      row({ name: 'b', attended: true, score: 5 }),
      row({ name: 'c', attended: false }),
      row({ name: 'd' }),
    ]);
    expect(totals).toEqual({ present: 2, absent: 1, unknown: 1, score: 15, damage: 3 });
  });

  it('says null, not zero, when nobody has a figure', () => {
    expect(detailTotals([row({ attended: true })])).toMatchObject({ score: null, damage: null });
    expect(detailTotals([])).toEqual({
      present: 0,
      absent: 0,
      unknown: 0,
      score: null,
      damage: null,
    });
  });
});

describe('sortDetail', () => {
  const rows = [
    row({ name: 'Cy', member_rank: 3, attended: false }),
    row({ name: 'Ava', member_rank: 5, attended: true, score: 100 }),
    row({ name: 'Bo', member_rank: null, attended: null }),
    row({ name: 'Di', member_rank: 4, attended: true, score: 300 }),
  ];
  const levels = new Map([
    ['Ava', 30],
    ['Cy', 20],
    ['Di', 30],
  ]);
  const levelOf = (id: string) => levels.get(id) ?? null;
  const names = (sorted: EventDetailRow[]) => sorted.map((r) => r.name);

  it('puts the best result first descending: took part, not known, not there', () => {
    expect(names(sortDetail(rows, 'result', true, levelOf))).toEqual(['Ava', 'Di', 'Bo', 'Cy']);
  });

  it('sorts by score, a missing score last in both directions', () => {
    expect(names(sortDetail(rows, 'score', true, levelOf))).toEqual(['Di', 'Ava', 'Bo', 'Cy']);
    expect(names(sortDetail(rows, 'score', false, levelOf))).toEqual(['Ava', 'Di', 'Bo', 'Cy']);
  });

  it('sorts by rank with the unknown rank last', () => {
    expect(names(sortDetail(rows, 'rank', true, levelOf))).toEqual(['Ava', 'Di', 'Cy', 'Bo']);
  });

  it('sorts by tower level, ties by name', () => {
    expect(names(sortDetail(rows, 'level', true, levelOf))).toEqual(['Ava', 'Di', 'Cy', 'Bo']);
  });

  it('sorts by name and leaves the input alone', () => {
    const before = names(rows);
    expect(names(sortDetail(rows, 'name', false, levelOf))).toEqual(['Ava', 'Bo', 'Cy', 'Di']);
    expect(names(rows)).toEqual(before);
  });
});

describe('eventDetailCsv', () => {
  const rows = [
    row({ player_id: 'p1', name: 'Ava', member_rank: 4, attended: true, score: 500, damage: 7 }),
    row({ player_id: 'p2', name: 'Bo', member_rank: 3, attended: false }),
    row({ player_id: 'p3', name: 'Cy' }),
  ];
  const levelOf = (id: string) => (id === 'p1' ? 31 : null);

  it('writes the verdict in words and leaves "not known" blank', () => {
    const csv = toCsv(rows, eventDetailCsv(true, true, levelOf));
    expect(csv.startsWith(CSV_BOM)).toBe(true);
    expect(csv.slice(CSV_BOM.length).split('\r\n')).toEqual([
      'Member,Game rank (R1-R5),Tower level (now),Result,Score,Damage',
      'Ava,4,31,took part,500,7',
      'Bo,3,,not there,,',
      'Cy,,,,,',
    ]);
  });

  it('drops the score and damage columns an event does not have', () => {
    const header = toCsv(rows, eventDetailCsv(false, false, levelOf))
      .slice(CSV_BOM.length)
      .split('\r\n')[0];
    expect(header).toBe('Member,Game rank (R1-R5),Tower level (now),Result');
  });
});
