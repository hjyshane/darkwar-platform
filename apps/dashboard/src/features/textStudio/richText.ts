// The game's text codes: Unity rich text, as the game reads it in an
// alliance's description and notice.
//
// WHAT THE GAME USES. From the Mac journal (2026-12-21): `get.al.info` intro
// and `get.alliance.notice` carry <color=#RRGGBB>, <color=#RRGGBBAA>, named
// colours (<color=red>), <size=20..53>, <b>, <i>, <u>, <align=center> and
// <smallcaps>; the game's own notices use <color=#ff7e30>. Players leave tags
// open and close ones they never opened, and the game shows the text anyway —
// so this reads leniently, the way the game does, and reports what is off
// rather than refusing it.
//
// WHAT PROFILE BIOS ADD. Players' bio codes (seen on atlantisdws.com's
// generator, 2026-12-25, not in our own captures) also use TextMeshPro's
// <rotate>, <voffset>, <cspace>, <mark>, <line-height>, <sprite index=N> and
// the bare <#RRGGBB>, and paint a background with one enormous underscore:
// <size=4000><#001537>_. Read here so a bio can be previewed; whether an
// alliance notice takes them too is not confirmed.
//
// WHAT IT IS NOT. A copy of the game's renderer. The preview is close (colour,
// size, weight, slant, lines, alignment) and says so; the game's font and its
// box width are not reproduced.

/** The tags the studio knows. Any other `<word>` is shown as typed. */
export type TagName =
  | 'color'
  | 'size'
  | 'b'
  | 'i'
  | 'u'
  | 's'
  | 'align'
  | 'smallcaps'
  | 'rotate'
  | 'voffset'
  | 'cspace'
  | 'mark'
  | 'line-height';

const KNOWN: ReadonlySet<string> = new Set([
  'color',
  'size',
  'b',
  'i',
  'u',
  's',
  'align',
  'smallcaps',
  'rotate',
  'voffset',
  'cspace',
  'mark',
  'line-height',
]);

/** The tags whose value is a plain number. */
type NumberTag = 'rotate' | 'voffset' | 'cspace' | 'line-height';
const NUMBER_TAGS: ReadonlySet<string> = new Set(['rotate', 'voffset', 'cspace', 'line-height']);

/** TextMeshPro tags the studio neither writes nor draws. Shown as typed, but
 * never cut up: a fade through the letters of `<sup>` would break it. A name
 * in brackets that is not a tag, `<CBFW>`, is ordinary text. */
const FOREIGN: ReadonlySet<string> = new Set([
  'allcaps',
  'alpha',
  'br',
  'font',
  'font-weight',
  'gradient',
  'indent',
  'line-indent',
  'link',
  'lowercase',
  'margin',
  'mspace',
  'nobr',
  'noparse',
  'pos',
  'space',
  'style',
  'sub',
  'sup',
  'uppercase',
  'width',
]);

/** How the studio's own backgrounds open (background.ts writes them). */
export const BACKGROUND_HEAD =
  /^<align=center>\n<line-height=-500>\n<size=4000><(#[0-9a-f]{6})>_<line-height=515>\n<size=24><#ffffff>/i;

/** Text this size or larger is not text: it is the underscore a bio paints
 * its background with. */
const BACKGROUND_SIZE = 1000;

/** What <mark> is with no colour of its own. */
const DEFAULT_MARK = '#ffff0040';

/** Named colours Unity's rich text understands. */
export const NAMED_COLOURS: Readonly<Record<string, string>> = {
  black: '#000000',
  blue: '#0000ff',
  green: '#008000',
  orange: '#ffa500',
  purple: '#a020f0',
  red: '#ff0000',
  white: '#ffffff',
  yellow: '#ffff00',
};

export type Align = 'left' | 'center' | 'right' | 'justified';
const ALIGNS: ReadonlySet<string> = new Set(['left', 'center', 'right', 'justified']);

/** The size a <size> is drawn against when there is none: the preview's 1em. */
export const BASE_SIZE = 24;

export interface Style {
  color: string | null;
  /** In the game's units (`<size=30>`). Null: the box's own size. */
  size: number | null;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  smallcaps: boolean;
  /** Degrees each letter is turned, anticlockwise. */
  rotate: number | null;
  /** How far the text is raised, in the units of `size`. */
  voffset: number | null;
  /** Extra space between letters, in the units of `size`. */
  cspace: number | null;
  /** The colour behind the text. */
  mark: string | null;
}

export interface Run {
  text: string;
  style: Style;
  /** The number of one of the game's own icons, drawn in place of text. */
  sprite?: number;
}

/** One line of the preview: its runs and the alignment in force when it
 * starts. */
export interface Line {
  runs: Run[];
  align: Align;
}

export type ProblemKind =
  | 'unclosed'
  | 'stray-close'
  | 'bad-colour'
  | 'bad-size'
  | 'bad-align'
  | 'bad-number';

export interface Problem {
  kind: ProblemKind;
  /** The tag as written, e.g. `<color=#390i>` or `</b>`. */
  tag: string;
  /** Where it starts in the code. */
  at: number;
}

export interface Parsed {
  lines: Line[];
  problems: Problem[];
  /** Characters a reader sees: the code less the tags the game hides, a
   * written `\n` counting as one. */
  visible: number;
  /** The colour a bio paints behind itself, or null. */
  background: string | null;
}

/** A colour value the game reads, as CSS, or null. */
export function colourOf(value: string): string | null {
  const v = value.trim().toLowerCase();
  if (/^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(v)) {
    return v;
  }
  return NAMED_COLOURS[v] ?? null;
}

/** A size value the game reads, in its units, or null. `<size=30>`, and the
 * percentage form against the base. */
export function sizeOf(value: string): number | null {
  const v = value.trim();
  const plain = /^(\d{1,4}(?:\.\d+)?)(?:px)?$/.exec(v);
  if (plain) {
    return Number(plain[1]);
  }
  const percent = /^(\d{1,3}(?:\.\d+)?)%$/.exec(v);
  if (percent) {
    return (Number(percent[1]) / 100) * BASE_SIZE;
  }
  return null;
}

/** The number of a <rotate>, <voffset>, <cspace> or <line-height>, or null.
 * `em` is against the base size. */
function numberOf(value: string): number | null {
  const found = /^([+-]?\d{1,4}(?:\.\d+)?)(px|em)?$/.exec(value.trim());
  if (!found) {
    return null;
  }
  return Number(found[1]) * (found[2] === 'em' ? BASE_SIZE : 1);
}

// One token: a game icon, a tag the studio might know, a newline (typed or
// written as the two characters `\n`), or a run of anything else.
const TOKEN =
  /<sprite(?:=|\s+index=)"?(?<sprite>\d{1,4})"?>|<(?<close>\/?)(?<name>[a-z]+(?:-[a-z]+)*)(?:=(?<value>[^<>]*))?>|<(?<hex>#[0-9a-f]{3,8})>|\r?\n|\\n/gi;

export interface Piece {
  kind: 'tag' | 'icon' | 'break' | 'foreign' | 'text';
  raw: string;
  at: number;
  /** Tags only: which one, and whether this closes it. */
  name?: TagName;
  closing?: boolean;
}

/** The code cut into tags, icons, line breaks, tags left alone (FOREIGN) and
 * text, in order; joined, the pieces are the code again. */
export function pieces(code: string): Piece[] {
  const found: Piece[] = [];
  let last = 0;
  const text = (to: number) => {
    if (to > last) {
      found.push({ kind: 'text', raw: code.slice(last, to), at: last });
    }
  };
  for (const match of code.matchAll(TOKEN)) {
    const at = match.index ?? 0;
    const raw = match[0];
    const { sprite, close, hex } = match.groups ?? {};
    const name = hex === undefined ? match.groups?.name?.toLowerCase() : 'color';
    const foreign = name !== undefined && FOREIGN.has(name);
    if (name !== undefined && !foreign && !KNOWN.has(name)) {
      continue;
    }
    text(at);
    last = at + raw.length;
    if (foreign) {
      found.push({ kind: 'foreign', raw, at });
    } else if (sprite !== undefined) {
      found.push({ kind: 'icon', raw, at });
    } else if (name === undefined) {
      found.push({ kind: 'break', raw, at });
    } else {
      found.push({ kind: 'tag', raw, at, name: name as TagName, closing: close === '/' });
    }
  }
  text(code.length);
  return found;
}

interface Frame {
  name: TagName;
  value: string | null;
  tag: string;
  at: number;
}

function lastIndexOf(stack: readonly Frame[], name: TagName): number {
  for (let i = stack.length - 1; i >= 0; i--) {
    if (stack[i]?.name === name) {
      return i;
    }
  }
  return -1;
}

function styleOf(stack: readonly Frame[]): Style {
  const style: Style = {
    color: null,
    size: null,
    bold: false,
    italic: false,
    underline: false,
    strike: false,
    smallcaps: false,
    rotate: null,
    voffset: null,
    cspace: null,
    mark: null,
  };
  for (const frame of stack) {
    switch (frame.name) {
      case 'color':
        style.color = frame.value;
        break;
      case 'size':
        style.size = frame.value === null ? null : Number(frame.value);
        break;
      case 'b':
        style.bold = true;
        break;
      case 'i':
        style.italic = true;
        break;
      case 'u':
        style.underline = true;
        break;
      case 's':
        style.strike = true;
        break;
      case 'smallcaps':
        style.smallcaps = true;
        break;
      case 'rotate':
      case 'voffset':
      case 'cspace':
        style[frame.name] = Number(frame.value);
        break;
      case 'mark':
        style.mark = frame.value;
        break;
      default:
        break;
    }
  }
  return style;
}

/** Read the code into lines of styled runs, and say what is off in it. */
export function parseRich(code: string): Parsed {
  const lines: Line[] = [];
  const problems: Problem[] = [];
  const stack: Frame[] = [];
  let align: Align = 'left';
  let current: Line = { runs: [], align };
  let last = 0;
  let background: string | null = null;

  const push = (text: string) => {
    if (text === '') return;
    const style = styleOf(stack);
    if (style.size !== null && style.size >= BACKGROUND_SIZE) {
      // The enormous underscore. Whatever empty lines led up to it are how
      // the bio pulls it over itself, not lines of the text.
      background = style.color ?? background;
      if (lines.every((line) => line.runs.length === 0)) {
        lines.length = 0;
        headOpen = true;
      }
      return;
    }
    current.runs.push({ text, style });
  };
  // True on the background's own line, which is not kept.
  let headOpen = false;
  // A bio also ends on empty lines of no height, so nothing hangs below it.
  const endLine = () => {
    const flat = stack[lastIndexOf(stack, 'line-height')]?.value === '0';
    const partOfBackground = headOpen || (background !== null && flat);
    if (!partOfBackground || current.runs.length > 0) {
      lines.push(current);
    }
  };
  const newline = () => {
    endLine();
    headOpen = false;
    current = { runs: [], align };
  };
  // An <align> takes the line it is on from there: if nothing has been
  // written on it yet, the line takes the new alignment.
  const setAlign = (next: Align) => {
    align = next;
    if (current.runs.length === 0) {
      current.align = next;
    }
  };

  for (const match of code.matchAll(TOKEN)) {
    const at = match.index ?? 0;
    push(code.slice(last, at));
    last = at + match[0].length;
    const whole = match[0];

    if (whole === '\n' || whole === '\r\n' || whole === '\\n') {
      newline();
      continue;
    }
    const { sprite, hex } = match.groups ?? {};
    if (sprite !== undefined) {
      current.runs.push({ text: '', style: styleOf(stack), sprite: Number(sprite) });
      continue;
    }
    if (hex !== undefined) {
      // <#ff0000>: shorthand for a colour.
      const css = colourOf(hex);
      if (css === null) {
        problems.push({ kind: 'bad-colour', tag: whole, at });
        push(whole);
      } else {
        stack.push({ name: 'color', value: css, tag: whole, at });
      }
      continue;
    }
    const closing = match.groups?.close === '/';
    const name = (match.groups?.name ?? '').toLowerCase();
    const value = match.groups?.value;
    if (!KNOWN.has(name)) {
      push(whole);
      continue;
    }
    const tagName = name as TagName;
    if (closing) {
      const found = lastIndexOf(stack, tagName);
      if (found < 0) {
        // The game hides it and carries on: reported, not drawn.
        problems.push({ kind: 'stray-close', tag: whole, at });
      } else {
        stack.splice(found, 1);
      }
      if (tagName === 'align') {
        // Back to whatever alignment was open outside it.
        const outer = stack[lastIndexOf(stack, 'align')];
        setAlign((outer?.value as Align | undefined) ?? 'left');
      }
      continue;
    }
    if (tagName === 'color') {
      const css = value === undefined ? null : colourOf(value);
      if (css === null) {
        problems.push({ kind: 'bad-colour', tag: whole, at });
        push(whole);
        continue;
      }
      stack.push({ name: 'color', value: css, tag: whole, at });
      continue;
    }
    if (tagName === 'size') {
      const size = value === undefined ? null : sizeOf(value);
      if (size === null) {
        problems.push({ kind: 'bad-size', tag: whole, at });
        push(whole);
        continue;
      }
      stack.push({ name: 'size', value: String(size), tag: whole, at });
      continue;
    }
    if (NUMBER_TAGS.has(tagName)) {
      const number = value === undefined ? null : numberOf(value);
      if (number === null) {
        problems.push({ kind: 'bad-number', tag: whole, at });
        push(whole);
        continue;
      }
      stack.push({ name: tagName as NumberTag, value: String(number), tag: whole, at });
      continue;
    }
    if (tagName === 'mark') {
      const css = value === undefined ? DEFAULT_MARK : colourOf(value);
      if (css === null) {
        problems.push({ kind: 'bad-colour', tag: whole, at });
        push(whole);
        continue;
      }
      stack.push({ name: 'mark', value: css, tag: whole, at });
      continue;
    }
    if (tagName === 'align') {
      const wanted = (value ?? '').trim().toLowerCase();
      if (!ALIGNS.has(wanted)) {
        problems.push({ kind: 'bad-align', tag: whole, at });
        push(whole);
        continue;
      }
      stack.push({ name: 'align', value: wanted, tag: whole, at });
      setAlign(wanted as Align);
      continue;
    }
    stack.push({ name: tagName, value: null, tag: whole, at });
  }
  push(code.slice(last));
  endLine();
  if (lines.length === 0) {
    lines.push(current);
  }

  const head = BACKGROUND_HEAD.exec(code)?.[0].length ?? null;
  for (const frame of stack) {
    // Nobody closes a line height, and a background is opened by setting
    // values that are never closed: neither is a slip worth reporting. In one
    // of ours those are all in the head; other generators do it line by line.
    const byDesign =
      frame.name === 'line-height' ||
      (background !== null && (head === null ? frame.value !== null : frame.at < head));
    if (byDesign) continue;
    problems.push({ kind: 'unclosed', tag: frame.tag, at: frame.at });
  }
  problems.sort((a, b) => a.at - b.at);
  const visible = lines.reduce(
    (sum, line) =>
      line.runs.reduce(
        (count, run) => count + (run.sprite === undefined ? [...run.text].length : 1),
        sum,
      ),
    lines.length - 1,
  );
  return { lines, problems, visible, background };
}

/** The closing tag for an opening one: `<color=#fff>` -> `</color>`. */
function closerOf(tag: string): string {
  if (tag.startsWith('<#')) {
    return '</color>';
  }
  const name = /^<([a-z-]+)/i.exec(tag)?.[1]?.toLowerCase() ?? '';
  return `</${name}>`;
}

/** The code with what `parseRich` reports put right: stray closing tags
 * taken out, and the tags left open closed at the end, innermost first. Bad
 * values are left for the writer: there is no right colour to guess. */
export function repair(code: string): string {
  const { problems } = parseRich(code);
  const strays = problems
    .filter((problem) => problem.kind === 'stray-close')
    .sort((a, b) => b.at - a.at);
  let fixed = code;
  for (const stray of strays) {
    fixed = fixed.slice(0, stray.at) + fixed.slice(stray.at + stray.tag.length);
  }
  const open = parseRich(fixed).problems.filter((problem) => problem.kind === 'unclosed');
  const closers = open
    .sort((a, b) => b.at - a.at)
    .map((problem) => closerOf(problem.tag))
    .join('');
  return fixed + closers;
}

/** Wrap `code[start, end)` in a pair of tags. With nothing selected the pair
 * goes in at the cursor, which lands between them. Returns the new code and
 * the selection to restore: the same text, now inside the tags. */
export function wrap(
  code: string,
  start: number,
  end: number,
  open: string,
  close: string,
): { code: string; start: number; end: number } {
  const from = Math.max(0, Math.min(start, end, code.length));
  const to = Math.min(code.length, Math.max(start, end));
  const next = code.slice(0, from) + open + code.slice(from, to) + close + code.slice(to);
  return { code: next, start: from + open.length, end: to + open.length };
}

/** `code[start, end)` with every tag the studio knows taken out. Returns the
 * new code and the selection over what is left of it. */
export function stripTags(
  code: string,
  start: number,
  end: number,
): { code: string; start: number; end: number } {
  const from = Math.max(0, Math.min(start, end));
  const to = Math.min(code.length, Math.max(start, end));
  const inner = pieces(code.slice(from, to))
    .filter((piece) => piece.kind !== 'tag' && piece.kind !== 'icon')
    .map((piece) => piece.raw)
    .join('');
  return {
    code: code.slice(0, from) + inner + code.slice(to),
    start: from,
    end: from + inner.length,
  };
}
