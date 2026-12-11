// The Zombie Siege simulator's model (0385), fitted to the 2026-12-10 siege.
//
// A siege at level 5 is 25 waves, one every 90 seconds, at EVERY member's city
// at once. A city that holds a wave earns its owner that wave's points; any
// squad there — the owner's garrison or a reinforcement — earns points for the
// damage it deals. So the plan is where each member's squads stand, in two
// phases: waves 1-20, where any garrison holds, and waves 21-25, where the
// zombies' CP runs from 788M to 2.7G and only the strongest cities hold alone.
//
// Fitted on 2026-12-10 against the server's own board (rank.get type 17) and
// the battle stream in the iPhone journal (analysis kept outside the repo):
//   * own points per wave are fixed by the wave, not by how strong you are —
//     15 members who sent nothing had identical scores at 388M-534M;
//   * the chance a city holds is logistic in ln(defending CP / zombie CP);
//   * reinforcement points are 0.008 per battle unit of damage, shared by CP;
//   * a wave the city fails still lands 35% of its damage.
// A back-test on that siege's real deployment: correlation 0.90 with the
// board, median error 11%.
//
// MARCH TIME (0386). Squads are assumed to stand where phase A puts them
// before wave 1. Between waves 20 and 21 a squad that changes city walks back
// home and out again; if that takes longer than the 90 s between waves it
// has to leave earlier, so its phase-A city loses it for the last waves of
// phase A, and its owner's garrison lacks it while it walks. Paces come from
// rally joins (0.81-0.86 s a tile, 2026-11/12); a reinforcement walked about
// 1.35 times slower than a join for the one account both were measured on.
// Inside one alliance's territory the walk is seconds, so this mostly
// matters for a city far from the rest.
//
// CP is in G (1e9) throughout, as officers say it.

export type Phase = 'A' | 'B';
export const PHASES: readonly Phase[] = ['A', 'B'];

export interface Wave {
  level: number;
  zombies: number;
  /** Zombie count × per-zombie factor: the damage the wave can take. */
  units: number;
  /** The game's CP for the wave (the level-5 table). */
  zombieCp: number;
  /** What the city's owner earns for holding it. */
  ownPoints: number;
}

export interface Params {
  waves: readonly Wave[];
  basePoints: number;
  clear: { a: number; b: number };
  failDamageShare: number;
  pointsPerUnit: number;
  maxReinforcements: number;
  /** Seconds between waves. */
  waveSeconds: number;
  /** A reinforcement's seconds per tile over its owner's rally-join pace. */
  reinforcePace: number;
  /** Rally-join seconds per tile for a member whose pace is unknown. */
  defaultPace: number;
  /** Squad CP in G from the per-troop factor a march carries:
   * e^a · factor^b / 1e9, fitted against arena powers on 2026-12-10. */
  squadCp: { a: number; b: number };
  /** Garrison with every squad out over the full garrison, for a member known
   * only from game data (the 2026-12-10 median). */
  outShare: number;
  /** Don't send a squad if that drops your own hold chance below this on a
   * wave your full garrison would hold alone. 0 turns the guard off. */
  guard: number;
}

/** Where the two phases split: waves 1-20 are A, 21-25 B. */
export const PHASE_SPLIT = 20;

export const DEFAULT_WAVES: readonly Wave[] = [
  { level: 1, zombies: 5000, units: 540000, zombieCp: 1800000, ownPoints: 10276 },
  { level: 2, zombies: 5000, units: 540000, zombieCp: 2500000, ownPoints: 10276 },
  { level: 3, zombies: 6100, units: 658800, zombieCp: 3400000, ownPoints: 12537 },
  { level: 4, zombies: 6100, units: 658800, zombieCp: 4600000, ownPoints: 12537 },
  { level: 5, zombies: 7800, units: 842400, zombieCp: 6200000, ownPoints: 16030 },
  { level: 6, zombies: 7800, units: 1029600, zombieCp: 8500000, ownPoints: 16030 },
  { level: 7, zombies: 9600, units: 1267200, zombieCp: 11500000, ownPoints: 19730 },
  { level: 8, zombies: 11100, units: 1465200, zombieCp: 15400000, ownPoints: 22813 },
  { level: 9, zombies: 11100, units: 1465200, zombieCp: 20700000, ownPoints: 22813 },
  { level: 10, zombies: 12800, units: 1689600, zombieCp: 28800000, ownPoints: 26306 },
  { level: 11, zombies: 14400, units: 1900800, zombieCp: 37900000, ownPoints: 29595 },
  { level: 12, zombies: 15400, units: 2032800, zombieCp: 50900000, ownPoints: 31650 },
  { level: 13, zombies: 16200, units: 2138400, zombieCp: 71600000, ownPoints: 33294 },
  { level: 14, zombies: 17100, units: 2257200, zombieCp: 93600000, ownPoints: 35144 },
  { level: 15, zombies: 18100, units: 2389200, zombieCp: 127400000, ownPoints: 37199 },
  { level: 16, zombies: 23000, units: 3036000, zombieCp: 176600000, ownPoints: 36449 },
  { level: 17, zombies: 24000, units: 3168000, zombieCp: 233500000, ownPoints: 38034 },
  { level: 18, zombies: 27000, units: 3564000, zombieCp: 317500000, ownPoints: 42788 },
  { level: 19, zombies: 29000, units: 3828000, zombieCp: 428500000, ownPoints: 45958 },
  { level: 20, zombies: 31000, units: 4092000, zombieCp: 584400000, ownPoints: 49127 },
  { level: 21, zombies: 34000, units: 4488000, zombieCp: 788000000, ownPoints: 53881 },
  { level: 22, zombies: 34000, units: 4488000, zombieCp: 1060000000, ownPoints: 53881 },
  { level: 23, zombies: 34000, units: 4488000, zombieCp: 1440000000, ownPoints: 53881 },
  { level: 24, zombies: 34000, units: 4488000, zombieCp: 1950000000, ownPoints: 75000 },
  { level: 25, zombies: 34000, units: 4488000, zombieCp: 2700000000, ownPoints: 83000 },
];

export const DEFAULT_PARAMS: Params = {
  waves: DEFAULT_WAVES,
  basePoints: 83471,
  clear: { a: 3.168, b: 2.867 },
  failDamageShare: 0.35,
  pointsPerUnit: 0.00798,
  maxReinforcements: 7,
  waveSeconds: 90,
  reinforcePace: 1.35,
  defaultPace: 0.83,
  squadCp: { a: 8.3, b: 1.82 },
  outShare: 0.65,
  guard: 0.9,
};

export interface Squad {
  id: string;
  /** CP in G. */
  cp: number;
  heroes: string[];
  stars?: (number | null)[];
  /** The default garrison lineup: the squad that defends the city. */
  home?: boolean;
  /** Where the lineup was seen: `siege`, `rally`, `truck`, `arena`, `manual`,
   * or `own` (the member put it in themselves, 0390). */
  source?: string;
  /** When it was seen, YYYY-MM-DD. */
  seen?: string;
}

export interface Member {
  id: string;
  name: string;
  gameUid?: number;
  /** Garrison CP with every squad home, in G; null = unknown (not simulated). */
  gFull: number | null;
  /** Garrison CP with every other squad out, in G; null = same as gFull. */
  gOut: number | null;
  /** How many squads they may have out at once: 3, or 4 with the monthly pass. */
  maxOut: 3 | 4;
  /** Where maxOut came from: `game` (four marches seen out at once lately, or
   * a pass on record still running), `manual` (an officer chose it), `own`
   * (the member said so, 0390), or unset (an imported file). */
  maxOutSource?: string;
  /** The newest day four of their marches were seen out at once, YYYY-MM-DD:
   * four out means a monthly pass that day (0390). */
  fourAtOnce?: string;
  /** The last pass expiry the game showed (it stopped in 2026-10), YYYY-MM-DD;
   * officers only. */
  passUntil?: string;
  /** The day the member last saved their own squads, when those are in use. */
  own?: string;
  garrisonHeroes?: string[];
  /** Where the garrison figure came from: `arena`, `rally` (game data),
   * `manual` (an officer typed it), `own` (the member, 0390), or unset (an
   * imported file). */
  garrisonSource?: string;
  /** When it was seen, YYYY-MM-DD. */
  garrisonSeen?: string;
  /** The city, as a map point id; null = unknown (walks take no time). */
  pos?: number | null;
  /** Rally-join seconds per tile; null = unknown (the default pace). */
  pace?: number | null;
  squads: Squad[];
}

export type PlanEntry = { A: string | null; B: string | null };
/** squad id → where it stands in each phase (a member id, or null = home). */
export type Plan = Record<string, PlanEntry>;

/** Tiles between two map point ids (x = id % 1000 - 1, y = floor(id / 1000)). */
export function tiles(from: number, to: number): number {
  const dx = (from % 1000) - (to % 1000);
  const dy = Math.floor(from / 1000) - Math.floor(to / 1000);
  return Math.hypot(dx, dy);
}

/** Seconds a member's squad walks between two cities; 0 when either is unknown. */
export function walkSeconds(
  member: Member,
  from: number | null | undefined,
  to: number | null | undefined,
  params: Params,
): number {
  if (from == null || to == null || from === to) {
    return 0;
  }
  return tiles(from, to) * (member.pace ?? params.defaultPace) * params.reinforcePace;
}

export interface Switch {
  /** Seconds walking from the phase-A city (home, then on) to the phase-B one. */
  seconds: number;
  /** Phase-A waves it must leave before, to stand in place for wave 21. */
  missed: number;
}

/** The walk a squad makes between the phases. Going home first is how a
 * reinforcement changes city: it is recalled, then sent again. */
export function switchOf(
  member: Member,
  entry: PlanEntry | undefined,
  byId: ReadonlyMap<string, Member>,
  params: Params,
): Switch {
  const a = entry?.A ?? null;
  const b = entry?.B ?? null;
  if (a === b) {
    return { seconds: 0, missed: 0 };
  }
  const home = member.pos;
  const seconds =
    (a === null ? 0 : walkSeconds(member, byId.get(a)?.pos, home, params)) +
    (b === null ? 0 : walkSeconds(member, home, byId.get(b)?.pos, params));
  const late = seconds - params.waveSeconds;
  const missed = late > 1e-9 ? Math.min(PHASE_SPLIT, Math.ceil(late / params.waveSeconds)) : 0;
  return { seconds, missed };
}

export function wavesOf(params: Params, phase: Phase): readonly Wave[] {
  return phase === 'A' ? params.waves.slice(0, PHASE_SPLIT) : params.waves.slice(PHASE_SPLIT);
}

/** The chance a city holds a wave, given defending CP over the wave's CP. */
export function pClear(ratio: number, params: Params): number {
  if (!(ratio > 0)) {
    return 0;
  }
  const z = params.clear.a + params.clear.b * Math.log(ratio);
  return 1 / (1 + Math.exp(-z));
}

interface Helper {
  from: string;
  squad: string;
  cp: number;
}

function cityPhase(
  garrison: number,
  helpers: readonly Helper[],
  waves: readonly Wave[],
  params: Params,
) {
  const defending = garrison + helpers.reduce((sum, h) => sum + h.cp, 0);
  let own = 0;
  const points = helpers.map(() => 0);
  const holds: number[] = [];
  for (const wave of waves) {
    const p = pClear((defending * 1e9) / wave.zombieCp, params);
    own += p * wave.ownPoints;
    holds.push(p);
    if (defending > 0) {
      const dealt = wave.units * (p + (1 - p) * params.failDamageShare);
      helpers.forEach((h, k) => {
        points[k] = (points[k] ?? 0) + params.pointsPerUnit * dealt * (h.cp / defending);
      });
    }
  }
  return { own, points, holds };
}

export function capOf(member: Member): number {
  return member.maxOut === 4 ? 4 : 3;
}

/** The squad defending the city: the default garrison lineup when it stayed
 * home, else the strongest squad left home; 'none' with nothing home, null
 * when no lineup is flagged as the garrison. */
export function keeperOf(member: Member, sent: ReadonlySet<string>): Squad | 'none' | null {
  const home = member.squads.find((q) => q.home);
  if (home === undefined) {
    return null;
  }
  if (!sent.has(home.id)) {
    return home;
  }
  let best: Squad | null = null;
  for (const q of member.squads) {
    if (!sent.has(q.id) && (best === null || q.cp > best.cp)) {
      best = q;
    }
  }
  return best ?? 'none';
}

/** Garrison CP (G) with these squads out. Without a lineup flagged home it
 * shrinks from gFull toward gOut as squads leave; with one it scales by the
 * defending lineup against the default garrison, and by the troops the other
 * squads took. */
export function garrisonFor(member: Member, sent: ReadonlySet<string>): number | null {
  if (member.gFull === null) {
    return null;
  }
  const gFull = member.gFull;
  const gOut = member.gOut ?? gFull;
  const drop = gFull > 0 ? Math.max(0, 1 - gOut / gFull) : 0;
  const home = member.squads.find((q) => q.home);
  if (home === undefined) {
    const all = member.squads.reduce((sum, q) => sum + q.cp, 0);
    const out = member.squads.filter((q) => sent.has(q.id)).reduce((sum, q) => sum + q.cp, 0);
    return all > 0 ? gFull * (1 - drop * Math.min(1, out / all)) : gFull;
  }
  const keeper = keeperOf(member, sent);
  if (keeper === 'none' || keeper === null) {
    return gFull * 0.05 * (1 - drop);
  }
  const heroShare = keeper === home ? 1 : Math.min(1, keeper.cp / (home.cp || 1));
  const others = member.squads.filter((q) => q !== keeper);
  const all = others.reduce((sum, q) => sum + q.cp, 0);
  const out = others.filter((q) => sent.has(q.id)).reduce((sum, q) => sum + q.cp, 0);
  return gFull * heroShare * (1 - drop * (all > 0 ? Math.min(1, out / all) : 0));
}

/** Sending must not drop the member's own city below the guard on any wave of
 * the phase their full garrison would hold alone at that chance. Help coming
 * in is not counted: it may not come. */
export function guardOk(
  member: Member,
  sent: ReadonlySet<string>,
  phase: Phase,
  params: Params,
): boolean {
  if (!(params.guard > 0) || member.gFull === null) {
    return true;
  }
  const garrison = garrisonFor(member, sent) ?? 0;
  for (const wave of wavesOf(params, phase)) {
    const alone = pClear((member.gFull * 1e9) / wave.zombieCp, params);
    const after = pClear((garrison * 1e9) / wave.zombieCp, params);
    if (alone >= params.guard && after < params.guard - 1e-9) {
      return false;
    }
  }
  return true;
}

/** The burn guard over phase A's last waves while squads that stay home in
 * phase A have already set out for their phase-B city (switchOf). A long
 * walk must not take a city the guard protects below it; guardOk, which
 * looks at one phase's sends, cannot see this. True when nobody leaves early. */
export function walkGuardOk(
  member: Member,
  plan: Plan,
  byId: ReadonlyMap<string, Member>,
  params: Params,
): boolean {
  if (!(params.guard > 0) || member.gFull === null) {
    return true;
  }
  // squad id -> the first phase-A wave (0-based) it is no longer home for.
  const gone = new Map<string, number>();
  for (const q of member.squads) {
    const entry = plan[q.id];
    if (entry === undefined || entry.A !== null || entry.B === null) {
      continue;
    }
    const { missed } = switchOf(member, entry, byId, params);
    if (missed > 0) {
      gone.set(q.id, PHASE_SPLIT - missed);
    }
  }
  if (gone.size === 0) {
    return true;
  }
  const sentA = sentSet(member, plan, 'A');
  const waves = wavesOf(params, 'A');
  for (let i = Math.min(...gone.values()); i < waves.length; i++) {
    const wave = waves[i] as Wave;
    const sent = new Set(sentA);
    for (const [id, from] of gone) {
      if (i >= from) {
        sent.add(id);
      }
    }
    const alone = pClear((member.gFull * 1e9) / wave.zombieCp, params);
    const after = pClear(((garrisonFor(member, sent) ?? 0) * 1e9) / wave.zombieCp, params);
    if (alone >= params.guard && after < params.guard - 1e-9) {
      return false;
    }
  }
  return true;
}

export function sentSet(member: Member, plan: Plan, phase: Phase): Set<string> {
  const sent = new Set<string>();
  for (const q of member.squads) {
    if (plan[q.id]?.[phase]) {
      sent.add(q.id);
    }
  }
  return sent;
}

export interface Given {
  phase: Phase;
  to: string;
  squad: string;
  points: number;
}

export interface MemberResult {
  own: number;
  reinforce: number;
  /** null for a member with no garrison CP: not simulated. */
  total: number | null;
  /** Hold chance per wave, 1-25. */
  holds: number[];
  given: Given[];
  received: { phase: Phase; from: string; squad: string; cp: number }[];
  garrison: Record<Phase, number | null>;
  /** The squad defending the city per phase: its id, 'none', or null. */
  keeper: Record<Phase, string | null>;
}

export interface Evaluation {
  members: Record<string, MemberResult>;
  total: number;
}

export function evaluate(members: readonly Member[], plan: Plan, params: Params): Evaluation {
  const byId = new Map(members.map((m) => [m.id, m]));
  const results: Record<string, MemberResult> = {};
  for (const m of members) {
    results[m.id] = {
      own: 0,
      reinforce: 0,
      total: 0,
      holds: [],
      given: [],
      received: [],
      garrison: { A: null, B: null },
      keeper: { A: null, B: null },
    };
  }
  // Which phase-A waves each squad attends: a squad that must leave early
  // for its phase-B city is gone from its last ones. Phase A splits only
  // where somebody leaves, so a plan without long walks is two segments.
  const leaves = new Map<string, number>();
  for (const m of members) {
    for (const q of m.squads) {
      const { missed } = switchOf(m, plan[q.id], byId, params);
      if (missed > 0) {
        leaves.set(q.id, PHASE_SPLIT - missed);
      }
    }
  }
  const cuts = [...new Set([0, ...leaves.values(), PHASE_SPLIT])].sort((x, y) => x - y);
  const segments: { phase: Phase; start: number; end: number }[] = [];
  for (let k = 0; k + 1 < cuts.length; k++) {
    segments.push({ phase: 'A', start: cuts[k] ?? 0, end: cuts[k + 1] ?? PHASE_SPLIT });
  }
  segments.push({ phase: 'B', start: PHASE_SPLIT, end: params.waves.length });

  const valid = (m: Member, target: string | null | undefined): target is string =>
    Boolean(target) && target !== m.id && byId.get(target as string)?.gFull != null;
  const givenAt = new Map<string, Given>();
  for (const { phase, start, end } of segments) {
    const sent = new Map<string, Set<string>>();
    const helpers = new Map<string, Helper[]>();
    for (const m of members) {
      sent.set(m.id, new Set());
      helpers.set(m.id, []);
    }
    for (const m of members) {
      for (const q of m.squads) {
        const entry = plan[q.id];
        const target = entry?.[phase];
        const gone = phase === 'A' && start >= (leaves.get(q.id) ?? PHASE_SPLIT);
        if (valid(m, target)) {
          sent.get(m.id)?.add(q.id);
          if (!gone) {
            helpers.get(target)?.push({ from: m.id, squad: q.id, cp: q.cp });
          }
        } else if (gone && valid(m, entry?.B)) {
          // Home in phase A, but already walking to its phase-B city.
          sent.get(m.id)?.add(q.id);
        }
      }
    }
    const waves = params.waves.slice(start, end);
    const first = start === 0 || start === PHASE_SPLIT;
    for (const m of members) {
      const result = results[m.id];
      if (result === undefined) {
        continue;
      }
      const out = sent.get(m.id) ?? new Set<string>();
      const garrison = garrisonFor(m, out);
      if (first) {
        const keeper = keeperOf(m, out);
        result.garrison[phase] = garrison;
        result.keeper[phase] = keeper === null || keeper === 'none' ? keeper : keeper.id;
      }
      if (garrison === null) {
        continue;
      }
      const here = helpers.get(m.id) ?? [];
      const city = cityPhase(garrison, here, waves, params);
      result.own += city.own;
      result.holds.push(...city.holds);
      here.forEach((h, k) => {
        const points = city.points[k] ?? 0;
        const giver = results[h.from];
        if (giver === undefined) {
          return;
        }
        giver.reinforce += points;
        const key = `${phase}|${m.id}|${h.squad}`;
        const known = givenAt.get(key);
        if (known === undefined) {
          const given: Given = { phase, to: m.id, squad: h.squad, points };
          givenAt.set(key, given);
          giver.given.push(given);
          result.received.push({ phase, from: h.from, squad: h.squad, cp: h.cp });
        } else {
          known.points += points;
        }
      });
    }
  }
  let total = 0;
  for (const m of members) {
    const result = results[m.id];
    if (result === undefined) {
      continue;
    }
    if (m.gFull === null) {
      result.total = null;
      continue;
    }
    result.total = params.basePoints + result.own + result.reinforce;
    total += result.total;
  }
  return { members: results, total };
}

/** Whose score the search raises: the alliance's sum, or one member's. */
export type Objective = { kind: 'alliance' } | { kind: 'member'; id: string };

export interface SearchOptions {
  /** Squads kept home in both phases. */
  locked?: ReadonlySet<string>;
  rounds?: number;
  /** Called between steps; return a promise to yield to the browser. */
  onStep?: (done: number, of: number) => Promise<void> | void;
}

function clonePlan(plan: Plan): Plan {
  const copy: Plan = {};
  for (const [id, entry] of Object.entries(plan)) {
    copy[id] = { A: entry.A, B: entry.B };
  }
  return copy;
}

/** Coordinate ascent: each squad in each phase moves to wherever raises the
 * objective most, within the caps (7 per city, 3 or 4 out per member) and the
 * burn guard, until a round changes nothing. */
export async function optimize(
  members: readonly Member[],
  start: Plan,
  params: Params,
  objective: Objective,
  options: SearchOptions = {},
): Promise<Plan> {
  const plan = clonePlan(start);
  const targets = members.filter((m) => m.gFull !== null).map((m) => m.id);
  const byId = new Map(members.map((m) => [m.id, m]));
  const score = (p: Plan) => {
    const e = evaluate(members, p, params);
    return objective.kind === 'alliance' ? e.total : (e.members[objective.id]?.total ?? 0);
  };
  const usedAt = (p: Plan, phase: Phase) => {
    const used = new Map<string, number>();
    for (const entry of Object.values(p)) {
      const t = entry[phase];
      if (t) {
        used.set(t, (used.get(t) ?? 0) + 1);
      }
    }
    return used;
  };
  const outOf = (m: Member, p: Plan, phase: Phase, except: string) =>
    m.squads.filter((q) => q.id !== except && p[q.id]?.[phase]).length;
  const locked = options.locked ?? new Set<string>();
  const movers = members.filter((m) => objective.kind === 'alliance' || m.id === objective.id);
  const steps = movers.reduce((sum, m) => sum + m.squads.length * PHASES.length, 0);
  let best = score(plan);
  const rounds = options.rounds ?? 3;
  for (let round = 0; round < rounds; round++) {
    let improved = false;
    let step = 0;
    for (const m of movers) {
      for (const q of m.squads) {
        for (const phase of PHASES) {
          step += 1;
          const entry = plan[q.id] ?? { A: null, B: null };
          plan[q.id] = entry;
          if (locked.has(q.id)) {
            entry[phase] = null;
            continue;
          }
          const current = entry[phase];
          const used = usedAt(plan, phase);
          const full = outOf(m, plan, phase, q.id) >= capOf(m);
          let bestTarget = current;
          let bestValue = best;
          for (const target of [null, ...targets]) {
            if (target === current || target === m.id) {
              continue;
            }
            if (target !== null && ((used.get(target) ?? 0) >= params.maxReinforcements || full)) {
              continue;
            }
            if (
              target !== null &&
              current === null &&
              !guardOk(m, new Set([...sentSet(m, plan, phase), q.id]), phase, params)
            ) {
              continue;
            }
            // A squad home in phase A that walks far for phase B leaves home
            // before wave 20 ends: the guard covers those waves too.
            if (target !== null && phase === 'B' && entry.A === null) {
              entry.B = target;
              const ok = walkGuardOk(m, plan, byId, params);
              entry.B = current;
              if (!ok) {
                continue;
              }
            }
            entry[phase] = target;
            const value = score(plan);
            if (value > bestValue + 1e-6) {
              bestValue = value;
              bestTarget = target;
            }
          }
          entry[phase] = bestTarget;
          if (bestTarget !== current) {
            best = bestValue;
            improved = true;
          }
          if (options.onStep) {
            // Progress over every round the search may run; it can end early.
            await options.onStep(round * steps + step, rounds * steps);
          }
        }
      }
    }
    if (!improved) {
      break;
    }
  }
  return plan;
}

/** Each member in turn takes their own best with everyone else fixed. */
export async function eachForThemselves(
  members: readonly Member[],
  start: Plan,
  params: Params,
  options: Pick<SearchOptions, 'onStep'> = {},
): Promise<Plan> {
  let plan = clonePlan(start);
  const movers = members.filter((m) => m.gFull !== null && m.squads.length > 0);
  const total = movers.length * 2;
  let done = 0;
  for (let round = 0; round < 2; round++) {
    for (const m of movers) {
      const onStep = options.onStep;
      plan = await optimize(
        members,
        plan,
        params,
        { kind: 'member', id: m.id },
        { rounds: 1, ...(onStep ? { onStep: () => onStep(done, total) } : {}) },
      );
      done += 1;
      if (onStep) {
        await onStep(done, total);
      }
    }
  }
  return plan;
}

/** Hold chance per wave across the alliance: the mean over simulated cities. */
export function holdCurve(evaluation: Evaluation, members: readonly Member[]): number[] {
  const live = members.filter((m) => m.gFull !== null);
  const curve: number[] = [];
  for (let i = 0; i < 25; i++) {
    const sum = live.reduce((s, m) => s + (evaluation.members[m.id]?.holds[i] ?? 0), 0);
    curve.push(live.length > 0 ? sum / live.length : 0);
  }
  return curve;
}

/** Squads that leave home in a phase, counted. */
export function squadsOut(plan: Plan, phase: Phase): number {
  return Object.values(plan).filter((entry) => entry[phase] !== null).length;
}
