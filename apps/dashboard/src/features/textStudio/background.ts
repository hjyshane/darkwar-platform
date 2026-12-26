// A coloured background with an ornament either side of each line, for a
// profile bio.
//
// The game has no code for a background. Players make one from a single
// underscore at size 4000, coloured, and line heights that pull the text back
// up over it. The numbers below (-500, 4000, 515, then 32 a line) are the ones
// atlantisdws.com's generator writes (read 2026-12-25), kept as they are: they
// are what is known to land in the game's bio box, and there is no working out
// others without the game.
//
// The writer never edits any of that by hand. The text they are working on is
// the BODY; `addBackground` puts the codes round it, `splitBackground` takes
// exactly those out again, and every button of the studio works on the body
// through `onBody`, so a fade does not colour the ornaments.

import { BACKGROUND_HEAD, BASE_SIZE, type Run, parseRich, pieces } from './richText';

export interface Background {
  /** #rrggbb. */
  colour: string;
  /** Index into ORNAMENTS, or null for none. */
  ornament: number | null;
  /** #rrggbb. */
  ornamentColour: string;
}

/** The last design picked, for what the code itself cannot say. */
export interface Chosen extends Background {
  /** The words were typed into an empty background, so the ornaments picked
   * for it have not been written round them yet. */
  unplaced?: boolean;
}

/** What the pickers start from. */
export const FIRST_DESIGN: Background = {
  colour: '#06283d',
  ornament: null,
  ornamentColour: '#f2c14e',
};

/** Marks seen in players' bios, left and right. Others may have no glyph in
 * the game's font. */
export const ORNAMENTS: readonly (readonly [string, string])[] = [
  ['*', '*'],
  ['•', '•'],
  ['»»', '««'],
  ['≫', '≪'],
  ['►', '◄'],
];

export interface BackgroundPreset extends Background {
  label: string;
}

export const BACKGROUNDS: readonly BackgroundPreset[] = [
  { label: 'Ocean', colour: '#06283d', ornament: 3, ornamentColour: '#5fd4e8' },
  { label: 'Fire', colour: '#3a0d0a', ornament: 4, ornamentColour: '#ff9a3d' },
  { label: 'Royal', colour: '#241041', ornament: 0, ornamentColour: '#f2c14e' },
  { label: 'Toxic', colour: '#0d2b18', ornament: 2, ornamentColour: '#9be84a' },
  { label: 'Ice', colour: '#12304a', ornament: 1, ornamentColour: '#d6f3ff' },
  { label: 'Night', colour: '#0c0e13', ornament: null, ornamentColour: '#f2c14e' },
];

const TAIL = /(?:<line-height=\d+>)?\n<line-height=0>\n?/;

const escaped = (text: string) => text.replace(/[*]/g, '\\$&');
const sideOf = (side: 0 | 1) => ORNAMENTS.map((pair) => escaped(pair[side])).join('|');
const LEFT = new RegExp(`^<size=30><(#[0-9a-f]{6})>(${sideOf(0)})</color></size> {2}`, 'i');
const RIGHT = new RegExp(
  `(?: {2}<size=30><#[0-9a-f]{6}>(?:${sideOf(1)})</color></size>)?(?:<line-height=\\d+>)?$`,
  'i',
);

function headOf(colour: string): string {
  return `<align=center>\n<line-height=-500>\n<size=4000><${colour}>_<line-height=515>\n<size=${BASE_SIZE}><#ffffff>`;
}

/** A stretch of background code: where it is in the whole code, how long, and
 * whether it leads into the text after it (the head, a left ornament) or
 * trails the text before it. */
interface Inset {
  at: number;
  length: number;
  leads: boolean;
}

interface Split {
  background: Background | null;
  body: string;
  /** Nothing in it to put an ornament round. */
  wordless: boolean;
  /** What was taken out of the code, in order. */
  insets: Inset[];
}

/** The lines of `code`, where each starts and what ends it. */
function linesOf(code: string): { at: number; text: string; end: string }[] {
  const lines = [{ at: 0, text: '', end: '' }];
  for (const piece of pieces(code)) {
    const line = lines[lines.length - 1];
    if (line === undefined) continue;
    if (piece.kind === 'break') {
      line.end = piece.raw;
      lines.push({ at: piece.at + piece.raw.length, text: '', end: '' });
    } else {
      line.text += piece.raw;
    }
  }
  return lines;
}

/** Take a background off. `chosen` is the last design picked: what the code
 * cannot say (the ornament of a text with no words yet, the colour of an
 * ornament that is off) is read from there. */
export function splitBackground(code: string, chosen: Chosen = FIRST_DESIGN): Split {
  const head = BACKGROUND_HEAD.exec(code);
  if (head === null) {
    return { background: null, body: code, wordless: false, insets: [] };
  }
  const start = head[0].length;
  const tail = TAIL.exec(code.slice(start));
  const stop = tail === null ? code.length : start + tail.index;
  const insets: Inset[] = [{ at: 0, length: start, leads: true }];
  let marks: Pick<Background, 'ornament' | 'ornamentColour'> | null = null;
  let body = '';
  for (const line of linesOf(code.slice(start, stop))) {
    const left = LEFT.exec(line.text);
    const skip = left?.[0].length ?? 0;
    if (left !== null) {
      marks ??= {
        ornament: ORNAMENTS.findIndex((pair) => pair[0] === left[2]),
        ornamentColour: (left[1] ?? '').toLowerCase(),
      };
      insets.push({ at: start + line.at, length: skip, leads: true });
    }
    const rest = line.text.slice(skip);
    const kept = rest.replace(RIGHT, '');
    if (kept.length < rest.length) {
      insets.push({
        at: start + line.at + skip + kept.length,
        length: rest.length - kept.length,
        leads: false,
      });
    }
    body += kept + line.end;
  }
  // Whether the marks are off, or there was just nothing to put them round.
  const wordless = parseRich(body).lines.every((line) => isBlank(line.runs));
  if (tail !== null) {
    insets.push({ at: stop, length: tail[0].length, leads: false });
    // Typed at the very end of the box: it goes on from the last line.
    body += code.slice(stop + tail[0].length);
  }
  return {
    background: {
      colour: (head[1] ?? '').toLowerCase(),
      ...(marks ?? {
        ornament: wordless || chosen.unplaced ? chosen.ornament : null,
        ornamentColour: chosen.ornamentColour,
      }),
    },
    body,
    wordless,
    insets,
  };
}

const isBlank = (runs: readonly Run[]) =>
  runs.every((run) => run.text.trim() === '' && run.sprite === undefined);

/** The line height that clears text of this size: 32 for the base 24. */
const heightFor = (size: number) => Math.round((size * 4) / 3);

export function addBackground(body: string, background: Background | null): string {
  if (background === null) {
    return body;
  }
  const pair = background.ornament === null ? undefined : ORNAMENTS[background.ornament];
  const mark = (side: 0 | 1) =>
    pair === undefined ? '' : `<size=30><${background.ornamentColour}>${pair[side]}</color></size>`;
  const drawn = parseRich(body).lines;
  const height = (index: number) =>
    heightFor(
      Math.max(BASE_SIZE, ...(drawn[index]?.runs ?? []).map((run) => run.style.size ?? BASE_SIZE)),
    );
  // A line height holds until the next one, so it is written only to change.
  let current = 0;
  const lines = linesOf(body).map((line, index) => {
    const blank = isBlank(drawn[index]?.runs ?? []);
    const next = height(index + 1);
    const step = next === current ? '' : `<line-height=${next}>`;
    current = next;
    const left = blank || pair === undefined ? '' : `${mark(0)}  `;
    const right = blank || pair === undefined ? '' : `  ${mark(1)}`;
    return left + line.text + right + step + line.end;
  });
  return `${headOf(background.colour)}${lines.join('')}\n<line-height=0>\n`;
}

export interface Edit {
  code: string;
  start: number;
  end: number;
}

/** Where `offset` in the whole code falls in the body. */
function toBody(offset: number, insets: readonly Inset[]): number {
  return insets.reduce(
    (at, inset) => at - Math.max(0, Math.min(offset - inset.at, inset.length)),
    offset,
  );
}

/** Where `offset` in the body falls in the whole code, on the text's side of
 * anything written exactly there. */
function toCode(offset: number, insets: readonly Inset[], isEnd: boolean): number {
  return insets.reduce(
    (at, inset) =>
      inset.at < at || (inset.at === at && inset.leads && !isEnd) ? at + inset.length : at,
    offset,
  );
}

/** Put `background` round an edited body, and the selection with it. */
function placed(done: Edit, background: Background | null): Edit {
  if (background === null) {
    return done;
  }
  const code = addBackground(done.code, background);
  const { insets } = splitBackground(code);
  const start = toCode(done.start, insets, false);
  return {
    code,
    start,
    end: done.end === done.start ? start : toCode(done.end, insets, true),
  };
}

/** Run an edit on the body, selection and all, and put the background back
 * round the result. */
export function onBody(
  code: string,
  start: number,
  end: number,
  edit: (body: string, start: number, end: number) => Edit,
  chosen?: Chosen,
): Edit {
  const { background, body, insets } = splitBackground(code, chosen);
  return placed(edit(body, toBody(start, insets), toBody(end, insets)), background);
}

/** Give the text this background, or none, and keep the selection. */
export function setBackground(
  code: string,
  start: number,
  end: number,
  background: Background | null,
): Edit {
  const { body, insets } = splitBackground(code);
  return placed({ code: body, start: toBody(start, insets), end: toBody(end, insets) }, background);
}

/** Restyle the selection, widened so that it cuts no code in half; with
 * nothing selected, all of the text. */
export function restyle(
  code: string,
  start: number,
  end: number,
  change: (text: string) => string,
  chosen?: Chosen,
): Edit {
  const edit = (body: string, from: number, to: number): Edit => {
    if (from === to) {
      const next = change(body);
      return { code: next, start: next.length, end: next.length };
    }
    let first = from;
    let last = to;
    for (const piece of pieces(body)) {
      if (piece.kind === 'text') continue;
      const stop = piece.at + piece.raw.length;
      if (piece.at < from && from < stop) first = piece.at;
      if (piece.at < to && to < stop) last = stop;
    }
    const inner = change(body.slice(first, last));
    return {
      code: body.slice(0, first) + inner + body.slice(last),
      start: first,
      end: first + inner.length,
    };
  };
  return onBody(code, start, end, edit, chosen);
}
