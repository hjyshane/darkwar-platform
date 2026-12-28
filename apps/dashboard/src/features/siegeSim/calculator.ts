// The siege calculator: one player's own numbers against the game's rounds.
// Nothing here reads our alliance. The arithmetic is deliberately plain:
//
//   defence   = garrison (less what its own squads take with them) + helpers
//   safe      = defence is at least the round's full power
//   holds to  = the last round with every round up to it safe
//   needed    = the strongest round up to the goal, less the defence
//
// The model's clear chance can be shown beside it (pClear, model.ts), as the
// estimate it is: it was fitted to one siege.

import { DEFAULT_PARAMS, garrisonFor, pClear } from './model';
import { ROUNDS, siegeDifficulty } from './siegeWaves';

/** The model counts in G. */
const G = 1e9;

export interface TypedSquad {
  id: string;
  name: string;
  power: number | null;
  /** Sent away to help somebody else, so not at home for the siege. */
  out: boolean;
}

export interface TypedHelper {
  id: string;
  name: string;
  power: number | null;
}

export interface SiegeInput {
  /** 1 to 8, or null for one we have no numbers for. */
  difficulty: number | null;
  /** The round powers typed for an unknown difficulty, 1 to 25. */
  waves: readonly (number | null)[];
  /** Garrison power with every squad at home. */
  garrison: number | null;
  /** The same with every squad out, as the game showed it; null = estimate. */
  garrisonOut: number | null;
  squads: readonly TypedSquad[];
  /** Other players' squads standing in this city. */
  helpers: readonly TypedHelper[];
  /** The round aimed at, 1 to 25. */
  goal: number;
}

export const NO_WAVES: readonly (number | null)[] = Array.from({ length: ROUNDS }, () => null);

export const BLANK_SIEGE: SiegeInput = {
  difficulty: 5,
  waves: NO_WAVES,
  garrison: null,
  garrisonOut: null,
  squads: [],
  helpers: [],
  goal: ROUNDS,
};

export interface Defence {
  /** Null while something it needs is not typed (`missing`). */
  total: number | null;
  garrison: number | null;
  helpers: number;
  missing: 'garrison' | 'squad-power' | null;
  /** A squad is out and what the garrison keeps is our estimate. */
  estimated: boolean;
}

export function defenceOf(input: SiegeInput): Defence {
  const helpers = input.helpers.reduce((sum, h) => sum + (h.power ?? 0), 0);
  const out = input.squads.filter((s) => s.out);
  const nothing = { total: null, garrison: null, helpers, estimated: false };
  if (input.garrison === null) return { ...nothing, missing: 'garrison' };
  // How much leaves with a squad is its share of all of them, so every squad's
  // power counts once one is out.
  if (out.length > 0 && input.squads.some((s) => s.power === null)) {
    return { ...nothing, missing: 'squad-power' };
  }
  // Back to whole power: 788M over 1e9 and times 1e9 again must not fall a hair
  // short of a round of 788M.
  const garrison = Math.round(
    (garrisonFor(
      {
        id: 'me',
        name: '',
        gFull: input.garrison / G,
        gOut: (input.garrisonOut ?? input.garrison * DEFAULT_PARAMS.outShare) / G,
        maxOut: 4,
        squads: input.squads.map((s) => ({ id: s.id, heroes: [], cp: (s.power ?? 0) / G })),
      },
      new Set(out.map((s) => s.id)),
    ) ?? 0) * G,
  );
  return {
    total: garrison + helpers,
    garrison,
    helpers,
    missing: null,
    estimated: out.length > 0 && input.garrisonOut === null,
  };
}

/** The powers to stand against, 1 to 25; null for a round nobody has typed. */
export function wavesOf(input: SiegeInput): readonly (number | null)[] {
  return siegeDifficulty(input.difficulty)?.power ?? input.waves;
}

export interface Hold {
  /** The last round held; 0 when the first one is already too strong. */
  round: number;
  /** Why it stops there: too strong, a round with no number, or the end. */
  stop: 'beaten' | 'unknown' | 'end';
}

export function holdsTo(defence: number, waves: readonly (number | null)[]): Hold {
  for (const [i, wave] of waves.entries()) {
    if (wave === null) return { round: i, stop: 'unknown' };
    if (wave > defence) return { round: i, stop: 'beaten' };
  }
  return { round: waves.length, stop: 'end' };
}

/** The least defence that is safe through `goal`; null when a round on the way
 * has no number. */
export function powerFor(goal: number, waves: readonly (number | null)[]): number | null {
  let most = 0;
  for (const wave of waves.slice(0, goal)) {
    if (wave === null) return null;
    most = Math.max(most, wave);
  }
  return most;
}

/** What is still missing for `goal`: 0 when it is already held. */
export function extraFor(
  goal: number,
  defence: number,
  waves: readonly (number | null)[],
): number | null {
  const power = powerFor(goal, waves);
  return power === null ? null : Math.max(0, power - defence);
}

export interface RoundRow {
  round: number;
  power: number | null;
  zombies: number | null;
  /** Defence less the round's power: below zero is what is missing. */
  margin: number | null;
  /** The model's estimate, 0 to 1. */
  chance: number | null;
}

export function roundRows(input: SiegeInput, defence: number | null): RoundRow[] {
  const known = siegeDifficulty(input.difficulty);
  return wavesOf(input).map((power, i) => ({
    round: i + 1,
    power,
    zombies: known?.zombies[i] ?? null,
    margin: power === null || defence === null ? null : defence - power,
    chance:
      power === null || power <= 0 || defence === null
        ? null
        : pClear(defence / power, DEFAULT_PARAMS),
  }));
}
