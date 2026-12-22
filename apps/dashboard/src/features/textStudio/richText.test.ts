import { describe, expect, test } from 'vitest';
import { colourOf, parseRich, repair, sizeOf, stripTags, wrap } from './richText';

const texts = (code: string) =>
  parseRich(code).lines.map((line) => line.runs.map((run) => run.text).join(''));

describe('reading the codes', () => {
  test('plain text is one line, one run, nothing wrong', () => {
    const parsed = parseRich('Welcome to CBFW');
    expect(texts('Welcome to CBFW')).toEqual(['Welcome to CBFW']);
    expect(parsed.problems).toEqual([]);
    expect(parsed.visible).toBe(15);
  });

  test('colour, size and weight apply to what they wrap and stop at the close', () => {
    const { lines } = parseRich('a<color=#ff7e30><size=30><b>b</b></size></color>c');
    const runs = lines[0]?.runs ?? [];
    expect(runs.map((run) => run.text)).toEqual(['a', 'b', 'c']);
    expect(runs[1]?.style).toMatchObject({ color: '#ff7e30', size: 30, bold: true });
    expect(runs[2]?.style).toMatchObject({ color: null, size: null, bold: false });
  });

  test('named colours, the #RGB/#RRGGBBAA forms and the <#hex> shorthand', () => {
    expect(colourOf('Red')).toBe('#ff0000');
    expect(colourOf('#fA0')).toBe('#fa0');
    expect(colourOf('#ff7e30cc')).toBe('#ff7e30cc');
    expect(colourOf('#390i')).toBeNull();
    const runs = parseRich('<#00ff00>go</color>').lines[0]?.runs ?? [];
    expect(runs[0]?.style.color).toBe('#00ff00');
  });

  test('sizes in game units and as a percentage of the base', () => {
    expect(sizeOf('30')).toBe(30);
    expect(sizeOf('150%')).toBe(36);
    expect(sizeOf('big')).toBeNull();
  });

  test('a typed newline and a written \\n both break the line, and count once', () => {
    expect(texts('one\ntwo\\nthree')).toEqual(['one', 'two', 'three']);
    expect(parseRich('a\\nb').visible).toBe(3);
  });

  test('tags are not counted as visible; unknown tags are text and are', () => {
    expect(parseRich('<b>hi</b>').visible).toBe(2);
    expect(texts('<rainbow>hi')).toEqual(['<rainbow>hi']);
    expect(parseRich('<rainbow>hi').problems).toEqual([]);
  });

  test('alignment holds from the line it is set on until it is closed', () => {
    const { lines } = parseRich('<align=center>Title\nsub</align>\nbody');
    expect(lines.map((line) => line.align)).toEqual(['center', 'center', 'left']);
  });

  test('tags are read the way players write them: in any case', () => {
    const runs = parseRich('<B>x</B>').lines[0]?.runs ?? [];
    expect(runs[0]?.style.bold).toBe(true);
    expect(parseRich('<B>x</B>').problems).toEqual([]);
  });
});

describe('what is off', () => {
  test('a tag never closed runs to the end and is reported', () => {
    const parsed = parseRich('<b>bold to the end');
    expect(parsed.lines[0]?.runs[0]?.style.bold).toBe(true);
    expect(parsed.problems).toEqual([{ kind: 'unclosed', tag: '<b>', at: 0 }]);
  });

  test('a close with nothing open is hidden, as the game does, and reported', () => {
    const parsed = parseRich('text</b>more');
    expect(texts('text</b>more')).toEqual(['textmore']);
    expect(parsed.problems).toEqual([{ kind: 'stray-close', tag: '</b>', at: 4 }]);
  });

  test('a colour, size or alignment the game cannot read is shown as typed', () => {
    const parsed = parseRich('<color=#390i>x</color><size=big>y<align=middle>z');
    expect(parsed.problems.map((problem) => problem.kind)).toEqual([
      'bad-colour',
      'stray-close',
      'bad-size',
      'bad-align',
    ]);
    expect(texts('<color=#390i>x')).toEqual(['<color=#390i>x']);
  });
});

describe('putting it right', () => {
  test('repair drops stray closes and closes what is open, innermost first', () => {
    expect(repair('</b><color=red><b>x')).toBe('<color=red><b>x</b></color>');
    expect(parseRich(repair('a</i><size=30><u>b</u>c')).problems).toEqual([]);
  });

  test('repair leaves a clean text alone', () => {
    const clean = '<align=center><b>CBFW</b></align>';
    expect(repair(clean)).toBe(clean);
  });
});

describe('editing', () => {
  test('wrap puts the pair around the selection and keeps it selected', () => {
    expect(wrap('hello world', 6, 11, '<b>', '</b>')).toEqual({
      code: 'hello <b>world</b>',
      start: 9,
      end: 14,
    });
  });

  test('wrap with nothing selected leaves the cursor between the pair', () => {
    expect(wrap('ab', 1, 1, '<i>', '</i>')).toEqual({ code: 'a<i></i>b', start: 4, end: 4 });
  });

  test('stripTags clears the codes inside the selection only', () => {
    const code = '<b>x</b> <color=red>y</color>';
    expect(stripTags(code, 9, code.length).code).toBe('<b>x</b> y');
  });
});
