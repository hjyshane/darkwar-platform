import { describe, expect, test } from 'vitest';
import {
  BACKGROUNDS,
  type Background,
  ORNAMENTS,
  addBackground,
  onBody,
  restyle,
  setBackground,
  splitBackground,
} from './background';
import { fade } from './letters';
import { parseRich, repair, wrap } from './richText';
import { reduce } from './useHistory';

const OCEAN: Background = { colour: '#06283d', ornament: 3, ornamentColour: '#5fd4e8' };
const PLAIN: Background = { ...OCEAN, ornament: null };
const TWO = ['#000000', '#ffffff'];

const texts = (code: string) =>
  parseRich(code).lines.map((line) => line.runs.map((run) => run.text).join(''));

describe('a background', () => {
  test('is written the way the game is known to take it', () => {
    expect(addBackground('CBFW', PLAIN)).toBe(
      '<align=center>\n<line-height=-500>\n<size=4000><#06283d>_<line-height=515>\n' +
        '<size=24><#ffffff>CBFW<line-height=32>\n<line-height=0>\n',
    );
  });

  test('is drawn as a colour, not as lines, and reports nothing off', () => {
    const parsed = parseRich(addBackground('One\nTwo', OCEAN));
    expect(parsed.background).toBe('#06283d');
    expect(parsed.problems).toEqual([]);
    expect(parsed.lines.map((line) => line.align)).toEqual(['center', 'center']);
    expect(texts(addBackground('One\nTwo', OCEAN))).toEqual(['≫  One  ≪', '≫  Two  ≪']);
    expect(repair(addBackground('One', OCEAN))).toBe(addBackground('One', OCEAN));
  });

  test.each([
    '',
    'CBFW',
    'One\nTwo\n\nThree',
    'One\\nTwo',
    '<b>One\nTwo</b>',
    '<size=60>Big</size>\nsmall',
    '* not an ornament *',
  ])('comes off to exactly the text it went on: %j', (body) => {
    for (const background of [
      PLAIN,
      ...BACKGROUNDS,
      ...ORNAMENTS.map((_, ornament) => ({ ...OCEAN, ornament })),
    ]) {
      expect(splitBackground(addBackground(body, background)).body).toBe(body);
    }
  });

  test('is read back, so a picker shows what is there', () => {
    expect(splitBackground(addBackground('One', OCEAN)).background).toEqual(OCEAN);
    expect(splitBackground('<b>One</b>').background).toBeNull();
  });

  test('gives a bigger line the room it needs', () => {
    expect(addBackground('a\n<size=60>b</size>', PLAIN)).toContain('a<line-height=80>\n');
  });

  test('one from somebody else’s generator is previewed too', () => {
    const pasted =
      '<align=center>\n<line-height=-500>\n<size=4000><#001537>_<line-height=515>\n<size=30><#FFD54A><rotate=0><voffset=0>*  <#FFFFFF><size=24><rotate=0><voffset=0>Hello  <size=30><#FFD54A><rotate=0><voffset=0>*<line-height=32>\n<line-height=0>\n';
    const parsed = parseRich(pasted);
    expect(parsed.background).toBe('#001537');
    expect(parsed.problems).toEqual([]);
    expect(texts(pasted)).toEqual(['*  Hello  *']);
    expect(parsed.visible).toBe(11);
  });
});

describe('editing over a background', () => {
  const code = addBackground('One\nTwo', OCEAN);

  test('styles the text and not the ornaments', () => {
    const next = restyle(code, 0, code.length, (text) => fade(text, TWO));
    expect(next.code).toBe(addBackground(fade('One\nTwo', TWO), OCEAN));
  });

  test('keeps the selection on the same words', () => {
    const start = code.indexOf('Two');
    const next = onBody(code, start, start + 3, (body, from, to) =>
      wrap(body, from, to, '<b>', '</b>'),
    );
    expect(splitBackground(next.code).body).toBe('One\n<b>Two</b>');
    expect(next.code.slice(next.start, next.end)).toBe('Two');
  });

  test('a cursor lands inside the pair just written', () => {
    const at = code.indexOf('One') + 3;
    const next = onBody(code, at, at, (body, from, to) => wrap(body, from, to, '<b>', '</b>'));
    expect(next.code.slice(0, next.start).endsWith('One<b>')).toBe(true);
    expect(next.end).toBe(next.start);
  });
});

describe('where the cursor and the choices go', () => {
  const same = (body: string, start: number, end: number) => ({ code: body, start, end });

  test('a new background leaves the cursor on the text, not past the tail', () => {
    const next = setBackground('hi', 2, 2, OCEAN);
    expect(next.code.slice(0, next.start).endsWith('hi')).toBe(true);
    const typed = `${next.code.slice(0, next.start)}!${next.code.slice(next.start)}`;
    expect(splitBackground(typed).body).toBe('hi!');
  });

  test('restyling everything does too', () => {
    const next = restyle(addBackground('hi', OCEAN), 0, 0, (text) => text.toUpperCase());
    expect(next.code.slice(0, next.start).endsWith('HI')).toBe(true);
  });

  test('text typed after the tail joins the last line, and tidying boxes it in', () => {
    const typed = `${addBackground('hi', OCEAN)} all`;
    expect(onBody(typed, 0, 0, same).code).toBe(addBackground('hi all', OCEAN));
  });

  test('a line typed inside gets its ornaments when tidied', () => {
    const typed = addBackground('One', OCEAN).replace('One', 'One\nTwo');
    expect(onBody(typed, 0, 0, same).code).toBe(addBackground('One\nTwo', OCEAN));
  });

  test('ornaments picked before there is a word are there when it comes', () => {
    const typed = addBackground('', OCEAN).replace('<#ffffff>', '<#ffffff>hi');
    // The code alone says "none"; what was picked is asked only while empty.
    expect(splitBackground(addBackground('', OCEAN), OCEAN).background).toEqual(OCEAN);
    expect(splitBackground(addBackground('hi', PLAIN), OCEAN).background?.ornament).toBeNull();
    expect(splitBackground(typed, OCEAN).body).toBe('hi');
  });

  test('the colour of an ornament that is off is remembered', () => {
    const red = { ...PLAIN, ornamentColour: '#ff0000' };
    expect(splitBackground(addBackground('hi', red), red).background).toEqual(red);
  });

  test('the writer’s own open tag is still reported, the background’s are not', () => {
    const code = addBackground('<color=red>x', OCEAN);
    expect(parseRich(code).problems.map((problem) => problem.tag)).toEqual(['<color=red>']);
  });
});

describe('restyling a selection', () => {
  test('nothing selected is all of it', () => {
    expect(restyle('ab', 1, 1, (text) => text.toUpperCase()).code).toBe('AB');
  });

  test('a selection that cuts a code in half takes the whole code', () => {
    const code = '<b>Hi</b> you';
    const next = restyle(code, 1, 5, (text) => `[${text}]`);
    expect(next.code).toBe('[<b>Hi]</b> you');
    expect(next.code.slice(next.start, next.end)).toBe('[<b>Hi]');
  });
});

describe('undo', () => {
  const start = { past: [], now: { text: '', loose: false }, future: [], run: null };
  const type = (text: string, at: number, source: 'keys' | 'picker' = 'keys', loose = false) =>
    ({ kind: 'set', text, loose, run: { source, at } }) as const;
  const texts = (entries: readonly { text: string }[]) => entries.map((entry) => entry.text);

  test('typing without a pause is one step; a pause or a button starts another', () => {
    let history = reduce(start, type('a', 1000));
    history = reduce(history, type('ab', 1200));
    expect(texts(history.past)).toEqual(['']);
    history = reduce(history, type('abc', 5000));
    history = reduce(history, { kind: 'set', text: '<b>abc</b>', loose: false, run: null });
    expect(texts(history.past)).toEqual(['', 'ab', 'abc']);
    history = reduce(history, { kind: 'undo' });
    expect(history.now.text).toBe('abc');
    expect(reduce(history, { kind: 'redo' }).now.text).toBe('<b>abc</b>');
    // A new change forgets what was undone.
    expect(reduce(history, type('abcd', 9000)).future).toEqual([]);
  });

  test('a picker dragged right after typing is a step of its own', () => {
    const typed = reduce(start, type('a', 1000));
    expect(texts(reduce(typed, type('b', 1100, 'picker')).past)).toEqual(['', 'a']);
  });

  test('tidying adds no step, and keeps what can be redone', () => {
    const undone = reduce(reduce(start, type('a', 1000)), { kind: 'undo' });
    const tidied = reduce(undone, { kind: 'amend', text: ' ' });
    expect(tidied).toEqual({ ...undone, now: { text: ' ', loose: false } });
  });

  test('a text still waiting for its ornaments is known as such however far back', () => {
    let history = reduce(start, type('a', 1000, 'keys', true));
    for (let n = 1; n <= 300; n++) {
      history = reduce(history, type('a'.repeat(n + 1), 5000 + n, 'keys', true));
    }
    history = reduce(history, { kind: 'undo' });
    expect(history.now).toEqual({ text: 'a', loose: true });
  });

  test('nothing to undo or redo changes nothing', () => {
    expect(reduce(start, { kind: 'undo' })).toBe(start);
    expect(reduce(start, { kind: 'redo' })).toBe(start);
    expect(reduce(start, type('', 1))).toBe(start);
  });
});
