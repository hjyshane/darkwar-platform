import { describe, expect, it } from 'vitest';
import {
  type BuildingCostInput,
  type BuildingProgress,
  type BuildingScope,
  type BuildingTarget,
  type RepairProgress,
  calculateBuildingCosts,
  calculateRepairCosts,
  createBuildingProgress,
  createRepairProgress,
} from './costs';
import { BUILDING_IDS, type MainTroop } from './data';

describe('T11 basic repair costs', () => {
  it('matches the full six-piece repair chart before the tutorial', () => {
    const result = calculateRepairCosts(createRepairProgress());
    expect(result.totals).toEqual({ hammers: 766, medals: 35_000, coins: 700_000_000 });
    expect(result.rows.map(({ id, hammers }) => [id, hammers])).toEqual([
      ['helmet', 91],
      ['chest', 95],
      ['gloves', 95],
      ['legs', 95],
      ['boots', 95],
      ['core', 295],
    ]);
  });

  it('subtracts only one hammer after the tutorial, not any medals or coins', () => {
    const current = createRepairProgress();
    current.helmet = 1;
    expect(calculateRepairCosts(current).totals).toEqual({
      hammers: 765,
      medals: 35_000,
      coins: 700_000_000,
    });
  });

  it('charges nothing after every piece is repaired', () => {
    const result = calculateRepairCosts(createRepairProgress(5));
    expect(result.totals).toEqual({ hammers: 0, medals: 0, coins: 0 });
    expect(result.rows.every((row) => row.remainingStages === 0)).toBe(true);
  });

  it('does not equate the last repair step with one thirtieth of the total', () => {
    const current = createRepairProgress(5);
    current.core = 4;
    const result = calculateRepairCosts(current);
    expect(result.totals).toEqual({ hammers: 100, medals: 5_000, coins: 100_000_000 });
    expect(result.rows.find((row) => row.id === 'core')).toMatchObject({
      currentStage: 4,
      remainingStages: 1,
      hammers: 100,
    });
  });

  it('keeps independent progress for the four pieces with identical prices', () => {
    const current = createRepairProgress(5);
    current.chest = 3;
    current.gloves = 4;
    expect(calculateRepairCosts(current).totals).toEqual({
      hammers: 105,
      medals: 3_800,
      coins: 76_000_000,
    });
  });

  it.each([-1, 6, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects repair stage %s instead of rounding or clamping',
    (stage) => {
      expect(() => calculateRepairCosts({ ...createRepairProgress(), helmet: stage })).toThrow(
        RangeError,
      );
    },
  );

  it('requires all six pieces, including saved data with a missing or invalid field', () => {
    expect(() => calculateRepairCosts({ helmet: 0 } as RepairProgress)).toThrow(RangeError);
    expect(() => calculateRepairCosts(null as unknown as RepairProgress)).toThrow(RangeError);
    expect(() =>
      calculateRepairCosts({ ...createRepairProgress(), helmet: '1' } as unknown as RepairProgress),
    ).toThrow(RangeError);
  });
});

// Golden totals transcribed from industry_budgets.json (2026-12-31), not
// generated from the implementation: start, target, main, core, withMC,
// all3withMC, minimalWT. These cover all 27 published comparison rows.
const BASELINE_CASES: readonly (readonly [
  number,
  BuildingTarget,
  MainTroop,
  number,
  number,
  number,
  number,
])[] = [
  [3, 5, 'fighter', 5_850, 10_650, 12_900, 4_400],
  [3, 5, 'shooter', 5_200, 10_000, 12_900, 4_400],
  [3, 5, 'rider', 5_850, 10_650, 12_900, 4_400],
  [3, 8, 'fighter', 17_550, 28_950, 31_850, 16_050],
  [3, 8, 'shooter', 16_850, 28_250, 31_850, 16_050],
  [3, 8, 'rider', 18_150, 29_550, 31_850, 16_050],
  [3, 10, 'fighter', 27_600, 45_400, 51_400, 26_100],
  [3, 10, 'shooter', 29_500, 47_300, 51_400, 26_100],
  [3, 10, 'rider', 28_700, 46_500, 51_400, 26_100],
  [4, 5, 'fighter', 2_650, 5_250, 6_850, 1_850],
  [4, 5, 'shooter', 2_650, 5_250, 6_850, 1_850],
  [4, 5, 'rider', 2_650, 5_250, 6_850, 1_850],
  [4, 8, 'fighter', 13_700, 22_900, 25_800, 12_200],
  [4, 8, 'shooter', 13_000, 22_200, 25_800, 12_200],
  [4, 8, 'rider', 14_300, 23_500, 25_800, 12_200],
  [4, 10, 'fighter', 23_750, 39_350, 45_350, 22_250],
  [4, 10, 'shooter', 25_650, 41_250, 45_350, 22_250],
  [4, 10, 'rider', 24_850, 40_450, 45_350, 22_250],
  [5, 5, 'fighter', 0, 0, 0, 0],
  [5, 5, 'shooter', 0, 0, 0, 0],
  [5, 5, 'rider', 0, 0, 0, 0],
  [5, 8, 'fighter', 9_000, 15_600, 18_500, 7_500],
  [5, 8, 'shooter', 8_300, 14_900, 18_500, 7_500],
  [5, 8, 'rider', 9_600, 16_200, 18_500, 7_500],
  [5, 10, 'fighter', 19_050, 32_050, 38_050, 17_550],
  [5, 10, 'shooter', 20_950, 33_950, 38_050, 17_550],
  [5, 10, 'rider', 20_150, 33_150, 38_050, 17_550],
];

function buildingInput(overrides: Partial<BuildingCostInput> = {}): BuildingCostInput {
  return {
    current: createBuildingProgress(),
    target: 8,
    main: 'fighter',
    scope: 'core',
    ...overrides,
  };
}

describe('industry construction reserve', () => {
  it.each(BASELINE_CASES)(
    'matches the published i%i → i%i, %s comparison',
    (start, target, main, core, withMC, all3withMC, minimalWT) => {
      const expected: Record<BuildingScope, number> = { minimalWT, core, withMC, all3withMC };
      for (const scope of Object.keys(expected) as BuildingScope[]) {
        const result = calculateBuildingCosts({
          current: createBuildingProgress(start),
          target,
          main,
          scope,
        });
        expect(result.totalParts, scope).toBe(expected[scope]);
      }
    },
  );

  it('carries the actual i5 endpoint forward, retaining the missing guild i4 → i5 cost', () => {
    const first = calculateBuildingCosts(
      buildingInput({ current: createBuildingProgress(3), target: 5, scope: 'all3withMC' }),
    );
    expect(first.targets.guild).toBe(4);
    const afterFirst = createBuildingProgress(5);
    for (const id of BUILDING_IDS) afterFirst[id] = { level: first.targets[id] };
    const second = calculateBuildingCosts(
      buildingInput({ current: afterFirst, scope: 'all3withMC' }),
    );
    const assumedAllI5 = calculateBuildingCosts(buildingInput({ scope: 'all3withMC' }));
    expect(second.totalParts - assumedAllI5.totalParts).toBe(450);
    expect(first.totalParts + second.totalParts).toBe(31_850);
  });

  it('uses every intervening watchtower gate once for a mixed current account', () => {
    const current: BuildingProgress = {
      watchtower: { level: 8 },
      guild: { level: 7 },
      fighter: { level: 6 },
      shooter: { level: 7 },
      rider: { level: 5 },
      military_center: { level: 5 },
    };
    const result = calculateBuildingCosts(
      buildingInput({ current, target: 10, main: 'shooter', scope: 'withMC' }),
    );
    expect(result.targets).toEqual({
      watchtower: 10,
      guild: 9,
      fighter: 9,
      shooter: 10,
      rider: 8,
      military_center: 10,
    });
    expect(result.totalParts).toBe(26_450);
    expect(result.rows.find((row) => row.id === 'guild')?.steps).toEqual([
      { targetLevel: 8, fullParts: 500, parts: 500, overrideApplied: false },
      { targetLevel: 9, fullParts: 600, parts: 600, overrideApplied: false },
    ]);
  });

  it('uses a measured remaining amount for only the next whole industry step', () => {
    const current = createBuildingProgress();
    current.watchtower.nextStepRemaining = 250;
    current.guild.nextStepRemaining = 100;
    const result = calculateBuildingCosts(buildingInput({ current }));
    expect(result.totalParts).toBe(7_500);
    expect(result.rows.find((row) => row.id === 'watchtower')?.steps).toEqual([
      { targetLevel: 6, fullParts: 1_500, parts: 250, overrideApplied: true },
      { targetLevel: 7, fullParts: 1_600, parts: 1_600, overrideApplied: false },
      { targetLevel: 8, fullParts: 1_750, parts: 1_750, overrideApplied: false },
    ]);
  });

  it('accepts zero remaining parts without replacing it with the full cost', () => {
    const current = createBuildingProgress();
    current.watchtower.nextStepRemaining = 0;
    expect(calculateBuildingCosts(buildingInput({ current })).totalParts).toBe(7_500);
  });

  it('uses full costs for null and ignores a valid override on an unplanned building', () => {
    const current = createBuildingProgress();
    current.watchtower.nextStepRemaining = null;
    current.military_center.nextStepRemaining = 17;
    expect(calculateBuildingCosts(buildingInput({ current })).totalParts).toBe(9_000);
  });

  it('does not downgrade or charge completed levels above the chosen target', () => {
    const result = calculateBuildingCosts(
      buildingInput({ current: createBuildingProgress(10), target: 5, scope: 'all3withMC' }),
    );
    expect(result.totalParts).toBe(0);
    expect(Object.values(result.targets)).toEqual([10, 10, 10, 10, 10, 10]);
    expect(result.rows.every((row) => row.steps.length === 0)).toBe(true);
  });

  it('does not mutate the input or share state between buildings', () => {
    const current = createBuildingProgress();
    current.fighter.level = 6;
    expect(current.shooter.level).toBe(5);
    const before = structuredClone(current);
    calculateBuildingCosts(buildingInput({ current }));
    expect(current).toEqual(before);
  });

  it.each([-1, 2, 11, 5.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects industry level %s',
    (level) => {
      const current = createBuildingProgress();
      current.watchtower.level = level;
      expect(() => calculateBuildingCosts(buildingInput({ current }))).toThrow(RangeError);
    },
  );

  it.each([-1, 1_501, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects an invalid next-step remaining cost %s',
    (remaining) => {
      const current = createBuildingProgress();
      current.watchtower.nextStepRemaining = remaining;
      expect(() => calculateBuildingCosts(buildingInput({ current }))).toThrow(RangeError);
    },
  );

  it('rejects a next-step override after i10 even when it is zero', () => {
    const current = createBuildingProgress(10);
    current.watchtower.nextStepRemaining = 0;
    expect(() => calculateBuildingCosts(buildingInput({ current }))).toThrow(RangeError);
  });

  it('rejects incomplete saved state and unknown target, troop or scope', () => {
    const malformed: unknown[] = [
      null,
      { ...buildingInput(), current: {} },
      { ...buildingInput(), current: { ...createBuildingProgress(), guild: null } },
      { ...buildingInput(), target: 7 },
      { ...buildingInput(), main: 'unknown' },
      { ...buildingInput(), scope: 'unknown' },
    ];
    for (const input of malformed) {
      expect(() => calculateBuildingCosts(input as BuildingCostInput)).toThrow(RangeError);
    }
  });
});
