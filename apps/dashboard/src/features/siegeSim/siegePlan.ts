// A siege calculation as it is stored in personal_plans.body, and back.

import { looseInt, looseList, looseObject, looseText } from '../personalPlans/personalPlans';
import { MAX_POWER } from '../personalPlans/typedPower';
import { BLANK_SIEGE, NO_WAVES, type SiegeInput } from './calculator';
import { ROUNDS, siegeDifficulty } from './siegeWaves';

export const MAX_SQUADS = 10;
export const MAX_HELPERS = 20;
export const MAX_NAME = 40;

const power = (value: unknown) => looseInt(value, 0, MAX_POWER);

/** Ids are the page's own row keys, given again on the way in, so a stored
 * body cannot repeat one. */
export function siegeFromJson(value: unknown): SiegeInput {
  const row = looseObject(value);
  const difficulty = siegeDifficulty(looseInt(row.difficulty, 1, 99))?.difficulty ?? null;
  const waves = Array.isArray(row.waves) ? row.waves : [];
  return {
    difficulty: 'difficulty' in row ? difficulty : BLANK_SIEGE.difficulty,
    waves: NO_WAVES.map((_, i) => power(waves[i])),
    garrison: power(row.garrison),
    garrisonOut: power(row.garrisonOut),
    squads: looseList(row.squads, MAX_SQUADS).map((s, i) => ({
      id: `s${i + 1}`,
      name: looseText(s.name, MAX_NAME),
      power: power(s.power),
      out: s.out === true,
    })),
    helpers: looseList(row.helpers, MAX_HELPERS).map((h, i) => ({
      id: `h${i + 1}`,
      name: looseText(h.name, MAX_NAME),
      power: power(h.power),
    })),
    goal: looseInt(row.goal, 1, ROUNDS) ?? ROUNDS,
  };
}

export function siegeToJson(input: SiegeInput): object {
  return {
    difficulty: input.difficulty,
    // Typed rounds are kept while another difficulty is on screen, too.
    ...(input.waves.some((wave) => wave !== null) ? { waves: input.waves } : {}),
    garrison: input.garrison,
    garrisonOut: input.garrisonOut,
    squads: input.squads.map(({ name, power: p, out }) => ({ name, power: p, out })),
    helpers: input.helpers.map(({ name, power: p }) => ({ name, power: p })),
    goal: input.goal,
  };
}
