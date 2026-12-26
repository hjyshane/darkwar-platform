// A picture as the game can draw one: rows of coloured cells, some of them
// carrying a light, and the code that says so.
//
// There is no picture tag. A cell is an `M` in tiny fixed-width type with an
// opaque `<mark>` over it, and a new `<mark>` is written only where the colour
// changes. The type size, cell width, line height, the 207 columns and the two
// lengths are the ones public generators write for the profile bio (read from
// atlantisdws.com's output, 2026-12-26); nothing here has measured the game.

import type { Light } from './lights';

export type Rgb = readonly [number, number, number];

export const COLUMNS = 207;
/** A cell in the game's units: a tall sliver, not a square. */
export const CELL = { width: 3, height: 10 } as const;

export interface ArtSize {
  id: 'low' | 'normal' | 'detailed';
  label: string;
  hint: string;
  rows: number;
  /** The most characters the code may have. */
  limit: number;
}

export const ART_SIZES: readonly ArtSize[] = [
  {
    id: 'low',
    label: 'Low',
    hint: '16 rows, up to 17,376 characters.',
    rows: 16,
    limit: 17376,
  },
  {
    id: 'normal',
    label: 'Full height',
    hint: '23 rows, up to 17,376 characters.',
    rows: 23,
    limit: 17376,
  },
  {
    id: 'detailed',
    label: 'Detailed',
    hint: '26 rows, up to 32,000 characters. A profile may not show all of it.',
    rows: 26,
    limit: 32000,
  },
];

export interface Grid {
  columns: number;
  rows: number;
  /** Row by row. */
  cells: readonly Rgb[];
  lights: ReadonlyMap<number, Light>;
  /** Cells whose colour is not to be given up: the words. */
  held?: readonly boolean[];
}

/** What to draw to show a code, whichever kind of cell wrote it. */
export interface Drawn {
  columns: number;
  rows: number;
  cell: { width: number; height: number };
  colours: readonly string[];
  lights: ReadonlyMap<number, Light>;
}

export interface Art {
  code: string;
  drawn: Drawn;
  /** False when it is over the limit whatever is given up. */
  fits: boolean;
  /** How many colour changes it kept. */
  marks: number;
}

export const toHex = (colour: Rgb): string =>
  `#${colour.map((part) => Math.round(part).toString(16).padStart(2, '0')).join('')}`;

export function toRgb(hex: string): Rgb {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

const HEAD = '<size=6><mspace=0.5em><line-height=1.683em>';
const ROW_END = '<alpha=#00><br><alpha=#ff>';
const TAIL = '<alpha=#00>';
const MARK_LENGTH = '<mark=#000000>'.length;

export function lightTag(light: Light): string {
  const plain = light.tint === '#ffffff' ? '' : ' tint=1';
  return light.fps === 0
    ? `<sprite index=${light.from}${plain}>`
    : `<sprite anim="${light.from},${light.to},${light.fps}"${plain}>`;
}

/** A stretch of one row in one colour. `held` ones are never blended. */
interface Run {
  count: number;
  colour: Rgb;
  held: boolean;
}

/** How far apart two colours look; green counts most, as eyes have it. */
function distance(a: Rgb, b: Rgb): number {
  return (2 * (a[0] - b[0]) ** 2 + 4 * (a[1] - b[1]) ** 2 + 3 * (a[2] - b[2]) ** 2) / 9;
}

/** What painting two neighbours one colour would spoil (Ward's measure). */
function costOf(a: Run, b: Run): number {
  return a.held || b.held
    ? Number.POSITIVE_INFINITY
    : ((a.count * b.count) / (a.count + b.count)) * distance(a.colour, b.colour);
}

function blend(a: Run, b: Run): Run {
  const count = a.count + b.count;
  const part = (index: 0 | 1 | 2) =>
    (a.colour[index] * a.count + b.colour[index] * b.count) / count;
  return { count, colour: [part(0), part(1), part(2)], held: false };
}

function cheapest(row: readonly Run[]): { at: number; cost: number } {
  let best = { at: -1, cost: Number.POSITIVE_INFINITY };
  row.forEach((run, index) => {
    const next = row[index + 1];
    if (next === undefined) return;
    const cost = costOf(run, next);
    if (cost < best.cost) best = { at: index, cost };
  });
  return best;
}

function rowsOf(grid: Grid): Run[][] {
  return Array.from({ length: grid.rows }, (_, row) => {
    const runs: Run[] = [];
    for (let column = 0; column < grid.columns; column++) {
      const index = row * grid.columns + column;
      const colour = grid.cells[index] ?? [0, 0, 0];
      const held = grid.held?.[index] === true;
      const last = runs[runs.length - 1];
      if (last !== undefined && last.held === held && toHex(last.colour) === toHex(colour)) {
        runs[runs.length - 1] = { ...last, count: last.count + 1 };
      } else {
        runs.push({ count: 1, colour, held });
      }
    }
    return runs;
  });
}

function write(rows: readonly Run[][], grid: Grid) {
  const colours: string[] = [];
  let marks = 0;
  let tint = '#ffffff';
  const lines = rows.map((runs) => {
    let line = '';
    let painted = '';
    for (const run of runs) {
      const hex = toHex(run.colour);
      if (hex !== painted) {
        line += `<mark=${hex}>`;
        painted = hex;
        marks += 1;
      }
      for (let n = 0; n < run.count; n++) {
        const light = grid.lights.get(colours.length);
        colours.push(hex);
        if (light === undefined) {
          line += 'M';
          continue;
        }
        if (light.tint !== tint && light.tint !== '#ffffff') {
          line += `<color=${light.tint}>`;
          tint = light.tint;
        }
        line += lightTag(light);
      }
    }
    return line;
  });
  return { code: `${HEAD}${lines.join(ROW_END)}${TAIL}`, colours, marks };
}

/** Below this a blend cannot be seen, so it is made even with room to spare. */
const INVISIBLE = 6;

/** The code for a picture, blending the neighbours that are most alike until
 * it is no longer than `limit`. */
export function pictureCode(grid: Grid, limit: number): Art {
  const rows = rowsOf(grid);
  const next = rows.map(cheapest);
  let length = write(rows, grid).code.length;
  for (;;) {
    let row = -1;
    let cost = Number.POSITIVE_INFINITY;
    next.forEach((one, index) => {
      if (one.cost < cost) {
        row = index;
        cost = one.cost;
      }
    });
    if (row === -1 || (length <= limit && cost > INVISIBLE)) {
      // A blend that happens to match its other neighbour saves nothing, so
      // the running count can be a mark or two short: ask before believing it.
      const counted = write(rows, grid).code.length;
      if (row === -1 || counted <= limit) break;
      length = counted;
    }
    const runs = rows[row] ?? [];
    const at = next[row]?.at ?? 0;
    const [left, right] = [runs[at], runs[at + 1]];
    if (left === undefined || right === undefined) break;
    const joined = [...runs.slice(0, at), blend(left, right), ...runs.slice(at + 2)];
    rows[row] = joined;
    next[row] = cheapest(joined);
    length -= MARK_LENGTH;
  }
  const { code, colours, marks } = write(rows, grid);
  return {
    code,
    fits: code.length <= limit,
    marks,
    drawn: { columns: grid.columns, rows: grid.rows, cell: CELL, colours, lights: grid.lights },
  };
}
