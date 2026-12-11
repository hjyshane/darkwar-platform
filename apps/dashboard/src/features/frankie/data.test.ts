import { describe, expect, it } from 'vitest';
import { CSV_BOM, toCsv } from '../../lib/csv';
import {
  type BossCell,
  type BossGridRow,
  cellsOfGrid,
  compactDamage,
  foldBossDamage,
  frankieCsv,
  sortMembers,
} from './data';

function cell(day: string, id: string, damage: number | null, name = id): BossCell {
  return {
    event_day: day,
    player_id: id,
    game_uid: 1,
    current_name: name,
    member_rank: 3,
    damage,
    rank: null,
    source: damage === null ? null : 'captured',
  };
}

const GRID: BossCell[] = [
  cell('2026-10-11', 'a', 300, 'Alpha'),
  cell('2026-10-11', 'b', null, 'Bravo'),
  cell('2026-10-05', 'a', 100, 'Alpha'),
  cell('2026-10-05', 'b', 50, 'Bravo'),
];

describe('foldBossDamage', () => {
  const report = foldBossDamage(GRID);

  it('lists the events oldest first', () => {
    expect(report.days).toEqual(['2026-10-05', '2026-10-11']);
  });

  it('puts each member on the same axis, null where they have nothing', () => {
    const bravo = report.members.find((m) => m.player_id === 'b');
    expect(bravo?.damages).toEqual([50, null]);
    expect(bravo?.attended).toBe(1);
    expect(bravo?.held).toBe(2);
  });

  it('totals, averages and finds the best over the events they hit', () => {
    const alpha = report.members.find((m) => m.player_id === 'a');
    expect(alpha).toMatchObject({ total: 400, average: 200, best: 300, attended: 2 });
  });

  it('change is the newest hit against the one before it', () => {
    expect(report.members.find((m) => m.player_id === 'a')?.change).toBe(200);
    expect(report.members.find((m) => m.player_id === 'b')?.change).toBeNull();
  });

  it('totals each event and counts who hit the boss', () => {
    expect(report.events).toEqual([
      { day: '2026-10-05', roster: 2, participants: 2, total: 150, average: 75, turnout: 1 },
      { day: '2026-10-11', roster: 2, participants: 1, total: 300, average: 300, turnout: 0.5 },
    ]);
  });

  it('holds a member only to the events they were in the alliance for', () => {
    // Charlie joined after the 10-05 event: no cell there, so 10-05 is a roster of 2.
    const later = foldBossDamage([
      cell('2026-10-05', 'a', 100),
      cell('2026-10-05', 'b', null),
      cell('2026-10-11', 'a', 300),
      cell('2026-10-11', 'b', null),
      cell('2026-10-11', 'c', 80),
    ]);
    const charlie = later.members.find((m) => m.player_id === 'c');
    expect(charlie?.held).toBe(1);
    expect(charlie?.attended).toBe(1);
    expect(later.events.map((e) => e.roster)).toEqual([2, 3]);
    expect(later.events[0]?.turnout).toBe(0.5);
    expect(later.events[1]?.turnout).toBeCloseTo(2 / 3);
  });

  it('an empty grid is an empty report', () => {
    expect(foldBossDamage([])).toEqual({ days: [], members: [], events: [] });
  });
});

describe('sortMembers', () => {
  const members = foldBossDamage([
    ...GRID,
    cell('2026-10-05', 'c', null, 'Charlie'),
    cell('2026-10-11', 'c', null, 'Charlie'),
  ]).members;

  it('sorts by total, descending', () => {
    expect(sortMembers(members, 'total', true).map((m) => m.name)).toEqual([
      'Alpha',
      'Bravo',
      'Charlie',
    ]);
  });

  it('puts members with no value last whichever way round', () => {
    expect(sortMembers(members, 'average', true).at(-1)?.name).toBe('Charlie');
    expect(sortMembers(members, 'average', false).at(-1)?.name).toBe('Charlie');
  });
});

describe('compactDamage', () => {
  it('shortens by magnitude', () => {
    expect(compactDamage(64_059_759_378)).toBe('64.1G');
    expect(compactDamage(2_500_000)).toBe('2.5M');
    expect(compactDamage(1_500)).toBe('1.5K');
    expect(compactDamage(12)).toBe('12');
  });
});

describe('cellsOfGrid', () => {
  const base = { player_id: 'c', game_uid: 3, current_name: 'Charlie', member_rank: 3 };
  const rows: BossGridRow[] = [
    {
      player_id: 'a',
      game_uid: 1,
      current_name: 'Alpha',
      member_rank: 3,
      events: {
        '2026-10-05': { damage: 100, rank: 1, source: 'captured' },
        '2026-10-11': { damage: null, rank: null, source: null },
      },
    },
    { player_id: 'b', game_uid: 2, current_name: 'Bravo', member_rank: null, events: {} },
  ];

  it('unfolds one row per member into one cell per event key', () => {
    const cells = cellsOfGrid(rows);
    expect(cells.map((c) => [c.player_id, c.event_day, c.damage, c.source])).toEqual([
      ['a', '2026-10-05', 100, 'captured'],
      ['a', '2026-10-11', null, null],
    ]);
  });

  it('keeps a key with no damage as an event the member was held to', () => {
    const [alpha] = foldBossDamage(cellsOfGrid(rows)).members;
    expect([alpha?.attended, alpha?.held]).toEqual([1, 2]);
  });

  it('reads a malformed events value as no cells instead of throwing', () => {
    expect(cellsOfGrid([{ ...base, events: null }])).toEqual([]);
    expect(cellsOfGrid([{ ...base, events: { '2026-10-05': 7 } }])).toEqual([
      expect.objectContaining({ event_day: '2026-10-05', damage: null, source: null }),
    ]);
  });
});

describe('frankieCsv', () => {
  const report = foldBossDamage(GRID);
  const table = toCsv(
    report.members,
    frankieCsv(report.days, () => 28),
  )
    .slice(CSV_BOM.length)
    .split('\r\n')
    .map((line) => line.split(','));
  const header = table[0] ?? [];
  const bravo = table.find((cells) => cells[0] === 'Bravo') ?? [];

  it('carries rank and tower level beside the totals', () => {
    expect(header.slice(0, 4)).toEqual(['Member', 'Game rank (R1-R5)', 'Tower level (now)', 'Hit']);
    expect(bravo[header.indexOf('Tower level (now)')]).toBe('28');
    expect(bravo[header.indexOf('Game rank (R1-R5)')]).toBe('3');
  });

  it('writes each event as its damage, empty where there is none', () => {
    expect(bravo[header.indexOf('2026-10-05')]).toBe('50');
    expect(bravo[header.indexOf('2026-10-11')]).toBe('');
  });
});
