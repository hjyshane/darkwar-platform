// What the Text studio does to the letters themselves: fades, tilts and waves
// (a code around each letter), letter styles (other Unicode letters, no code),
// and case. Pure: a piece of code in, the same piece restyled out.
//
// The codes already in the text stay where they are. Only the ones an effect
// is about to write again are taken out first, and only in whole pairs, so
// pressing a second fade replaces the first instead of nesting inside it, and
// a selection that cuts through somebody's <b> does not unbalance it.

import { type Piece, type TagName, pieces } from './richText';

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** The letters a reader sees: a flag or a family emoji is one, not several. */
export function lettersOf(text: string): string[] {
  return Array.from(segmenter.segment(text), (part) => part.segment);
}

const isSpace = (letter: string) => /^\s+$/.test(letter);

/** `code` without the pairs of these tags that open AND close inside it. */
export function dropPairs(code: string, names: readonly TagName[]): string {
  const all = pieces(code);
  const dropped = new Set<Piece>();
  for (const name of names) {
    const open: Piece[] = [];
    for (const piece of all) {
      if (piece.name !== name) continue;
      if (!piece.closing) {
        open.push(piece);
        continue;
      }
      const opener = open.pop();
      if (opener !== undefined) {
        dropped.add(opener).add(piece);
      }
    }
  }
  return all
    .filter((piece) => !dropped.has(piece))
    .map((piece) => piece.raw)
    .join('');
}

interface Spot {
  /** Which letter this is, spaces not counted, and out of how many. */
  index: number;
  count: number;
  /** Which word it is in. */
  word: number;
}

interface Paint {
  open: string;
  close: string;
}

/** Put `paint`'s codes around every letter. Neighbours painted the same share
 * one pair, and a pair never reaches over a tag or a line break. */
function paintLetters(code: string, paint: (spot: Spot) => Paint): string {
  const all = pieces(code);
  const count = all
    .filter((piece) => piece.kind === 'text')
    .reduce((sum, piece) => sum + lettersOf(piece.raw).filter((l) => !isSpace(l)).length, 0);
  let out = '';
  let index = 0;
  let word = -1;
  let inWord = false;
  let current: Paint | null = null;
  // Spaces wait to see whether the next letter is painted the same.
  let spaces = '';
  const end = () => {
    out += (current?.close ?? '') + spaces;
    current = null;
    spaces = '';
  };
  for (const piece of all) {
    if (piece.kind !== 'text') {
      end();
      out += piece.raw;
      if (piece.kind === 'break') inWord = false;
      continue;
    }
    for (const letter of lettersOf(piece.raw)) {
      if (isSpace(letter)) {
        spaces += letter;
        inWord = false;
        continue;
      }
      if (!inWord) {
        word += 1;
        inWord = true;
      }
      const next = paint({ index, count, word });
      index += 1;
      if (current === null || next.open !== (current as Paint).open) {
        end();
        out += next.open;
        current = next;
      } else {
        out += spaces;
        spaces = '';
      }
      out += letter;
    }
  }
  end();
  return out;
}

// --- Fades -----------------------------------------------------------------

export interface Fade {
  label: string;
  colours: readonly string[];
}

export const FADES: readonly Fade[] = [
  { label: 'Fire', colours: ['#ffe066', '#ff8c1a', '#e0321c'] },
  { label: 'Ice', colours: ['#f0fbff', '#8fdcff', '#3d8bff'] },
  { label: 'Gold', colours: ['#fff3b0', '#ffc933', '#c98a12'] },
  { label: 'Toxic', colours: ['#eaff70', '#7be03b', '#17a35a'] },
  { label: 'Sunset', colours: ['#ffc46b', '#ff6f7d', '#a55bd6'] },
  { label: 'Ocean', colours: ['#a8f5e6', '#2fb8d6', '#3566d6'] },
  { label: 'Royal', colours: ['#f2c14e', '#d16bd1', '#7a5cff'] },
  {
    label: 'Rainbow',
    colours: ['#ff4d4d', '#ffa53d', '#ffe14d', '#5fdc6b', '#4db8ff', '#b57bff'],
  },
];

/** The most colours a fade uses when the code is to be kept short. */
export const SHORT_STEPS = 6;

function channels(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

/** The colour `at` (0 to 1) of the way along `colours` (#rrggbb each). */
export function colourAt(colours: readonly string[], at: number): string {
  const last = colours.length - 1;
  const place = Math.min(1, Math.max(0, at)) * last;
  const from = Math.min(Math.floor(place), Math.max(0, last - 1));
  const a = channels(colours[from] ?? '#ffffff');
  const b = channels(colours[Math.min(from + 1, last)] ?? '#ffffff');
  const mixed = a.map((value, i) => Math.round(value + ((b[i] ?? value) - value) * (place - from)));
  return `#${mixed.map((value) => value.toString(16).padStart(2, '0')).join('')}`;
}

function fadeColour(colours: readonly string[], spot: Spot, short: boolean): string {
  const run = short ? Math.ceil(spot.count / SHORT_STEPS) : 1;
  const steps = Math.ceil(spot.count / run);
  return colourAt(colours, steps < 2 ? 0 : Math.floor(spot.index / run) / (steps - 1));
}

/** Run `colours` over the text, first letter to last. `short` shares each
 * colour between neighbours, for a box that counts the code. */
export function fade(code: string, colours: readonly string[], short = false): string {
  return paintLetters(dropPairs(code, ['color']), (spot) => ({
    open: `<color=${fadeColour(colours, spot, short)}>`,
    close: '</color>',
  }));
}

// --- Effects ---------------------------------------------------------------

export type EffectId = 'tilt' | 'scramble' | 'wave' | 'zigzag' | 'bubble' | 'glitch' | 'rainbow';

export const EFFECTS: readonly { id: EffectId; label: string }[] = [
  { id: 'tilt', label: 'Tilt the words' },
  { id: 'scramble', label: 'Scramble' },
  { id: 'wave', label: 'Wave' },
  { id: 'zigzag', label: 'Zigzag' },
  { id: 'bubble', label: 'Bubble' },
  { id: 'glitch', label: 'Glitch' },
  { id: 'rainbow', label: 'Rainbow wave' },
];

// Fixed rather than random, so the same text always gives the same code.
const TILTS = [-3, 4, -2, 5, -4, 3] as const;
const SCRAMBLE = [6, -9, 4, 11, -5, 8, -12, 3, -7, 10] as const;
const WAVE = [0, 7, 11, 7, 0, -7, -11, -7] as const;
const NEON = ['#ff3df2', '#2ef9ff', '#f8ff3d', '#4dff6a'] as const;

const cycle = <T>(values: readonly T[], index: number): T => values[index % values.length] as T;

interface Look {
  rotate?: number;
  voffset?: number;
  colour?: string;
}

function look(id: EffectId, spot: Spot): Look {
  const { index, word } = spot;
  const side = index % 2 === 0 ? 1 : -1;
  switch (id) {
    case 'tilt':
      return { rotate: cycle(TILTS, word) };
    case 'scramble':
      return { rotate: cycle(SCRAMBLE, index) };
    case 'wave':
      return { voffset: cycle(WAVE, index) };
    case 'zigzag':
      return { voffset: side * 6 };
    case 'bubble':
      return { rotate: side * 10, voffset: index % 2 === 0 ? 0 : 5 };
    case 'glitch':
      return {
        rotate: cycle(SCRAMBLE, index),
        voffset: side * 5,
        colour: cycle(NEON, index * 3 + word),
      };
    case 'rainbow': {
      const rainbow = FADES.find((one) => one.label === 'Rainbow')?.colours ?? [];
      return { voffset: cycle(WAVE, index), colour: fadeColour(rainbow, spot, false) };
    }
  }
}

function paintOf({ rotate, voffset, colour }: Look): Paint {
  const tags: [string, string][] = [];
  if (voffset) tags.push([`<voffset=${voffset}>`, '</voffset>']);
  if (rotate) tags.push([`<rotate=${rotate}>`, '</rotate>']);
  if (colour) tags.push([`<color=${colour}>`, '</color>']);
  return {
    open: tags.map(([open]) => open).join(''),
    close: tags
      .map(([, close]) => close)
      .reverse()
      .join(''),
  };
}

/** Set the letters moving. Glitch and the rainbow bring their own colours;
 * the rest keep whatever colour or fade the text has. */
export function effect(code: string, id: EffectId): string {
  const own: TagName[] = id === 'glitch' || id === 'rainbow' ? ['color'] : [];
  return paintLetters(dropPairs(code, ['rotate', 'voffset', ...own]), (spot) =>
    paintOf(look(id, spot)),
  );
}

/** Back on the line and upright. Colours stay. */
export function straighten(code: string): string {
  return dropPairs(code, ['rotate', 'voffset']);
}

/** One pair of `name` around it all, in place of any inside; null for none. */
export function enclose(code: string, name: 'cspace' | 'mark', value: string | null): string {
  const bare = dropPairs(code, [name]);
  return value === null || bare === '' ? bare : `<${name}=${value}>${bare}</${name}>`;
}

// --- Letter styles ---------------------------------------------------------

export type FontId =
  | 'gothic'
  | 'script'
  | 'outline'
  | 'smallcaps'
  | 'circled'
  | 'squared'
  | 'wide'
  | 'normal';

const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const LOWER = UPPER.toLowerCase();
const DIGITS = '0123456789';

/** `plain`'s letters onto the run of code points starting at `first`, less
 * the ones Unicode put somewhere else. */
function span(plain: string, first: number, moved: Record<string, string> = {}) {
  return [...plain].map((letter, i): [string, string] => [
    letter,
    moved[letter] ?? String.fromCodePoint(first + i),
  ]);
}

const FONT_LETTERS: Record<Exclude<FontId, 'normal'>, ReadonlyMap<string, string>> = {
  gothic: new Map([...span(UPPER, 0x1d56c), ...span(LOWER, 0x1d586)]),
  script: new Map([...span(UPPER, 0x1d4d0), ...span(LOWER, 0x1d4ea)]),
  outline: new Map([
    ...span(UPPER, 0x1d538, { C: 'ℂ', H: 'ℍ', N: 'ℕ', P: 'ℙ', Q: 'ℚ', R: 'ℝ', Z: 'ℤ' }),
    ...span(LOWER, 0x1d552),
    ...span(DIGITS, 0x1d7d8),
  ]),
  // Unicode has no small capital X; the plain x is what everybody uses.
  smallcaps: new Map(
    [...'ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡxʏᴢ'].map((small, i): [string, string] => [LOWER[i] ?? '', small]),
  ),
  circled: new Map([
    ...span(UPPER, 0x24b6),
    ...span(LOWER, 0x24d0),
    ['0', '⓪'],
    ...span('123456789', 0x2460),
  ]),
  // Capitals only: that is all Unicode has.
  squared: new Map(span(UPPER, 0x1f130)),
  wide: new Map([...span(UPPER, 0xff21), ...span(LOWER, 0xff41), ...span(DIGITS, 0xff10)]),
};

const PLAIN: ReadonlyMap<string, string> = new Map(
  Object.values(FONT_LETTERS).flatMap((font) =>
    [...font].map(([plain, styled]): [string, string] => [styled, plain]),
  ),
);

export const FONTS: readonly { id: FontId; label: string }[] = [
  { id: 'gothic', label: 'Gothic' },
  { id: 'script', label: 'Script' },
  { id: 'outline', label: 'Outline' },
  { id: 'smallcaps', label: 'Small capitals' },
  { id: 'circled', label: 'Circled' },
  { id: 'squared', label: 'Squared capitals' },
  { id: 'wide', label: 'Full width' },
  { id: 'normal', label: 'Normal letters' },
];

function mapText(code: string, change: (text: string) => string): string {
  return pieces(code)
    .map((piece) => (piece.kind === 'text' ? change(piece.raw) : piece.raw))
    .join('');
}

/** The same words in another set of letters. Anything outside A-Z, a-z and
 * 0-9 (Korean, accents, emoji) is left as it is: Unicode has no copy of it. */
export function font(code: string, id: FontId): string {
  const letters = id === 'normal' ? null : FONT_LETTERS[id];
  return mapText(code, (text) =>
    [...text]
      .map((letter) => {
        const plain = PLAIN.get(letter) ?? letter;
        return letters?.get(plain) ?? plain;
      })
      .join(''),
  );
}

/** Each styled letter's own set, to find its capital or small letter in. */
const SET_OF: ReadonlyMap<string, ReadonlyMap<string, string>> = new Map(
  Object.values(FONT_LETTERS).flatMap((letters) =>
    [...letters.values()].map((styled): [string, ReadonlyMap<string, string>] => [styled, letters]),
  ),
);

/** The same letter as a capital or a small one, in the set it is written in.
 * JavaScript knows no case for most styled letters. */
function recase(letter: string, capital: boolean): string {
  const turn = (one: string) => (capital ? one.toUpperCase() : one.toLowerCase());
  const plain = PLAIN.get(letter);
  if (plain === undefined) return turn(letter);
  // Small capitals have no capitals of their own and take ordinary ones;
  // squared letters have nothing smaller and stay.
  return SET_OF.get(letter)?.get(turn(plain)) ?? (capital ? turn(plain) : letter);
}

export function upperCase(code: string): string {
  return mapText(code, (text) => [...text].map((letter) => recase(letter, true)).join(''));
}

/** A capital to start each word and small letters after it, even where a
 * code sits between the first letter and the rest. */
export function capitalise(code: string): string {
  let inWord = false;
  return pieces(code)
    .map((piece) => {
      if (piece.kind === 'break') inWord = false;
      if (piece.kind !== 'text') return piece.raw;
      return [...piece.raw]
        .map((letter) => {
          const first = !inWord;
          // An apostrophe is inside its word: Don't, not Don'T.
          inWord = /[\p{L}\p{N}\p{M}'’]/u.test(PLAIN.get(letter) ?? letter);
          return recase(letter, first);
        })
        .join('');
    })
    .join('');
}
