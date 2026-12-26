// Ready-made hive shapes: Frankie on the anchor and as many member bases as
// the alliance has, packed round him — so a new plan starts as a whole hive
// instead of eighty clicks.
//
// GENERATED, NOT STORED. A preset is a rule (an outline; gaps or none)
// applied to a count, so the same choice fits a roster of 60 or of 100
// without anybody drawing either.
//
// THE LATTICE IS SYMMETRIC ABOUT FRANKIE'S MIDDLE, which is not the anchor.
// Frankie is four tiles wide (FRANKIE), so his middle falls between columns 0
// and 1. A block an ODD number of bases wide is centred on column 0 and leaves
// the east side a column short of the west — the uneven gap the square stamps
// leave. Columns at 0.5 ± 1.5, ± 4.5, … are -1, 2, -4, 5, …, which is exactly
// `blockOffsets` with an EVEN column count, and every column then has its
// mirror. Rows need no such care: Frankie is three tall, like a base.
//
// GAPS are the tiles left free between blocks of bases: boomers spawn in
// them, and a rally from the middle of the hive does not have to cross the
// whole of it to get out. Each line between two columns (or rows) of bases
// can be opened on its own, none, one or two tiles wide, and is mirrored on
// the other side of Frankie — which is how a hive is cut into blocks.

import { BASE_SPAN, FRANKIE, type SizedOffset, canPlace, ringOf } from '../../lib/hiveFormation';
import type { ShapeTile } from './shapeStamp';

/** The outline a hive is filled out to. `wide` is twice as far east to west as
 * north to south, `tall` the other way; `triangle` points north. */
export type PresetShape = 'round' | 'square' | 'diamond' | 'wide' | 'tall' | 'triangle';
export const PRESET_SHAPES: readonly PresetShape[] = [
  'round',
  'square',
  'diamond',
  'wide',
  'tall',
  'triangle',
];

/** The widest gap a preset opens, in tiles. */
export const MAX_GAP = 2;

/** The most bases a preset will draw. Above any alliance's size: a guard
 * against a mistyped count, not a limit anybody should meet. */
export const MAX_PRESET_BASES = 200;

export interface PresetOptions {
  shape: PresetShape;
  /** Member bases to draw, Frankie not counted. */
  bases: number;
  /** Gaps between columns, in tiles, counted out from Frankie and mirrored
   * east and west. [0] runs through his middle and is opened evenly, so it
   * is 0 or 2; [k] runs after the k-th column out. Missing means no gap. */
  gapsX?: readonly number[];
  /** Gaps between rows, mirrored north and south. Frankie's own row is row
   * 0, and [k] runs after row k. */
  gapsY?: readonly number[];
}

/** A line between two columns or rows of a preset, where a gap can open. */
export interface GapLine {
  axis: 'x' | 'y';
  /** Which gap, as `PresetOptions` counts them. */
  index: number;
  /** Where its middle runs, in tiles from the anchor: halfway between the
   * centres of the bases either side. */
  at: number;
  width: number;
}

/** Lines a lane pattern is written out to: past the edge of the largest hive a
 * preset draws, so a pattern never runs out before the bases do. */
const LANE_LINES = 24;

/** A lane on line `first` and every `step` lines after it, `width` wide. */
function lanes(first: number, step: number, width: number): readonly number[] {
  return Array.from({ length: LANE_LINES }, (_, line) =>
    line >= first && (line - first) % step === 0 ? width : 0,
  );
}

/** A ready-made layout: an outline and where its lanes run. Only a starting
 * point: every gap can still be changed on the preview. */
export interface PresetLayout {
  id: string;
  /** English here; translated where drawn. */
  label: string;
  shape: PresetShape;
  gapsX: readonly number[];
  gapsY: readonly number[];
}

/** The layouts offered, simplest first.
 *
 * NO LANE IS WIDER THAN TWO TILES (MAX_GAP): boomers spawn in one and two
 * tiles, while three would be room for a stranger's base. */
export const PRESET_LAYOUTS: readonly [PresetLayout, ...PresetLayout[]] = [
  { id: 'round', label: '[hive] Round', shape: 'round', gapsX: [], gapsY: [] },
  { id: 'square', label: 'Square', shape: 'square', gapsX: [], gapsY: [] },
  { id: 'diamond', label: 'Diamond', shape: 'diamond', gapsX: [], gapsY: [] },
  { id: 'triangle', label: 'Triangle', shape: 'triangle', gapsX: [], gapsY: [] },
  // Four columns by three rows round Frankie, and a block on every side.
  { id: 'nine-blocks', label: 'Nine blocks', shape: 'square', gapsX: [0, 0, 2], gapsY: [0, 2] },
  // Six columns by five rows round Frankie, and a frame round those.
  { id: 'big-middle', label: 'Big middle', shape: 'square', gapsX: [0, 0, 0, 2], gapsY: [0, 0, 2] },
  {
    id: 'small-blocks',
    label: 'Small blocks',
    shape: 'square',
    gapsX: lanes(0, 2, 2),
    gapsY: lanes(1, 2, 1),
  },
  { id: 'crossroads', label: 'Crossroads', shape: 'square', gapsX: [2], gapsY: [1] },
  {
    id: 'round-blocks',
    label: 'Round blocks',
    shape: 'round',
    gapsX: [0, 0, 2],
    gapsY: [0, 2],
  },
  {
    id: 'split-diamond',
    label: 'Split diamond',
    shape: 'diamond',
    gapsX: [2],
    gapsY: [1],
  },
  { id: 'rows', label: 'Rows', shape: 'wide', gapsX: [], gapsY: lanes(0, 2, 1) },
  { id: 'columns', label: 'Columns', shape: 'tall', gapsX: lanes(1, 2, 1), gapsY: [] },
  { id: 'tree', label: '[hive] Tree', shape: 'triangle', gapsX: [], gapsY: lanes(0, 2, 1) },
];

/** Frankie, on the anchor. The tile every preset is built round. */
export const FRANKIE_TILE: ShapeTile = {
  dx: 0,
  dy: 0,
  spanX: FRANKIE.spanX,
  spanY: FRANKIE.spanY,
  kind: 'structure',
  colour: 'amber',
  label: 'Frankie',
};

/** Frankie's middle, in tiles from the anchor. Between columns 0 and 1 for a
 * four-wide Frankie; on the anchor's row for a three-tall one. */
const MIDDLE_X = (FRANKIE.spanX - 1) / 2 - Math.floor((FRANKIE.spanX - 1) / 2);
const MIDDLE_Y = 0;

/** A gap's width, held to what a preset can draw. The line through a
 * four-wide Frankie's middle splits evenly, so it opens two tiles or none. */
function gapAt(gaps: readonly number[] | undefined, index: number, middle: number): number {
  const width = Math.max(0, Math.min(MAX_GAP, Math.floor(gaps?.[index] ?? 0)));
  return index === 0 && !Number.isInteger(middle) ? width - (width % 2) : width;
}

/** The base centres on the far side of an axis, outward from `middle`, and
 * the lines between them.
 *
 * A whole-tile middle (any row) has a centre on it, row 0, and line k runs
 * between row k and row k + 1. A half-tile middle (a four-wide Frankie) has
 * none: line 0 runs through it, between the nearest pair, 2 and -1. */
function sideOfAxis(
  middle: number,
  reach: number,
  gaps: readonly number[] | undefined,
): { centres: number[]; lines: number[] } {
  const centres: number[] = [];
  const lines: number[] = [];
  const whole = Number.isInteger(middle);
  let at = whole ? middle : middle + BASE_SPAN / 2 + gapAt(gaps, 0, middle) / 2;
  if (!whole) {
    centres.push(at);
    lines.push(middle);
  }
  for (let k = whole ? 0 : 1; centres.length < reach; k += 1) {
    const next = at + BASE_SPAN + gapAt(gaps, k, middle);
    lines.push((at + next) / 2);
    centres.push(next);
    at = next;
  }
  return { centres, lines };
}

/** Every centre along one axis, mirrored about `middle`. */
function axis(middle: number, reach: number, gaps: readonly number[] | undefined): number[] {
  const { centres } = sideOfAxis(middle, reach, gaps);
  const mirrored = centres.map((at) => 2 * middle - at);
  return Number.isInteger(middle) ? [middle, ...centres, ...mirrored] : [...centres, ...mirrored];
}

/** Bases per side of each axis. sqrt(n) bases each way already holds n; the
 * margin is what lets a round or diamond shape reach its corners. */
const reachFor = (bases: number) => Math.ceil(Math.sqrt(bases)) + 3;

/** Every lattice centre a preset may use, far enough out to hold `bases`. */
function lattice(bases: number, options: PresetOptions): SizedOffset[] {
  const reach = reachFor(bases);
  const xs = axis(MIDDLE_X, reach, options.gapsX);
  const ys = axis(MIDDLE_Y, reach, options.gapsY);
  const out: SizedOffset[] = [];
  for (const dy of ys) {
    for (const dx of xs) {
      out.push({ dx, dy, spanX: BASE_SPAN, spanY: BASE_SPAN });
    }
  }
  return out;
}

/** How far out a base is, by the shape's own measure. Smaller is nearer. */
function distance(shape: PresetShape, tile: SizedOffset): number {
  const x = tile.dx - MIDDLE_X;
  const y = tile.dy - MIDDLE_Y;
  switch (shape) {
    case 'diamond':
      return Math.abs(x) + Math.abs(y);
    case 'square':
      // Whole rings of bases first (the editor's own measure), and inside a
      // ring the middle of each side before its corners.
      return ringOf(tile, [FRANKIE_TILE]) * 1e6 + Math.hypot(x, y);
    case 'wide':
      return Math.max(Math.abs(x), 2 * Math.abs(y));
    case 'tall':
      return Math.max(2 * Math.abs(x), Math.abs(y));
    case 'triangle':
      // A flat south side and two slopes that meet twice as far north.
      return Math.max(-y, y / 2 + Math.abs(x));
    default:
      return Math.hypot(x, y);
  }
}

const clampBases = (bases: number) => Math.max(0, Math.min(MAX_PRESET_BASES, Math.floor(bases)));

/** A preset hive: Frankie, then `bases` member bases nearest him.
 *
 * Bases equally far out are taken a mirror image at a time — east, west,
 * then the same two south — nearest Frankie's row first. A count that cuts a
 * ring part-way then leaves the hive even east to west, and at most one pair
 * heavier north than south; taken by angle, the cut piled up on one side.
 * The order is total, so the same options always give the same tiles — a
 * plan regenerated after a typo must not shuffle. */
export function presetTiles(options: PresetOptions): ShapeTile[] {
  const bases = clampBases(options.bases);
  const free = lattice(bases, options).filter((tile) => canPlace([FRANKIE_TILE], tile));
  const chosen = free
    .map((tile) => ({
      tile,
      far: distance(options.shape, tile),
      offRow: Math.abs(tile.dy - MIDDLE_Y),
      offColumn: Math.abs(tile.dx - MIDDLE_X),
      image: (tile.dy >= MIDDLE_Y ? 0 : 2) + (tile.dx > MIDDLE_X ? 0 : 1),
    }))
    .sort(
      (a, b) =>
        a.far - b.far ||
        a.offRow - b.offRow ||
        a.offColumn - b.offColumn ||
        a.image - b.image ||
        b.tile.dy - a.tile.dy ||
        a.tile.dx - b.tile.dx,
    )
    .slice(0, bases)
    .map(({ tile }): ShapeTile => ({ ...tile, kind: 'base', colour: null, label: '' }));
  return [FRANKIE_TILE, ...chosen];
}

/** The lines a gap can open on, for the bases `presetTiles` drew: every line
 * with a base beyond it, on both sides of Frankie (the one through his
 * middle once). The preview puts a marker on each. */
export function presetGapLines(options: PresetOptions, tiles: readonly ShapeTile[]): GapLine[] {
  const reach = reachFor(clampBases(options.bases));
  const bases = tiles.filter((tile) => tile.kind === 'base');
  const out: GapLine[] = [];
  for (const [name, middle, gaps] of [
    ['x', MIDDLE_X, options.gapsX],
    ['y', MIDDLE_Y, options.gapsY],
  ] as const) {
    const along = (tile: ShapeTile) => Math.abs((name === 'x' ? tile.dx : tile.dy) - middle);
    const farthest = Math.max(-1, ...bases.map(along));
    const { centres, lines } = sideOfAxis(middle, reach, gaps);
    lines.forEach((at, index) => {
      // Line k runs just inside centre k on either kind of axis. A base must
      // stand that far out, or the line is past the edge of the hive.
      const outer = centres[index];
      if (outer === undefined || Math.abs(outer - middle) > farthest) {
        return;
      }
      const width = gapAt(gaps, index, middle);
      out.push({ axis: name, index, at, width });
      if (at !== middle) {
        out.push({ axis: name, index, at: 2 * middle - at, width });
      }
    });
  }
  return out;
}

/** The widths a gap's marker offers: none, one or two tiles. The line
 * through a four-wide Frankie's middle splits evenly, so it has no one. */
export function gapChoices(line: Pick<GapLine, 'axis' | 'index'>): number[] {
  const all = Array.from({ length: MAX_GAP + 1 }, (_, width) => width);
  return line.axis === 'x' && line.index === 0 && !Number.isInteger(MIDDLE_X)
    ? all.filter((width) => width % 2 === 0)
    : all;
}
