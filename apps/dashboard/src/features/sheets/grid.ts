// The grid of a sheet, without React: its columns, the selection, and what a
// paste, a clear or a copy turns into. The component draws this and sends what
// it returns to write_sheet (0402).

import { type SortState, searchRows, sortRows } from '../../lib/tableControls';
import { type ColumnKind, copyText, parseCell, sortValue, toTsv } from './cells';

export type SheetKind = 'free' | 'members';

export interface Sheet {
  sheetId: string;
  title: string;
  kind: SheetKind;
  note: string;
  position: number;
  updatedAt: string;
  editedByName: string | null;
}

export interface SheetColumn {
  columnId: string;
  label: string;
  kind: ColumnKind;
  options: string[];
  position: number;
}

/** Which row a cell change goes to: a stored row (or one the same write adds,
 * by the id the page chose), a member of a member sheet (whose row is made on
 * first write), or, before `materialize`, the n-th row a paste adds. */
export type Target = { row: string } | { player: string } | { new: number };

export interface SheetRow {
  /** Stable across refetches: the stored row, or the member. */
  key: string;
  target: Target;
  rowId: string | null;
  playerId: string | null;
  position: number;
  name: string | null;
  memberRank: number | null;
  hqLevel: number | null;
  power: number | null;
  /** Null on a free sheet; false for a member who has left. */
  onRoster: boolean | null;
  cells: Readonly<Record<string, string>>;
  updatedAt: string | null;
  editedByName: string | null;
  /** The empty row at the end of a free sheet, not stored until typed into. */
  ghost?: boolean;
}

export interface Change {
  target: Target;
  column: string;
  value: string;
}

/** A column as the grid draws it. A member sheet starts with four the roster
 * supplies (name, rank, HQ, power), which nobody types into. */
export interface GridColumn {
  key: string;
  label: string;
  kind: ColumnKind;
  options: readonly string[];
  /** The stored column, or null for one the roster supplies. */
  columnId: string | null;
  readOnly: boolean;
}

export const FIXED_KEYS = ['name', 'rank', 'hq', 'power'] as const;
type FixedKey = (typeof FIXED_KEYS)[number];

export interface FixedLabels {
  name: string;
  rank: string;
  hq: string;
  power: string;
}

const ENGLISH_LABELS: FixedLabels = { name: 'Name', rank: 'Rank', hq: 'HQ', power: 'Power' };

export function gridColumns(
  kind: SheetKind,
  columns: readonly SheetColumn[],
  labels: FixedLabels = ENGLISH_LABELS,
): GridColumn[] {
  const fixed: GridColumn[] =
    kind === 'members'
      ? (
          [
            ['name', 'text'],
            ['rank', 'text'],
            ['hq', 'number'],
            ['power', 'number'],
          ] as const
        ).map(([key, kindOf]) => ({
          key,
          label: labels[key],
          kind: kindOf,
          options: [],
          columnId: null,
          readOnly: true,
        }))
      : [];
  const own = [...columns]
    .sort((a, b) => a.position - b.position || a.label.localeCompare(b.label))
    .map((c) => ({
      key: c.columnId,
      label: c.label,
      kind: c.kind,
      options: c.options,
      columnId: c.columnId,
      readOnly: false,
    }));
  return [...fixed, ...own];
}

function fixedValue(row: SheetRow, key: FixedKey): string {
  switch (key) {
    case 'name':
      return row.name ?? '';
    case 'rank':
      return row.memberRank === null ? '' : `R${row.memberRank}`;
    case 'hq':
      return row.hqLevel === null ? '' : String(row.hqLevel);
    default:
      return row.power === null ? '' : String(row.power);
  }
}

/** A cell's stored value ('' when empty). */
export function cellValue(row: SheetRow, column: GridColumn): string {
  return column.columnId === null
    ? fixedValue(row, column.key as FixedKey)
    : (row.cells[column.columnId] ?? '');
}

// ---------------------------------------------------------------------------
// Ordering and narrowing.

export interface Filters {
  /** Per column id, the values kept ('' = empty). Absent or empty = all. */
  values: Readonly<Record<string, readonly string[]>>;
  /** Show members who have left (a member sheet). */
  former: boolean;
}

export const NO_FILTERS: Filters = { values: {}, former: false };

/** The value filters that narrow anything: a value chosen, on a column the grid
 * still has. A column removed with its filter on took its cells with it (0402),
 * so its filter would empty the sheet with no chip left to clear it. */
export function liveFilters(
  filters: Filters,
  columns: readonly GridColumn[],
): Array<[string, readonly string[]]> {
  const ids = new Set(columns.map((c) => c.columnId));
  return Object.entries(filters.values).filter(
    ([columnId, values]) => values.length > 0 && ids.has(columnId),
  );
}

/** The rows to draw: filtered, searched, sorted. With no sort a free sheet runs
 * in the order its rows were added, and a member sheet by rank, then name. */
export function visibleRows(
  rows: readonly SheetRow[],
  columns: readonly GridColumn[],
  options: { search: string; sort: readonly SortState[]; filters: Filters; kind: SheetKind },
): SheetRow[] {
  const live = liveFilters(options.filters, columns);
  const kept = rows.filter((row) => {
    if (options.kind === 'members' && row.onRoster === false && !options.filters.former) {
      return false;
    }
    for (const [columnId, values] of live) {
      if (!values.includes(row.cells[columnId] ?? '')) return false;
    }
    return true;
  });
  type Rec = Record<string, string | number | null> & { readonly ref: SheetRow };
  const recs: Rec[] = kept.map((row) => {
    const rec: Record<string, string | number | null> = {
      __pos: row.position,
      __text: columns.map((c) => cellValue(row, c)).join('\u0001'),
    };
    for (const c of columns) {
      rec[`c:${c.key}`] =
        c.key === 'rank'
          ? row.memberRank
          : c.key === 'name'
            ? row.name
            : sortValue(c.kind, cellValue(row, c));
    }
    return Object.assign(rec, { ref: row }) as Rec;
  });
  const searched = searchRows(recs, options.search, ['__text']);
  const fallback: SortState[] =
    options.kind === 'members'
      ? [
          { key: 'c:rank', direction: 'desc' },
          { key: 'c:name', direction: 'asc' },
        ]
      : [{ key: '__pos', direction: 'asc' }];
  const keys =
    options.sort.length > 0
      ? options.sort.map((s) => ({ key: `c:${s.key}`, direction: s.direction }))
      : fallback;
  return sortRows(searched, keys).map((rec) => rec.ref);
}

// ---------------------------------------------------------------------------
// The selection.

export interface Pos {
  r: number;
  c: number;
}

export interface Rect {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

export function rectOf(a: Pos, b: Pos): Rect {
  return {
    top: Math.min(a.r, b.r),
    left: Math.min(a.c, b.c),
    bottom: Math.max(a.r, b.r),
    right: Math.max(a.c, b.c),
  };
}

export function inRect(rect: Rect, r: number, c: number): boolean {
  return r >= rect.top && r <= rect.bottom && c >= rect.left && c <= rect.right;
}

export type Direction = 'up' | 'down' | 'left' | 'right';

/** One step, or to the edge with `far` (Ctrl+arrow), kept inside the grid. */
export function step(pos: Pos, direction: Direction, rows: number, cols: number, far = false): Pos {
  const lastRow = Math.max(0, rows - 1);
  const lastCol = Math.max(0, cols - 1);
  switch (direction) {
    case 'up':
      return { r: far ? 0 : Math.max(0, pos.r - 1), c: pos.c };
    case 'down':
      return { r: far ? lastRow : Math.min(lastRow, pos.r + 1), c: pos.c };
    case 'left':
      return { r: pos.r, c: far ? 0 : Math.max(0, pos.c - 1) };
    default:
      return { r: pos.r, c: far ? lastCol : Math.min(lastCol, pos.c + 1) };
  }
}

// ---------------------------------------------------------------------------
// What an action writes.

export interface PasteOutcome {
  changes: Change[];
  /** Rows this paste adds to a free sheet, at its end. */
  newRows: number;
  /** Cells whose text is not a value of their column (a word in a number). */
  invalid: number;
  /** Cells that fell on a column nobody types into, or past the grid's edge. */
  dropped: number;
}

/** A pasted block, from `start` rightward and down. Rows past the last grow a
 * free sheet; on a member sheet they are dropped, since its rows are the
 * roster. A single cell pasted over a selection fills all of it, as in Excel.
 * Unchanged cells are left out, so a paste of the same block twice writes
 * nothing the second time. */
export function pasteChanges(
  block: readonly (readonly string[])[],
  selection: Rect,
  rows: readonly SheetRow[],
  columns: readonly GridColumn[],
  canAddRows: boolean,
  maxNewRows: number,
): PasteOutcome {
  const single = block.length === 1 && block[0]?.length === 1;
  const height = single ? selection.bottom - selection.top + 1 : block.length;
  const out: PasteOutcome = { changes: [], newRows: 0, invalid: 0, dropped: 0 };
  for (let i = 0; i < height; i += 1) {
    const line = single ? (block[0] as readonly string[]) : (block[i] as readonly string[]);
    const width = single ? selection.right - selection.left + 1 : line.length;
    const r = selection.top + i;
    const row = rows[r];
    let target: Target;
    if (row !== undefined) {
      target = row.target;
    } else if (canAddRows && r - rows.length < maxNewRows) {
      target = { new: r - rows.length };
    } else {
      out.dropped += width;
      continue;
    }
    for (let j = 0; j < width; j += 1) {
      const text = single ? (line[0] as string) : (line[j] as string);
      const column = columns[selection.left + j];
      if (column === undefined || column.readOnly || column.columnId === null) {
        out.dropped += 1;
        continue;
      }
      const value = parseCell(column.kind, text, column.options);
      if (value === null) {
        out.invalid += 1;
        continue;
      }
      if (row !== undefined && cellValue(row, column) === value) continue;
      if (row === undefined && value === '') continue;
      if ('new' in target) out.newRows = Math.max(out.newRows, target.new + 1);
      out.changes.push({ target, column: column.columnId, value });
    }
  }
  return out;
}

/** Emptying every cell of the selection that holds something. */
export function clearChanges(
  selection: Rect,
  rows: readonly SheetRow[],
  columns: readonly GridColumn[],
): Change[] {
  const changes: Change[] = [];
  for (let r = selection.top; r <= selection.bottom; r += 1) {
    const row = rows[r];
    if (row === undefined) continue;
    for (let c = selection.left; c <= selection.right; c += 1) {
      const column = columns[c];
      if (column === undefined || column.readOnly || column.columnId === null) continue;
      if (cellValue(row, column) !== '') {
        changes.push({ target: row.target, column: column.columnId, value: '' });
      }
    }
  }
  return changes;
}

/** The selection as a spreadsheet would paste it. */
export function copySelection(
  selection: Rect,
  rows: readonly SheetRow[],
  columns: readonly GridColumn[],
): string {
  const lines: string[][] = [];
  for (let r = selection.top; r <= selection.bottom; r += 1) {
    const row = rows[r];
    if (row === undefined) continue;
    const line: string[] = [];
    for (let c = selection.left; c <= selection.right; c += 1) {
      const column = columns[c];
      if (column !== undefined) line.push(copyText(column.kind, cellValue(row, column)));
    }
    lines.push(line);
  }
  return toTsv(lines);
}

/** What puts back the cells a set of changes is about to overwrite: the undo
 * of a write. A row the same write adds has nothing to put back. */
export function undoOf(changes: readonly Change[], rows: readonly SheetRow[]): Change[] {
  const byKey = new Map<string, SheetRow>();
  for (const row of rows) {
    if (row.ghost) continue;
    if (row.rowId !== null) byKey.set(`row:${row.rowId}`, row);
    if (row.playerId !== null) byKey.set(`player:${row.playerId}`, row);
  }
  const undo: Change[] = [];
  for (const change of changes) {
    if ('new' in change.target) continue;
    const key =
      'row' in change.target ? `row:${change.target.row}` : `player:${change.target.player}`;
    const row = byKey.get(key);
    if (row === undefined && 'row' in change.target) continue;
    undo.push({
      target: change.target,
      column: change.column,
      value: row?.cells[change.column] ?? '',
    });
  }
  return undo;
}

/** Name the rows a paste adds: `makeId` gives each its id, in order, so every
 * change names a row before it is sent (write_sheet's p_new_rows). */
export function materialize(
  changes: readonly Change[],
  newRows: number,
  makeId: () => string,
): { changes: Change[]; ids: string[] } {
  const ids = Array.from({ length: newRows }, () => makeId());
  return {
    ids,
    changes: changes.map((change) =>
      'new' in change.target
        ? { ...change, target: { row: ids[change.target.new] as string } }
        : change,
    ),
  };
}

/** A stored row of a free sheet, as the screen draws it before the refetch. */
export function emptyRow(id: string, position: number): SheetRow {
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
    cells: {},
    updatedAt: null,
    editedByName: null,
  };
}

/** The rows with the new ones a write adds, at the end, as write_sheet puts them. */
export function withNewRows(rows: readonly SheetRow[], ids: readonly string[]): SheetRow[] {
  if (ids.length === 0) return [...rows];
  const last = rows.reduce((max, row) => Math.max(max, row.position), 0);
  const known = new Set(rows.map((row) => row.rowId));
  return [
    ...rows,
    ...ids.filter((id) => !known.has(id)).map((id, index) => emptyRow(id, last + index + 1)),
  ];
}

/** Changes as write_sheet reads them. */
export function wireCells(changes: readonly Change[]): Array<Record<string, string | number>> {
  return changes.map((change) => ({
    ...change.target,
    column: change.column,
    value: change.value,
  }));
}

/** The rows with `changes` already applied: what the screen shows while the
 * write is on its way. New rows are left to the refetch. */
export function applyChanges(rows: readonly SheetRow[], changes: readonly Change[]): SheetRow[] {
  const patches = new Map<string, Record<string, string>>();
  for (const change of changes) {
    if ('new' in change.target) continue;
    const key =
      'row' in change.target ? `row:${change.target.row}` : `player:${change.target.player}`;
    const patch = patches.get(key) ?? {};
    patch[change.column] = change.value;
    patches.set(key, patch);
  }
  if (patches.size === 0) return [...rows];
  return rows.map((row) => {
    const patch =
      (row.rowId !== null ? patches.get(`row:${row.rowId}`) : undefined) ??
      (row.playerId !== null ? patches.get(`player:${row.playerId}`) : undefined);
    if (patch === undefined) return row;
    const cells: Record<string, string> = { ...row.cells };
    for (const [column, value] of Object.entries(patch)) {
      if (value === '') delete cells[column];
      else cells[column] = value;
    }
    return { ...row, cells };
  });
}
