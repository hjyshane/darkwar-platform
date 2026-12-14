import { describe, expect, it } from 'vitest';
import {
  NO_FILTERS,
  type SheetColumn,
  type SheetRow,
  applyChanges,
  clearChanges,
  copySelection,
  gridColumns,
  liveFilters,
  materialize,
  pasteChanges,
  rectOf,
  step,
  undoOf,
  visibleRows,
  wireCells,
  withNewRows,
} from './grid';

const COLUMNS: SheetColumn[] = [
  {
    columnId: 'c-status',
    label: 'Status',
    kind: 'dropdown',
    options: ['Asked', 'Yes'],
    position: 30,
  },
  { columnId: 'c-name', label: 'Name', kind: 'text', options: [], position: 10 },
  { columnId: 'c-power', label: 'Power', kind: 'number', options: [], position: 20 },
];

function freeRow(id: string, position: number, cells: Record<string, string> = {}): SheetRow {
  return {
    key: id,
    target: { row: id },
    rowId: id,
    playerId: null,
    position,
    name: null,
    memberRank: null,
    hqLevel: null,
    power: null,
    onRoster: null,
    cells,
    updatedAt: null,
    editedByName: null,
  };
}

function memberRow(
  playerId: string,
  name: string,
  rank: number,
  over: Partial<SheetRow> = {},
): SheetRow {
  return {
    key: `p:${playerId}`,
    target: { player: playerId },
    rowId: null,
    playerId,
    position: 0,
    name,
    memberRank: rank,
    hqLevel: 30,
    power: 1000,
    onRoster: true,
    cells: {},
    updatedAt: null,
    editedByName: null,
    ...over,
  };
}

const free = gridColumns('free', COLUMNS);

describe('gridColumns', () => {
  it('puts a sheet own columns in their order', () => {
    expect(free.map((c) => c.label)).toEqual(['Name', 'Power', 'Status']);
    expect(free.every((c) => !c.readOnly)).toBe(true);
  });

  it('starts a member sheet with the roster columns, which nobody types into', () => {
    const cols = gridColumns('members', COLUMNS);
    expect(cols.map((c) => c.key).slice(0, 4)).toEqual(['name', 'rank', 'hq', 'power']);
    expect(cols.slice(0, 4).every((c) => c.readOnly && c.columnId === null)).toBe(true);
    expect(cols).toHaveLength(7);
  });
});

describe('visibleRows', () => {
  const rows = [
    freeRow('r2', 2, { 'c-name': 'Zed', 'c-power': '500' }),
    freeRow('r1', 1, { 'c-name': 'Ann', 'c-power': '1500', 'c-status': 'Yes' }),
    freeRow('r3', 3, { 'c-name': 'Bo' }),
  ];

  it('runs a free sheet in the order its rows were added when unsorted', () => {
    const out = visibleRows(rows, free, {
      search: '',
      sort: [],
      filters: NO_FILTERS,
      kind: 'free',
    });
    expect(out.map((r) => r.rowId)).toEqual(['r1', 'r2', 'r3']);
  });

  it('sorts a number column as numbers, an empty cell last both ways', () => {
    const desc = visibleRows(rows, free, {
      search: '',
      sort: [{ key: 'c-power', direction: 'desc' }],
      filters: NO_FILTERS,
      kind: 'free',
    });
    expect(desc.map((r) => r.rowId)).toEqual(['r1', 'r2', 'r3']);
    const asc = visibleRows(rows, free, {
      search: '',
      sort: [{ key: 'c-power', direction: 'asc' }],
      filters: NO_FILTERS,
      kind: 'free',
    });
    expect(asc.map((r) => r.rowId)).toEqual(['r2', 'r1', 'r3']);
  });

  it('searches every cell, and keeps only the chosen dropdown values', () => {
    expect(
      visibleRows(rows, free, { search: 'ze', sort: [], filters: NO_FILTERS, kind: 'free' }).map(
        (r) => r.rowId,
      ),
    ).toEqual(['r2']);
    expect(
      visibleRows(rows, free, {
        search: '',
        sort: [],
        filters: { values: { 'c-status': [''] }, former: false },
        kind: 'free',
      }).map((r) => r.rowId),
    ).toEqual(['r2', 'r3']);
  });

  it('ignores a filter left on a column that was removed', () => {
    // The removed column took its cells with it, so the filter would empty the
    // sheet, and its chips went with the column: nothing would clear it.
    const filters = { values: { 'c-gone': ['1'], 'c-status': [] }, former: false };
    expect(liveFilters(filters, free)).toEqual([]);
    expect(
      visibleRows(rows, free, { search: '', sort: [], filters, kind: 'free' }).map((r) => r.rowId),
    ).toEqual(['r1', 'r2', 'r3']);
  });

  it('runs a member sheet by rank, then name, and hides members who left until asked', () => {
    const members = [
      memberRow('b', 'Ben', 2),
      memberRow('a', 'Ann', 4),
      memberRow('c', 'Cy', 2),
      memberRow('g', 'Gone', 5, { onRoster: false, rowId: 'rg' }),
    ];
    const cols = gridColumns('members', COLUMNS);
    const base = { search: '', sort: [], kind: 'members' as const };
    expect(visibleRows(members, cols, { ...base, filters: NO_FILTERS }).map((r) => r.name)).toEqual(
      ['Ann', 'Ben', 'Cy'],
    );
    expect(
      visibleRows(members, cols, { ...base, filters: { values: {}, former: true } }).map(
        (r) => r.name,
      ),
    ).toEqual(['Gone', 'Ann', 'Ben', 'Cy']);
  });
});

describe('the selection', () => {
  it('spans two corners in either order', () => {
    expect(rectOf({ r: 3, c: 1 }, { r: 1, c: 2 })).toEqual({
      top: 1,
      left: 1,
      bottom: 3,
      right: 2,
    });
  });

  it('steps inside the grid, and to its edge with far', () => {
    expect(step({ r: 0, c: 0 }, 'up', 5, 3)).toEqual({ r: 0, c: 0 });
    expect(step({ r: 0, c: 2 }, 'right', 5, 3)).toEqual({ r: 0, c: 2 });
    expect(step({ r: 1, c: 1 }, 'down', 5, 3, true)).toEqual({ r: 4, c: 1 });
    expect(step({ r: 1, c: 1 }, 'left', 5, 3, true)).toEqual({ r: 1, c: 0 });
  });
});

describe('pasteChanges', () => {
  const rows = [freeRow('r1', 1, { 'c-name': 'Ann' }), freeRow('r2', 2)];

  it('fills from the active cell rightward and down, growing a free sheet', () => {
    const out = pasteChanges(
      [
        ['Ann', '1.5M'],
        ['Ben', '800k'],
        ['Cy', '20'],
      ],
      rectOf({ r: 0, c: 0 }, { r: 0, c: 0 }),
      rows,
      free,
      true,
      100,
    );
    expect(out.newRows).toBe(1);
    expect(out.changes).toEqual([
      { target: { row: 'r1' }, column: 'c-power', value: '1500000' },
      { target: { row: 'r2' }, column: 'c-name', value: 'Ben' },
      { target: { row: 'r2' }, column: 'c-power', value: '800000' },
      { target: { new: 0 }, column: 'c-name', value: 'Cy' },
      { target: { new: 0 }, column: 'c-power', value: '20' },
    ]);
  });

  it('counts a word in a number column, and a cell past the last column', () => {
    const out = pasteChanges(
      [['lots', 'Yes', 'extra']],
      rectOf({ r: 0, c: 1 }, { r: 0, c: 1 }),
      rows,
      free,
      true,
      100,
    );
    expect(out.invalid).toBe(1);
    expect(out.dropped).toBe(1);
    expect(out.changes).toEqual([{ target: { row: 'r1' }, column: 'c-status', value: 'Yes' }]);
  });

  it('fills a whole selection with one copied cell', () => {
    const out = pasteChanges(
      [['Asked']],
      rectOf({ r: 0, c: 2 }, { r: 1, c: 2 }),
      rows,
      free,
      true,
      100,
    );
    expect(out.changes.map((c) => c.target)).toEqual([{ row: 'r1' }, { row: 'r2' }]);
    expect(out.newRows).toBe(0);
  });

  it('drops rows past a member sheet, and never writes the roster columns', () => {
    const cols = gridColumns('members', COLUMNS);
    const members = [memberRow('a', 'Ann', 4)];
    const out = pasteChanges(
      [
        ['Someone', 'x'],
        ['Other', 'y'],
      ],
      rectOf({ r: 0, c: 3 }, { r: 0, c: 3 }),
      members,
      cols,
      false,
      0,
    );
    expect(out.changes).toEqual([{ target: { player: 'a' }, column: 'c-name', value: 'x' }]);
    expect(out.dropped).toBe(3);
  });

  it('writes nothing for a cell that already holds the value', () => {
    const out = pasteChanges(
      [['Ann']],
      rectOf({ r: 0, c: 0 }, { r: 0, c: 0 }),
      rows,
      free,
      true,
      100,
    );
    expect(out.changes).toEqual([]);
  });
});

describe('clear, copy and undo', () => {
  const rows = [
    freeRow('r1', 1, { 'c-name': 'Ann', 'c-power': '1500' }),
    freeRow('r2', 2, { 'c-name': 'Say "hi"' }),
  ];

  it('clears only the cells that hold something', () => {
    expect(clearChanges(rectOf({ r: 0, c: 0 }, { r: 1, c: 2 }), rows, free)).toEqual([
      { target: { row: 'r1' }, column: 'c-name', value: '' },
      { target: { row: 'r1' }, column: 'c-power', value: '' },
      { target: { row: 'r2' }, column: 'c-name', value: '' },
    ]);
  });

  it('copies the selection as tab-separated text', () => {
    expect(copySelection(rectOf({ r: 0, c: 0 }, { r: 1, c: 1 }), rows, free)).toBe(
      'Ann\t1500\n"Say ""hi"""\t',
    );
  });

  it('remembers what a write overwrites, so it can be put back', () => {
    const changes = [
      { target: { row: 'r1' }, column: 'c-name', value: 'Changed' },
      { target: { new: 0 }, column: 'c-name', value: 'New' },
    ];
    expect(undoOf(changes, rows)).toEqual([
      { target: { row: 'r1' }, column: 'c-name', value: 'Ann' },
    ]);
    expect(undoOf([{ target: { row: 'just-made' }, column: 'c-name', value: 'x' }], rows)).toEqual(
      [],
    );
  });

  it('names the rows a paste adds, in order, and draws them at the end', () => {
    let n = 0;
    const out = materialize(
      [
        { target: { row: 'r1' }, column: 'c', value: 'a' },
        { target: { new: 1 }, column: 'c', value: 'b' },
        { target: { new: 0 }, column: 'c', value: 'c' },
      ],
      2,
      () => {
        n += 1;
        return `id${n}`;
      },
    );
    expect(out.ids).toEqual(['id1', 'id2']);
    expect(out.changes.map((c) => c.target)).toEqual([
      { row: 'r1' },
      { row: 'id2' },
      { row: 'id1' },
    ]);
    const grown = withNewRows(rows, out.ids);
    expect(grown.map((r) => [r.rowId, r.position])).toEqual([
      ['r1', 1],
      ['r2', 2],
      ['id1', 3],
      ['id2', 4],
    ]);
    expect(withNewRows(grown, ['id1'])).toHaveLength(4);
  });

  it('shows a write before it lands, an empty value as a cleared cell', () => {
    const next = applyChanges(rows, [
      { target: { row: 'r1' }, column: 'c-power', value: '' },
      { target: { row: 'r2' }, column: 'c-status', value: 'Yes' },
    ]);
    expect(next[0]?.cells).toEqual({ 'c-name': 'Ann' });
    expect(next[1]?.cells).toEqual({ 'c-name': 'Say "hi"', 'c-status': 'Yes' });
  });

  it('sends each change as write_sheet reads it', () => {
    expect(
      wireCells([
        { target: { player: 'p' }, column: 'c', value: '1' },
        { target: { new: 2 }, column: 'c', value: 'x' },
      ]),
    ).toEqual([
      { player: 'p', column: 'c', value: '1' },
      { new: 2, column: 'c', value: 'x' },
    ]);
  });
});
