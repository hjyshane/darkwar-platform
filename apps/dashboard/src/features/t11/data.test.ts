import { describe, expect, it } from 'vitest';
import { FORGE_HEATS, T11_DATA_METADATA } from './data';

describe('forge probability inputs', () => {
  it('provides every outcome in each heat with fractional probabilities summing to one', () => {
    expect(FORGE_HEATS.map((heat) => heat.id)).toEqual([1, 2, 3, 4]);
    expect(FORGE_HEATS.map((heat) => heat.drops.map((drop) => drop.hammers))).toEqual([
      [1, 2, 3],
      [2, 3, 4],
      [3, 4, 5],
      [5, 6, 7, 8, 9, 10],
    ]);
    for (const heat of FORGE_HEATS) {
      expect(heat.drops.reduce((sum, drop) => sum + drop.probability, 0)).toBeCloseTo(1, 12);
      expect(heat.drops.every((drop) => drop.probability > 0 && drop.probability <= 1)).toBe(true);
    }
  });

  it('matches the source means without using them as stochastic completion times', () => {
    const means = FORGE_HEATS.map((heat) =>
      heat.drops.reduce((sum, drop) => sum + drop.hammers * drop.probability, 0),
    );
    for (const [index, mean] of [1.45, 2.175, 3.175, 5.865].entries()) {
      expect(means[index]).toBeCloseTo(mean, 12);
    }
    expect(FORGE_HEATS.map(({ parts, coils }) => ({ parts, coils }))).toEqual([
      { parts: 20, coils: 0 },
      { parts: 40, coils: 0 },
      { parts: 80, coils: 0 },
      { parts: 100, coils: 1 },
    ]);
  });

  it('retains the snapshot date and explicitly limited probability evidence', () => {
    expect(T11_DATA_METADATA.version).toBe('2026-12-31');
    expect(T11_DATA_METADATA.forgeEvidence).toContain('not independently verified official rates');
    expect(T11_DATA_METADATA.sources.some((source) => source.id === 'forge-probabilities')).toBe(
      true,
    );
  });
});
