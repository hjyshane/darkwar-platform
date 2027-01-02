import { describe, expect, it } from 'vitest';
import { exampleForm, parseForm } from './form';
import {
  STRATEGIES,
  type SimulationInput,
  simulateStrategiesAsync,
  simulateStrategy,
  simulateTrial,
  validateSimulationInput,
} from './simulation';

const BASE: SimulationInput = {
  remainingHammers: 766,
  initialParts: 10_000,
  weeklyParts: 400,
  reserveParts: 0,
  weeklyForgePartsCap: 2_800,
  initialCoils: 0,
  weeklyCoils: 0,
  heatCaps: [20, 20, 20],
  redCap: 30,
  usedThisWeek: [0, 0, 0, 0],
  buildingGoalParts: 8_300,
  deadlineResets: 10,
  workshopAvailable: true,
};

function input(overrides: Partial<SimulationInput> = {}): SimulationInput {
  return { ...BASE, ...overrides };
}

describe('forging input validation', () => {
  it('rejects malformed stock, counters, ordering and reset horizons', () => {
    expect(validateSimulationInput(BASE)).toEqual([]);
    expect(validateSimulationInput(input({ initialParts: -1 }))).not.toEqual([]);
    expect(validateSimulationInput(input({ weeklyParts: Number.NaN }))).not.toEqual([]);
    expect(validateSimulationInput(input({ remainingHammers: 1.5 }))).not.toEqual([]);
    expect(validateSimulationInput(input({ usedThisWeek: [21, 0, 0, 0] }))).not.toEqual([]);
    expect(validateSimulationInput(input({ usedThisWeek: [19, 1, 0, 0] }))).not.toEqual([]);
    expect(validateSimulationInput(input({ usedThisWeek: [20, 20, 19, 1] }))).not.toEqual([]);
    expect(validateSimulationInput(input({ deadlineResets: 53 }))).not.toEqual([]);
    expect(validateSimulationInput(input({ deadlineResets: 2, horizonResets: 1 }))).not.toEqual([]);
    expect(validateSimulationInput(input({ horizonResets: 105 }))).not.toEqual([]);
    expect(validateSimulationInput(input({ heatCaps: [0, 20, 20] }))).not.toEqual([]);
    expect(
      validateSimulationInput(input({ initialParts: Number.MAX_SAFE_INTEGER, weeklyParts: 1 })),
    ).not.toEqual([]);
  });

  it('allows a newly reduced spending/red policy below already paid amounts', () => {
    expect(
      validateSimulationInput(
        input({ usedThisWeek: [20, 20, 20, 5], redCap: 2, weeklyForgePartsCap: 100 }),
      ),
    ).toEqual([]);
  });

  it('rejects invalid inputs before calculating and validates simulation settings', () => {
    expect(() => simulateStrategy(input({ initialParts: -1 }), 'green')).toThrow(RangeError);
    expect(() => simulateStrategy(BASE, 'green', { trials: 0 })).toThrow(RangeError);
    expect(() => simulateStrategy(BASE, 'green', { seed: -1 })).toThrow(RangeError);
    expect(() => simulateStrategy(BASE, 'green', { seed: 2 ** 32 })).toThrow(RangeError);
  });
});

describe('current week, quotas and funding', () => {
  it('charges already-used attempts only against the shared weekly cap, not current stock', () => {
    const outcome = simulateTrial(
      input({
        remainingHammers: 1_000,
        initialParts: 1_000,
        weeklyParts: 0,
        weeklyForgePartsCap: 1_000,
        usedThisWeek: [20, 10, 0, 0],
        deadlineResets: 0,
        horizonResets: 0,
      }),
      'orange',
    );
    // Already paid: 400 + 400. Only five more yellow attempts fit the 1,000 cap.
    expect(outcome.partsSpentThroughHorizon).toBe(200);
    expect(outcome.finalParts).toBe(800);
    expect(outcome.hammersGainedThroughHorizon).toBeGreaterThanOrEqual(10);
    expect(outcome.hammersGainedThroughHorizon).toBeLessThanOrEqual(20);
  });

  it('uses only current stock at reset zero, then adds income and refreshes counters', () => {
    const current = input({
      remainingHammers: 1,
      initialParts: 0,
      weeklyParts: 20,
      weeklyForgePartsCap: 20,
      usedThisWeek: [20, 0, 0, 0],
      deadlineResets: 0,
      horizonResets: 0,
    });
    const now = simulateTrial(current, 'green');
    expect(now.hammerReadyReset).toBeNull();
    expect(now.partsSpentThroughHorizon).toBe(0);
    const next = simulateTrial({ ...current, deadlineResets: 1, horizonResets: 1 }, 'green');
    expect(next.hammerReadyReset).toBe(1);
    expect(next.partsSpentThroughHorizon).toBe(20);
    expect(next.finalParts).toBe(0);
  });

  it('never spends hard reserves and stops after the first sufficient hammer drop', () => {
    const protectedStock = input({
      remainingHammers: 1,
      initialParts: 120,
      weeklyParts: 0,
      reserveParts: 100,
      deadlineResets: 0,
      horizonResets: 0,
    });
    const result = simulateStrategy(protectedStock, 'red', { trials: 100, seed: 1 });
    expect(result.meanPartsSpentThroughHorizon).toBe(20);
    expect(result.hammerReadyByDeadline).toBe(1);
    expect(result.deadline.meanParts).toBe(100);
    const blocked = simulateTrial({ ...protectedStock, initialParts: 119 }, 'red');
    expect(blocked.partsSpentThroughHorizon).toBe(0);
    expect(blocked.hammerReadyReset).toBeNull();
  });

  it('cannot skip a lower heat or treat the shared parts cap as a per-heat allowance', () => {
    const scenario = input({
      remainingHammers: 10_000,
      initialParts: 10_000,
      weeklyParts: 0,
      initialCoils: 100,
      weeklyForgePartsCap: 450,
      deadlineResets: 0,
      horizonResets: 0,
    });
    const partial = simulateTrial(scenario, 'red');
    expect(partial.partsSpentThroughHorizon).toBe(440); // 20 green + 1 yellow.
    expect(partial.coilsSpentThroughHorizon).toBe(0);
    const orange = simulateTrial({ ...scenario, weeklyForgePartsCap: 2_800 }, 'red');
    expect(orange.partsSpentThroughHorizon).toBe(2_800);
    expect(orange.coilsSpentThroughHorizon).toBe(0);
  });

  it('treats increased heat capacity as more paid attempts before the next heat', () => {
    const result = simulateTrial(
      input({
        remainingHammers: 10_000,
        initialParts: 10_000,
        weeklyParts: 0,
        heatCaps: [25, 25, 25],
        weeklyForgePartsCap: 400,
        deadlineResets: 0,
        horizonResets: 0,
      }),
      'red',
    );
    expect(result.partsSpentThroughHorizon).toBe(400);
    expect(result.hammersGainedThroughHorizon).toBeGreaterThanOrEqual(20);
    expect(result.hammersGainedThroughHorizon).toBeLessThanOrEqual(60);
    expect(result.coilsSpentThroughHorizon).toBe(0);
  });

  it('limits red forging by both coils and the chosen red attempt policy', () => {
    const red = input({
      remainingHammers: 1_000,
      initialParts: 6_000,
      weeklyParts: 0,
      initialCoils: 2,
      weeklyForgePartsCap: 5_800,
      usedThisWeek: [20, 20, 20, 0],
      deadlineResets: 0,
      horizonResets: 0,
    });
    const coilLimited = simulateTrial(red, 'red');
    expect(coilLimited.partsSpentThroughHorizon).toBe(200);
    expect(coilLimited.coilsSpentThroughHorizon).toBe(2);
    const policyLimited = simulateTrial({ ...red, initialCoils: 100, redCap: 1 }, 'red');
    expect(policyLimited.partsSpentThroughHorizon).toBe(100);
    expect(policyLimited.coilsSpentThroughHorizon).toBe(1);
  });

  it('adds coils at the next reset, never anticipates them in the current week', () => {
    const current = input({
      remainingHammers: 1_000,
      initialParts: 10_000,
      weeklyParts: 0,
      initialCoils: 0,
      weeklyCoils: 2,
      weeklyForgePartsCap: 3_000,
      usedThisWeek: [20, 20, 20, 0],
      deadlineResets: 0,
      horizonResets: 0,
    });
    expect(simulateTrial(current, 'red').coilsSpentThroughHorizon).toBe(0);
    const next = simulateTrial({ ...current, horizonResets: 1 }, 'red');
    expect(next.coilsSpentThroughHorizon).toBe(2);
    expect(next.partsSpentThroughHorizon).toBe(3_000);
  });
});

describe('hammer readiness and sustained building funding', () => {
  it('keeps all strategies passive when the workshop is unavailable', () => {
    const closed = input({
      initialParts: 100,
      weeklyParts: 50,
      reserveParts: 100,
      buildingGoalParts: 100,
      workshopAvailable: false,
      deadlineResets: 1,
      horizonResets: 3,
    });
    for (const strategy of STRATEGIES) {
      const result = simulateStrategy(closed, strategy, { trials: 1 });
      expect(result.meanPartsSpentThroughHorizon).toBe(0);
      expect(result.hammerReadyByHorizon).toBe(0);
      expect(result.hammerReadyResets).toEqual({ p50: null, p90: null });
      expect(result.baselineBuildingReadyReset).toBe(2);
      expect(result.buildingReadyResets).toEqual({ p50: 2, p90: 2 });
      expect(result.buildingDelayResets).toEqual({ p50: 0, p90: 0 });
      expect(result.deadline.meanPartShortfall).toBe(50);
    }
  });

  it('does not forge when no additional hammers are needed', () => {
    const result = simulateStrategy(input({ remainingHammers: 0 }), 'red', { trials: 1 });
    expect(result.meanPartsSpentThroughHorizon).toBe(0);
    expect(result.meanCoilsSpentThroughHorizon).toBe(0);
    expect(result.hammerReadyResets).toEqual({ p50: 0, p90: 0 });
  });

  it('excludes temporary funding that later forging depletes, then measures recovery', () => {
    const scenario = input({
      remainingHammers: 4,
      initialParts: 120,
      weeklyParts: 20,
      weeklyForgePartsCap: 400,
      usedThisWeek: [19, 0, 0, 0],
      buildingGoalParts: 100,
      deadlineResets: 0,
      horizonResets: 3,
    });
    const result = simulateStrategy(scenario, 'green', { seed: 1, trials: 1 });
    expect(result.deadline.meanParts).toBe(100);
    expect(result.deadline.budgetMetProbability).toBe(1);
    expect(result.buildingReadyByDeadline).toBe(0);
    expect(result.hammerReadyResets).toEqual({ p50: 1, p90: 1 });
    expect(result.buildingReadyResets).toEqual({ p50: 3, p90: 3 });
    expect(result.baselineBuildingReadyReset).toBe(0);
    expect(result.buildingDelayResets).toEqual({ p50: 3, p90: 3 });
  });

  it('leaves funding unknown if unfinished forging can consume it beyond the horizon', () => {
    const result = simulateStrategy(
      input({
        remainingHammers: 1_000,
        initialParts: 1_000,
        weeklyParts: 0,
        weeklyForgePartsCap: 400,
        usedThisWeek: [20, 0, 0, 0],
        buildingGoalParts: 500,
        deadlineResets: 0,
        horizonResets: 0,
      }),
      'green',
      { trials: 1 },
    );
    expect(result.deadline.budgetMetProbability).toBe(1);
    expect(result.buildingReadyByHorizon).toBe(0);
    expect(result.buildingReadyResets).toEqual({ p50: null, p90: null });
  });

  it('can prove funding while forging continues when weekly income covers the maximum spend', () => {
    const result = simulateTrial(
      input({
        remainingHammers: 10_000,
        initialParts: 1_000,
        weeklyParts: 400,
        weeklyForgePartsCap: 400,
        buildingGoalParts: 600,
        deadlineResets: 0,
        horizonResets: 0,
      }),
      'green',
    );
    expect(result.hammerReadyReset).toBeNull();
    expect(result.buildingReadyReset).toBe(0);
  });

  it('reports a zero-income, unreachable building budget and hammer target as null', () => {
    const result = simulateStrategy(
      input({ initialParts: 0, weeklyParts: 0, buildingGoalParts: 1 }),
      'green',
      { trials: 1 },
    );
    expect(result.baselineBuildingReadyReset).toBeNull();
    expect(result.buildingReadyResets).toEqual({ p50: null, p90: null });
    expect(result.hammerReadyResets).toEqual({ p50: null, p90: null });
  });

  it('uses all trials as the percentile denominator and never substitutes the horizon for failure', () => {
    const result = simulateStrategy(
      input({
        remainingHammers: 3,
        initialParts: 40,
        weeklyParts: 0,
        weeklyForgePartsCap: 20,
        deadlineResets: 1,
        horizonResets: 1,
      }),
      'green',
      { trials: 1_000, seed: 42 },
    );
    expect(result.hammerReadyByHorizon).toBeGreaterThan(0.5);
    expect(result.hammerReadyByHorizon).toBeLessThan(0.9);
    expect(result.hammerReadyResets).toEqual({ p50: 1, p90: null });
    expect(result.meanPartsSpentThroughHorizon).toBeLessThan(40);
    expect(result.meanPartsSpentThroughHorizon).toBeGreaterThan(20);
  });
});

describe('joint readiness', () => {
  it('reproduces the example across the five strategies and counts complete trials at reset 18', () => {
    const parsed = parseForm(exampleForm());
    if (!parsed.ok) throw new Error('Invalid example');
    const settings = { seed: 20261231, trials: 1000 };
    const initial = STRATEGIES.map((strategy) =>
      simulateStrategy(parsed.simulation, strategy, settings),
    );
    expect(initial.map((row) => row.jointReadyByDeadline)).toEqual([0, 0, 0, 0, 0]);
    expect(initial.map((row) => row.jointReadyResets.p90)).toEqual([null, 27, 18, 21, 21]);
    const yellow = simulateStrategy(
      { ...parsed.simulation, deadlineResets: 18 },
      'yellow',
      settings,
    );
    expect(yellow.jointReadyByDeadline).toBe(987 / 1000);
  });

  it('only credits a run when both outcomes are observed, including reset zero', () => {
    const now = input({ remainingHammers: 0, deadlineResets: 0, horizonResets: 0 });
    expect(simulateTrial(now, 'reserve').jointReadyReset).toBe(0);
    expect(simulateStrategy(now, 'reserve', { trials: 1 })).toMatchObject({
      jointReadyByDeadline: 1,
      jointReadyByHorizon: 1,
      jointReadyResets: { p50: 0, p90: 0 },
    });
    for (const missing of [{ remainingHammers: 1 }, { initialParts: 0 }]) {
      const outcome = simulateStrategy({ ...now, ...missing }, 'reserve', { trials: 1 });
      expect(outcome).toMatchObject({
        jointReadyByDeadline: 0,
        jointReadyByHorizon: 0,
        jointReadyResets: { p50: null, p90: null },
      });
    }
  });

  it('uses paired trials, not the product of two probabilities', () => {
    // One green attempt spends the spare 20 parts. With a second attempt
    // the reserve is exhausted. Only a three-hammer first drop meets both.
    const result = simulateStrategy(
      input({
        initialParts: 40,
        remainingHammers: 3,
        buildingGoalParts: 20,
        weeklyParts: 0,
        deadlineResets: 0,
        horizonResets: 0,
      }),
      'green',
      { trials: 1000, seed: 42 },
    );
    expect(result.hammerReadyByDeadline).toBeGreaterThan(result.buildingReadyByDeadline);
    expect(result.hammerReadyByDeadline).toBeLessThan(1);
    expect(result.jointReadyByDeadline).toBeGreaterThan(0);
    expect(result.jointReadyByDeadline).toBe(result.buildingReadyByDeadline);
    expect(result.jointReadyByDeadline).not.toBe(
      result.buildingReadyByDeadline * result.hammerReadyByDeadline,
    );
  });
});

describe('repeatable, cancellable simulations', () => {
  it('replays a seed exactly and does not mutate the inputs', () => {
    const frozen = Object.freeze({
      ...BASE,
      heatCaps: Object.freeze([20, 20, 20] as const),
      usedThisWeek: Object.freeze([0, 0, 0, 0] as const),
    });
    const first = simulateStrategy(frozen, 'orange', { trials: 100, seed: 123 });
    expect(simulateStrategy(frozen, 'orange', { trials: 100, seed: 123 })).toEqual(first);
    expect(simulateStrategy(frozen, 'orange', { trials: 100, seed: 456 })).not.toEqual(first);
  });

  it('produces the same results with synchronous calls and different async batch sizes', async () => {
    const settings = { trials: 7, seed: 78 };
    const expected = STRATEGIES.map((strategy) => simulateStrategy(BASE, strategy, settings));
    const progress: number[] = [];
    const actual = await simulateStrategiesAsync(BASE, {
      ...settings,
      batchSize: 3,
      onProgress: (done) => progress.push(done),
    });
    expect(actual).toEqual(expected);
    expect(await simulateStrategiesAsync(BASE, { ...settings, batchSize: 11 })).toEqual(expected);
    expect(progress[0]).toBe(0);
    expect(progress.at(-1)).toBe(35);
  });

  it('cancels before starting and between calculation batches', async () => {
    const alreadyAborted = new AbortController();
    alreadyAborted.abort();
    await expect(
      simulateStrategiesAsync(BASE, { signal: alreadyAborted.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });

    const running = new AbortController();
    await expect(
      simulateStrategiesAsync(BASE, {
        trials: 20,
        batchSize: 5,
        signal: running.signal,
        onProgress: (done) => {
          if (done >= 5) running.abort();
        },
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });
});
