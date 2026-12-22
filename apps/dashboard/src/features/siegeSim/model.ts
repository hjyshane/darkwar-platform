// The Zombie Siege simulator's model (0385; wave by wave since 0394), fitted
// to the 2026-12-10 siege.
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
//
// WAVE BY WAVE (0394). A garrison is every troop at home under the defence
// lineup, and it starts each wave whole: the 12-10 garrison of the account
// the journal is from began waves 2-18 at the same 44,680,550 units with no
// heal between. A REINFORCEMENT does not: what it loses in a wave stays lost
// while it stands there (one 12-10 squad: 14.3M, 12.9M, 11.7M, 9.2M, 3.9M
// over waves 17-21). Measured on 678 squad-waves, the share a wave costs is
// logistic in ln(defending CP / zombie CP): 77% when the city only matches
// the wave, 33% at 2.7 times, 7% at 7 times. Under 30% it is beaten: it
// leaves about 12 s into the wave and walks home at a flat 0.9 tiles a
// second, whatever the squad (93 of 95 beaten returns). Home, it is whole
// again (re-sent squads all started at 100%; heals were 19 small ones) and
// goes back out. A squad can also be CALLED back before that, when its
// battle is over, at its own speed. Either way it is back when it arrives:
// a battle lasts 90 s × logistic(-1.0 - 0.7 ln(ratio)) (1,289 city-waves:
// about 24 s for an even fight, 2 s at 50 times), a squad that arrives
// during one fights the rest of it, and one that arrives after it waits.
//
// SPEED. A squad leaving home walks at its own speed, measured from the
// world marches the map draws (player_march_speeds, 0394): 0.47-1.18 tiles
// a second across CBFW on 12-10, about 2x apart within one player. Walking
// home or between cities is 1.36 times slower (386 legs out against 132
// called back). The rally-join pace the model used before runs about twice
// as fast as either and hardly varies between members.
//
// Between waves 20 and 21 a squad that changes city leaves when its wave-20
// battle is over, walks home and out again, and fights wave 21 from when it
// arrives. One that comes home for waves 21-25 is in its owner's garrison
// only from the first wave that starts after it gets there.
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
  /** Share of a reinforcement's strength one wave costs: logistic(a + b ·
   * ln(defending CP / zombie CP)). */
  wear: { a: number; b: number };
  /** A battle's seconds: waveSeconds × logistic(a + b · ln(the same ratio)). */
  battle: { a: number; b: number };
  /** A reinforcement left with less than this share is beaten and walks home. */
  beatenBelow: number;
  /** Seconds into a wave a beaten squad leaves the city. */
  beatenAt: number;
  /** Tiles a second a beaten squad walks home at, whatever the squad. */
  beatenSpeed: number;
  /** A squad leaving home walks this many times faster than one walking
   * home or between cities. */
  homeBoost: number;
  /** Tiles a second leaving home, for a squad whose speed is unknown. */
  defaultSpeed: number;
  /** Seconds at home between coming back and setting out again. */
  resendDelay: number;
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

/** The call-back points the search tries: none (stay until beaten), or
 * call the squad home once a wave leaves it under this share. */
export const RECALLS: readonly (number | null)[] = [null, 0.4, 0.6, 0.8];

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
  wear: { a: 1.2, b: -1.9 },
  battle: { a: -1.0, b: -0.7 },
  beatenBelow: 0.3,
  beatenAt: 12,
  beatenSpeed: 0.9,
  homeBoost: 1.36,
  defaultSpeed: 0.64,
  resendDelay: 3,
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
  /** Tiles a second leaving home (0394); unset = the member's, or the default. */
  speed?: number;
  /** When that speed was seen, YYYY-MM-DD. */
  speedSeen?: string;
}

export interface Member {
  id: string;
  name: string;
  gameUid?: number;
  /** Garrison CP with every squad home, in G; null = unknown (not simulated). */
  gFull: number | null;
  /** Garrison CP with every other squad out, in G; null = same as gFull. */
  gOut: number | null;
  /** The garrison the burn guard answers to, in G, when it is not gFull: a
   * lineup rebuilt from heroes (heroSquads.ts) is held to what the city holds
   * TODAY, or a weaker new garrison would loosen its own guard. */
  guardFull?: number;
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
  /** When the city was last seen there, YYYY-MM-DD. */
  posSeen?: string;
  /** Rally-join seconds per tile (0386). Shown, not used: a squad leaving
   * home on its own walks about twice as slow, and differently per squad. */
  pace?: number | null;
  /** Tiles a second leaving home for a squad of theirs without its own
   * speed: the middle of theirs that were measured (0394). */
  speed?: number | null;
  /** The team they reinforce within, when officers split the alliance into
   * teams by where they stand (0394); unset = no team. */
  team?: number;
  squads: Squad[];
}

/** Where a squad stands in each phase (a member id, or null = home), and the
 * share under which it is called home to come back whole (null = it stays
 * until it is beaten). */
export type PlanEntry = { A: string | null; B: string | null; recall?: number | null };
/** squad id → its entry. */
export type Plan = Record<string, PlanEntry>;

/** Tiles between two map point ids (x = id % 1000 - 1, y = floor(id / 1000)). */
export function tiles(from: number, to: number): number {
  const dx = (from % 1000) - (to % 1000);
  const dy = Math.floor(from / 1000) - Math.floor(to / 1000);
  return Math.hypot(dx, dy);
}

/** Tiles between two cities; 0 when either is unknown. */
export function distance(from: number | null | undefined, to: number | null | undefined): number {
  return from == null || to == null || from === to ? 0 : tiles(from, to);
}

/** Tiles a second this squad walks leaving home. */
export function speedOf(member: Member, squad: Squad, params: Params): number {
  const speed = squad.speed ?? member.speed ?? params.defaultSpeed;
  return speed > 0 ? speed : params.defaultSpeed;
}

const logistic = (z: number) => 1 / (1 + Math.exp(-z));

/** The chance a city holds a wave, given defending CP over the wave's CP. */
export function pClear(ratio: number, params: Params): number {
  if (!(ratio > 0)) {
    return 0;
  }
  return logistic(params.clear.a + params.clear.b * Math.log(ratio));
}

/** The share of a reinforcement's strength a wave costs at this ratio. */
export function wearOf(ratio: number, params: Params): number {
  if (!(ratio > 0)) {
    return 1;
  }
  return logistic(params.wear.a + params.wear.b * Math.log(ratio));
}

/** Seconds a city's battle lasts at this ratio. */
export function battleSeconds(ratio: number, params: Params): number {
  if (!(ratio > 0)) {
    return params.waveSeconds;
  }
  return params.waveSeconds * logistic(params.battle.a + params.battle.b * Math.log(ratio));
}

export function wavesOf(params: Params, phase: Phase): readonly Wave[] {
  return phase === 'A' ? params.waves.slice(0, PHASE_SPLIT) : params.waves.slice(PHASE_SPLIT);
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
  const full = member.guardFull ?? member.gFull;
  for (const wave of wavesOf(params, phase)) {
    const alone = pClear((full * 1e9) / wave.zombieCp, params);
    const after = pClear((garrison * 1e9) / wave.zombieCp, params);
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

/** A squad's walk between the phases. */
export interface Switch {
  /** Seconds from leaving its phase-A city (or home) to its phase-B city. */
  seconds: number;
  /** Seconds into wave 21 it arrives; 0 or less is in place. */
  late: number;
}

/** How often a squad came home during the siege. */
export interface Trips {
  beaten: number;
  recalled: number;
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
  /** Per squad of theirs that went out: trips home over the siege. */
  trips: Record<string, Trips>;
  /** Per squad of theirs that changes city between the phases. */
  switches: Record<string, Switch>;
}

export interface Evaluation {
  members: Record<string, MemberResult>;
  total: number;
}

export interface Guest {
  squad: Squad;
  owner: Member;
  /** Strength left, 1 = whole. */
  f: number;
  /** Seconds from the siege's start at which it stands in the city. */
  arrive: number;
  /** Tiles between its home and this city. */
  dist: number;
  /** Tiles a second leaving home. */
  speed: number;
  recall: number | null;
}

/** One city over a run of waves: what its owner earns, what each guest
 * earns, and where each guest is at the end. */
export interface CityRun {
  own: number;
  holds: number[];
  points: number[];
  end: { f: number; arrive: number }[];
  beaten: number[];
  recalled: number[];
  /** Seconds the last wave's battle took. */
  lastBattle: number;
}

/** Plays one city's waves `first`..`first + count - 1`. Cities do not touch
 * each other inside a phase, so this is the whole simulation of one. The
 * garrison is one CP for every wave, or one per wave of the run (a squad
 * still walking home is not in it yet). */
export function runCity(
  garrison: number | readonly number[],
  guests: readonly Guest[],
  first: number,
  count: number,
  params: Params,
): CityRun {
  const T = params.waveSeconds;
  const f = guests.map((g) => g.f);
  const arrive = guests.map((g) => g.arrive);
  const points = guests.map(() => 0);
  const beaten = guests.map(() => 0);
  const recalled = guests.map(() => 0);
  const holds: number[] = [];
  let own = 0;
  let lastBattle = 0;
  for (let k = 0; k < count; k++) {
    const i = first + k;
    const wave = params.waves[i];
    if (wave === undefined) {
      break;
    }
    const start = i * T;
    const home =
      typeof garrison === 'number' ? garrison : (garrison[k] ?? garrison[garrison.length - 1] ?? 0);
    // How long the battle runs decides how much of it a late squad sees;
    // judge it by who is in place when it starts.
    let inPlace = home;
    guests.forEach((g, n) => {
      if ((arrive[n] ?? 0) <= start + 1e-9) {
        inPlace += g.squad.cp * (f[n] ?? 0);
      }
    });
    const opening = battleSeconds((inPlace * 1e9) / wave.zombieCp, params);
    const present = guests.map((_, n) => {
      const at = arrive[n] ?? 0;
      if (at <= start + 1e-9) {
        return 1;
      }
      return at < start + opening ? (start + opening - at) / opening : 0;
    });
    let defending = home;
    guests.forEach((g, n) => {
      defending += g.squad.cp * (f[n] ?? 0) * (present[n] ?? 0);
    });
    const ratio = (defending * 1e9) / wave.zombieCp;
    const p = pClear(ratio, params);
    own += p * wave.ownPoints;
    holds.push(p);
    const battle = battleSeconds(ratio, params);
    lastBattle = battle;
    if (defending > 0) {
      const dealt = wave.units * (p + (1 - p) * params.failDamageShare);
      guests.forEach((g, n) => {
        const share = (g.squad.cp * (f[n] ?? 0) * (present[n] ?? 0)) / defending;
        points[n] = (points[n] ?? 0) + params.pointsPerUnit * dealt * share;
      });
    }
    const wear = wearOf(ratio, params);
    guests.forEach((g, n) => {
      const here = present[n] ?? 0;
      if (here <= 0) {
        return;
      }
      const left = (f[n] ?? 0) * (1 - wear * here);
      const out = g.dist / g.speed;
      if (left < params.beatenBelow) {
        const leaves = Math.max(arrive[n] ?? 0, start) + Math.min(params.beatenAt, battle);
        arrive[n] = leaves + g.dist / params.beatenSpeed + params.resendDelay + out;
        f[n] = 1;
        beaten[n] = (beaten[n] ?? 0) + 1;
      } else if (g.recall !== null && left < g.recall) {
        // Not before it got there: a squad that arrived late fought on.
        const leaves = Math.max(arrive[n] ?? 0, start + battle);
        arrive[n] = leaves + out * params.homeBoost + params.resendDelay + out;
        f[n] = 1;
        recalled[n] = (recalled[n] ?? 0) + 1;
      } else {
        f[n] = left;
      }
    });
  }
  return {
    own,
    holds,
    points,
    end: guests.map((_, n) => ({ f: f[n] ?? 1, arrive: arrive[n] ?? 0 })),
    beaten,
    recalled,
    lastBattle,
  };
}

/** Results of runCity, keyed by city, phase, garrison and guests. Only valid
 * for one set of members and params: the search makes one per run. */
export type CityCache = Map<string, CityRun>;

const CACHE_LIMIT = 40000;

function cachedRun(cache: CityCache | undefined, key: string, run: () => CityRun): CityRun {
  if (cache === undefined) {
    return run();
  }
  const known = cache.get(key);
  if (known !== undefined) {
    return known;
  }
  if (cache.size >= CACHE_LIMIT) {
    cache.clear();
  }
  const fresh = run();
  cache.set(key, fresh);
  return fresh;
}

export function evaluate(
  members: readonly Member[],
  plan: Plan,
  params: Params,
  cache?: CityCache,
): Evaluation {
  const T = params.waveSeconds;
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
      trips: {},
      switches: {},
    };
  }
  const valid = (m: Member, target: string | null | undefined): target is string =>
    Boolean(target) && target !== m.id && byId.get(target as string)?.gFull != null;

  const credit = (phase: Phase, city: Member, run: CityRun, guests: readonly Guest[]) => {
    guests.forEach((g, n) => {
      const giver = results[g.owner.id];
      const points = run.points[n] ?? 0;
      if (giver === undefined) {
        return;
      }
      giver.reinforce += points;
      giver.given.push({ phase, to: city.id, squad: g.squad.id, points });
      results[city.id]?.received.push({
        phase,
        from: g.owner.id,
        squad: g.squad.id,
        cp: g.squad.cp,
      });
      const trips = giver.trips[g.squad.id] ?? { beaten: 0, recalled: 0 };
      trips.beaten += run.beaten[n] ?? 0;
      trips.recalled += run.recalled[n] ?? 0;
      giver.trips[g.squad.id] = trips;
    });
  };

  const guestKey = (g: Guest, withState: boolean) =>
    withState
      ? `${g.squad.id}:${g.recall ?? ''}:${g.f.toFixed(6)}:${g.arrive.toFixed(3)}`
      : `${g.squad.id}:${g.recall ?? ''}`;

  const play = (
    phase: Phase,
    guestsAt: Map<string, Guest[]>,
    sent: Map<string, Set<string>>,
    returning: Map<string, { squad: string; at: number }[]> = new Map(),
  ) => {
    const runs = new Map<string, CityRun>();
    const first = phase === 'A' ? 0 : PHASE_SPLIT;
    const count = phase === 'A' ? PHASE_SPLIT : params.waves.length - PHASE_SPLIT;
    for (const m of members) {
      const result = results[m.id];
      const out = sent.get(m.id) ?? new Set<string>();
      const garrison = garrisonFor(m, out);
      if (result === undefined) {
        continue;
      }
      const keeper = keeperOf(m, out);
      result.garrison[phase] = garrison;
      result.keeper[phase] = keeper === null || keeper === 'none' ? keeper : keeper.id;
      if (garrison === null) {
        continue;
      }
      // A squad on its way home is not defending yet: the waves that start
      // before it arrives have it out.
      const back = returning.get(m.id) ?? [];
      const byWave: number | number[] =
        back.length === 0
          ? garrison
          : Array.from({ length: count }, (_, k) => {
              const start = (first + k) * T;
              const away = new Set([
                ...out,
                ...back.filter((r) => r.at > start).map((r) => r.squad),
              ]);
              return garrisonFor(m, away) ?? 0;
            });
      const guests = guestsAt.get(m.id) ?? [];
      const key = `${phase}|${m.id}|${String(byWave)}|${guests.map((g) => guestKey(g, phase === 'B')).join(',')}`;
      const run = cachedRun(cache, key, () => runCity(byWave, guests, first, count, params));
      runs.set(m.id, run);
      result.own += run.own;
      result.holds.push(...run.holds);
      credit(phase, m, run, guests);
    }
    return runs;
  };

  // Phase A: every squad sent stands in its city before wave 1.
  const guestsA = new Map<string, Guest[]>();
  const sentA = new Map<string, Set<string>>();
  for (const m of members) {
    sentA.set(m.id, new Set());
  }
  for (const m of members) {
    for (const q of m.squads) {
      const entry = plan[q.id];
      const target = entry?.A;
      if (!valid(m, target)) {
        continue;
      }
      sentA.get(m.id)?.add(q.id);
      const list = guestsA.get(target) ?? [];
      list.push({
        squad: q,
        owner: m,
        f: 1,
        arrive: 0,
        dist: distance(m.pos, byId.get(target)?.pos),
        speed: speedOf(m, q, params),
        recall: entry?.recall ?? null,
      });
      guestsA.set(target, list);
    }
  }
  const runsA = play('A', guestsA, sentA);
  // Where each phase-A guest ends wave 20.
  const endA = new Map<string, { f: number; arrive: number; city: string }>();
  for (const [city, guests] of guestsA) {
    const run = runsA.get(city);
    guests.forEach((g, n) => {
      const end = run?.end[n];
      if (end) {
        endA.set(g.squad.id, { ...end, city });
      }
    });
  }

  // Phase B: a squad staying put carries on as it is; one that changes city
  // leaves when its wave-20 battle is over, walks home (whole again there)
  // and out to its phase-B city.
  const guestsB = new Map<string, Guest[]>();
  const sentB = new Map<string, Set<string>>();
  for (const m of members) {
    sentB.set(m.id, new Set());
  }
  const lastWaveA = (PHASE_SPLIT - 1) * T;
  // Squads out in waves 1-20 and home for 21-25: when each gets home.
  const returning = new Map<string, { squad: string; at: number }[]>();
  for (const m of members) {
    for (const q of m.squads) {
      const entry = plan[q.id];
      const target = entry?.B;
      if (!valid(m, target)) {
        const before = endA.get(q.id);
        if (before !== undefined) {
          const leaves = Math.max(
            before.arrive,
            lastWaveA + (runsA.get(before.city)?.lastBattle ?? 0),
          );
          const walk =
            (distance(byId.get(before.city)?.pos, m.pos) / speedOf(m, q, params)) *
            params.homeBoost;
          const at = leaves + walk;
          const result = results[m.id];
          if (result !== undefined && walk > 0) {
            result.switches[q.id] = { seconds: walk, late: at - PHASE_SPLIT * T };
          }
          returning.set(m.id, [...(returning.get(m.id) ?? []), { squad: q.id, at }]);
        }
        continue;
      }
      sentB.get(m.id)?.add(q.id);
      const speed = speedOf(m, q, params);
      const dist = distance(m.pos, byId.get(target)?.pos);
      const before = endA.get(q.id);
      let f = 1;
      let arrive: number;
      if (before !== undefined && before.city === target) {
        f = before.f;
        arrive = before.arrive;
      } else {
        const from = before?.city ?? m.id;
        const leaves = lastWaveA + (runsA.get(from)?.lastBattle ?? 0);
        const home =
          before === undefined
            ? 0
            : (distance(byId.get(before.city)?.pos, m.pos) / speed) * params.homeBoost +
              params.resendDelay;
        arrive = leaves + home + dist / speed;
        const switched: Switch = { seconds: arrive - leaves, late: arrive - PHASE_SPLIT * T };
        const result = results[m.id];
        if (result !== undefined && switched.seconds > 0) {
          result.switches[q.id] = switched;
        }
      }
      const list = guestsB.get(target) ?? [];
      list.push({ squad: q, owner: m, f, arrive, dist, speed, recall: entry?.recall ?? null });
      guestsB.set(target, list);
    }
  }
  play('B', guestsB, sentB, returning);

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
  /** Member id → team: a member in a team sends only within it. */
  teams?: ReadonlyMap<string, number>;
  /** Called between steps; return a promise to yield to the browser. */
  onStep?: (done: number, of: number) => Promise<void> | void;
}

/** The entry with this call-back point; none is "when beaten". */
function withRecall(entry: PlanEntry, recall: number | null): PlanEntry {
  return recall === null ? { A: entry.A, B: entry.B } : { A: entry.A, B: entry.B, recall };
}

function clonePlan(plan: Plan): Plan {
  const copy: Plan = {};
  for (const [id, entry] of Object.entries(plan)) {
    copy[id] = {
      A: entry.A,
      B: entry.B,
      ...(entry.recall != null ? { recall: entry.recall } : {}),
    };
  }
  return copy;
}

/** Who this member may send to: everyone simulated, or their team. */
export function targetsFor(
  member: Member,
  members: readonly Member[],
  teams?: ReadonlyMap<string, number>,
): string[] {
  const team = teams?.get(member.id);
  return members
    .filter((m) => m.gFull !== null && m.id !== member.id)
    .filter((m) => team === undefined || teams?.get(m.id) === team)
    .map((m) => m.id);
}

/** Coordinate ascent: each squad in each phase moves to wherever raises the
 * objective most, within the caps (7 per city, 3 or 4 out per member), the
 * burn guard and the teams; then each squad out tries each call-back point.
 * Until a round changes nothing. */
export async function optimize(
  members: readonly Member[],
  start: Plan,
  params: Params,
  objective: Objective,
  options: SearchOptions = {},
): Promise<Plan> {
  const plan = clonePlan(start);
  const cache: CityCache = new Map();
  const score = (p: Plan) => {
    const e = evaluate(members, p, params, cache);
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
  const steps = movers.reduce((sum, m) => sum + m.squads.length * (PHASES.length + 1), 0);
  let best = score(plan);
  const rounds = options.rounds ?? 3;
  for (let round = 0; round < rounds; round++) {
    let improved = false;
    let step = 0;
    for (const m of movers) {
      const targets = targetsFor(m, members, options.teams);
      for (const q of m.squads) {
        const entry = plan[q.id] ?? { A: null, B: null };
        plan[q.id] = entry;
        for (const phase of PHASES) {
          step += 1;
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
            if (target === current) {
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
        // When to call it home: only a squad that goes out has a choice.
        step += 1;
        if (!locked.has(q.id) && (entry.A !== null || entry.B !== null)) {
          const current = entry.recall ?? null;
          let bestRecall = current;
          let bestValue = best;
          for (const recall of RECALLS) {
            if (recall === current) {
              continue;
            }
            entry.recall = recall;
            const value = score(plan);
            if (value > bestValue + 1e-6) {
              bestValue = value;
              bestRecall = recall;
            }
          }
          entry.recall = bestRecall;
          if (bestRecall !== current) {
            best = bestValue;
            improved = true;
          }
        } else {
          entry.recall = null;
        }
        plan[q.id] = withRecall(entry, entry.recall ?? null);
        if (options.onStep) {
          await options.onStep(round * steps + step, rounds * steps);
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
  options: Pick<SearchOptions, 'onStep' | 'teams'> = {},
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
        {
          rounds: 1,
          ...(options.teams ? { teams: options.teams } : {}),
          ...(onStep ? { onStep: () => onStep(done, total) } : {}),
        },
      );
      done += 1;
      if (onStep) {
        await onStep(done, total);
      }
    }
  }
  return plan;
}

/** A member's total with every squad of theirs that goes out on one
 * call-back rule, the rest of the plan as it is: stay until beaten against
 * calling home early, side by side. */
export function recallCompare(
  members: readonly Member[],
  plan: Plan,
  params: Params,
  memberId: string,
): { recall: number | null; total: number }[] {
  const member = members.find((m) => m.id === memberId);
  if (member === undefined) {
    return [];
  }
  return RECALLS.map((recall) => {
    const copy = clonePlan(plan);
    for (const q of member.squads) {
      const entry = copy[q.id];
      if (entry !== undefined && (entry.A !== null || entry.B !== null)) {
        copy[q.id] = withRecall(entry, recall);
      }
    }
    return { recall, total: evaluate(members, copy, params).members[memberId]?.total ?? 0 };
  });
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
