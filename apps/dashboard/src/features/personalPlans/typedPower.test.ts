import { describe, expect, it } from 'vitest';
import { readPower, writePower } from './typedPower';

describe('a typed power', () => {
  it.each([
    ['2.83G', 2_830_000_000],
    ['2,83 g', 2_830_000_000],
    ['2,830G', 2_830_000_000],
    ['1,200M', 1_200_000_000],
    ['788M', 788_000_000],
    ['1.5b', 1_500_000_000],
    ['1,446,700,000', 1_446_700_000],
    ['1.446.700.000', 1_446_700_000],
    ['1700', 1700],
    ['0', 0],
  ])('reads %s', (text, value) => expect(readPower(text)).toBe(value));

  it.each(['', '  ', 'abc', '-5M', '1.2.3M', '1e9', 'G', '.', '99999T', '1,2,3'])(
    'does not read %j as a number',
    (text) => expect(readPower(text)).toBeNull(),
  );

  it.each([2_830_000_000, 788_000_000, 1700, 0, 1_446_712_345, 999])(
    'writes %d so that it reads back the same',
    (value) => expect(readPower(writePower(value))).toBe(value),
  );

  it('writes it short when it can', () => {
    expect(writePower(2_830_000_000)).toBe('2.83G');
    expect(writePower(null)).toBe('');
  });
});
