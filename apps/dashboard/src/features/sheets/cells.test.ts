import { describe, expect, it } from 'vitest';
import {
  cellText,
  copyText,
  offList,
  parseCell,
  parseDate,
  parseNumber,
  parseOptions,
  parseTsv,
  sortValue,
  toTsv,
} from './cells';

describe('parseNumber', () => {
  it('reads separators and the game shorthand', () => {
    expect(parseNumber('1,234,567')).toBe(1234567);
    expect(parseNumber(' 1 500 ')).toBe(1500);
    expect(parseNumber('1.5M')).toBe(1_500_000);
    expect(parseNumber('320k')).toBe(320_000);
    expect(parseNumber('2B')).toBe(2_000_000_000);
    expect(parseNumber('-0.25')).toBe(-0.25);
    expect(parseNumber('.5')).toBe(0.5);
  });

  it('refuses what is not a number, or too large to keep exactly', () => {
    expect(parseNumber('lots')).toBeNull();
    expect(parseNumber('1.2.3')).toBeNull();
    expect(parseNumber('1e5')).toBeNull();
    expect(parseNumber('2000T')).toBeNull();
  });
});

describe('parseDate', () => {
  it('reads year-first dates with any of the usual separators', () => {
    expect(parseDate('2026-12-14')).toBe('2026-12-14');
    expect(parseDate('2026/1/5')).toBe('2026-01-05');
    expect(parseDate('2026. 12. 14.')).toBe('2026-12-14');
  });

  it('refuses a day that does not exist, and does not guess day or month first', () => {
    expect(parseDate('2026-02-30')).toBeNull();
    expect(parseDate('12/11/2026')).toBeNull();
    expect(parseDate('next week')).toBeNull();
  });
});

describe('parseCell', () => {
  it('stores numbers bare, as the database checks them', () => {
    expect(parseCell('number', '1,500,000')).toBe('1500000');
    expect(parseCell('number', '1.25M')).toBe('1250000');
    expect(parseCell('number', 'abc')).toBeNull();
  });

  it('reads the words a spreadsheet pastes into a checkbox, O and X the Korean way', () => {
    expect(parseCell('checkbox', 'TRUE')).toBe('1');
    expect(parseCell('checkbox', 'o')).toBe('1');
    expect(parseCell('checkbox', '✓')).toBe('1');
    expect(parseCell('checkbox', 'FALSE')).toBe('');
    expect(parseCell('checkbox', 'X')).toBe('');
    expect(parseCell('checkbox', 'maybe')).toBeNull();
  });

  it('matches a dropdown choice whatever its case, and keeps one that is not a choice', () => {
    const options = ['Asked', 'Yes', 'No'];
    expect(parseCell('dropdown', 'yes', options)).toBe('Yes');
    expect(parseCell('dropdown', 'Later', options)).toBe('Later');
  });

  it('keeps text to one line, and a note to its lines', () => {
    expect(parseCell('text', '  Two\r\n lines ')).toBe('Two lines');
    expect(parseCell('note', 'one\r\ntwo\n')).toBe('one\ntwo');
  });

  it('treats blank as empty for every kind', () => {
    for (const kind of ['text', 'number', 'checkbox', 'dropdown', 'date', 'note'] as const) {
      expect(parseCell(kind, '   ')).toBe('');
    }
  });

  it('refuses a cell longer than the database keeps', () => {
    expect(parseCell('note', 'x'.repeat(2001))).toBeNull();
  });
});

describe('drawing and sorting', () => {
  it('draws a number with separators and copies it bare', () => {
    expect(cellText('number', '1500000', 'en-US')).toBe('1,500,000');
    expect(copyText('number', '1500000')).toBe('1500000');
    expect(copyText('checkbox', '1')).toBe('TRUE');
    expect(copyText('checkbox', '')).toBe('');
  });

  it('sorts a number as one, and an empty cell as unknown', () => {
    expect(sortValue('number', '10')).toBe(10);
    expect(sortValue('number', '')).toBeNull();
    expect(sortValue('text', undefined)).toBeNull();
    expect(sortValue('checkbox', '1')).toBe(1);
    expect(sortValue('checkbox', '')).toBe(0);
  });

  it('marks a dropdown value that is not a choice', () => {
    expect(offList('dropdown', 'Later', ['Yes'])).toBe(true);
    expect(offList('dropdown', 'Yes', ['Yes'])).toBe(false);
    expect(offList('dropdown', '', ['Yes'])).toBe(false);
    expect(offList('text', 'Later', [])).toBe(false);
  });

  it('reads one choice per line, dropping blanks and repeats', () => {
    expect(parseOptions('Asked\n\n yes \nYes\nNo')).toEqual(['Asked', 'yes', 'No']);
  });
});

describe('tab-separated text', () => {
  it('reads a block as a spreadsheet copies it, final line break and all', () => {
    expect(parseTsv('a\tb\r\nc\td\r\n')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
  });

  it('keeps empty cells in their place', () => {
    expect(parseTsv('a\t\tc\n\tb\t')).toEqual([
      ['a', '', 'c'],
      ['', 'b', ''],
    ]);
  });

  it('reads a quoted cell with a line break, a tab and a quote in it', () => {
    expect(parseTsv('"one\ntwo"\t"say ""hi"""\tplain\nx\t"a\tb"\ty')).toEqual([
      ['one\ntwo', 'say "hi"', 'plain'],
      ['x', 'a\tb', 'y'],
    ]);
  });

  it('leaves a quote that opens ordinary text alone', () => {
    expect(parseTsv('"Big" Ben\tx')).toEqual([['"Big" Ben', 'x']]);
  });

  it('writes what it reads back', () => {
    const rows = [
      ['one\ntwo', 'say "hi"', ''],
      ['plain', 'a\tb', 'c'],
    ];
    expect(parseTsv(toTsv(rows))).toEqual(rows);
  });
});
