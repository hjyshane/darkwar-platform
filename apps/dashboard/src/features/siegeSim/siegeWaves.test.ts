import { describe, expect, it } from 'vitest';
import { DEFAULT_WAVES } from './model';
import { ROUNDS, SIEGE_DIFFICULTIES, siegeDifficulty } from './siegeWaves';

describe('the siege rounds by difficulty', () => {
  it('has 25 rising rounds for each of the eight difficulties', () => {
    expect(SIEGE_DIFFICULTIES.map((d) => d.difficulty)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    for (const d of SIEGE_DIFFICULTIES) {
      expect(d.power).toHaveLength(ROUNDS);
      expect(d.zombies).toHaveLength(ROUNDS);
      for (let i = 1; i < ROUNDS; i++) {
        expect(d.power[i]).toBeGreaterThan(d.power[i - 1] as number);
      }
    }
  });

  // The game prints three digits at most ("1.8M", "1.06G"), cut or rounded.
  it('agrees with the difficulty 5 siege read off the screen', () => {
    const five = siegeDifficulty(5);
    for (const [i, wave] of DEFAULT_WAVES.entries()) {
      const ratio = (five?.power[i] ?? 0) / wave.zombieCp;
      expect(ratio).toBeGreaterThan(0.99);
      expect(ratio).toBeLessThan(1.035);
      // Round 1 was never read: its count in DEFAULT_WAVES is an assumption.
      if (i > 0) expect(Math.abs((five?.zombies[i] ?? 0) - wave.zombies)).toBe(0);
    }
  });

  it('does not invent a difficulty it has no numbers for', () => {
    expect(siegeDifficulty(9)).toBeNull();
    expect(siegeDifficulty(null)).toBeNull();
  });
});
