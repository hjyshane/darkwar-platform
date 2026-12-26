// Words in lights over a picture: what the banner and the signature share.

import {
  type Art,
  type ArtSize,
  COLUMNS,
  type Grid,
  type Rgb,
  pictureCode,
  toHex,
  toRgb,
} from './grid';
import { type Light, type Movement, lightAt } from './lights';

export interface Layer {
  /** Row by row: the cells the words cover. */
  mask: readonly boolean[];
  /** One colour, or several to run through from left to right. */
  colours: readonly string[];
  movement: Movement;
  fps: number;
}

/** A single light in the scene: a star, a window. Places are 0 to 1. */
export interface Twinkle {
  x: number;
  y: number;
  tint: string;
}

/** `at` runs from 0 to 1 through the colours. */
export function mix(colours: readonly string[], at: number): Rgb {
  const spot = Math.min(1, Math.max(0, at)) * (colours.length - 1);
  const first = Math.min(Math.floor(spot), Math.max(0, colours.length - 2));
  const from = toRgb(colours[first] ?? '#ffffff');
  const to = toRgb(colours[first + 1] ?? colours[first] ?? '#ffffff');
  const part = (index: 0 | 1 | 2) =>
    Math.round(from[index] + (to[index] - from[index]) * (spot - first));
  return [part(0), part(1), part(2)];
}

/** How much of the lights to write. */
interface Thinning {
  /** A light on every so many cells of a word. */
  step: number;
  /** Steps of colour along a word: each one costs tags on every row. */
  shades: number;
}

const SHADOW = 0.3;

function extent(mask: readonly boolean[]): { from: number; to: number } {
  let from = COLUMNS;
  let to = 0;
  mask.forEach((on, index) => {
    if (!on) return;
    from = Math.min(from, index % COLUMNS);
    to = Math.max(to, index % COLUMNS);
  });
  return { from, to: Math.max(from, to) };
}

/** Lay the words on the picture. An emoji is about twice as wide as a cell, so
 * a light on every second cell already looks solid. */
export function compose(
  base: readonly Rgb[],
  rows: number,
  layers: readonly Layer[],
  twinkles: readonly Twinkle[],
  { step, shades }: Thinning,
): Grid {
  const words = base.map((_, index) => layers.some((layer) => layer.mask[index] === true));
  const near = (index: number) => {
    const column = index % COLUMNS;
    const beside = [-2, -1, 1, 2].some(
      (by) => column + by >= 0 && column + by < COLUMNS && words[index + by] === true,
    );
    return beside || words[index - COLUMNS] === true || words[index + COLUMNS] === true;
  };
  // A dark edge round the words keeps them readable on any picture.
  const cells: Rgb[] = base.map((colour, index) =>
    !words[index] && near(index)
      ? [colour[0] * SHADOW, colour[1] * SHADOW, colour[2] * SHADOW]
      : colour,
  );
  const lights = new Map<number, Light>();
  for (const twinkle of twinkles) {
    const column = Math.min(COLUMNS - 1, Math.floor(twinkle.x * COLUMNS));
    const index = Math.min(rows - 1, Math.floor(twinkle.y * rows)) * COLUMNS + column;
    const light = lightAt('shimmer', 2, twinkle.tint, column);
    if (light !== null && !words[index] && !near(index)) lights.set(index, light);
  }
  for (const layer of layers) {
    const { from, to } = extent(layer.mask);
    let run = 0;
    layer.mask.forEach((on, index) => {
      if (index % COLUMNS === 0) run = 0;
      if (!on) {
        run = 0;
        return;
      }
      const column = index % COLUMNS;
      const shade = Math.floor(((column - from) / (to - from + 1)) * shades) / (shades - 1);
      const colour = mix(layer.colours, shade);
      cells[index] = colour;
      const light = lightAt(layer.movement, layer.fps, toHex(colour), column);
      if (light !== null && run % step === 0) lights.set(index, light);
      run += 1;
    });
  }
  return { columns: COLUMNS, rows, cells, lights, held: words };
}

/** Colour changes a row needs before a picture is worth looking at. */
const DECENT = 8;

const THINNER: readonly Thinning[] = [
  { step: 3, shades: 8 },
  { step: 4, shades: 6 },
  { step: 6, shades: 5 },
  { step: 10, shades: 3 },
];

/** The code for words over a picture. Lights are dear, so they are thinned out
 * until the picture behind them keeps some detail. */
export function bannerCode(
  base: readonly Rgb[],
  size: ArtSize,
  layers: readonly Layer[],
  twinkles: readonly Twinkle[],
): Art {
  const at = (thinning: Thinning) =>
    pictureCode(compose(base, size.rows, layers, twinkles, thinning), size.limit);
  let art = at({ step: 2, shades: 8 });
  for (const thinning of THINNER) {
    if (art.fits && (art.marks >= size.rows * DECENT || art.code.length < size.limit * 0.9)) break;
    art = at(thinning);
  }
  return art;
}
