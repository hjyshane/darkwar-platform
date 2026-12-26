// Sheets (0402, owner 2026-12-14): tables the alliance keeps the way it would
// keep a spreadsheet — a list of people moving in, a member checklist, anything
// with rows and columns. Officers and admins only (sheets.manage), filed under
// Tools. A member sheet's rows are the roster now; a free sheet's are typed or
// pasted in.

import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Explain } from '../../components/Explain';
import { ExportButton } from '../../components/ExportButton';
import { MemberFilterBar } from '../../components/MemberFilterBar';
import { QueryProblem } from '../../components/QueryProblem';
import { TableSearch } from '../../components/TableSearch';
import { Select } from '../../components/ui/Select';
import { Tabs } from '../../components/ui/Tabs';
import { type Translate, useT } from '../../lib/i18n';
import { isAllowed, usePermissions } from '../../lib/permissions';
import { type SortState, nextSortKeys } from '../../lib/tableControls';
import { SERVER_ZONE, zonedTime } from '../../lib/timezone';
import { replaceHash, useHash } from '../../lib/useHash';
import { useMemberFilter } from '../../lib/useMemberFilter';
import { useActiveAlliance } from '../../lib/useMyAlliances';
import { useSession } from '../../lib/useSession';
import { SheetGrid } from './SheetGrid';
import { type ColumnKind, parseOptions } from './cells';
import {
  SHEETS_KEY,
  addColumn,
  columnsKey,
  createSheet,
  deleteColumn,
  deleteRows,
  deleteSheet,
  listKey,
  placeColumns,
  rowsKey,
  updateColumn,
  updateSheet,
  useSheetColumns,
  useSheetRows,
  useSheets,
  writeSheet,
} from './data';
import {
  type Change,
  type Filters,
  NO_FILTERS,
  type Sheet,
  type SheetColumn,
  type SheetKind,
  type SheetRow,
  applyChanges,
  cellValue,
  emptyRow,
  gridColumns,
  liveFilters,
  materialize,
  undoOf,
  visibleRows,
  withNewRows,
} from './grid';
import './sheets.css';

const SHEET_IN_HASH = /[?&]sheet=([0-9a-f-]{36})/;

/** The sheet an address names (`#/sheets?sheet=<uuid>`), or null for the first. */
export function sheetIdFromHash(hash: string): string | null {
  return SHEET_IN_HASH.exec(hash)?.[1] ?? null;
}

export function sheetHash(sheetId: string): string {
  return `#/sheets?sheet=${sheetId}`;
}

const MAX_ROWS = 1000;
const NO_ROWS: SheetRow[] = [];

export function SheetsPage() {
  const t = useT();
  const { data: session } = useSession();
  const { data: permissions } = usePermissions();
  const { active } = useActiveAlliance();
  const allianceId = active?.alliance_id ?? null;
  const mayManage = isAllowed(permissions?.grants, session?.role, 'sheets.manage');
  const hash = useHash();
  const wanted = sheetIdFromHash(hash);
  const sheets = useSheets(allianceId);
  const list = sheets.data ?? [];
  const current = list.find((sheet) => sheet.sheetId === wanted) ?? list[0] ?? null;
  const [creating, setCreating] = useState(false);

  return (
    <section aria-labelledby="sheets-heading" className="participation-screen sheets-screen">
      <div className="entity">
        <header className="entity-head">
          <span aria-hidden="true" className="entity-mark">
            ▦
          </span>
          <div>
            <h2 id="sheets-heading">{t('Sheets')}</h2>
            <p className="entity-meta">
              <span>{t('Lists and checklists the alliance keeps, like a spreadsheet')}</span>
            </p>
          </div>
        </header>
      </div>

      <div className="panel">
        {sheets.error && (
          <QueryProblem
            onRetry={() => void sheets.refetch()}
            retrying={sheets.isFetching}
            what={t('the sheets')}
          />
        )}
        {sheets.isPending && <p className="empty loading">{t('Loading…')}</p>}
        <div className="sheet-tabs-bar">
          {list.length > 0 && (
            <Tabs
              className="sheet-tabs"
              items={list.map((sheet) => ({
                id: sheet.sheetId,
                label: sheet.title,
              }))}
              label={t('Sheets')}
              onChange={(id) => replaceHash(sheetHash(id))}
              value={current?.sheetId ?? null}
            />
          )}
          {mayManage && (
            <button
              aria-expanded={creating}
              onClick={() => setCreating((open) => !open)}
              type="button"
            >
              {t('New sheet')}
            </button>
          )}
        </div>

        {creating && mayManage && (
          <NewSheetForm
            onCancel={() => setCreating(false)}
            onCreated={(id) => {
              setCreating(false);
              replaceHash(sheetHash(id));
            }}
            position={list.reduce((max, sheet) => Math.max(max, sheet.position), 0) + 10}
          />
        )}

        {sheets.data && list.length === 0 && !creating && (
          <p className="empty">
            {t(
              'No sheets yet. Start one with New sheet: a list of people moving in, a checklist of members, anything with rows and columns.',
            )}
          </p>
        )}

        {current && (
          <SheetView
            allianceId={allianceId}
            key={current.sheetId}
            mayManage={mayManage}
            sheet={current}
          />
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Making a sheet.

type Start = 'free' | 'members' | 'migration' | 'checklist';

interface Template {
  title: string;
  kind: SheetKind;
  columns: Array<{ label: string; kind: ColumnKind; options?: string[] }>;
}

/** What each way to start makes. The two lists the owner asked for come ready
 * with columns; the blank ones with one to type into. */
function template(start: Start, t: Translate): Template {
  switch (start) {
    case 'migration':
      return {
        title: t('Migration list'),
        kind: 'free',
        columns: [
          { label: t('Name'), kind: 'text' },
          { label: t('Server'), kind: 'number' },
          { label: t('Power'), kind: 'number' },
          {
            label: t('Status'),
            kind: 'dropdown',
            options: [t('Contacted'), t('Accepted'), t('Declined'), t('Arrived')],
          },
          { label: t('Note'), kind: 'note' },
        ],
      };
    case 'checklist':
      return {
        title: t('Member checklist'),
        kind: 'members',
        columns: [
          { label: t('Done'), kind: 'checkbox' },
          { label: t('Note'), kind: 'note' },
        ],
      };
    case 'members':
      return {
        title: '',
        kind: 'members',
        columns: [{ label: t('Done'), kind: 'checkbox' }],
      };
    default:
      return {
        title: '',
        kind: 'free',
        columns: [{ label: t('Name'), kind: 'text' }],
      };
  }
}

function NewSheetForm({
  position,
  onCreated,
  onCancel,
}: {
  position: number;
  onCreated: (sheetId: string) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const client = useQueryClient();
  const [start, setStart] = useState<Start>('migration');
  const [title, setTitle] = useState(() => template('migration', t).title);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const choose = (next: Start) => {
    setStart(next);
    const made = template(next, t);
    setTitle(made.title);
  };

  const starts: Array<{ id: Start; label: string; hint: string }> = [
    {
      id: 'migration',
      label: t('Migration list'),
      hint: t('Name, server, power, status and a note, for people moving in'),
    },
    {
      id: 'checklist',
      label: t('Member checklist'),
      hint: t('One row per member, with a tick and a note'),
    },
    { id: 'free', label: t('Blank sheet'), hint: t('Rows you type or paste in') },
    {
      id: 'members',
      label: t('Blank member sheet'),
      hint: t('One row per member of the roster now'),
    },
  ];

  return (
    <form
      className="sheet-new"
      onSubmit={(event) => {
        event.preventDefault();
        if (title.trim() === '') return;
        const made = template(start, t);
        setBusy(true);
        setError(null);
        void (async () => {
          try {
            const sheetId = await createSheet({
              title: title.trim(),
              kind: made.kind,
              position,
            });
            for (const [index, column] of made.columns.entries()) {
              await addColumn({
                sheetId,
                label: column.label,
                kind: column.kind,
                options: column.options ?? [],
                position: (index + 1) * 10,
              });
            }
            await client.invalidateQueries({ queryKey: SHEETS_KEY });
            onCreated(sheetId);
          } catch (failure) {
            setError((failure as Error).message);
          } finally {
            setBusy(false);
          }
        })();
      }}
    >
      <fieldset className="sheet-starts">
        <legend>{t('Start from')}</legend>
        {starts.map((option) => (
          <label className="sheet-start" key={option.id}>
            <input
              checked={start === option.id}
              name="sheet-start"
              onChange={() => choose(option.id)}
              type="radio"
            />
            <span>
              <strong>{option.label}</strong>
              <small>{option.hint}</small>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="sheet-fields">
        <label>
          {t('Title')}
          <input
            maxLength={80}
            onChange={(event) => setTitle(event.target.value)}
            required
            value={title}
          />
        </label>
        <button disabled={busy || title.trim() === ''} type="submit">
          {t('Create')}
        </button>
        <button onClick={onCancel} type="button">
          {t('Cancel')}
        </button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

// ---------------------------------------------------------------------------
// One sheet.

interface Pending {
  id: number;
  changes: Change[];
  newIds: string[];
}

function SheetView({
  sheet,
  mayManage,
  allianceId,
}: {
  sheet: Sheet;
  mayManage: boolean;
  allianceId: string | null;
}) {
  const t = useT();
  const client = useQueryClient();
  const columnsQuery = useSheetColumns(sheet.sheetId);
  const rowsQuery = useSheetRows(sheet.sheetId);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<SortState[]>([]);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [pending, setPending] = useState<Pending[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [ghostId, setGhostId] = useState<string>(() => crypto.randomUUID());
  const queue = useRef<Promise<void>>(Promise.resolve());
  const undoStack = useRef<Change[][]>([]);
  const seq = useRef(0);

  const labels = useMemo(
    () => ({ name: t('Name'), rank: t('Rank'), hq: t('HQ'), power: t('Power') }),
    [t],
  );
  const columns = columnsQuery.data;
  const grid = useMemo(
    () => gridColumns(sheet.kind, columns ?? [], labels),
    [sheet.kind, columns, labels],
  );

  // What the server has, with the writes still on their way laid over it, so
  // a cell shows what was typed at once and does not flicker back on a refetch.
  const server = rowsQuery.data ?? NO_ROWS;
  const rows = useMemo(
    () =>
      pending.reduce(
        (acc, write) => applyChanges(withNewRows(acc, write.newIds), write.changes),
        server,
      ),
    [server, pending],
  );
  const stored = rows.filter((row) => row.rowId !== null).length;
  // Who left is out of every count until asked for, the rank chips' too.
  const current = useMemo(
    () => (filters.former ? rows : rows.filter((row) => row.onRoster !== false)),
    [rows, filters.former],
  );
  const member = useMemberFilter(
    sheet.kind === 'members' ? current : NO_ROWS,
    (row) => row.memberRank,
    (row) => row.playerId ?? '',
  );
  const base = sheet.kind === 'members' ? member.rows : current;
  const shown = visibleRows(base, grid, { search, sort, filters, kind: sheet.kind });
  const gone = rows.filter((row) => row.onRoster === false).length;
  const canAddRows = mayManage && sheet.kind === 'free' && stored < MAX_ROWS;
  const ghost = useMemo(
    () => (canAddRows ? { ...emptyRow(ghostId, 0), ghost: true } : null),
    [canAddRows, ghostId],
  );

  const write = (changes: Change[], newRows: number, recordUndo = true): string | null => {
    if (changes.length === 0 && newRows === 0) return null;
    // The first new row is the empty one at the end, whose id is already drawn.
    let first = true;
    const named = materialize(changes, newRows, () => {
      if (first) {
        first = false;
        return ghostId;
      }
      return crypto.randomUUID();
    });
    if (recordUndo) {
      const undo = undoOf(named.changes, rows);
      if (undo.length > 0) {
        undoStack.current.push(undo);
        if (undoStack.current.length > 50) undoStack.current.shift();
      }
    }
    seq.current += 1;
    const id = seq.current;
    setPending((list) => [...list, { id, changes: named.changes, newIds: named.ids }]);
    let nextGhost: string | null = null;
    if (named.ids.length > 0) {
      nextGhost = crypto.randomUUID();
      setGhostId(nextGhost);
    }
    setFailure(null);
    const sheetId = sheet.sheetId;
    // One at a time, in order: the second cell typed into a new row needs the
    // first write to have made the row.
    queue.current = queue.current
      .then(() => writeSheet(sheetId, named.changes, named.ids))
      .then(
        () => client.invalidateQueries({ queryKey: rowsKey(sheetId) }),
        async (error: Error) => {
          setFailure(error.message);
          await client.invalidateQueries({ queryKey: rowsKey(sheetId) });
        },
      )
      .finally(() => setPending((list) => list.filter((write) => write.id !== id)));
    return nextGhost;
  };

  const undo = () => {
    const last = undoStack.current.pop();
    if (last === undefined) {
      setNotice(t('Nothing to undo.'));
      return;
    }
    write(last, 0, false);
    setNotice(t('Undone.'));
  };

  const onSort = useCallback(
    (key: string, additive: boolean) => setSort((current) => nextSortKeys(current, key, additive)),
    [],
  );

  const selectedSet = new Set(selectedKeys);
  const selectedStored = rows.filter((row) => selectedSet.has(row.key) && row.rowId !== null);

  const removeRows = async () => {
    const ids = selectedStored.map((row) => row.rowId as string);
    if (ids.length === 0) return;
    const question =
      sheet.kind === 'members'
        ? t(
            'Clear what is written in {count} rows? The members stay on the sheet. This cannot be undone.',
            {
              count: ids.length,
            },
          )
        : t('Delete {count} rows? This cannot be undone.', { count: ids.length });
    if (!window.confirm(question)) return;
    const sheetId = sheet.sheetId;
    // Behind the cell writes still on their way, in the same queue: a queued
    // write to a member's row would otherwise run after the delete and bring
    // the row back, and one to a free row would fail on a row already gone.
    // What undo holds may name these rows, so it goes too.
    const done = queue.current
      .then(() => deleteRows(ids))
      .then(
        () => {
          undoStack.current = [];
          setFailure(null);
        },
        (error: Error) => setFailure(error.message),
      )
      .then(() => client.invalidateQueries({ queryKey: rowsKey(sheetId) }));
    queue.current = done;
    await done;
  };

  const exportColumns = grid.map((col) => ({
    header: col.label,
    value: (row: SheetRow) => {
      const value = cellValue(row, col);
      if (value === '') return null;
      if (col.kind === 'number') return Number(value);
      if (col.kind === 'checkbox') return value === '1';
      return value;
    },
  }));

  // A refetch that fails keeps what was loaded: the grid stays, with the
  // problem above it, rather than vanishing under a reader mid-sheet.
  const failed = columnsQuery.error ?? rowsQuery.error;
  const loaded = columnsQuery.data !== undefined && rowsQuery.data !== undefined;
  const loading = !loaded && (columnsQuery.isPending || rowsQuery.isPending);
  const filtering =
    liveFilters(filters, grid).length > 0 ||
    (sheet.kind === 'members' && member.bar.shown !== member.bar.total);

  return (
    <div className="sheet-view">
      <p className="subtle sheet-meta">
        {sheet.kind === 'members'
          ? t('One row per member of the roster now')
          : t('Rows typed or pasted in')}
        {' · '}
        {t('Changed {time} by {name}', {
          time: zonedTime(sheet.updatedAt, SERVER_ZONE),
          name: sheet.editedByName ?? t('someone'),
        })}
      </p>

      {mayManage && (
        <div className="sheet-manage">
          <SheetSettings allianceId={allianceId} sheet={sheet} />
          <ColumnsPanel columns={columns ?? []} sheetId={sheet.sheetId} />
        </div>
      )}

      {failed && (
        <QueryProblem
          onRetry={() => {
            void columnsQuery.refetch();
            void rowsQuery.refetch();
          }}
          retrying={columnsQuery.isFetching || rowsQuery.isFetching}
          what={t('this sheet')}
        />
      )}
      {loading && !failed && <p className="empty loading">{t('Loading…')}</p>}

      {loaded && (
        <>
          <TableSearch
            filtered={filtering}
            label={t('Search this sheet')}
            onChange={setSearch}
            shown={shown.length}
            total={current.length}
            unit={sheet.kind === 'members' ? t('members') : t('rows')}
            value={search}
          >
            <ExportButton columns={exportColumns} filename={sheet.title} rows={shown} />
            {mayManage && (
              <>
                <button onClick={undo} title="Ctrl+Z" type="button">
                  {t('Undo')}
                </button>
                {sheet.kind === 'free' && (
                  <button disabled={!canAddRows} onClick={() => write([], 1)} type="button">
                    {t('Add row')}
                  </button>
                )}
                <button
                  disabled={selectedStored.length === 0}
                  onClick={() => void removeRows()}
                  type="button"
                >
                  {sheet.kind === 'members'
                    ? t('Clear selected rows ({count})', { count: selectedStored.length })
                    : t('Delete selected rows ({count})', { count: selectedStored.length })}
                </button>
              </>
            )}
          </TableSearch>
          {sheet.kind === 'members' && <MemberFilterBar {...member.bar} />}
          <ColumnChips filters={filters} goneCount={gone} grid={grid} onChange={setFilters} />

          <p aria-live="polite" className="note sheet-notice">
            {notice}
          </p>
          {failure && (
            <p className="error" role="alert">
              {t('That change was not saved: {reason}', { reason: failure })}
            </p>
          )}

          <SheetGrid
            canEdit={mayManage}
            columns={grid}
            ghost={ghost}
            maxNewRows={MAX_ROWS - stored}
            onNotice={setNotice}
            onSelectRows={setSelectedKeys}
            onSort={onSort}
            onUndo={undo}
            onWrite={(changes, newRows) => write(changes, newRows)}
            rows={shown}
            sort={sort}
            title={sheet.title}
          />
          {grid.length === 0 && mayManage && (
            <p className="empty">{t('This sheet has no columns yet. Add one under Columns.')}</p>
          )}

          <Explain>
            <ul className="note sheet-help">
              <li>
                {t(
                  'Click a cell and type to fill it; Enter or Tab keeps it and moves on, Esc leaves it as it was. Double-click or F2 changes what is there.',
                )}
              </li>
              <li>
                {t(
                  'Copy cells from Excel or Google Sheets and paste them here with Ctrl+V: a free sheet grows to fit. Copy out the same way.',
                )}
              </li>
              <li>
                {t(
                  'Shift with the arrows, or a drag, selects several cells; Delete empties them. Ctrl+Z undoes your last change to cells.',
                )}
              </li>
              <li>
                {t(
                  'A member sheet follows the roster: somebody who joins gets a row, and somebody who leaves keeps theirs only if something was written in it.',
                )}
              </li>
              <li>
                {t(
                  'Numbers take 1,500,000 or 1.5M; a checkbox takes TRUE, O or ✓ when pasted; a date is written 2026-12-14.',
                )}
              </li>
            </ul>
          </Explain>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Filters for the columns with a short list of values.

function ColumnChips({
  grid,
  filters,
  goneCount,
  onChange,
}: {
  grid: ReturnType<typeof gridColumns>;
  filters: Filters;
  goneCount: number;
  onChange: (next: Filters) => void;
}) {
  const t = useT();
  const chipped = grid.filter(
    (col) => col.columnId !== null && (col.kind === 'checkbox' || col.kind === 'dropdown'),
  );
  if (chipped.length === 0 && goneCount === 0) return null;
  const toggle = (columnId: string, value: string) => {
    const on = filters.values[columnId] ?? [];
    const next = on.includes(value) ? on.filter((v) => v !== value) : [...on, value];
    onChange({ ...filters, values: { ...filters.values, [columnId]: next } });
  };
  return (
    <div className="toolbar sheet-chips">
      {chipped.map((col) => {
        const columnId = col.columnId as string;
        const on = filters.values[columnId] ?? [];
        const values = col.kind === 'checkbox' ? ['1', ''] : [...col.options, ''];
        return (
          <fieldset aria-label={col.label} className="sheet-chip-group" key={col.key}>
            <span className="sheet-chip-label">{col.label}</span>
            {values.map((value) => (
              <button
                aria-pressed={on.includes(value)}
                className="filter-chip"
                key={value === '' ? '__empty' : value}
                onClick={() => toggle(columnId, value)}
                type="button"
              >
                {col.kind === 'checkbox'
                  ? value === '1'
                    ? t('Ticked')
                    : t('Not ticked')
                  : value === ''
                    ? t('Empty')
                    : value}
              </button>
            ))}
          </fieldset>
        );
      })}
      {goneCount > 0 && (
        <button
          aria-pressed={filters.former}
          className="filter-chip"
          onClick={() => onChange({ ...filters, former: !filters.former })}
          type="button"
        >
          {t('Show {count} who left', { count: goneCount })}
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The sheet's own settings, for officers.

function SheetSettings({ sheet, allianceId }: { sheet: Sheet; allianceId: string | null }) {
  const t = useT();
  const client = useQueryClient();
  const [title, setTitle] = useState(sheet.title);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
      await client.invalidateQueries({ queryKey: listKey(allianceId) });
    }
  };

  return (
    <details className="sheet-panel">
      <summary>{t('Sheet settings')}</summary>
      <form
        className="sheet-fields"
        onSubmit={(event) => {
          event.preventDefault();
          void run(() => updateSheet(sheet.sheetId, { title: title.trim() }));
        }}
      >
        <label>
          {t('Title')}
          <input
            maxLength={80}
            onChange={(event) => setTitle(event.target.value)}
            required
            value={title}
          />
        </label>
        <button
          disabled={busy || title.trim() === '' || title.trim() === sheet.title}
          type="submit"
        >
          {t('Save')}
        </button>
        <button
          className="danger"
          disabled={busy}
          onClick={() => {
            if (
              window.confirm(
                t(
                  'Delete the sheet “{title}” and everything in it, for everyone? This cannot be undone.',
                  { title: sheet.title },
                ),
              )
            ) {
              void run(async () => {
                await deleteSheet(sheet.sheetId);
                replaceHash('#/sheets');
              });
            }
          }}
          type="button"
        >
          {t('Delete sheet')}
        </button>
      </form>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </details>
  );
}

// ---------------------------------------------------------------------------
// Columns: add, rename, change a dropdown's choices, move, remove.

function kindLabel(kind: ColumnKind, t: Translate): string {
  switch (kind) {
    case 'number':
      return t('Number');
    case 'checkbox':
      return t('Checkbox');
    case 'dropdown':
      return t('Dropdown');
    case 'date':
      return t('Date');
    case 'note':
      return t('Note (several lines)');
    default:
      return t('Text');
  }
}

const KINDS: readonly ColumnKind[] = ['text', 'number', 'checkbox', 'dropdown', 'date', 'note'];

function ColumnsPanel({ sheetId, columns }: { sheetId: string; columns: readonly SheetColumn[] }) {
  const t = useT();
  const client = useQueryClient();
  const ordered = [...columns].sort(
    (a, b) => a.position - b.position || a.label.localeCompare(b.label),
  );
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
      await client.invalidateQueries({ queryKey: columnsKey(sheetId) });
      await client.invalidateQueries({ queryKey: rowsKey(sheetId) });
    }
  };

  const move = (index: number, by: -1 | 1) => {
    const next = [...ordered];
    const [taken] = next.splice(index, 1);
    if (taken === undefined) return;
    next.splice(index + by, 0, taken);
    void run(() => placeColumns(next));
  };

  return (
    <details className="sheet-panel">
      <summary>{t('Columns ({count})', { count: columns.length })}</summary>
      <ColumnForm
        busy={busy}
        initial={{ label: '', kind: 'text', options: [] }}
        key={columns.length}
        onSubmit={(draft) =>
          void run(() =>
            addColumn({
              sheetId,
              ...draft,
              position: (ordered.length + 1) * 10,
            }).then(() => placeColumns(ordered)),
          )
        }
        submitLabel={t('Add column')}
      />
      {ordered.length > 0 && (
        <ol className="sheet-column-list">
          {ordered.map((column, index) => (
            <li key={column.columnId}>
              {editing === column.columnId ? (
                <ColumnForm
                  busy={busy}
                  fixedKind
                  initial={column}
                  onCancel={() => setEditing(null)}
                  onSubmit={(draft) => {
                    setEditing(null);
                    void run(() =>
                      updateColumn(column.columnId, { label: draft.label, options: draft.options }),
                    );
                  }}
                  submitLabel={t('Save')}
                />
              ) : (
                <>
                  <strong>{column.label}</strong>{' '}
                  <span className="subtle">
                    {kindLabel(column.kind, t)}
                    {column.kind === 'dropdown' && `: ${column.options.join(', ')}`}
                  </span>{' '}
                  <button
                    disabled={busy || index === 0}
                    onClick={() => move(index, -1)}
                    title={t('Move left')}
                    type="button"
                  >
                    ←
                  </button>
                  <button
                    disabled={busy || index === ordered.length - 1}
                    onClick={() => move(index, 1)}
                    title={t('Move right')}
                    type="button"
                  >
                    →
                  </button>
                  <button onClick={() => setEditing(column.columnId)} type="button">
                    {t('Edit')}
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => {
                      if (
                        window.confirm(
                          t(
                            'Remove the column “{label}” and what is written in it, for everyone?',
                            { label: column.label },
                          ),
                        )
                      ) {
                        void run(() => deleteColumn(column.columnId));
                      }
                    }}
                    type="button"
                  >
                    {t('Remove')}
                  </button>
                </>
              )}
            </li>
          ))}
        </ol>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </details>
  );
}

interface ColumnDraft {
  label: string;
  kind: ColumnKind;
  options: string[];
}

/** A column's name, kind and, for a dropdown, its choices one per line. The kind
 * of an existing column is fixed: changing it would reinterpret every cell. */
function ColumnForm({
  initial,
  fixedKind = false,
  submitLabel,
  busy,
  onSubmit,
  onCancel,
}: {
  initial: ColumnDraft;
  fixedKind?: boolean;
  submitLabel: string;
  busy: boolean;
  onSubmit: (draft: ColumnDraft) => void;
  onCancel?: () => void;
}) {
  const t = useT();
  const [label, setLabel] = useState(initial.label);
  const [kind, setKind] = useState<ColumnKind>(initial.kind);
  const [options, setOptions] = useState(initial.options.join('\n'));
  const parsed = kind === 'dropdown' ? parseOptions(options) : [];
  const problem =
    label.trim() === ''
      ? t('A column needs a name.')
      : kind === 'dropdown' && parsed.length === 0
        ? t('A dropdown needs at least one choice.')
        : null;
  return (
    <form
      className="sheet-fields"
      onSubmit={(event) => {
        event.preventDefault();
        if (problem === null) onSubmit({ label: label.trim(), kind, options: parsed });
      }}
    >
      <label>
        {t('Name')}
        <input maxLength={60} onChange={(event) => setLabel(event.target.value)} value={label} />
      </label>
      <label>
        {t('Type')}
        <Select
          aria-label={t('Type')}
          disabled={fixedKind}
          onChange={(next) => setKind(next as ColumnKind)}
          value={kind}
        >
          {KINDS.map((k) => (
            <option key={k} value={k}>
              {kindLabel(k, t)}
            </option>
          ))}
        </Select>
      </label>
      {kind === 'dropdown' && (
        <label className="sheet-options">
          {t('Choices, one per line')}
          <textarea
            onChange={(event) => setOptions(event.target.value)}
            placeholder={[t('Contacted'), t('Accepted'), t('Declined')].join('\n')}
            rows={4}
            value={options}
          />
        </label>
      )}
      <button disabled={busy || problem !== null} title={problem ?? undefined} type="submit">
        {submitLabel}
      </button>
      {onCancel && (
        <button onClick={onCancel} type="button">
          {t('Cancel')}
        </button>
      )}
    </form>
  );
}
