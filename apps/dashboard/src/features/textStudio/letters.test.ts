import { describe, expect, test } from 'vitest';
import {
  EFFECTS,
  FADES,
  FONTS,
  SHORT_STEPS,
  capitalise,
  colourAt,
  dropPairs,
  effect,
  enclose,
  fade,
  font,
  straighten,
  upperCase,
} from './letters';
import { parseRich } from './richText';

const shown = (code: string) =>
  parseRich(code)
    .lines.map((line) => line.runs.map((run) => run.text).join(''))
    .join('\n');
const colours = (code: string) =>
  parseRich(code).lines.flatMap((line) =>
    line.runs.filter((run) => run.text.trim() !== '').map((run) => run.style.color),
  );

const TWO = ['#000000', '#ffffff'];

describe('fades', () => {
  test('run from the first colour to the last, and leave spaces uncoded', () => {
    expect(fade('ab c', TWO)).toBe(
      '<color=#000000>a</color><color=#808080>b</color> <color=#ffffff>c</color>',
    );
  });

  test('one letter, and no letters at all', () => {
    expect(fade('a', TWO)).toBe('<color=#000000>a</color>');
    expect(fade('', TWO)).toBe('');
    expect(fade('  ', TWO)).toBe('  ');
  });

  test('mix between more than two colours', () => {
    expect(colourAt(['#ff0000', '#00ff00', '#0000ff'], 0.5)).toBe('#00ff00');
    expect(colourAt(['#ff0000', '#00ff00', '#0000ff'], 0.25)).toBe('#808000');
    expect(colourAt(['#123456'], 0.7)).toBe('#123456');
  });

  test('a second fade replaces the first', () => {
    const fire = FADES[0]?.colours ?? [];
    expect(fade(fade('Hello there', fire), TWO)).toBe(fade('Hello there', TWO));
  });

  test('keep the other codes in the text, and the lines', () => {
    const code = fade('<b>ab</b>\n<size=40>c</size>\\nd', TWO);
    expect(shown(code)).toBe('ab\nc\nd');
    const { lines, problems } = parseRich(code);
    expect(problems).toEqual([]);
    expect(lines[0]?.runs.every((run) => run.style.bold)).toBe(true);
    expect(lines[1]?.runs[0]?.style.size).toBe(40);
    expect(colours(code)).toEqual(['#000000', '#555555', '#aaaaaa', '#ffffff']);
  });

  test('short: a few colours however long the text, and both ends kept', () => {
    const text = 'Recruiting active players for Black Gold';
    const code = fade(text, TWO, true);
    const used = colours(code);
    expect(new Set(used).size).toBeLessThanOrEqual(SHORT_STEPS);
    expect(used[0]).toBe('#000000');
    expect(used[used.length - 1]).toBe('#ffffff');
    expect(shown(code)).toBe(text);
    expect(code.length).toBeLessThan(fade(text, TWO).length / 3);
  });

  test('a game tag the studio does not draw is left whole; a name in brackets is text', () => {
    expect(fade('<sup>2</sup>', TWO)).toBe('<sup><color=#000000>2</color></sup>');
    expect(font('<sup>2</sup>', 'wide')).toBe('<sup>２</sup>');
    expect(font('<CBFW>', 'wide')).toBe('<ＣＢＦＷ>');
  });

  test('an emoji made of several characters stays whole', () => {
    expect(fade('👨‍👩‍👧é', TWO)).toBe('<color=#000000>👨‍👩‍👧</color><color=#ffffff>é</color>');
  });
});

describe('effects', () => {
  test.each(EFFECTS.map((one) => one.id))(
    '%s: same words, nothing off, and pressing it twice changes nothing',
    (id) => {
      const once = effect('CBFW <b>recruits</b>\nnow', id);
      expect(shown(once)).toBe('CBFW recruits\nnow');
      expect(parseRich(once).problems).toEqual([]);
      expect(once).not.toBe('CBFW <b>recruits</b>\nnow');
      expect(effect(once, id)).toBe(once);
    },
  );

  test('tilt turns a word at a time, in one code', () => {
    expect(effect('Hello World', 'tilt')).toBe(
      '<rotate=-3>Hello</rotate> <rotate=4>World</rotate>',
    );
  });

  test('a wave keeps the fade under it, and straighten leaves the fade', () => {
    const faded = fade('Hello', TWO);
    const waved = effect(faded, 'wave');
    expect(colours(waved)).toEqual(colours(faded));
    expect(straighten(waved)).toBe(faded);
  });
});

describe('one pair around it all', () => {
  test('is put on, swapped and taken off', () => {
    const wide = enclose('CBFW', 'cspace', '6');
    expect(wide).toBe('<cspace=6>CBFW</cspace>');
    expect(enclose(wide, 'cspace', '12')).toBe('<cspace=12>CBFW</cspace>');
    expect(enclose(wide, 'cspace', null)).toBe('CBFW');
    expect(enclose('', 'mark', '#ffc93366')).toBe('');
  });
});

describe('dropPairs', () => {
  test('leaves a tag whose other half is outside', () => {
    expect(dropPairs('a</color>b<color=red>c</color>', ['color'])).toBe('a</color>bc');
    expect(dropPairs('<color=red>a', ['color'])).toBe('<color=red>a');
  });
});

describe('letters', () => {
  test('are swapped, one style for another, and back', () => {
    expect(font('Abc 1', 'circled')).toBe('Ⓐⓑⓒ ①');
    expect(font('CHx', 'outline')).toBe('ℂℍ𝕩');
    for (const { id } of FONTS) {
      expect(font(font('The Quick Fox 580', id), 'normal')).toBe('The Quick Fox 580');
    }
    expect(font(font('Abc', 'gothic'), 'wide')).toBe(font('Abc', 'wide'));
  });

  test('have a real character for every letter', () => {
    for (const { id } of FONTS) {
      expect(font('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz', id)).not.toMatch(
        /\p{Cn}/u,
      );
    }
  });

  test('leave the codes and other scripts alone', () => {
    expect(font('<b>환영 CBFW</b>', 'wide')).toBe('<b>환영 ＣＢＦＷ</b>');
    expect(upperCase('<color=red>hi</color>')).toBe('<color=red>HI</color>');
  });

  test('capitals start each word, through codes and apostrophes', () => {
    expect(capitalise('<b>w</b>ELCOME to\ncbfw')).toBe('<b>W</b>elcome To\nCbfw');
    expect(capitalise("don't stop")).toBe("Don't Stop");
  });

  test('case works on styled letters, in their own set', () => {
    for (const id of ['gothic', 'script', 'outline', 'circled', 'wide'] as const) {
      expect(upperCase(font('hello', id))).toBe(font('HELLO', id));
      expect(capitalise(font('hello WORLD', id))).toBe(font('Hello World', id));
    }
    expect(upperCase(font('hello', 'smallcaps'))).toBe('HELLO');
    expect(capitalise(font('hello', 'squared'))).toBe('hello'.replace('h', 'H'));
  });
});
