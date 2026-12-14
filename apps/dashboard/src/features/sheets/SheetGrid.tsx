// The grid itself: a table that behaves like a spreadsheet.
//
// ONE TEXTAREA HOLDS THE FOCUS. It sits over the active cell: see-through while
// moving around, the cell's editor once typing starts. Typing on a cell does
// not move focus into a new input, so a Korean (or any IME) word that starts
// composing on the first key keeps composing — an input created on keydown
// would lose that first syllable. The same textarea receives copy and paste, so
// a block from Excel or Google Sheets arrives as the browser's paste event.
//
// The selection is kept by row KEY and column key, not by position: a refetch
// (another officer's edit arriving) can reorder a sorted sheet under the
// cursor, and the cursor stays on the cell it was on.

import {
  type KeyboardEvent,
  type MouseEvent,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { SortableTh } from '../../components/SortableTh';
import { useLanguage, useT } from '../../lib/i18n';
import type { SortState } from '../../lib/tableControls';
import { cellText, offList, parseCell, parseTsv } from './cells';
import {
  type Change,
  type Direction,
  type GridColumn,
  type Pos,
  type Rect,
  type SheetRow,
  cellValue,
  clearChanges,
  copySelection,
  pasteChanges,
  rectOf,
  step,
} from './grid';

interface CellKey {
  row: string;
  col: string;
}

type EditMode = 'enter' | 'edit';

export interface SheetGridProps {
  title: string;
  columns: readonly GridColumn[];
  /** The rows to draw, in order, without the empty row at the end. */
  rows: readonly SheetRow[];
  /** The empty row a free sheet ends with, for officers; null otherwise. */
  ghost: SheetRow | null;
  canEdit: boolean;
  /** How many rows a paste may still add (a sheet holds 1,000). */
  maxNewRows: number;
  sort: readonly SortState[];
  onSort: (key: string, additive: boolean) => void;
  /** Send changes; `newRows` rows are added first, the first being `ghost`.
   * Returns the key of the empty row after the write, or null. */
  onWrite: (changes: Change[], newRows: number) => string | null;
  onUndo: () => void;
  /** The keys of the rows the selection covers, for the toolbar's delete. */
  onSelectRows: (keys: string[]) => void;
  onNotice: (text: string) => void;
}

const PAGE = 10;

export function SheetGrid({
  title,
  columns,
  rows,
  ghost,
  canEdit,
  maxNewRows,
  sort,
  onSort,
  onWrite,
  onUndo,
  onSelectRows,
  onNotice,
}: SheetGridProps) {
  const t = useT();
  const { language } = useLanguage();
  const all = useMemo(() => (ghost === null ? rows : [...rows, ghost]), [rows, ghost]);

  const [active, setActive] = useState<CellKey | null>(null);
  const [anchor, setAnchor] = useState<CellKey | null>(null);
  const [edit, setEdit] = useState<{ mode: EditMode; error: string | null } | null>(null);
  const [draft, setDraft] = useState('');
  const [pick, setPick] = useState(0);
  const lastPos = useRef<Pos>({ r: 0, c: 0 });
  const dragging = useRef(false);
  const canvas = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [box, setBox] = useState<{
    top: number;
    left: number;
    width: number;
    height: number;
  } | null>(null);

  const rowIndex = useMemo(() => new Map(all.map((row, i) => [row.key, i])), [all]);
  const colIndex = useMemo(() => new Map(columns.map((col, i) => [col.key, i])), [columns]);
  const keyAt = useCallback(
    (pos: Pos): CellKey | null => {
      const row = all[pos.r];
      const col = columns[pos.c];
      return row === undefined || col === undefined ? null : { row: row.key, col: col.key };
    },
    [all, columns],
  );
  const posOf = useCallback(
    (key: CellKey | null): Pos | null => {
      if (key === null || all.length === 0 || columns.length === 0) return null;
      const r = rowIndex.get(key.row);
      const c = colIndex.get(key.col);
      // A row that went (deleted, filtered out): stay where it was.
      return {
        r: Math.min(r ?? lastPos.current.r, all.length - 1),
        c: Math.min(c ?? lastPos.current.c, columns.length - 1),
      };
    },
    [all.length, columns.length, rowIndex, colIndex],
  );

  const activePos = posOf(active);
  const anchorPos = posOf(anchor) ?? activePos;
  if (activePos !== null) lastPos.current = activePos;
  const selection: Rect | null =
    activePos === null || anchorPos === null ? null : rectOf(anchorPos, activePos);
  const activeRow = activePos === null ? undefined : all[activePos.r];
  const activeCol = activePos === null ? undefined : columns[activePos.c];

  // The rows under the selection, for the toolbar. Joined into one string so
  // the effect runs when the rows change, not whenever the parent redraws.
  const selectedKeys =
    selection === null
      ? ''
      : all
          .slice(selection.top, selection.bottom + 1)
          .filter((row) => !row.ghost)
          .map((row) => row.key)
          .join('\n');
  useEffect(() => {
    onSelectRows(selectedKeys === '' ? [] : selectedKeys.split('\n'));
  }, [selectedKeys, onSelectRows]);

  // The textarea goes where the active cell is drawn.
  useLayoutEffect(() => {
    const host = canvas.current;
    if (host === null || activePos === null) {
      setBox(null);
      return;
    }
    const cell = host.querySelector<HTMLElement>(`[data-cell="${activePos.r}:${activePos.c}"]`);
    if (cell === null) {
      setBox(null);
      return;
    }
    const outer = host.getBoundingClientRect();
    const inner = cell.getBoundingClientRect();
    const next = {
      top: inner.top - outer.top,
      left: inner.left - outer.left,
      width: inner.width,
      height: inner.height,
    };
    setBox((prev) =>
      prev !== null &&
      prev.top === next.top &&
      prev.left === next.left &&
      prev.width === next.width &&
      prev.height === next.height
        ? prev
        : next,
    );
  });

  useEffect(() => {
    const stop = () => {
      dragging.current = false;
    };
    window.addEventListener('mouseup', stop);
    return () => window.removeEventListener('mouseup', stop);
  }, []);

  const reveal = (pos: Pos) => {
    canvas.current
      ?.querySelector<HTMLElement>(`[data-cell="${pos.r}:${pos.c}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };

  const goTo = (pos: Pos, extend = false) => {
    const key = keyAt(pos);
    if (key === null) return;
    setActive(key);
    if (!extend) setAnchor(key);
    reveal(pos);
  };

  const editable = (row: SheetRow | undefined, col: GridColumn | undefined) =>
    canEdit && row !== undefined && col !== undefined && !col.readOnly && col.columnId !== null;

  const explainLocked = (col: GridColumn | undefined) => {
    if (!canEdit) onNotice(t('Only officers can change this sheet.'));
    else if (col?.readOnly) onNotice(t('This column comes from the roster.'));
  };

  const targetOf = (row: SheetRow) => (row.ghost ? { new: 0 } : row.target);

  /** Write one cell; returns the empty row's key after it, when the row was it. */
  const writeCell = (row: SheetRow, col: GridColumn, value: string): string | null => {
    if (col.columnId === null) return null;
    if (row.ghost && value === '') return null;
    if (!row.ghost && cellValue(row, col) === value) return null;
    return onWrite([{ target: targetOf(row), column: col.columnId, value }], row.ghost ? 1 : 0);
  };

  const startEdit = (mode: EditMode, text: string, col = activeCol) => {
    setDraft(text);
    // A dropdown opens on the choice it holds.
    setPick(Math.max(0, col?.options.indexOf(text) ?? 0));
    setEdit({ mode, error: null });
  };

  const cancelEdit = () => {
    setEdit(null);
    setDraft('');
  };

  // The dropdown's choices, narrowed by what has been typed: the exact one
  // first, then those it starts, then those it is inside.
  const choices = useMemo(() => {
    if (edit === null || activeCol?.kind !== 'dropdown') return [];
    const needle = draft.trim().toLowerCase();
    const current = activeRow === undefined ? '' : cellValue(activeRow, activeCol);
    if (needle === '' || draft === current) return [...activeCol.options];
    const rank = (o: string) => {
      const lower = o.toLowerCase();
      return lower === needle ? 0 : lower.startsWith(needle) ? 1 : lower.includes(needle) ? 2 : 3;
    };
    return activeCol.options.filter((o) => rank(o) < 3).sort((a, b) => rank(a) - rank(b));
  }, [edit, activeCol, activeRow, draft]);

  /** Commit the editor; false (and the editor stays) when the text is not a
   * value of the column. */
  const commit = (direction: Direction | null, chosen?: string): boolean => {
    if (edit === null || activeRow === undefined || activeCol === undefined || activePos === null) {
      return true;
    }
    // A dropdown takes the highlighted choice; typed text that matches none is
    // kept as it is (the cell is marked), and an emptied one clears.
    const text =
      chosen ??
      (activeCol.kind === 'dropdown' && draft.trim() !== '' ? (choices[pick] ?? draft) : draft);
    const value = parseCell(activeCol.kind, text, activeCol.options);
    if (value === null) {
      setEdit({ ...edit, error: invalidText(activeCol, t) });
      return false;
    }
    const nextGhost = writeCell(activeRow, activeCol, value);
    cancelEdit();
    if (direction !== null) {
      if (direction === 'down' && activeRow.ghost && nextGhost !== null) {
        setActive({ row: nextGhost, col: activeCol.key });
        setAnchor({ row: nextGhost, col: activeCol.key });
      } else {
        goTo(step(activePos, direction, all.length, columns.length));
      }
    }
    return true;
  };

  const toggleCheckbox = (row: SheetRow, col: GridColumn) => {
    if (!editable(row, col)) {
      explainLocked(col);
      return;
    }
    writeCell(row, col, cellValue(row, col) === '1' ? '' : '1');
  };

  const clearSelection = () => {
    if (selection === null) return;
    if (!canEdit) {
      explainLocked(undefined);
      return;
    }
    const changes = clearChanges(selection, rows, columns);
    if (changes.length > 0) onWrite(changes, 0);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Mid-composition (an IME word not yet chosen) every key is the IME's.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    const mod = event.ctrlKey || event.metaKey;
    const arrows: Record<string, Direction> = {
      ArrowUp: 'up',
      ArrowDown: 'down',
      ArrowLeft: 'left',
      ArrowRight: 'right',
    };

    if (edit !== null) {
      if (event.key === 'Escape') {
        event.preventDefault();
        cancelEdit();
        return;
      }
      if (
        activeCol?.kind === 'dropdown' &&
        (event.key === 'ArrowDown' || event.key === 'ArrowUp')
      ) {
        event.preventDefault();
        setPick((p) =>
          Math.max(0, Math.min(choices.length - 1, p + (event.key === 'ArrowDown' ? 1 : -1))),
        );
        return;
      }
      if (event.key === 'Enter') {
        // A note takes a line break on Alt+Enter or Shift+Enter, as Excel's cell does.
        if (activeCol?.kind === 'note' && (event.altKey || event.shiftKey)) {
          if (event.altKey) {
            event.preventDefault();
            const el = event.currentTarget;
            const at = el.selectionStart;
            setDraft(`${draft.slice(0, at)}\n${draft.slice(el.selectionEnd)}`);
            requestAnimationFrame(() => el.setSelectionRange(at + 1, at + 1));
          }
          return;
        }
        event.preventDefault();
        commit(event.shiftKey ? 'up' : 'down');
        return;
      }
      if (event.key === 'Tab') {
        event.preventDefault();
        commit(event.shiftKey ? 'left' : 'right');
        return;
      }
      const direction = arrows[event.key];
      if (edit.mode === 'enter' && direction !== undefined && activeCol?.kind !== 'note') {
        event.preventDefault();
        commit(direction);
      }
      return;
    }

    if (activePos === null) return;
    const direction = arrows[event.key];
    if (direction !== undefined) {
      event.preventDefault();
      goTo(step(activePos, direction, all.length, columns.length, mod), event.shiftKey);
      return;
    }
    switch (event.key) {
      case 'Tab': {
        const last = event.shiftKey ? activePos.c === 0 : activePos.c === columns.length - 1;
        if (last) return; // Let the focus leave the grid: no keyboard trap.
        event.preventDefault();
        goTo(step(activePos, event.shiftKey ? 'left' : 'right', all.length, columns.length));
        return;
      }
      case 'Enter':
      case 'F2': {
        event.preventDefault();
        if (activeCol?.kind === 'checkbox' && activeRow !== undefined) {
          toggleCheckbox(activeRow, activeCol);
          return;
        }
        if (!editable(activeRow, activeCol)) {
          explainLocked(activeCol);
          return;
        }
        startEdit(
          'edit',
          activeRow === undefined || activeCol === undefined ? '' : cellValue(activeRow, activeCol),
        );
        return;
      }
      case ' ':
        if (activeCol?.kind === 'checkbox' && activeRow !== undefined) {
          event.preventDefault();
          toggleCheckbox(activeRow, activeCol);
        }
        return;
      case 'Delete':
      case 'Backspace':
        event.preventDefault();
        clearSelection();
        return;
      case 'Escape':
        if (active !== null) setAnchor(active);
        return;
      case 'Home':
        event.preventDefault();
        goTo({ r: mod ? 0 : activePos.r, c: 0 }, event.shiftKey);
        return;
      case 'End':
        event.preventDefault();
        goTo({ r: mod ? all.length - 1 : activePos.r, c: columns.length - 1 }, event.shiftKey);
        return;
      case 'PageDown':
      case 'PageUp': {
        event.preventDefault();
        const r = activePos.r + (event.key === 'PageDown' ? PAGE : -PAGE);
        goTo({ r: Math.max(0, Math.min(all.length - 1, r)), c: activePos.c }, event.shiftKey);
        return;
      }
      default:
    }
    if (mod && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      const first = keyAt({ r: 0, c: 0 });
      const last = keyAt({ r: all.length - 1, c: columns.length - 1 });
      if (first !== null && last !== null) {
        setAnchor(first);
        setActive(last);
      }
      return;
    }
    if (mod && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      onUndo();
    }
  };

  // Typing while moving around: the first key (or the IME's first syllable)
  // turns the textarea into the cell's editor, with what was typed in it.
  const onChange = (text: string) => {
    if (edit !== null) {
      setDraft(text);
      setPick(0);
      if (edit.error !== null) setEdit({ ...edit, error: null });
      return;
    }
    if (text === '') return;
    if (!editable(activeRow, activeCol) || activeCol?.kind === 'checkbox') {
      if (activeCol?.kind !== 'checkbox') explainLocked(activeCol);
      return;
    }
    startEdit('enter', text);
    setPick(0);
  };

  const onCompositionStart = () => {
    if (edit === null && editable(activeRow, activeCol) && activeCol?.kind !== 'checkbox') {
      setDraft('');
      setEdit({ mode: 'enter', error: null });
    }
  };

  // Clicks and drags select; a double click edits.
  const cellFrom = (event: MouseEvent): Pos | null => {
    const el = (event.target as HTMLElement).closest<HTMLElement>('[data-cell]');
    const at = el?.dataset.cell?.split(':');
    if (at === undefined || at.length !== 2) return null;
    return { r: Number(at[0]), c: Number(at[1]) };
  };

  const onMouseDown = (event: MouseEvent) => {
    if (event.button !== 0) return;
    const rowHead = (event.target as HTMLElement).closest<HTMLElement>('[data-row-head]');
    if (rowHead !== null) {
      event.preventDefault();
      if (edit !== null && !commit(null)) return;
      const r = Number(rowHead.dataset.rowHead);
      const start = keyAt({ r, c: 0 });
      const end = keyAt({ r, c: columns.length - 1 });
      if (start === null || end === null) return;
      // Focus FIRST: focus() runs onFocus at once, and onFocus still sees the
      // old (empty) selection and puts it on the first cell. Set after it, the
      // press wins.
      input.current?.focus({ preventScroll: true });
      if (event.shiftKey && anchor !== null) {
        setActive({ row: start.row, col: active?.col ?? start.col });
      } else {
        setAnchor(end);
        setActive(start);
      }
      return;
    }
    const pos = cellFrom(event);
    if (pos === null) return;
    event.preventDefault();
    if (edit !== null) {
      if (activePos !== null && pos.r === activePos.r && pos.c === activePos.c) return;
      if (!commit(null)) return;
    }
    const key = keyAt(pos);
    if (key === null) return;
    // Before the state, for the reason above.
    input.current?.focus({ preventScroll: true });
    setActive(key);
    if (!event.shiftKey || anchor === null) setAnchor(key);
    dragging.current = true;
    const row = all[pos.r];
    const col = columns[pos.c];
    if (
      col?.kind === 'checkbox' &&
      row !== undefined &&
      (event.target as HTMLElement).closest('[data-box]') !== null
    ) {
      toggleCheckbox(row, col);
    }
  };

  const onMouseMove = (event: MouseEvent) => {
    if (!dragging.current) return;
    const pos = cellFrom(event);
    const key = pos === null ? null : keyAt(pos);
    if (key !== null && (key.row !== active?.row || key.col !== active?.col)) setActive(key);
  };

  const onDoubleClick = (event: MouseEvent) => {
    const pos = cellFrom(event);
    if (pos === null || columns[pos.c]?.kind === 'checkbox') return;
    const row = all[pos.r];
    const col = columns[pos.c];
    if (!editable(row, col)) {
      explainLocked(col);
      return;
    }
    startEdit('edit', row === undefined || col === undefined ? '' : cellValue(row, col), col);
  };

  // Clipboard: a selection out as tab-separated text, a block in.
  const onCopy = (event: React.ClipboardEvent<HTMLTextAreaElement>, cut: boolean) => {
    if (edit !== null || selection === null) return;
    event.preventDefault();
    event.clipboardData.setData('text/plain', copySelection(selection, rows, columns));
    if (cut) clearSelection();
  };

  const onPaste = (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (edit !== null || selection === null) return;
    event.preventDefault();
    if (!canEdit) {
      explainLocked(undefined);
      return;
    }
    const block = parseTsv(event.clipboardData.getData('text/plain'));
    if (block.length === 0) return;
    const out = pasteChanges(block, selection, rows, columns, ghost !== null, maxNewRows);
    if (out.changes.length > 0 || out.newRows > 0) onWrite(out.changes, out.newRows);
    const notes: string[] = [];
    if (out.invalid > 0) {
      notes.push(
        t('{count} cells were not values of their column and were left out.', {
          count: out.invalid,
        }),
      );
    }
    if (out.dropped > 0) {
      notes.push(
        t('{count} cells fell outside the sheet, or on a roster column, and were left out.', {
          count: out.dropped,
        }),
      );
    }
    onNotice(notes.join(' '));
    // Select what was pasted, as a spreadsheet does.
    const single = block.length === 1 && block[0]?.length === 1;
    if (!single) {
      const end = {
        r: Math.min(all.length - 1 + out.newRows, selection.top + block.length - 1),
        c: Math.min(
          columns.length - 1,
          selection.left + Math.max(...block.map((line) => line.length)) - 1,
        ),
      };
      const endKey = keyAt(end);
      if (endKey !== null) setActive(endKey);
    }
  };

  // Moving around with nothing selected yet starts at the first cell.
  const onFocus = () => {
    if (active === null) {
      const first = keyAt({ r: 0, c: 0 });
      if (first !== null) {
        setActive(first);
        setAnchor(first);
      }
    }
  };

  const onBlur = () => {
    if (edit !== null) commit(null);
  };

  const colLabel = activeCol?.label ?? '';
  const rowLabel =
    activePos === null ? '' : activeRow?.ghost ? t('New row') : String(activePos.r + 1);
  const activeText =
    activeRow === undefined || activeCol === undefined ? '' : cellValue(activeRow, activeCol);

  return (
    <div className="sheet-scroll table-wrap">
      <div className="sheet-canvas" ref={canvas}>
        {/* A plain table, not role="grid": focus never visits a cell. It stays in
            the one input below, whose name says the column, the row and what
            is in it, so that is what a screen reader hears as the arrows move. */}
        <table aria-label={title} className="sheet-grid">
          <thead>
            <tr>
              <th aria-label={t('Row')} className="sheet-corner" scope="col">
                #
              </th>
              {columns.map((col) => (
                <SortableTh
                  className={`sheet-th sheet-kind-${col.kind}${col.readOnly ? ' sheet-fixed' : ''}`}
                  key={col.key}
                  numeric={col.kind === 'number'}
                  onSort={onSort}
                  sort={sort}
                  sortKey={col.key}
                >
                  {col.label}
                </SortableTh>
              ))}
            </tr>
          </thead>
          <tbody onDoubleClick={onDoubleClick} onMouseDown={onMouseDown} onMouseMove={onMouseMove}>
            {all.map((row, r) => (
              <GridRow
                columns={columns}
                key={row.key}
                language={language}
                r={r}
                row={row}
                selected={
                  selection !== null && r >= selection.top && r <= selection.bottom
                    ? `${selection.left}:${selection.right}`
                    : null
                }
              />
            ))}
          </tbody>
        </table>
        {all.length === 0 && <p className="empty">{t('No rows.')}</p>}
        <textarea
          aria-invalid={edit?.error ? true : undefined}
          aria-label={t('{column}, row {row}: {value}', {
            column: colLabel,
            row: rowLabel,
            value:
              activeText === ''
                ? t('empty')
                : activeCol?.kind === 'checkbox'
                  ? t('Ticked')
                  : activeText,
          })}
          autoCapitalize="off"
          autoComplete="off"
          className={`sheet-input${edit !== null ? ' editing' : ''}${activeCol?.kind === 'note' ? ' note' : ''}${box === null ? ' hidden' : ''}`}
          onBlur={onBlur}
          onChange={(event) => onChange(event.target.value)}
          onCompositionStart={onCompositionStart}
          onCopy={(event) => onCopy(event, false)}
          onCut={(event) => onCopy(event, true)}
          onFocus={onFocus}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          ref={input}
          rows={1}
          spellCheck={edit !== null && (activeCol?.kind === 'text' || activeCol?.kind === 'note')}
          style={
            box === null
              ? undefined
              : { top: box.top, left: box.left, width: box.width, minHeight: box.height }
          }
          value={edit === null ? '' : draft}
        />
        {edit?.error && box !== null && (
          <p
            className="sheet-input-error"
            role="alert"
            style={{ top: box.top + box.height, left: box.left }}
          >
            {edit.error}
          </p>
        )}
        {edit !== null && activeCol?.kind === 'dropdown' && choices.length > 0 && (
          <ChoiceList
            anchor={input.current}
            choices={choices}
            onChoose={(choice) => commit(null, choice)}
            pick={pick}
          />
        )}
      </div>
    </div>
  );
}

function invalidText(col: GridColumn, t: ReturnType<typeof useT>): string {
  switch (col.kind) {
    case 'number':
      return t('Not a number. Write it as 1500000, 1,500,000 or 1.5M.');
    case 'date':
      return t('Not a date. Write it as 2026-12-14.');
    default:
      return t('Too long for one cell.');
  }
}

/** One row. Memoised: moving the cursor redraws only the rows the selection
 * touches, so a sheet of a thousand rows still moves at a keypress. */
const GridRow = memo(function GridRow({
  row,
  r,
  columns,
  selected,
  language,
}: {
  row: SheetRow;
  r: number;
  columns: readonly GridColumn[];
  /** `left:right` of the selection on this row, or null. */
  selected: string | null;
  language: string;
}) {
  const t = useT();
  const [left, right] = selected === null ? [-1, -2] : selected.split(':').map(Number);
  return (
    <tr className={row.ghost ? 'sheet-ghost' : row.onRoster === false ? 'sheet-gone' : undefined}>
      <th className="sheet-row-head" data-row-head={r} scope="row">
        {row.ghost ? '+' : r + 1}
      </th>
      {columns.map((col, c) => {
        const value = cellValue(row, col);
        const inSel = c >= (left as number) && c <= (right as number);
        const classes = [
          'sheet-cell',
          `sheet-kind-${col.kind}`,
          col.readOnly ? 'sheet-fixed' : null,
          inSel ? 'in-selection' : null,
        ]
          .filter(Boolean)
          .join(' ');
        return (
          <td
            className={classes}
            data-cell={`${r}:${c}`}
            key={col.key}
            title={value.length > 24 ? value : undefined}
          >
            <CellView
              col={col}
              gone={col.key === 'name' && row.onRoster === false}
              language={language}
              t={t}
              value={value}
            />
          </td>
        );
      })}
    </tr>
  );
});

function CellView({
  col,
  value,
  gone,
  language,
  t,
}: {
  col: GridColumn;
  value: string;
  gone: boolean;
  language: string;
  t: ReturnType<typeof useT>;
}) {
  if (col.kind === 'checkbox') {
    return (
      <span className={value === '1' ? 'sheet-check on' : 'sheet-check'} data-box="">
        {value === '1' ? '✓' : ''}
      </span>
    );
  }
  if (col.key === 'rank' || col.key === 'name') {
    return (
      <>
        {value}
        {gone && <span className="sheet-badge">{t('left')}</span>}
      </>
    );
  }
  const text = cellText(col.kind, value, language);
  if (offList(col.kind, value, col.options)) {
    return (
      <span className="sheet-off" title={t('Not one of this column’s choices')}>
        {text}
      </span>
    );
  }
  return <>{text}</>;
}

/** A dropdown cell's choices under its editor, drawn on <body> so the table's
 * scroll box does not clip it. Chosen with a click or Enter; the arrows move. */
function ChoiceList({
  anchor,
  choices,
  pick,
  onChoose,
}: {
  anchor: HTMLElement | null;
  choices: readonly string[];
  pick: number;
  onChoose: (choice: string) => void;
}) {
  const [place, setPlace] = useState<{ top: number; left: number; minWidth: number } | null>(null);
  useLayoutEffect(() => {
    if (anchor === null) return;
    const update = () => {
      const rect = anchor.getBoundingClientRect();
      setPlace({ top: rect.bottom + 2, left: rect.left, minWidth: rect.width });
    };
    update();
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
    };
  }, [anchor]);
  if (place === null) return null;
  return createPortal(
    // The editor keeps focus the whole time (a press here must not take it):
    // the arrows move the pick from there, and typing the choice works too.
    <ul className="sheet-choices" style={place}>
      {choices.map((choice, i) => (
        <li key={choice}>
          <button
            aria-pressed={i === pick}
            className={i === pick ? 'picked' : undefined}
            onMouseDown={(event) => {
              event.preventDefault();
              onChoose(choice);
            }}
            tabIndex={-1}
            type="button"
          >
            {choice}
          </button>
        </li>
      ))}
    </ul>,
    document.body,
  );
}
