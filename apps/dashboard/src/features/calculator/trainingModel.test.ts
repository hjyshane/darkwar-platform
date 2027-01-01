import { describe, expect, it } from 'vitest';
import { goalsFor } from './model';
import { PETS, PET_CAP, percentText, skillRows } from './trainingModel';
import { calculatorHash, parseCalculatorHash } from './url';

describe('pet skill values', () => {
  it('highlights the last available stage at each level gate', () => {
    const tops = [19, 20, 39, 40, 59, 60, 99, 100].map(
      (level) =>
        skillRows('S', level)
          .filter((row) => row.unlocked)
          .at(-1)?.stage,
    );
    expect(tops).toEqual([undefined, 3, 3, 4, 4, 5, 5, 10]);
    expect(skillRows('S', 50)[3]?.limits.map(percentText)).toEqual(['22.50%', '7.50%', '45.00%']);
    expect(skillRows('B', 70)[4]?.limits.map(percentText)).toEqual(['12.60%', '4.20%', '20.16%']);
  });
  it('lists three pairs for every pet and every stage', () => {
    for (const pet of PETS) {
      const rows = skillRows(pet.grade, PET_CAP[pet.grade]);
      expect(rows).toHaveLength(pet.grade === 'S' ? 10 : 5);
      for (const [i, row] of rows.entries()) {
        expect(row.unlocked).toBe(true);
        expect(row.limits).toHaveLength(3);
        row.limits.forEach((value, j) =>
          expect(value).toBeGreaterThan(rows[i - 1]?.limits[j] ?? 0),
        );
      }
    }
  });
  it('keeps skill lookup separate from level and breakthrough costs', () => {
    const route = '#/calculator?kind=pet&subject=4&from=50&to=51&training=1';
    const state = parseCalculatorHash(route);
    expect(calculatorHash(state)).toBe(route);
    expect(goalsFor(state)).toEqual([]);
    expect(parseCalculatorHash('#/calculator?kind=vehicle&training=1').training).toBeUndefined();
  });
});
