import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PARAMS,
  type Guest,
  type Member,
  type Plan,
  RECALLS,
  type Squad,
  eachForThemselves,
  evaluate,
  garrisonFor,
  guardOk,
  holdCurve,
  keeperOf,
  optimize,
  pClear,
  recallCompare,
  runCity,
  sentSet,
  speedOf,
  targetsFor,
  wearOf,
} from './model';

import { reviewRoutes } from './routeReview';

// Four members: a strong one with a default garrison lineup, a middling one,
// a weak one allowed four squads out, and one with no garrison CP at all.
const MEMBERS: Member[] = [
  {
    id: 'a',
    name: 'Strong',
    gFull: 2.5,
    gOut: 1.5,
    maxOut: 3,
    squads: [
      { id: 'a0', cp: 2.0, heroes: [], home: true },
      { id: 'a1', cp: 1.0, heroes: [] },
      { id: 'a2', cp: 0.6, heroes: [] },
    ],
  },
  {
    id: 'b',
    name: 'Mid',
    gFull: 0.8,
    gOut: 0.5,
    maxOut: 3,
    squads: [
      { id: 'b1', cp: 0.3, heroes: [] },
      { id: 'b2', cp: 0.2, heroes: [] },
    ],
  },
  {
    id: 'c',
    name: 'Weak',
    gFull: 0.2,
    gOut: 0.15,
    maxOut: 4,
    squads: [{ id: 'c1', cp: 0.05, heroes: [] }],
  },
  { id: 'd', name: 'Unknown', gFull: null, gOut: null, maxOut: 3, squads: [] },
];

describe('the hold chance', () => {
  it('rises with defending CP over the wave and is zero with nothing defending', () => {
    expect(pClear(0, DEFAULT_PARAMS)).toBe(0);
    expect(pClear(0.5, DEFAULT_PARAMS)).toBeLessThan(pClear(1, DEFAULT_PARAMS));
    // Logistic(3.168) at a ratio of one: a city level with the wave holds 96%.
    expect(pClear(1, DEFAULT_PARAMS)).toBeCloseTo(0.9596, 3);
  });
});

describe('the garrison', () => {
  const strong = MEMBERS[0] as Member;

  it('is the default lineup while it stays home, smaller as the others leave', () => {
    expect(garrisonFor(strong, new Set())).toBeCloseTo(2.5);
    expect(garrisonFor(strong, new Set(['a1']))).toBeCloseTo(1.875);
    expect(keeperOf(strong, new Set(['a1']))).toMatchObject({ id: 'a0' });
  });

  it('falls to the strongest squad left home when the default lineup goes out', () => {
    expect(keeperOf(strong, new Set(['a0']))).toMatchObject({ id: 'a1' });
    expect(keeperOf(strong, new Set(['a0', 'a1', 'a2']))).toBe('none');
  });

  it('is not simulated without a garrison CP', () => {
    expect(garrisonFor(MEMBERS[3] as Member, new Set())).toBeNull();
  });
});

describe('the score', () => {
  // With nothing sent, pinned against the engine the 2026-12-10 analysis ran
  // (sim.js): a garrison alone is the same wave by wave. With squads out the
  // pins are the wave-by-wave engine's (0394), whose wear and walks the
  // original did not have; it was back-tested on 12-10 at corr 0.888 against
  // the board, 0.896 before, with a lower median error.
  it('matches the original engine with nothing sent', () => {
    const e = evaluate(MEMBERS, {}, DEFAULT_PARAMS);
    expect(e.total).toBeCloseTo(2424512.4631753042, 4);
    expect(e.members.a?.total).toBeCloseTo(945254.1527660154, 4);
    expect(e.members.c?.total).toBeCloseTo(620026.7440029712, 4);
    expect(e.members.d?.total).toBeNull();
  });

  it('and with squads sent to the weak city', () => {
    const plan: Plan = { a1: { A: 'c', B: 'c' }, b1: { A: 'c', B: null } };
    const e = evaluate(MEMBERS, plan, DEFAULT_PARAMS);
    expect(e.total).toBeCloseTo(3083802.178742625, 4);
    expect(e.members.a?.total).toBeCloseTo(1265980.9572843206, 4);
    expect(e.members.b?.total).toBeCloseTo(917195.2130966035, 4);
    expect(e.members.c?.total).toBeCloseTo(900626.0083617008, 4);
    // Strong's 1G squad at Weak's city takes the late waves nearly alone.
    expect(e.members.a?.trips.a1).toEqual({ beaten: 5, recalled: 0 });
    expect(e.members.a?.garrison).toEqual({ A: 1.875, B: 1.875 });
    expect(e.members.c?.received).toHaveLength(3);
  });

  it('reports a hold chance for every wave of a simulated city', () => {
    const e = evaluate(MEMBERS, {}, DEFAULT_PARAMS);
    expect(e.members.a?.holds).toHaveLength(25);
    const curve = holdCurve(e, MEMBERS);
    expect(curve).toHaveLength(25);
    expect(curve[0]).toBeGreaterThan(curve[24] ?? 1);
  });
});

describe('the search', () => {
  it('finds the places the original engine found, calling squads home early', async () => {
    const plan = await optimize(MEMBERS, {}, DEFAULT_PARAMS, { kind: 'alliance' });
    expect(plan).toMatchObject({
      a0: { A: 'c', B: null, recall: 0.8 },
      a1: { A: 'b', B: null, recall: 0.8 },
      a2: { A: null, B: 'c' },
      b1: { A: 'a', B: null, recall: 0.8 },
      b2: { A: 'a', B: null, recall: 0.8 },
      c1: { A: null, B: 'b' },
    });
    expect(evaluate(MEMBERS, plan, DEFAULT_PARAMS).total).toBeCloseTo(3426591.497945233, 4);
  });

  it('never sends more squads than a member may have out', async () => {
    const many: Member[] = [
      {
        id: 'x',
        name: 'NoPass',
        gFull: 0.5,
        gOut: 0.4,
        maxOut: 3,
        squads: [1, 2, 3, 4].map((n) => ({ id: `x${n}`, cp: 0.1, heroes: [] })),
      },
      { id: 'y', name: 'Target', gFull: 0.1, gOut: 0.1, maxOut: 3, squads: [] },
      { id: 'z', name: 'Target2', gFull: 0.1, gOut: 0.1, maxOut: 3, squads: [] },
    ];
    const params = { ...DEFAULT_PARAMS, guard: 0 };
    const plan = await optimize(many, {}, params, { kind: 'alliance' });
    for (const phase of ['A', 'B'] as const) {
      expect(sentSet(many[0] as Member, plan, phase).size).toBeLessThanOrEqual(3);
    }
  });

  it("keeps a strong member's own city above the burn guard", async () => {
    const plan = await optimize(MEMBERS, {}, DEFAULT_PARAMS, { kind: 'alliance' });
    const strong = MEMBERS[0] as Member;
    expect(guardOk(strong, sentSet(strong, plan, 'B'), 'B', DEFAULT_PARAMS)).toBe(true);
    // The default garrison stays home for waves 21-25.
    expect(plan.a0?.B).toBeNull();
  });

  it("moves only that member's squads when it is one member's best", async () => {
    const start: Plan = { b1: { A: 'c', B: null } };
    const plan = await optimize(MEMBERS, start, DEFAULT_PARAMS, { kind: 'member', id: 'a' });
    expect(plan.b1).toEqual({ A: 'c', B: null });
    expect(plan.b2).toBeUndefined();
  });

  it('keeps a locked squad home', async () => {
    const plan = await optimize(
      MEMBERS,
      {},
      DEFAULT_PARAMS,
      { kind: 'alliance' },
      {
        locked: new Set(['a0']),
      },
    );
    expect(plan.a0).toEqual({ A: null, B: null });
  });

  it('lets every member take their own best in turn', async () => {
    const plan = await eachForThemselves(MEMBERS, {}, DEFAULT_PARAMS);
    const e = evaluate(MEMBERS, plan, DEFAULT_PARAMS);
    expect(e.total).toBeGreaterThan(evaluate(MEMBERS, {}, DEFAULT_PARAMS).total);
  });
});

const squad = (id: string, cp: number, extra: Partial<Squad> = {}): Squad => ({
  id,
  cp,
  heroes: [],
  ...extra,
});

const guest = (cp: number, extra: Partial<Guest> = {}): Guest => ({
  squad: squad('g', cp),
  owner: MEMBERS[0] as Member,
  f: 1,
  arrive: 0,
  dist: 0,
  speed: 0.6,
  recall: null,
  ...extra,
});

describe('a city wave by wave (0394)', () => {
  const P = DEFAULT_PARAMS;
  const T = P.waveSeconds;

  it('starts the garrison whole every wave', () => {
    const run = runCity(0.6, [], 0, 25, P);
    run.holds.forEach((p, i) => {
      expect(p).toBeCloseTo(pClear((0.6 * 1e9) / (P.waves[i]?.zombieCp ?? 1), P), 12);
    });
  });

  it('wears a reinforcement down by what each wave costs, and it stays lost', () => {
    const run = runCity(1, [guest(0.5)], 0, 2, P);
    const ratio = (w: number) => (1.5 * 1e9) / (P.waves[w]?.zombieCp ?? 1);
    // Strong enough over waves 1-2 to lose only a sliver, and keep the loss.
    const after1 = 1 - wearOf(ratio(0), P);
    expect(run.end[0]?.f).toBeGreaterThan(0.9);
    expect(run.end[0]?.f).toBeLessThan(after1);
    expect(wearOf(1, P)).toBeCloseTo(0.77, 2);
  });

  it('sends a beaten squad home at the flat speed and back out whole', () => {
    // Wave 21 against a city a tenth its CP: beaten at once.
    const run = runCity(0.1, [guest(0.2, { dist: 9 })], 20, 1, P);
    expect(run.beaten).toEqual([1]);
    expect(run.end[0]?.f).toBe(1);
    const start = 20 * T;
    const leaves = start + Math.min(P.beatenAt, run.lastBattle);
    expect(run.end[0]?.arrive).toBeCloseTo(leaves + 9 / P.beatenSpeed + P.resendDelay + 9 / 0.6, 9);
  });

  it('calls a squad home early only when asked, after its battle', () => {
    const stay = runCity(0.9, [guest(0.5)], 15, 5, P);
    const back = runCity(0.9, [guest(0.5, { recall: 0.8 })], 15, 5, P);
    expect(stay.recalled).toEqual([0]);
    expect(back.recalled[0]).toBeGreaterThan(0);
  });

  it('pays a squad that arrives during a battle for the part it fights, none after', () => {
    const start = 10 * T;
    const onTime = runCity(0.2, [guest(0.2, { arrive: start })], 10, 1, P);
    const midway = runCity(0.2, [guest(0.2, { arrive: start + 3 })], 10, 1, P);
    const after = runCity(0.2, [guest(0.2, { arrive: start + T - 1 })], 10, 1, P);
    expect(midway.points[0]).toBeGreaterThan(0);
    expect(midway.points[0]).toBeLessThan(onTime.points[0] ?? 0);
    expect(after.points[0]).toBe(0);
  });

  it('never calls a late squad home before it has arrived', () => {
    // Wave 21 starts at 1808 s; the squad gets there at 1853, after the
    // battle the garrison alone would have fought.
    const run = runCity(0.01, [guest(0.5, { arrive: 1853, dist: 1, recall: 0.8 })], 20, 1, P);
    if ((run.recalled[0] ?? 0) > 0) {
      expect(run.end[0]?.arrive).toBeGreaterThan(1853);
    }
    expect(run.end[0]?.arrive).toBeGreaterThanOrEqual(1853);
  });

  it("walks at the squad's own speed, else the member's, else the default", () => {
    const m = { ...(MEMBERS[1] as Member), speed: 0.5 };
    expect(speedOf(m, squad('x', 1, { speed: 0.9 }), P)).toBe(0.9);
    expect(speedOf(m, squad('x', 1), P)).toBe(0.5);
    expect(speedOf({ ...m, speed: null }, squad('x', 1), P)).toBe(P.defaultSpeed);
  });
});

describe('siege route review', () => {
  const placed = MEMBERS.map((m) => ({
    ...m,
    pos: m.id === 'a' ? 438405 : m.id === 'c' ? 438469 : null,
  }));
  const check = (plan: Plan, saved: Plan | null = null) =>
    reviewRoutes(placed, plan, evaluate(placed, plan, DEFAULT_PARAMS), saved);

  it('distinguishes a missing origin, a missing destination and the same route across phases', () => {
    const plan: Plan = {
      a1: { A: 'b', B: 'b' }, // no destination position, one route
      b1: { A: 'a', B: 'c' }, // no origin position, two routes
      c1: { A: 'a', B: null },
    };
    const review = check(plan, plan);
    expect(review.missingRoutes).toBe(3);
    expect(review.issues.get('a1')?.missing).toEqual(['A', 'B']);
    expect(review.changed.size).toBe(0);
    expect(evaluate(placed, review.knownPlan, DEFAULT_PARAMS)).toEqual(
      evaluate(placed, { c1: { A: 'a', B: null } }, DEFAULT_PARAMS),
    );
    expect(plan.b1?.B).toBe('c');
  });

  it('returns only the affected phase home and suppresses a partial travel time', () => {
    const review = check({ a1: { A: 'b', B: 'c', recall: 0.6 } });
    expect(review.knownPlan.a1).toEqual({ A: null, B: 'c', recall: 0.6 });
    expect(review.issues.get('a1')).toMatchObject({ missing: ['A'], lateSeconds: null });
    expect(review.lateCount).toBe(0);
  });

  it('reproduces the 64-tile comparison and flags a verified late arrival', () => {
    const plan: Plan = { a1: { A: null, B: 'c' } };
    const missing = evaluate(MEMBERS, plan, DEFAULT_PARAMS);
    const review = reviewRoutes(MEMBERS, plan, missing);
    expect(review.missingRoutes).toBe(1);
    expect(evaluate(MEMBERS, review.knownPlan, DEFAULT_PARAMS).total).toBe(
      evaluate(MEMBERS, {}, DEFAULT_PARAMS).total,
    );
    const known = evaluate(placed, plan, DEFAULT_PARAMS);
    const checked = check(plan);
    expect(checked.missingRoutes).toBe(0);
    expect(checked.lateCount).toBe(1);
    expect(checked.issues.get('a1')?.lateSeconds).toBeCloseTo(20.6, 1);
    expect(known.members.a?.switches.a1?.seconds).toBeCloseTo(100);
    expect(Math.round(missing.total - known.total)).toBe(157580);
  });

  it('counts recalled, reassigned and retired orders once, ignoring empty entries', () => {
    const review = check(
      { a1: { A: 'c', B: null, recall: 0.6 }, b1: { A: null, B: null }, a2: { A: null, B: 'c' } },
      { a1: { A: 'c', B: null }, c1: { A: 'a', B: 'a' }, a2: { A: 'b', B: null } },
    );
    expect(review.changed).toEqual(new Set(['a1', 'a2', 'c1']));
  });
});

describe('walking between the phases (0394)', () => {
  // Strong at 404,438; Mid 2 tiles north; Weak 10 tiles east.
  const placed: Member[] = MEMBERS.map((m) => ({
    ...m,
    pos: { a: 438405, b: 440405, c: 438415, d: null }[m.id] ?? null,
  }));

  it('walks a squad that changes city home and out again after wave 20', () => {
    const P = DEFAULT_PARAMS;
    const e = evaluate(placed, { a1: { A: 'c', B: 'b' } }, P);
    const walk = e.members.a?.switches.a1;
    expect(walk?.seconds).toBeCloseTo(
      (10 * P.homeBoost) / P.defaultSpeed + P.resendDelay + 2 / P.defaultSpeed,
      9,
    );
    // A short walk fits in the gap before wave 21; a long one does not.
    expect(walk?.late).toBeLessThan(0);
    const far = evaluate(
      placed.map((m) => (m.id === 'b' ? { ...m, pos: 470405 } : m)),
      { a1: { A: 'c', B: 'b' } },
      P,
    );
    expect(far.members.a?.switches.a1?.late).toBeGreaterThan(0);
  });

  it('costs nothing for a squad that stays where it is', () => {
    const e = evaluate(placed, { a1: { A: 'c', B: 'c' } }, DEFAULT_PARAMS);
    expect(e.members.a?.switches).toEqual({});
  });

  it('walks a squad home in waves 1-20 straight out from home', () => {
    const e = evaluate(placed, { a2: { A: null, B: 'c' } }, DEFAULT_PARAMS);
    expect(e.members.a?.switches.a2?.seconds).toBeCloseTo(10 / DEFAULT_PARAMS.defaultSpeed, 9);
  });

  it('keeps a squad walking home out of the garrison until it gets there', () => {
    const P = DEFAULT_PARAMS;
    // Strong's Rosa-sized squad at a city 300 tiles off in waves 1-20, home for 21-25.
    const far = placed.map((m) => (m.id === 'c' ? { ...m, pos: 438105 } : m));
    const away = evaluate(far, { a1: { A: 'c', B: null } }, P);
    const walk = away.members.a?.switches.a1;
    expect(walk?.seconds).toBeCloseTo((300 / P.defaultSpeed) * P.homeBoost, 6);
    expect(walk?.late).toBeGreaterThan(4 * P.waveSeconds);
    // Waves 21-25 are fought as if it were still out.
    const out = evaluate(far, { a1: { A: 'c', B: 'c' } }, P);
    const home = evaluate(far, { a1: { A: null, B: null } }, P);
    expect(away.members.a?.holds.slice(20)).toEqual(
      home.members.a?.holds.slice(20).map((_, i) => out.members.a?.holds[20 + i]),
    );
    // Next door, it is home before wave 21 and defends all five.
    const near = evaluate(placed, { a1: { A: 'b', B: null } }, P);
    expect(near.members.a?.switches.a1?.late).toBeLessThan(0);
    expect(near.members.a?.holds.slice(20)).toEqual(home.members.a?.holds.slice(20));
  });

  it('earns less at a far city than at a near one, all else equal', () => {
    const near = evaluate(placed, { b1: { A: 'a', B: 'a' } }, DEFAULT_PARAMS);
    const far = evaluate(
      placed.map((m) => (m.id === 'b' ? { ...m, pos: 470405 } : m)),
      { b1: { A: 'a', B: 'a' } },
      DEFAULT_PARAMS,
    );
    expect(far.members.b?.reinforce ?? 0).toBeLessThanOrEqual(near.members.b?.reinforce ?? 0);
  });
});

describe('teams and calling back (0394)', () => {
  const teams = new Map([
    ['a', 1],
    ['c', 1],
    ['b', 2],
  ]);

  it('lists only team-mates as targets for a member in a team', () => {
    expect(targetsFor(MEMBERS[0] as Member, MEMBERS, teams)).toEqual(['c']);
    expect(targetsFor(MEMBERS[0] as Member, MEMBERS)).toEqual(['b', 'c']);
  });

  it('never sends a squad across teams', async () => {
    const plan = await optimize(MEMBERS, {}, DEFAULT_PARAMS, { kind: 'alliance' }, { teams });
    const byOwner = new Map(MEMBERS.flatMap((m) => m.squads.map((q) => [q.id, m.id] as const)));
    for (const [id, entry] of Object.entries(plan)) {
      const owner = teams.get(byOwner.get(id) ?? '');
      for (const target of [entry.A, entry.B]) {
        if (target !== null) {
          expect(teams.get(target)).toBe(owner);
        }
      }
    }
  });

  it('compares staying until beaten with each call-back point', () => {
    const plan: Plan = { a1: { A: 'c', B: 'c', recall: 0.6 } };
    const rows = recallCompare(MEMBERS, plan, DEFAULT_PARAMS, 'a');
    expect(rows.map((r) => r.recall)).toEqual([...RECALLS]);
    const stay = evaluate(MEMBERS, { a1: { A: 'c', B: 'c' } }, DEFAULT_PARAMS);
    expect(rows[0]?.total).toBeCloseTo(stay.members.a?.total ?? 0, 9);
    expect(recallCompare(MEMBERS, plan, DEFAULT_PARAMS, 'nobody')).toEqual([]);
  });
});
