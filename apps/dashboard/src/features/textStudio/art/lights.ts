// The lights of a sign: the game's own emoji, drawn a few units wide and
// flipped through by `<sprite anim="from,to,fps">`.
//
// Which emoji a number stands for was read from the client's own sheet
// (`ds_emoji`, build 1.250.672, on 2026-12-26). At this size only the overall
// colour of one can be seen, so that is all that is kept of them here.

import type { Rgb } from './grid';

interface Frame {
  colour: Rgb;
  /** How much of its square the emoji covers. */
  cover: number;
}

/** 6 thumbs down to 17 sunglasses. */
const FRAMES: Readonly<Record<number, Frame>> = {
  6: { colour: [241, 184, 51], cover: 0.57 },
  7: { colour: [231, 179, 56], cover: 0.49 },
  8: { colour: [174, 58, 46], cover: 0.54 },
  9: { colour: [179, 170, 175], cover: 0.65 },
  10: { colour: [131, 146, 147], cover: 0.57 },
  11: { colour: [80, 64, 102], cover: 0.56 },
  12: { colour: [141, 61, 157], cover: 0.74 },
  13: { colour: [238, 181, 53], cover: 0.64 },
  14: { colour: [239, 183, 62], cover: 0.64 },
  15: { colour: [236, 185, 56], cover: 0.63 },
  16: { colour: [235, 155, 55], cover: 0.69 },
  17: { colour: [195, 153, 55], cover: 0.64 },
};

/** The darkest of them: a lamp that is off. */
export const OFF_FRAME = 11;
/** A pale one that does not move: a lamp that stays on. */
export const ON_FRAME = 9;

export interface Light {
  from: number;
  to: number;
  /** 0 holds the first frame. */
  fps: number;
  /** Multiplied into the emoji's own colours. */
  tint: string;
}

export type Movement = 'flicker' | 'shimmer' | 'steady';

export const MOVEMENTS: readonly { id: Movement; label: string }[] = [
  { id: 'flicker', label: 'Flicker' },
  { id: 'shimmer', label: 'Travelling shine' },
  { id: 'steady', label: 'Steady' },
];

export const SPEEDS: readonly { fps: number; label: string }[] = [
  { fps: 2, label: 'Slow' },
  { fps: 4, label: 'Medium' },
  { fps: 6, label: 'Fast' },
];

/** The light at `column`, or null when nothing moves.
 *
 * Flicker runs through the three greyish emoji, 9 to 11, so a tint comes out
 * as itself: most of the sheet is yellow, which turns a blue tint green.
 * The travelling shine needs six in a row, and starts each column one emoji
 * earlier than the last, so the dark ones pass along the word. */
export function lightAt(
  movement: Movement,
  fps: number,
  tint: string,
  column: number,
): Light | null {
  if (movement === 'steady') return null;
  if (movement === 'flicker') return { from: 9, to: 11, fps, tint };
  const phase = Math.floor(column / 6) % 6;
  return { from: 11 - phase, to: 16 - phase, fps, tint };
}

/** What a light looks like at a moment: its colour, and how solid. */
export function frameAt(light: Light, seconds: number): Frame {
  const count = light.to - light.from + 1;
  const frame = FRAMES[light.from + (Math.floor(seconds * light.fps) % count)];
  const { colour, cover } = frame ?? { colour: [200, 200, 200], cover: 0.6 };
  const tint = Number.parseInt(light.tint.slice(1), 16);
  return {
    colour: [
      Math.round((colour[0] * ((tint >> 16) & 255)) / 255),
      Math.round((colour[1] * ((tint >> 8) & 255)) / 255),
      Math.round((colour[2] * (tint & 255)) / 255),
    ],
    cover,
  };
}
