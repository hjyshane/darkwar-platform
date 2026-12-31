import {
  ARMOR_PIECES,
  type ArmorPieceId,
  BUILDING_IDS,
  BUILDING_LABELS,
  BUILDING_LABELS_EN,
  type BuildingId,
  type CostedIndustryLevel,
  INDUSTRY_PARTS,
  type MainTroop,
  type RepairStageCost,
  WATCHTOWER_REQUIREMENTS,
} from './data';

export type { ArmorPieceId, BuildingId } from './data';

/** Completed basic repair stages, 0 to 5, for every armor piece. */
export type RepairProgress = Record<ArmorPieceId, number>;

export interface RepairCostRow extends RepairStageCost {
  id: ArmorPieceId;
  labelKo: string;
  labelEn: string;
  currentStage: number;
  remainingStages: number;
}

export interface RepairCostResult {
  totals: RepairStageCost;
  rows: RepairCostRow[];
}

export interface BuildingState {
  /** Last fully completed industry level (3 to 10). */
  level: number;
  /** Remaining parts for level + 1 only. Null/undefined uses its full listed cost. */
  nextStepRemaining?: number | null;
}

export type BuildingProgress = Record<BuildingId, BuildingState>;
export type BuildingTarget = 5 | 8 | 10;
export type BuildingScope = 'minimalWT' | 'core' | 'withMC' | 'all3withMC';

export interface BuildingCostInput {
  current: BuildingProgress;
  target: BuildingTarget;
  main: MainTroop;
  scope: BuildingScope;
}

export interface BuildingCostStep {
  targetLevel: number;
  fullParts: number;
  parts: number;
  overrideApplied: boolean;
}

export interface BuildingCostRow {
  id: BuildingId;
  labelKo: string;
  labelEn: string;
  currentLevel: number;
  targetLevel: number;
  parts: number;
  steps: BuildingCostStep[];
}

export interface BuildingCostResult {
  totalParts: number;
  targets: Record<BuildingId, number>;
  rows: BuildingCostRow[];
}

function requireInteger(
  value: unknown,
  min: number,
  max: number,
  field: string,
): asserts value is number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new RangeError(`${field} must be an integer from ${min} to ${max}.`);
  }
}

function requireObject(value: unknown, field: string): asserts value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new RangeError(`${field} must contain every required entry.`);
  }
}

export function createRepairProgress(stage = 0): RepairProgress {
  requireInteger(stage, 0, 5, 'Repair stage');
  return { helmet: stage, chest: stage, gloves: stage, legs: stage, boots: stage, core: stage };
}

/** Fresh independent states, so editing one building cannot change another. */
export function createBuildingProgress(level = 5): BuildingProgress {
  requireInteger(level, 3, 10, 'Industry level');
  return {
    watchtower: { level },
    guild: { level },
    fighter: { level },
    shooter: { level },
    rider: { level },
    military_center: { level },
  };
}

/** Remaining basic unlock costs; excludes refinement, research and troop costs. */
export function calculateRepairCosts(progress: RepairProgress): RepairCostResult {
  requireObject(progress, 'Repair progress');
  const rows = ARMOR_PIECES.map((piece): RepairCostRow => {
    const stage = progress[piece.id];
    requireInteger(stage, 0, 5, `${piece.id} repair stage`);
    const remaining = piece.stages.slice(stage).reduce(
      (sum, cost) => ({
        hammers: sum.hammers + cost.hammers,
        medals: sum.medals + cost.medals,
        coins: sum.coins + cost.coins,
      }),
      { hammers: 0, medals: 0, coins: 0 },
    );
    return {
      id: piece.id,
      labelKo: piece.labelKo,
      labelEn: piece.labelEn,
      currentStage: stage,
      remainingStages: 5 - stage,
      ...remaining,
    };
  });
  return {
    rows,
    totals: rows.reduce(
      (sum, row) => ({
        hammers: sum.hammers + row.hammers,
        medals: sum.medals + row.medals,
        coins: sum.coins + row.coins,
      }),
      { hammers: 0, medals: 0, coins: 0 },
    ),
  };
}

function fullStepParts(id: BuildingId, targetLevel: number): number {
  const kind = id === 'fighter' || id === 'shooter' || id === 'rider' ? 'camp' : id;
  return INDUSTRY_PARTS[targetLevel as CostedIndustryLevel][kind];
}

function validateBuildingInput(input: BuildingCostInput): void {
  requireObject(input, 'Building input');
  if (input.target !== 5 && input.target !== 8 && input.target !== 10) {
    throw new RangeError('Building target must be 5, 8 or 10.');
  }
  if (input.main !== 'fighter' && input.main !== 'shooter' && input.main !== 'rider') {
    throw new RangeError('Main troop must be fighter, shooter or rider.');
  }
  if (!['minimalWT', 'core', 'withMC', 'all3withMC'].includes(input.scope)) {
    throw new RangeError('Building scope must be minimalWT, core, withMC or all3withMC.');
  }
  requireObject(input.current, 'Building progress');
  for (const id of BUILDING_IDS) {
    const state = input.current[id];
    requireObject(state, id);
    requireInteger(state.level, 3, 10, `${id} industry level`);
    if (state.nextStepRemaining !== null && state.nextStepRemaining !== undefined) {
      if (state.level === 10) {
        throw new RangeError(`${id} has no next industry level in this dataset.`);
      }
      requireInteger(
        state.nextStepRemaining,
        0,
        fullStepParts(id, state.level + 1),
        `${id} next-step remaining parts`,
      );
    }
  }
}

/**
 * Additive precision-parts budget from the actual building states.
 * Targets preserve existing levels and satisfy the full watchtower gate chain.
 * Each building/level is charged once; next-step overrides affect only level + 1.
 * Rows describe costs, not a chronological construction order. Ordinary resources,
 * timers, other buildings and server rollout dates are outside this calculation.
 * Invalid input throws RangeError; missing progress is never silently treated as 0.
 */
export function calculateBuildingCosts(input: BuildingCostInput): BuildingCostResult {
  validateBuildingInput(input);
  const { current, target, main, scope } = input;
  const targets: Record<BuildingId, number> = {
    watchtower: Math.max(current.watchtower.level, target),
    guild: current.guild.level,
    fighter: current.fighter.level,
    shooter: current.shooter.level,
    rider: current.rider.level,
    military_center: current.military_center.level,
  };

  if (scope !== 'minimalWT') targets[main] = Math.max(targets[main], target);
  if (scope === 'withMC' || scope === 'all3withMC') {
    targets.military_center = Math.max(targets.military_center, target);
  }
  if (scope === 'all3withMC') {
    for (const id of ['fighter', 'shooter', 'rider'] as const) {
      targets[id] = Math.max(targets[id], target);
    }
  }

  for (let level = 4; level <= targets.watchtower; level++) {
    const requirements = WATCHTOWER_REQUIREMENTS[level as CostedIndustryLevel];
    for (const id of BUILDING_IDS) {
      const requiredLevel = requirements[id];
      if (requiredLevel !== undefined) targets[id] = Math.max(targets[id], requiredLevel);
    }
  }

  const rows = BUILDING_IDS.map((id): BuildingCostRow => {
    const state = current[id];
    const steps: BuildingCostStep[] = [];
    for (let level = state.level + 1; level <= targets[id]; level++) {
      const fullParts = fullStepParts(id, level);
      const overrideApplied = level === state.level + 1 && state.nextStepRemaining != null;
      steps.push({
        targetLevel: level,
        fullParts,
        parts: overrideApplied ? (state.nextStepRemaining ?? fullParts) : fullParts,
        overrideApplied,
      });
    }
    return {
      id,
      labelKo: BUILDING_LABELS[id],
      labelEn: BUILDING_LABELS_EN[id],
      currentLevel: state.level,
      targetLevel: targets[id],
      parts: steps.reduce((sum, step) => sum + step.parts, 0),
      steps,
    };
  });

  return { targets, rows, totalParts: rows.reduce((sum, row) => sum + row.parts, 0) };
}
