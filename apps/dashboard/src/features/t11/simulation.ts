import { FORGE_HEATS, type ForgeHeat } from './data';

export const STRATEGIES = ['reserve', 'green', 'yellow', 'orange', 'red'] as const;
export type ForgeStrategy = (typeof STRATEGIES)[number];

const DEFAULT_TRIALS = 1_000;
const DEFAULT_SEED = 104_729;
const DEFAULT_HORIZON = 104;
/** A computation guard for manual inputs, not a claim about a game's quota. */
const MAX_HEAT_ATTEMPTS = 1_000;

export interface SimulationInput {
  /** Additional hammers still needed, after subtracting hammers already held. */
  remainingHammers: number;
  initialParts: number;
  /** Net inflow, after other recurring spending. Added at each future reset. */
  weeklyParts: number;
  /** Forging must never take the balance below this amount. */
  reserveParts: number;
  /** Shared parts spending cap across all heats, not a cap for each heat. */
  weeklyForgePartsCap: number;
  initialCoils: number;
  weeklyCoils: number;
  /** Green, yellow, orange capacities, including any manually entered research. */
  heatCaps: readonly [number, number, number];
  redCap: number;
  /** Already paid for: count against this week's cap, never deduct from stock again. */
  usedThisWeek: readonly [number, number, number, number];
  /** Additional building costs; readiness requires this PLUS reserveParts. */
  buildingGoalParts: number;
  /** 0 is the current week, 1 is the next reset; not elapsed whole weeks. */
  deadlineResets: number;
  workshopAvailable: boolean;
  /** Includes reset 0. Defaults to 104 future resets; may be shortened for a test. */
  horizonResets?: number;
}

export interface ResetPercentiles {
  /** Unconditional percentiles: null when fewer than 50%/90% qualify. */
  p50: number | null;
  p90: number | null;
}

export interface StrategyResult {
  strategy: ForgeStrategy;
  trials: number;
  seed: number;
  horizonResets: number;
  hammerReadyByDeadline: number;
  hammerReadyByHorizon: number;
  hammerReadyResets: ResetPercentiles;
  /** Confirmed sustained building funding, not a briefly sufficient balance. */
  buildingReadyByDeadline: number;
  buildingReadyByHorizon: number;
  buildingReadyResets: ResetPercentiles;
  /** Both conditions in the same trial. Never a product of the marginal probabilities. */
  jointReadyByDeadline: number;
  jointReadyByHorizon: number;
  jointReadyResets: ResetPercentiles;
  /** Exact no-forging baseline; can exceed the simulated horizon. */
  baselineBuildingReadyReset: number | null;
  buildingDelayResets: ResetPercentiles;
  deadline: {
    /** Balances after planned forging at the selected reset. */
    meanParts: number;
    meanPartShortfall: number;
    /** Point-in-time funding, unlike buildingReadyByDeadline above. */
    budgetMetProbability: number;
  };
  /** Completed trials stop spending on completion; others count partial horizon spending. */
  meanPartsSpentThroughHorizon: number;
  meanCoilsSpentThroughHorizon: number;
  meanHammersGainedThroughHorizon: number;
}

export interface SimulationOptions {
  trials?: number;
  /** Unsigned 32-bit seed. Each trial has its own reproducible random stream. */
  seed?: number;
}

export interface AsyncSimulationOptions extends SimulationOptions {
  signal?: AbortSignal;
  batchSize?: number;
  onProgress?: (completedTrials: number, totalTrials: number) => void;
}

/** One seeded outcome. Exported so a displayed scenario can be replayed individually. */
export interface SimulationTrial {
  hammerReadyReset: number | null;
  /** null also covers funding that cannot be guaranteed past the horizon. */
  buildingReadyReset: number | null;
  jointReadyReset: number | null;
  deadlineParts: number;
  deadlinePartShortfall: number;
  partsSpentThroughHorizon: number;
  coilsSpentThroughHorizon: number;
  hammersGainedThroughHorizon: number;
  finalParts: number;
  finalCoils: number;
}

const NON_NEGATIVE_FIELDS = [
  'remainingHammers',
  'initialParts',
  'weeklyParts',
  'reserveParts',
  'weeklyForgePartsCap',
  'initialCoils',
  'weeklyCoils',
  'redCap',
  'buildingGoalParts',
] as const;

/** Validate first; no clamping that would silently change a player's plan. */
export function validateSimulationInput(input: SimulationInput): string[] {
  const errors: string[] = [];
  for (const field of NON_NEGATIVE_FIELDS) {
    if (!Number.isSafeInteger(input[field]) || input[field] < 0) {
      errors.push(`${field} must be a non-negative safe integer.`);
    }
  }
  if (input.redCap > MAX_HEAT_ATTEMPTS) {
    errors.push(`redCap cannot exceed ${MAX_HEAT_ATTEMPTS} in this simulator.`);
  }
  if (
    !Array.isArray(input.heatCaps) ||
    input.heatCaps.length !== 3 ||
    input.heatCaps.some((n) => !Number.isSafeInteger(n) || n < 1 || n > MAX_HEAT_ATTEMPTS)
  ) {
    errors.push(`heatCaps must contain three integer capacities from 1 to ${MAX_HEAT_ATTEMPTS}.`);
  }
  if (
    !Array.isArray(input.usedThisWeek) ||
    input.usedThisWeek.length !== 4 ||
    input.usedThisWeek.some((n) => !Number.isSafeInteger(n) || n < 0)
  ) {
    errors.push('usedThisWeek must contain four non-negative safe integers.');
  } else if (Array.isArray(input.heatCaps) && input.heatCaps.length === 3) {
    for (let index = 0; index < 3; index += 1) {
      if (input.usedThisWeek[index] > input.heatCaps[index]) {
        errors.push(`usedThisWeek[${index}] exceeds that heat's capacity.`);
      }
      if (
        input.usedThisWeek.slice(index + 1).some((n) => n > 0) &&
        input.usedThisWeek[index] !== input.heatCaps[index]
      ) {
        errors.push(`Higher heats require usedThisWeek[${index}] to equal its capacity.`);
      }
    }
  }
  const horizon = input.horizonResets ?? DEFAULT_HORIZON;
  if (!Number.isSafeInteger(horizon) || horizon < 0 || horizon > DEFAULT_HORIZON) {
    errors.push(`horizonResets must be an integer from 0 to ${DEFAULT_HORIZON}.`);
  }
  if (
    !Number.isSafeInteger(input.deadlineResets) ||
    input.deadlineResets < 0 ||
    input.deadlineResets > 52 ||
    input.deadlineResets > horizon
  ) {
    errors.push('deadlineResets must be an integer from 0 to 52 within the horizon.');
  }
  if (typeof input.workshopAvailable !== 'boolean') {
    errors.push('workshopAvailable must be true or false.');
  }
  if (
    !Number.isSafeInteger(input.initialParts + input.weeklyParts * horizon) ||
    !Number.isSafeInteger(input.initialCoils + input.weeklyCoils * horizon) ||
    !Number.isSafeInteger(input.reserveParts + input.buildingGoalParts)
  ) {
    errors.push(
      'Accumulated stock and the building budget must stay within safe integer precision.',
    );
  }
  if (
    Array.isArray(input.usedThisWeek) &&
    !Number.isSafeInteger(
      FORGE_HEATS.reduce(
        (sum, heat, index) => sum + (input.usedThisWeek[index] ?? 0) * heat.parts,
        0,
      ),
    )
  ) {
    errors.push('Already spent parts must stay within safe integer precision.');
  }
  return [...new Set(errors)];
}

function assertInput(input: SimulationInput): void {
  const errors = validateSimulationInput(input);
  if (errors.length > 0) throw new RangeError(errors.join(' '));
}

function assertStrategy(strategy: ForgeStrategy): void {
  if (!STRATEGIES.includes(strategy)) throw new RangeError('Unknown forging strategy.');
}

function optionsFor(options: SimulationOptions): { trials: number; seed: number } {
  const trials = options.trials ?? DEFAULT_TRIALS;
  const seed = options.seed ?? DEFAULT_SEED;
  if (!Number.isSafeInteger(trials) || trials < 1 || trials > 10_000) {
    throw new RangeError('trials must be an integer from 1 to 10000.');
  }
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffff_ffff) {
    throw new RangeError('seed must be an unsigned 32-bit integer.');
  }
  return { trials, seed };
}

/** Mulberry32, for deterministic simulation only, not security-sensitive randomness. */
function randomFrom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** Same trial index uses the same stream in every policy, independent of batch size. */
function trialSeed(seed: number, index: number): number {
  return (seed + Math.imul(index, 0x9e3779b9)) >>> 0;
}

function heatAt(index: number): ForgeHeat {
  const heat = FORGE_HEATS[index];
  if (heat === undefined) throw new RangeError('Missing forge heat configuration.');
  return heat;
}

function drawHammers(index: number, random: () => number): number {
  const drops = heatAt(index).drops;
  const value = random();
  let cumulative = 0;
  for (const drop of drops) {
    cumulative += drop.probability;
    if (value < cumulative) return drop.hammers;
  }
  // Floating-point summation at the last boundary must not lose an attempt.
  const last = drops.at(-1);
  if (last === undefined) throw new RangeError('Missing forge drop configuration.');
  return last.hammers;
}

function maxHeat(input: SimulationInput, strategy: ForgeStrategy): number {
  return input.workshopAvailable ? STRATEGIES.indexOf(strategy) : 0;
}

/** Upper bound with fresh counters and enough coils, respecting the shared parts cap. */
function maximumWeeklySpend(input: SimulationInput, strategy: ForgeStrategy): number {
  const caps = [...input.heatCaps, input.redCap];
  let remaining = input.weeklyForgePartsCap;
  let spent = 0;
  for (let index = 0; index < maxHeat(input, strategy); index += 1) {
    const cap = caps[index] ?? 0;
    const heat = heatAt(index);
    const attempts = Math.min(cap, Math.floor(remaining / heat.parts));
    const cost = attempts * heat.parts;
    spent += cost;
    remaining -= cost;
    if (attempts < cap) break;
  }
  return spent;
}

/** The no-forging baseline does not spend the building budget; it reports funding only. */
function baselineBuildingReset(input: SimulationInput): number | null {
  const shortfall = input.buildingGoalParts + input.reserveParts - input.initialParts;
  if (shortfall <= 0) return 0;
  return input.weeklyParts > 0 ? Math.ceil(shortfall / input.weeklyParts) : null;
}

function runTrial(input: SimulationInput, strategy: ForgeStrategy, seed: number): SimulationTrial {
  const horizon = input.horizonResets ?? DEFAULT_HORIZON;
  const targetBudget = input.buildingGoalParts + input.reserveParts;
  const caps = [...input.heatCaps, input.redCap];
  const heatCount = maxHeat(input, strategy);
  const random = randomFrom(seed);
  let parts = input.initialParts;
  let coils = input.initialCoils;
  let hammers = 0;
  let partsSpent = 0;
  let coilsSpent = 0;
  let hammerReadyReset: number | null = input.remainingHammers === 0 ? 0 : null;
  let lastUnfundedReset = -1;
  let deadlineParts = parts;

  for (let reset = 0; reset <= horizon; reset += 1) {
    if (reset > 0) {
      parts += input.weeklyParts;
      coils += input.weeklyCoils;
    }
    const used = reset === 0 ? [...input.usedThisWeek] : [0, 0, 0, 0];
    let weeklySpend =
      reset === 0
        ? FORGE_HEATS.reduce((sum, heat, index) => sum + (used[index] ?? 0) * heat.parts, 0)
        : 0;

    // The current stock is already net of usedThisWeek. Only weeklySpend counts it again.
    for (let index = 0; index < heatCount && hammerReadyReset === null; index += 1) {
      const heat = heatAt(index);
      const cap = caps[index] ?? 0;
      let usedCount = used[index] ?? 0;
      while (usedCount < cap && hammerReadyReset === null) {
        if (
          parts - heat.parts < input.reserveParts ||
          weeklySpend + heat.parts > input.weeklyForgePartsCap ||
          coils < heat.coils
        ) {
          break;
        }
        parts -= heat.parts;
        coils -= heat.coils;
        partsSpent += heat.parts;
        coilsSpent += heat.coils;
        weeklySpend += heat.parts;
        usedCount += 1;
        hammers += drawHammers(index, random);
        if (hammers >= input.remainingHammers) hammerReadyReset = reset;
      }
      // An unaffordable lower heat cannot be skipped to reach a later one.
      if (usedCount < cap) break;
    }
    if (parts < targetBudget) lastUnfundedReset = reset;
    if (reset === input.deadlineResets) deadlineParts = parts;
  }

  // A funded suffix inside the horizon is not enough if later forging could deplete it.
  // Completion, a non-decreasing balance, or an exhausted zero-income budget proves it.
  const futureFundingSafe =
    hammerReadyReset !== null ||
    input.weeklyParts >= maximumWeeklySpend(input, strategy) ||
    input.buildingGoalParts === 0 ||
    (input.weeklyParts === 0 && parts - input.reserveParts < heatAt(0).parts);
  const buildingReadyReset =
    futureFundingSafe && lastUnfundedReset < horizon ? lastUnfundedReset + 1 : null;

  return {
    hammerReadyReset,
    buildingReadyReset,
    jointReadyReset:
      hammerReadyReset === null || buildingReadyReset === null
        ? null
        : Math.max(hammerReadyReset, buildingReadyReset),
    deadlineParts,
    deadlinePartShortfall: Math.max(0, targetBudget - deadlineParts),
    partsSpentThroughHorizon: partsSpent,
    coilsSpentThroughHorizon: coilsSpent,
    hammersGainedThroughHorizon: hammers,
    finalParts: parts,
    finalCoils: coils,
  };
}

export function simulateTrial(
  input: SimulationInput,
  strategy: ForgeStrategy,
  seed = DEFAULT_SEED,
): SimulationTrial {
  assertInput(input);
  assertStrategy(strategy);
  optionsFor({ seed, trials: 1 });
  return runTrial(input, strategy, seed);
}

function percentiles(values: ReadonlyArray<number | null>): ResetPercentiles {
  const completed = values.filter((value): value is number => value !== null).sort((a, b) => a - b);
  const at = (probability: number) => completed[Math.ceil(values.length * probability) - 1] ?? null;
  return { p50: at(0.5), p90: at(0.9) };
}

function summarize(
  input: SimulationInput,
  strategy: ForgeStrategy,
  trials: readonly SimulationTrial[],
  seed: number,
): StrategyResult {
  const count = trials.length;
  const mean = (read: (trial: SimulationTrial) => number) =>
    trials.reduce((sum, trial) => sum + read(trial), 0) / count;
  const probability = (matches: (trial: SimulationTrial) => boolean) =>
    trials.filter(matches).length / count;
  const baseline = baselineBuildingReset(input);
  return {
    strategy,
    trials: count,
    seed,
    horizonResets: input.horizonResets ?? DEFAULT_HORIZON,
    hammerReadyByDeadline: probability(
      (trial) => trial.hammerReadyReset !== null && trial.hammerReadyReset <= input.deadlineResets,
    ),
    hammerReadyByHorizon: probability((trial) => trial.hammerReadyReset !== null),
    hammerReadyResets: percentiles(trials.map((trial) => trial.hammerReadyReset)),
    buildingReadyByDeadline: probability(
      (trial) =>
        trial.buildingReadyReset !== null && trial.buildingReadyReset <= input.deadlineResets,
    ),
    buildingReadyByHorizon: probability((trial) => trial.buildingReadyReset !== null),
    buildingReadyResets: percentiles(trials.map((trial) => trial.buildingReadyReset)),
    jointReadyByDeadline: probability(
      (trial) => trial.jointReadyReset !== null && trial.jointReadyReset <= input.deadlineResets,
    ),
    jointReadyByHorizon: probability((trial) => trial.jointReadyReset !== null),
    jointReadyResets: percentiles(trials.map((trial) => trial.jointReadyReset)),
    baselineBuildingReadyReset: baseline,
    buildingDelayResets: percentiles(
      trials.map((trial) =>
        trial.buildingReadyReset === null || baseline === null
          ? null
          : trial.buildingReadyReset - baseline,
      ),
    ),
    deadline: {
      meanParts: mean((trial) => trial.deadlineParts),
      meanPartShortfall: mean((trial) => trial.deadlinePartShortfall),
      budgetMetProbability: probability((trial) => trial.deadlinePartShortfall === 0),
    },
    meanPartsSpentThroughHorizon: mean((trial) => trial.partsSpentThroughHorizon),
    meanCoilsSpentThroughHorizon: mean((trial) => trial.coilsSpentThroughHorizon),
    meanHammersGainedThroughHorizon: mean((trial) => trial.hammersGainedThroughHorizon),
  };
}

/** Small deterministic entry point for tests and non-interactive callers. */
export function simulateStrategy(
  input: SimulationInput,
  strategy: ForgeStrategy,
  options: SimulationOptions = {},
): StrategyResult {
  assertInput(input);
  assertStrategy(strategy);
  const { trials, seed } = optionsFor(options);
  const outcomes = Array.from({ length: trials }, (_, index) =>
    runTrial(input, strategy, trialSeed(seed, index)),
  );
  return summarize(input, strategy, outcomes, seed);
}

function checkAbort(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('Simulation cancelled.', 'AbortError');
}

/**
 * All five policies, with the same seed/trial streams. Yield between small batches so
 * Calculate can show progress and Cancel stays responsive. No model data is mutated.
 */
export async function simulateStrategiesAsync(
  input: SimulationInput,
  options: AsyncSimulationOptions = {},
): Promise<StrategyResult[]> {
  checkAbort(options.signal);
  assertInput(input);
  const { trials, seed } = optionsFor(options);
  const batchSize = options.batchSize ?? 25;
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 1_000) {
    throw new RangeError('batchSize must be an integer from 1 to 1000.');
  }
  const total = trials * STRATEGIES.length;
  let done = 0;
  const results: StrategyResult[] = [];
  options.onProgress?.(done, total);
  for (const strategy of STRATEGIES) {
    const outcomes: SimulationTrial[] = [];
    for (let index = 0; index < trials; index += 1) {
      checkAbort(options.signal);
      outcomes.push(runTrial(input, strategy, trialSeed(seed, index)));
      done += 1;
      if (done % batchSize === 0) {
        options.onProgress?.(done, total);
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    }
    results.push(summarize(input, strategy, outcomes, seed));
  }
  checkAbort(options.signal);
  if (done % batchSize !== 0) options.onProgress?.(done, total);
  return results;
}
