// The siege simulator's "from my heroes" search (2026-12): which five heroes
// defend the city and which five go in each squad, instead of only where the
// squads a member already uses should stand.
//
// THE HEROES are the ones the game has shown: every rally lineup and the arena
// deck carry each hero's own power. A hero never seen in either is not in the
// pool until somebody types a power for it.
//
// THE STRENGTH of five heroes is read off those powers. Fitted on 2026-12-22
// to 3,588 pairs of different lineups the same player marched within three
// days of each other (165 players, the iPhone journal, kept outside the repo),
// for the per-troop factor f a march carries:
//
//   ln f = own level + 0.539 · ln(sum of the five powers) + class bonus
//
//   * the class bonus is for heroes of one class: five +0.052, 4+1 +0.040,
//     3+2 +0.018, 3+1+1 +0.034, against 2+2+1;
//   * the own level is the player's, not the lineup's: gear, science, pets and
//     the buffs they usually march under. It is the middle of what their own
//     lineups show, so it needs no list of buffs, and a buff nobody runs all
//     the time (the capital's) is mostly left out of it;
//   * with players held out it puts two lineups of one player in the right
//     order 95 times in 100 when they differ by more than 10%, and misses
//     their CP ratio by 14% in the middle case (p90 40%).
//
// CP then follows the curve the simulator already uses (Params.squadCp).
// Lineups are compared with each other on this one scale, today's included:
// setting a measured CP against a calculated one would credit the difference
// between the two methods to the heroes.
//
// THE GARRISON is every troop at home under the defending lineup, so it moves
// by the ratio of the new lineup's strength to today's defence deck. The burn
// guard stays on today's garrison (Member.guardFull).

import type { HeroCatalogue } from '../../lib/heroes';
import { heroName } from '../../lib/heroes';
import type { GameLineup, GameMember } from './data';
import { squadCpOf } from './gameData';
import {
  type Member,
  PHASES,
  type Params,
  type Plan,
  type Squad,
  capOf,
  evaluate,
  guardOk,
  optimize,
  sentSet,
} from './model';

export const SQUAD_SIZE = 5;

/** ln f per ln(sum of hero powers). */
const POWER_WEIGHT = 0.539;
/** ln f for heroes sharing a class, by how the five split. */
const CLASS_BONUS: Readonly<Record<string, number>> = {
  '5': 0.052,
  '4.1': 0.04,
  '3.2': 0.018,
  '3.1.1': 0.034,
};
/** The middle player's own level, for one with no measured lineup. */
const DEFAULT_LEVEL = Math.log(0.04464);

export interface PoolHero {
  id: number;
  name: string;
  /** 1 fighter, 2 shooter, 3 rider; null = not in the catalogue. */
  troopClass: number | null;
  power: number;
  /** The day that power was seen, YYYY-MM-DD; absent for a typed one. */
  seen?: string;
  source: 'rally' | 'arena' | 'manual';
}

export interface HeroPool {
  /** Strongest first. */
  heroes: PoolHero[];
  /** Left out by the reader: not for the search, but today's deck and squads
   * are still costed with them. */
  leftOut: PoolHero[];
  /** The player's own level (ln f), and how many lineups it was read from. */
  level: number;
  readings: number;
  /** Heroes of the arena deck whose power the read did not carry. */
  unknown: string[];
}

/** What a reader changed by hand: hero id → power, or null = leave it out. */
export type HeroEdits = Readonly<Record<string, number | null>>;

const day = (instant: string) => (/^\d{4}-\d{2}-\d{2}/.test(instant) ? instant.slice(0, 10) : '');

/** A reading's moment, to tell two on the same day apart; 0 with no date. */
const moment = (instant: string) => Date.parse(instant) || 0;

/** ln f without the player's own level; null with no power to go on. */
function shape(heroes: readonly { power: number; troopClass: number | null }[]): number | null {
  const sum = heroes.reduce((total, h) => total + h.power, 0);
  if (!(sum > 0)) {
    return null;
  }
  const counts = new Map<number, number>();
  for (const h of heroes) {
    if (h.troopClass !== null) {
      counts.set(h.troopClass, (counts.get(h.troopClass) ?? 0) + 1);
    }
  }
  const known = [...counts.values()].reduce((total, n) => total + n, 0);
  // A hero of unknown class could be any: no bonus rather than a wrong one.
  const split = known === heroes.length ? [...counts.values()].sort((a, b) => b - a).join('.') : '';
  return POWER_WEIGHT * Math.log(sum) + (CLASS_BONUS[split] ?? 0);
}

/** A lineup's CP in G at this player's own level. */
export function lineupCp(
  heroes: readonly { power: number; troopClass: number | null }[],
  level: number,
  params: Params,
): number {
  const own = shape(heroes);
  return own === null ? 0 : (squadCpOf(Math.exp(level + own), params) ?? 0);
}

function median(values: readonly number[]): number | null {
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  if (n === 0) {
    return null;
  }
  return ((sorted[Math.floor((n - 1) / 2)] ?? 0) + (sorted[Math.floor(n / 2)] ?? 0)) / 2;
}

/** The heroes a member has been seen with, each at its newest power, with the
 * reader's own changes on top. */
export function heroPool(
  row: GameMember,
  catalogue: HeroCatalogue | undefined,
  edits: HeroEdits = {},
): HeroPool {
  const classOf = (id: number) => catalogue?.get(id)?.troop_class ?? null;
  const pool = new Map<number, PoolHero>();
  const newest = new Map<number, number>();
  const see = (id: number, power: number | undefined, at: string, source: 'rally' | 'arena') => {
    // The whole instant: a hero upgraded between a march and an arena reading
    // of the same day has two powers for that date.
    const when = moment(at);
    if (power === undefined || (newest.get(id) ?? Number.NEGATIVE_INFINITY) >= when) {
      return;
    }
    newest.set(id, when);
    pool.set(id, {
      id,
      name: heroName(catalogue, id),
      troopClass: classOf(id),
      power,
      seen: day(at),
      source,
    });
  };
  for (const l of row.lineups) {
    for (const h of l.heroes) {
      see(h.hero_id, h.power, l.seen_at, 'rally');
    }
  }
  for (const h of row.garrison?.heroes ?? []) {
    see(h.hero_id, h.power, row.garrison?.seenAt ?? '', 'arena');
  }

  // The player's own level, off lineups as they were when they marched: each
  // with the powers it carried then, not today's.
  const levels = row.lineups.flatMap((l: GameLineup) => {
    const powers = l.heroes.flatMap((h) =>
      h.power === undefined ? [] : [{ power: h.power, troopClass: classOf(h.hero_id) }],
    );
    const own =
      l.troop_factor !== null && l.troop_factor > 0 && powers.length === SQUAD_SIZE
        ? shape(powers)
        : null;
    return own === null || l.troop_factor === null ? [] : [Math.log(l.troop_factor) - own];
  });

  const unknown = (row.garrison?.heroes ?? [])
    .filter((h) => !pool.has(h.hero_id) && edits[h.hero_id] === undefined)
    .map((h) => heroName(catalogue, h.hero_id));

  const leftOut: PoolHero[] = [];
  for (const [key, power] of Object.entries(edits)) {
    const id = Number(key);
    if (power === null) {
      const hero = pool.get(id);
      if (hero !== undefined) {
        leftOut.push(hero);
        pool.delete(id);
      }
    } else if (power > 0) {
      pool.set(id, {
        id,
        name: heroName(catalogue, id),
        troopClass: classOf(id),
        power,
        source: 'manual',
      });
    }
  }
  return {
    heroes: [...pool.values()].sort((a, b) => b.power - a.power || a.id - b.id),
    leftOut,
    level: median(levels) ?? DEFAULT_LEVEL,
    readings: levels.length,
    unknown,
  };
}

/** Every hero with a known power, the left-out ones too. */
function knownByName(pool: HeroPool): Map<string, PoolHero> {
  return new Map([...pool.heroes, ...pool.leftOut].map((h) => [h.name, h]));
}

/** Heroes per lineup: the first defends the city, the rest are squads. */
export type Lineups = readonly (readonly PoolHero[])[];

/** Today's defence deck: the squad flagged as the garrison, else the deck the
 * member's garrison figure came with. */
function deckNames(member: Member): readonly string[] {
  const home = member.squads.find((q) => q.home);
  return home !== undefined && home.heroes.length > 0 ? home.heroes : (member.garrisonHeroes ?? []);
}

export interface Reference {
  /** Today's deck at this pool's powers, in G; what a new garrison is
   * measured against. */
  deckCp: number;
  /** The deck could not be costed (a hero's power is unknown), so it stays as
   * it is and only the squads are rebuilt from the other heroes. */
  fixedDeck: boolean;
  deck: readonly string[];
}

export function referenceOf(member: Member, pool: HeroPool, params: Params): Reference {
  const names = deckNames(member);
  const byName = knownByName(pool);
  const heroes = names.flatMap((n) => byName.get(n) ?? []);
  if (names.length > 0 && heroes.length < names.length) {
    return { deckCp: 0, fixedDeck: true, deck: names };
  }
  // No deck on record: the garrison figure is taken as the five strongest's.
  const deck = names.length > 0 ? heroes : pool.heroes.slice(0, SQUAD_SIZE);
  return {
    deckCp: lineupCp(deck, pool.level, params),
    fixedDeck: false,
    deck: deck.map((h) => h.name),
  };
}

const lineupId = (member: Member, heroes: readonly PoolHero[]) =>
  `${member.id}-h-${heroes
    .map((h) => h.id)
    .sort((a, b) => a - b)
    .join('.')}`;

/** The member with these lineups in place of their squads. */
export function memberWith(
  member: Member,
  lineups: Lineups,
  pool: HeroPool,
  reference: Reference,
  params: Params,
): Member {
  const gFull = member.gFull ?? 0;
  const outRatio = gFull > 0 ? (member.gOut ?? gFull) / gFull : 1;
  const [garrison = [], ...rest] = lineups;
  const squad = (heroes: readonly PoolHero[]): Squad => ({
    id: lineupId(member, heroes),
    cp: lineupCp(heroes, pool.level, params),
    heroes: heroes.map((h) => h.name),
  });
  const guardFull = member.guardFull ?? gFull;
  if (reference.fixedDeck) {
    const { garrisonHeroes: _deck, ...base } = member;
    return {
      ...base,
      guardFull,
      garrisonHeroes: [...reference.deck],
      squads: lineups.filter((l) => l.length > 0).map(squad),
    };
  }
  const ratio =
    reference.deckCp > 0 ? lineupCp(garrison, pool.level, params) / reference.deckCp : 1;
  const full = Math.round(gFull * ratio * 1000) / 1000;
  return {
    ...member,
    gFull: full,
    gOut: Math.round(full * outRatio * 1000) / 1000,
    guardFull,
    garrisonHeroes: garrison.map((h) => h.name),
    squads: [{ ...squad(garrison), home: true }, ...rest.map(squad)],
  };
}

/** How many lineups of five to build: the squads they may have out at once,
 * and one to defend the city, as far as the heroes go. */
export function lineupCount(member: Member, pool: HeroPool, reference: Reference): number {
  const heroes = usable(pool, reference).length;
  const most = capOf(member) + (reference.fixedDeck ? 0 : 1);
  return Math.min(most, Math.floor(heroes / SQUAD_SIZE));
}

/** The heroes the search may move: all of them, less a deck it cannot cost. */
function usable(pool: HeroPool, reference: Reference): PoolHero[] {
  const kept = new Set(reference.fixedDeck ? reference.deck : []);
  return pool.heroes.filter((h) => !kept.has(h.name));
}

/** Lineups of five off a list, strongest first: whole squads in turn, and the
 * same heroes dealt back and forth so the squads come out about even. */
function dealt(heroes: readonly PoolHero[], squads: number): PoolHero[][][] {
  const top = heroes.slice(0, squads * SQUAD_SIZE);
  const stacked = Array.from({ length: squads }, (_, i) =>
    top.slice(i * SQUAD_SIZE, (i + 1) * SQUAD_SIZE),
  );
  if (squads < 2) {
    return [stacked];
  }
  const even: PoolHero[][] = stacked.map(() => []);
  top.forEach((h, n) => {
    const round = Math.floor(n / squads);
    const at = n % squads;
    even[round % 2 === 0 ? at : squads - 1 - at]?.push(h);
  });
  return [stacked, even];
}

/** Places to start the search from: today's own deck at home, then each five
 * down the list, with the others dealt into squads. */
export function starts(
  heroes: readonly PoolHero[],
  count: number,
  deck: readonly string[] = [],
): PoolHero[][][] {
  if (count === 0 || heroes.length < count * SQUAD_SIZE) {
    return [];
  }
  const garrisons: PoolHero[][] = [];
  const today = heroes.filter((h) => deck.includes(h.name));
  if (today.length === SQUAD_SIZE) {
    garrisons.push(today);
  }
  for (let i = 0; i < count; i++) {
    garrisons.push(heroes.slice(i * SQUAD_SIZE, (i + 1) * SQUAD_SIZE));
  }
  const found: PoolHero[][][] = [];
  const known = new Set<string>();
  for (const garrison of garrisons) {
    const rest = heroes.filter((h) => !garrison.includes(h));
    for (const squads of dealt(rest, count - 1)) {
      const lineups = [garrison, ...squads];
      const key = lineups.map((l) => l.map((h) => h.id).join('.')).join('|');
      if (!known.has(key)) {
        known.add(key);
        found.push(lineups);
      }
    }
  }
  return found;
}

export interface HeroPlan {
  /** The member with the lineups found. */
  member: Member;
  plan: Plan;
  /** Their score with those, everybody else as the plan has them. */
  total: number;
}

export interface HeroSearch {
  /** Today's own lineups when nothing tried beats them; null when nothing
   * could be built or the city cannot keep its guard with anything tried. */
  best: HeroPlan | null;
  /** Today's lineups, costed the same way and placed as well as they can be;
   * null when they have none on record, or a hero in them has no known power. */
  today: HeroPlan | null;
}

/** Today's squads at the pool's own reckoning, so that the comparison is
 * between heroes and not between a measured CP and a calculated one. */
export function todayOf(
  member: Member,
  pool: HeroPool,
  reference: Reference,
  params: Params,
): Member | null {
  const byName = knownByName(pool);
  const squads: Squad[] = [];
  for (const q of member.squads) {
    const heroes = q.heroes.flatMap((n) => byName.get(n) ?? []);
    if (q.heroes.length === 0 || heroes.length < q.heroes.length) {
      return null;
    }
    const { speed: _speed, speedSeen: _seen, ...rest } = q;
    squads.push({ ...rest, cp: lineupCp(heroes, pool.level, params) });
  }
  if (squads.length === 0) {
    return null;
  }
  // The deck may march too while another squad defends, as in the search,
  // unless a squad borrows one of its heroes.
  const marching = new Set(squads.flatMap((q) => q.heroes));
  if (
    !reference.fixedDeck &&
    !squads.some((q) => q.home) &&
    !reference.deck.some((n) => marching.has(n))
  ) {
    const deck = reference.deck.flatMap((n) => byName.get(n) ?? []);
    squads.unshift({
      id: lineupId(member, deck),
      cp: reference.deckCp,
      heroes: [...reference.deck],
      home: true,
    });
  }
  const guardFull = member.guardFull ?? member.gFull ?? 0;
  return { ...member, garrisonHeroes: [...reference.deck], guardFull, squads };
}

/** What a hero-for-hero trade is worth is far below this; stop chasing it. */
const WORTH = 1;
/** Starting points carried into the trading stage. */
const KEEP = 2;

/** Searches for the lineups that score this member the most, everybody else
 * staying as the plan has them: try each start, then trade heroes between
 * lineups (and with the ones left over) while a trade raises the score, and
 * place the squads again. */
export async function bestFromHeroes(
  members: readonly Member[],
  plan: Plan,
  params: Params,
  memberId: string,
  pool: HeroPool,
  options: {
    teams?: ReadonlyMap<string, number> | undefined;
    onStep?: (done: number, of: number) => Promise<void> | void;
  } = {},
): Promise<HeroSearch> {
  const member = members.find((m) => m.id === memberId);
  if (member === undefined || member.gFull === null) {
    return { best: null, today: null };
  }
  const reference = referenceOf(member, pool, params);
  const heroes = usable(pool, reference);
  const count = lineupCount(member, pool, reference);

  // Everybody else's part of the plan; this member's squads start at home.
  const others: Plan = { ...plan };
  for (const q of member.squads) {
    delete others[q.id];
  }
  const withMember = (m: Member) => members.map((x) => (x.id === memberId ? m : x));
  const homeSafe = (m: Member) =>
    PHASES.every((phase) => guardOk(m, new Set<string>(), phase, params));
  const place = async (m: Member, rounds: number): Promise<HeroPlan> => {
    const everyone = withMember(m);
    const start: Plan = { ...others };
    for (const q of m.squads) {
      start[q.id] = { A: null, B: null };
    }
    // Twice: with the garrison free to march, and with it kept home. Moving
    // one squad at a time, the search can send the garrison out first and
    // never find its way back to a better plan that keeps it.
    const home = m.squads.find((q) => q.home);
    let best: HeroPlan | null = null;
    for (const locked of home === undefined ? [[]] : [[], [home.id]]) {
      const found = await optimize(
        everyone,
        start,
        params,
        { kind: 'member', id: memberId },
        {
          rounds,
          locked: new Set(locked),
          ...(options.teams ? { teams: options.teams } : {}),
        },
      );
      const total = evaluate(everyone, found, params).members[memberId]?.total ?? 0;
      if (best === null || total > best.total) {
        best = { member: m, plan: found, total };
      }
    }
    return best ?? { member: m, plan: start, total: 0 };
  };

  const seeds = starts(heroes, count, reference.fixedDeck ? [] : reference.deck);
  const steps = seeds.length + KEEP * 2 + 1;
  let step = 0;
  const tick = async () => {
    step += 1;
    await options.onStep?.(Math.min(step, steps), steps);
  };

  const now = todayOf(member, pool, reference, params);
  const today = now === null ? null : await place(now, 3);
  await tick();

  const placed: { lineups: PoolHero[][]; found: HeroPlan }[] = [];
  for (const lineups of seeds) {
    const m = memberWith(member, lineups, pool, reference, params);
    if (homeSafe(m)) {
      placed.push({ lineups, found: await place(m, 1) });
    }
    await tick();
  }
  placed.sort((a, b) => b.found.total - a.found.total);

  let best: HeroPlan | null = null;
  for (const seed of placed.slice(0, KEEP)) {
    let { lineups, found } = seed;
    for (let pass = 0; pass < 2; pass++) {
      const traded = await trade(lineups, found, heroes, async () => {
        await options.onStep?.(Math.min(step, steps), steps);
      });
      const again = await place(memberWith(member, traded, pool, reference, params), 3);
      await tick();
      if (again.total <= found.total + WORTH) {
        found = again.total > found.total ? again : found;
        break;
      }
      lineups = traded;
      found = again;
    }
    if (best === null || found.total > best.total) {
      best = found;
    }
  }
  // Nothing tried beats what they have: then what they have is the answer.
  if (today !== null && (best === null || best.total <= today.total)) {
    best = today;
  }
  return { best, today };

  /** One pass of trades with the squads standing where they stand. */
  async function trade(
    from: PoolHero[][],
    found: HeroPlan,
    all: readonly PoolHero[],
    breathe: () => Promise<void>,
  ): Promise<PoolHero[][]> {
    let current = from.map((l) => [...l]);
    let value = found.total;
    const target = memberWith(member as Member, current, pool, reference, params);
    // The entries of the found plan, by the lineup's place: a trade changes
    // the lineup's id but not where it stands.
    const entries = target.squads.map((q) => found.plan[q.id] ?? { A: null, B: null });
    const score = (lineups: PoolHero[][]): number => {
      const m = memberWith(member as Member, lineups, pool, reference, params);
      const p: Plan = { ...others };
      m.squads.forEach((q, i) => {
        p[q.id] = entries[i] ?? { A: null, B: null };
      });
      const safe = PHASES.every((phase) => guardOk(m, sentSet(m, p, phase), phase, params));
      return safe && homeSafe(m)
        ? (evaluate(withMember(m), p, params).members[memberId]?.total ?? 0)
        : Number.NEGATIVE_INFINITY;
    };
    for (let improved = true, round = 0; improved && round < 4; round++) {
      improved = false;
      const used = new Set(current.flat().map((h) => h.id));
      // The heroes left over are one more lineup to trade with.
      const groups = [...current, all.filter((h) => !used.has(h.id))];
      for (let a = 0; a < current.length; a++) {
        for (let b = a + 1; b < groups.length; b++) {
          for (let i = 0; i < SQUAD_SIZE; i++) {
            for (let j = 0; j < (groups[b]?.length ?? 0); j++) {
              const x = groups[a]?.[i];
              const y = groups[b]?.[j];
              if (x === undefined || y === undefined) {
                continue;
              }
              const next = groups.map((l) => [...l]);
              (next[a] as PoolHero[])[i] = y;
              (next[b] as PoolHero[])[j] = x;
              const total = score(next.slice(0, current.length));
              if (total > value + WORTH) {
                value = total;
                groups.splice(0, groups.length, ...next);
                current = next.slice(0, current.length);
                improved = true;
              }
            }
          }
          await breathe();
        }
      }
    }
    return current;
  }
}
