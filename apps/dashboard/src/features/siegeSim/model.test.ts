import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PARAMS,
  type Member,
  type Plan,
  eachForThemselves,
  evaluate,
  garrisonFor,
  guardOk,
  holdCurve,
  keeperOf,
  optimize,
  pClear,
  sentSet,
  switchOf,
  tiles,
  walkGuardOk,
  walkSeconds,
} from './model';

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
  // Pinned against the engine the 2026-12-10 analysis ran (sim.js), so the
  // port cannot drift from the back-test it was checked by.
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
    expect(e.total).toBeCloseTo(3110444.3301750803, 4);
    expect(e.members.a?.total).toBeCloseTo(1281251.334819763, 4);
    expect(e.members.b?.total).toBeCloseTo(919337.3000544494, 4);
    expect(e.members.c?.total).toBeCloseTo(909855.6953008679, 4);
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
  it('finds the plan the original engine found for the alliance', async () => {
    const plan = await optimize(MEMBERS, {}, DEFAULT_PARAMS, { kind: 'alliance' });
    expect(plan).toMatchObject({
      a0: { A: 'c', B: null },
      a1: { A: 'b', B: null },
      a2: { A: null, B: 'c' },
      b1: { A: 'a', B: null },
      b2: { A: 'a', B: null },
      c1: { A: null, B: 'b' },
    });
    expect(evaluate(MEMBERS, plan, DEFAULT_PARAMS).total).toBeCloseTo(3433945.061838703, 4);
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

describe('the walk between the phases (0386)', () => {
  // Strong at (424, 441), Weak 25.18 tiles away at (399, 438), Mid far off at
  // (99, 138): about 445 tiles from Strong.
  const placed: Member[] = MEMBERS.map((m) =>
    m.id === 'a'
      ? { ...m, pos: 441425, pace: 0.8 }
      : m.id === 'c'
        ? { ...m, pos: 438400 }
        : m.id === 'b'
          ? { ...m, pos: 138100 }
          : m,
  );
  const byId = new Map(placed.map((m) => [m.id, m]));
  const strong = placed[0] as Member;

  it('measures tiles between map points and walks them at the reinforcement pace', () => {
    expect(tiles(441425, 438400)).toBeCloseTo(25.179, 3);
    // 25.18 tiles x 0.8 s (Strong's join pace) x 1.35 (a reinforcement is slower).
    expect(walkSeconds(strong, 441425, 438400, DEFAULT_PARAMS)).toBeCloseTo(27.19, 2);
    // Unknown pace: the default 0.83.
    expect(walkSeconds({ ...strong, pace: null }, 441425, 438400, DEFAULT_PARAMS)).toBeCloseTo(
      28.21,
      2,
    );
    expect(walkSeconds(strong, null, 438400, DEFAULT_PARAMS)).toBe(0);
  });

  it('costs nothing for a squad that stays, or a walk inside the gap between waves', () => {
    expect(switchOf(strong, { A: 'c', B: 'c' }, byId, DEFAULT_PARAMS)).toEqual({
      seconds: 0,
      missed: 0,
    });
    // Home, then to Weak: 27 s, inside the 90 between waves 20 and 21.
    const near = switchOf(strong, { A: null, B: 'c' }, byId, DEFAULT_PARAMS);
    expect(near.seconds).toBeCloseTo(27.19, 2);
    expect(near.missed).toBe(0);
  });

  it('makes a long walk leave early: back home from Weak, out to the far city', () => {
    const far = switchOf(strong, { A: 'c', B: 'b' }, byId, DEFAULT_PARAMS);
    // 27 s home, then about 480 s out: 507 s, so it leaves 5 waves early.
    expect(far.seconds).toBeGreaterThan(500);
    expect(far.missed).toBe(Math.ceil((far.seconds - 90) / 90));
    expect(switchOf(strong, { A: 'c', B: 'b' }, new Map(), DEFAULT_PARAMS).missed).toBe(0);
  });

  it('takes the squad out of its phase-A city for the waves it leaves early', () => {
    const plan: Plan = { a1: { A: 'c', B: 'b' } };
    const walked = evaluate(placed, plan, DEFAULT_PARAMS);
    const instant = evaluate(MEMBERS, plan, DEFAULT_PARAMS);
    const missed = switchOf(strong, plan.a1, byId, DEFAULT_PARAMS).missed;
    // Weak keeps the squad for waves 1..20-missed, then loses it.
    const weak = (e: typeof walked) => e.members.c?.holds ?? [];
    expect(weak(walked).slice(0, 20 - missed)).toEqual(weak(instant).slice(0, 20 - missed));
    expect(weak(walked)[19]).toBeLessThan(weak(instant)[19] ?? 0);
    expect(walked.members.c?.holds).toHaveLength(25);
    // Fewer waves fought there: fewer reinforcement points for Strong.
    expect(walked.members.a?.reinforce).toBeLessThan(instant.members.a?.reinforce ?? 0);
    // One entry per city the squad stood in, however many segments.
    expect(walked.members.a?.given.map((g) => [g.phase, g.to])).toEqual([
      ['A', 'c'],
      ['B', 'b'],
    ]);
  });

  it('leaves its owner short while a squad that was home walks out early', () => {
    const plan: Plan = { a1: { A: null, B: 'b' } };
    const walked = evaluate(placed, plan, DEFAULT_PARAMS);
    const instant = evaluate(MEMBERS, plan, DEFAULT_PARAMS);
    expect(switchOf(strong, plan.a1, byId, DEFAULT_PARAMS).missed).toBeGreaterThan(0);
    expect(walked.members.a?.own).toBeLessThanOrEqual(instant.members.a?.own ?? 0);
    expect(walked.members.a?.holds[19]).toBeLessThan(instant.members.a?.holds[19] ?? 0);
  });
});

describe('the burn guard and the walk (0386)', () => {
  // Home at (424, 441); a weak city 100 tiles north at (424, 341): 100 tiles x
  // 0.83 s x 1.35 = 112 s, so a squad home in phase A bound there leaves one
  // wave early, and wave 20 is fought with the garrison it leaves behind.
  const home: Member = {
    id: 'h',
    name: 'Home',
    gFull: 0.5,
    gOut: 0.2,
    maxOut: 3,
    pos: 441425,
    squads: [{ id: 'h1', cp: 0.5, heroes: [] }],
  };
  const far: Member = {
    id: 'w',
    name: 'Far',
    gFull: 0.01,
    gOut: 0.01,
    maxOut: 3,
    pos: 341425,
    squads: [],
  };
  const members = [home, far];
  const byId = new Map(members.map((m) => [m.id, m]));

  it('sees phase A short a squad that leaves early, where guardOk cannot', () => {
    const plan: Plan = { h1: { A: null, B: 'w' } };
    expect(switchOf(home, plan.h1, byId, DEFAULT_PARAMS).missed).toBe(1);
    expect(guardOk(home, sentSet(home, plan, 'A'), 'A', DEFAULT_PARAMS)).toBe(true);
    expect(walkGuardOk(home, plan, byId, DEFAULT_PARAMS)).toBe(false);
    // The squad's walk is the problem: without a city, no walk, no breach.
    expect(walkGuardOk({ ...home, pos: null }, plan, byId, DEFAULT_PARAMS)).toBe(true);
    // Guard off: nothing to keep.
    expect(walkGuardOk(home, plan, byId, { ...DEFAULT_PARAMS, guard: 0 })).toBe(true);
  });

  it('keeps the optimizer from walking a squad out under the guard', async () => {
    const plan = await optimize(members, {}, DEFAULT_PARAMS, { kind: 'alliance' });
    expect(walkGuardOk(home, plan, byId, DEFAULT_PARAMS)).toBe(true);
    const e = evaluate(members, plan, DEFAULT_PARAMS);
    const alone = evaluate(members, {}, DEFAULT_PARAMS);
    // Wave 20 held alone above the guard; it still does.
    expect(alone.members.h?.holds[19]).toBeGreaterThanOrEqual(DEFAULT_PARAMS.guard);
    expect(e.members.h?.holds[19]).toBeGreaterThanOrEqual(DEFAULT_PARAMS.guard - 1e-9);
  });
});
