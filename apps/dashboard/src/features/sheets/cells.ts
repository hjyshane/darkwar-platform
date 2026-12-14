// What a sheet's cell holds, per column kind (0402): how typed or pasted text
// becomes the stored value, how it is drawn, and how it sorts.
//
// Every stored value is a string, '' meaning empty. write_sheet checks the same
// rules again (a number is digits, a checkbox '1', a date YYYY-MM-DD), so what
// this file lets through the database accepts, and what it refuses the page can
// say before anything is sent.

export type ColumnKind = 'text' | 'number' | 'checkbox' | 'dropdown' | 'date' | 'note';

export const COLUMN_KINDS: ReadonlyArray<{ kind: ColumnKind; label: string }> = [
  { kind: 'text', label: 'Text' },
  { kind: 'number', label: 'Number' },
  { kind: 'checkbox', label: 'Checkbox' },
  { kind: 'dropdown', label: 'Dropdown' },
  { kind: 'date', label: 'Date' },
  { kind: 'note', label: 'Note (several lines)' },
];

export const MAX_CELL = 2000;

/** The result of reading what somebody typed or pasted into a cell: the value
 * to store, or null when it cannot be one of this column's values. */
export type Parsed = string | null;

// Checkbox words, as they arrive from Excel and Google Sheets (TRUE/FALSE) or
// from a hand-kept list. O and X are yes and no, the way Korean sheets mark
// them; so X is NOT a tick here, though an English sheet might mean one.
const TICKED = new Set([
  '1',
  'true',
  'yes',
  'y',
  'o',
  'v',
  'on',
  '✓',
  '✔',
  '☑',
  '✅',
  '예',
  '네',
  'ㅇ',
]);
const UNTICKED = new Set([
  '',
  '0',
  'false',
  'no',
  'n',
  'x',
  'off',
  '-',
  '✗',
  '✘',
  '☐',
  '❌',
  '아니오',
  'ㄴ',
]);

const SUFFIX: Record<string, number> = { k: 1e3, m: 1e6, b: 1e9, g: 1e9, t: 1e12 };

/** A number as typed: thousands separators and spaces dropped, and the game's
 * own shorthand read (1.5M, 320K). Null when it is not a number at all, or too
 * large to keep exactly. */
export function parseNumber(raw: string): number | null {
  const text = raw.trim().replace(/[\s,_  ]/g, '');
  const match = /^(-?)(\d+(?:\.\d+)?|\.\d+)([kmbgt]?)$/i.exec(text);
  if (match === null) return null;
  const [, sign, digits, suffix] = match as unknown as [string, string, string, string];
  const value = Number(digits) * (SUFFIX[suffix.toLowerCase()] ?? 1) * (sign === '-' ? -1 : 1);
  if (!Number.isFinite(value) || Math.abs(value) >= 1e15) return null;
  return value;
}

/** A number as the database stores it: no exponent, at most six decimals. */
export function numberText(value: number): string {
  const rounded = Math.round(value * 1e6) / 1e6;
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** A date as typed: 2026-12-14, 2026/12/14, 2026.12.14 or 2026. 12. 14. Day
 * first or month first is not guessed: 12/11/2026 means two different days. */
export function parseDate(raw: string): string | null {
  const match = /^(\d{4})\s*[-/.]\s*(\d{1,2})\s*[-/.]\s*(\d{1,2})\.?$/.exec(raw.trim());
  if (match === null) return null;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const at = new Date(Date.UTC(y, m - 1, d));
  if (at.getUTCFullYear() !== y || at.getUTCMonth() !== m - 1 || at.getUTCDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** Read text into a cell of this kind. A dropdown matches its choices without
 * regard to case, and keeps a value that is not among them rather than losing
 * it (the cell is marked). Text is one line; a note keeps its line breaks. */
export function parseCell(kind: ColumnKind, raw: string, options: readonly string[] = []): Parsed {
  const text = raw.replace(/\r\n?/g, '\n');
  if (text.trim() === '') return '';
  let value: Parsed;
  switch (kind) {
    case 'number': {
      const n = parseNumber(text);
      value = n === null ? null : numberText(n);
      break;
    }
    case 'checkbox': {
      const word = text.trim().toLowerCase();
      value = TICKED.has(word) ? '1' : UNTICKED.has(word) ? '' : null;
      break;
    }
    case 'date':
      value = parseDate(text);
      break;
    case 'dropdown': {
      const word = text.trim();
      value = options.find((o) => o.toLowerCase() === word.toLowerCase()) ?? word;
      break;
    }
    case 'note':
      value = text.replace(/\s+$/, '');
      break;
    default:
      value = text.replace(/\s*\n\s*/g, ' ').trim();
  }
  return value !== null && value.length > MAX_CELL ? null : value;
}

/** What a cell reads as on screen and in a copy. A number with separators in
 * the reader's own way; a checkbox as the word a spreadsheet pastes back. */
export function cellText(kind: ColumnKind, value: string, locale?: string): string {
  if (value === '') return '';
  if (kind === 'number') {
    const n = Number(value);
    return Number.isFinite(n) ? n.toLocaleString(locale, { maximumFractionDigits: 6 }) : value;
  }
  return value;
}

/** The text a copied cell carries: numbers bare, so a spreadsheet reads them
 * as numbers; a checkbox TRUE or empty. */
export function copyText(kind: ColumnKind, value: string): string {
  if (kind === 'checkbox') return value === '1' ? 'TRUE' : '';
  return value;
}

/** The value a column sorts by: a number as one, a checkbox ticked first when
 * descending, and empty as unknown, last both ways (tableControls). */
export function sortValue(kind: ColumnKind, value: string | undefined): string | number | null {
  if (kind === 'checkbox') return value === '1' ? 1 : 0;
  if (value === undefined || value === '') return null;
  if (kind === 'number') {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return value;
}

/** Whether a dropdown cell holds a value that is not (or no longer) a choice. */
export function offList(kind: ColumnKind, value: string, options: readonly string[]): boolean {
  return kind === 'dropdown' && value !== '' && !options.includes(value);
}

/** One dropdown choice per line, trimmed, blanks and repeats dropped. */
export function parseOptions(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const option = line.trim().slice(0, 60);
    if (option !== '' && !seen.has(option.toLowerCase())) {
      seen.add(option.toLowerCase());
      out.push(option);
    }
  }
  return out.slice(0, 50);
}

// ---------------------------------------------------------------------------
// Tab-separated text: what Excel and Google Sheets put on the clipboard.

/** Parse a clipboard block into rows of cells. A cell in double quotes may hold
 * tabs, line breaks and doubled quotes, as a spreadsheet writes a multi-line
 * cell. The final line break a spreadsheet adds is not an empty row. */
export function parseTsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let i = 0;
  const source = text.replace(/\r\n?/g, '\n');
  let atCellStart = true;
  while (i < source.length) {
    const char = source[i] as string;
    if (atCellStart && char === '"') {
      // A quoted cell: up to the closing quote, "" being one quote.
      let j = i + 1;
      let quoted = '';
      let closed = false;
      while (j < source.length) {
        const c = source[j] as string;
        if (c === '"') {
          if (source[j + 1] === '"') {
            quoted += '"';
            j += 2;
            continue;
          }
          closed = true;
          j += 1;
          break;
        }
        quoted += c;
        j += 1;
      }
      const next = source[j];
      if (closed && (next === undefined || next === '\t' || next === '\n')) {
        cell = quoted;
        i = j;
        atCellStart = false;
        continue;
      }
      // Not a quoted cell after all (a quote mark that opens ordinary text).
    }
    atCellStart = false;
    if (char === '\t') {
      row.push(cell);
      cell = '';
      atCellStart = true;
    } else if (char === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      atCellStart = true;
    } else {
      cell += char;
    }
    i += 1;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function quoteTsv(cell: string): string {
  return /[\t\n"]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell;
}

/** Rows of cells as tab-separated text, quoted where a cell needs it. */
export function toTsv(rows: readonly (readonly string[])[]): string {
  return rows.map((row) => row.map(quoteTsv).join('\t')).join('\n');
}
