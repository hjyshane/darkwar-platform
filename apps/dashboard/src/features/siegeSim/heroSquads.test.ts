import { describe, expect, it } from 'vitest';
import type { Hero } from '../../lib/heroes';
import type { GameLineup, GameMember } from './data';
import { squadCpOf } from './gameData';
import {
  bestFromHeroes,
  heroPool,
  lineupCount,
  lineupCp,
  memberWith,
  referenceOf,
  starts,
  todayOf,
} from './heroSquads';
import { DEFAULT_PARAMS, type Member, PHASES, capOf, evaluate, guardOk, sentSet } from './model';

// Heroes 1-20, three classes in turn, named H1..H20.
const CATALOGUE = new Map<number, Hero>(
  Array.from({ length: 24 }, (_, i) => [
    i + 1,
    { hero_id: i + 1, name: `H${i + 1}`, troop_class: (i % 3) + 1, grade: 3, notes: '' },
  ]),
);
/** Strongest first: hero 1 has 6.0M, hero 20 has 2.2M. */
const powerOf = (id: number) => 6_200_000 - id * 200_000;

function lineup(ids: number[], factor: number, seen: string, power = powerOf): GameLineup {
  return {
    heroes: ids.map((id) => ({ hero_id: id, star: 5, power: power(id) })),
    units: null,
    troop_factor: factor,
    seen_at: `${seen}T12:00:00Z`,
  };
}

function row(patch: Partial<GameMember> = {}): GameMember {
  return {
    gameUid: 1001,
    name: 'Me',
    cityPos: null,
    joinPace: null,
    joinLegs: 0,
    maxAtOnce: null,
    fourAtOnceAt: null,
    passUntil: null,
    garrison: {
      power: 900_000_000,
      seenAt: '2026-12-10T10:00:00Z',
      heroes: [1, 2, 3, 4, 5].map((id) => ({ hero_id: id, star: 5, power: powerOf(id) })),
    },
    lineups: [
      lineup([6, 7, 8, 9, 10], 420, '2026-12-14'),
      lineup([11, 12, 13, 14, 15], 380, '2026-12-13'),
      lineup([16, 17, 18, 19, 20], 330, '2026-12-12'),
    ],
    ...patch,
  };
}

/** The same with one deck hero's power not carried, as before 0417. */
function deckless(id: number): GameMember {
  const base = row();
  const garrison = base.garrison as NonNullable<GameMember['garrison']>;
  return {
    ...base,
    garrison: {
      ...garrison,
      heroes: garrison.heroes.map((h) => (h.hero_id === id ? { hero_id: id, star: h.star } : h)),
    },
  };
}

const names = (ids: number[]) => ids.map((id) => `H${id}`);

/** Me, with today's squads as `row()` shows them, and three cities to help. */
function alliance(patch: Partial<Member> = {}): Member[] {
  const me: Member = {
    id: 'me',
    name: 'Me',
    gameUid: 1001,
    gFull: 0.9,
    gOut: 0.585,
    maxOut: 3,
    garrisonHeroes: names([1, 2, 3, 4, 5]),
    squads: [
      { id: 's1', cp: 0.25, heroes: names([6, 7, 8, 9, 10]) },
      { id: 's2', cp: 0.2, heroes: names([11, 12, 13, 14, 15]) },
      { id: 's3', cp: 0.15, heroes: names([16, 17, 18, 19, 20]) },
    ],
    ...patch,
  };
  const other = (id: string, gFull: number): Member => ({
    id,
    name: id,
    gFull,
    gOut: gFull,
    maxOut: 3,
    squads: [],
  });
  return [me, other('strong', 2.4), other('middle', 0.6), other('weak', 0.1)];
}
const me = (members: Member[]) => members[0] as Member;

describe('the hero pool', () => {
  it('has every hero seen, each at its newest power, strongest first', () => {
    const pool = heroPool(
      row({
        lineups: [
          lineup([6, 7, 8, 9, 10], 420, '2026-12-14'),
          // An older march of hero 6, weaker then: its newest power counts.
          lineup([6, 11, 12, 13, 14], 380, '2026-11-01', () => 1_000_000),
        ],
      }),
      CATALOGUE,
    );
    expect(pool.heroes.map((h) => h.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
    expect(pool.heroes.find((h) => h.id === 6)).toMatchObject({
      name: 'H6',
      power: powerOf(6),
      seen: '2026-12-14',
      source: 'rally',
      troopClass: 3,
    });
    expect(pool.heroes[0]).toMatchObject({ source: 'arena', seen: '2026-12-10' });
  });

  it('takes the later of two powers seen on one day, whichever read it was', () => {
    const at = (arena: string, rally: string) => {
      const base = row();
      const garrison = base.garrison as NonNullable<GameMember['garrison']>;
      const pool = heroPool(
        {
          ...base,
          garrison: { ...garrison, seenAt: arena },
          lineups: [
            { ...lineup([1, 6, 7, 8, 9], 420, '2026-12-10', () => 5_000_000), seen_at: rally },
          ],
        },
        CATALOGUE,
      );
      return pool.heroes.find((h) => h.id === 1);
    };
    // As the read writes them: fractions of a second or none, with an offset.
    expect(at('2026-12-10T18:30:00.25+00:00', '2026-12-10T09:00:00+00:00')).toMatchObject({
      power: powerOf(1),
      seen: '2026-12-10',
      source: 'arena',
    });
    expect(at('2026-12-10T09:00:00.25+00:00', '2026-12-10T18:30:00+00:00')).toMatchObject({
      power: 5_000_000,
      seen: '2026-12-10',
      source: 'rally',
    });
  });

  it('names the deck heroes it has no power for, as before 0417', () => {
    const before = row();
    const garrison = before.garrison as NonNullable<GameMember['garrison']>;
    const pool = heroPool(
      {
        ...before,
        garrison: { ...garrison, heroes: [1, 2, 3, 4, 6].map((id) => ({ hero_id: id, star: 5 })) },
      },
      CATALOGUE,
    );
    // Hero 6 marched in a rally, so its power is known from there.
    expect(pool.unknown).toEqual(names([1, 2, 3, 4]));
    expect(pool.heroes.some((h) => h.id === 1)).toBe(false);
  });

  it('takes the reader’s changes: a typed power, a hero added, one left out', () => {
    const pool = heroPool(row(), CATALOGUE, { 6: 9_000_000, 21: 3_000_000, 7: null });
    expect(pool.heroes[0]).toMatchObject({ id: 6, power: 9_000_000, source: 'manual' });
    expect(pool.heroes.find((h) => h.id === 21)).toMatchObject({ source: 'manual' });
    expect(pool.heroes.some((h) => h.id === 7)).toBe(false);
    expect(pool.leftOut.map((h) => h.id)).toEqual([7]);
  });

  it('reads the player’s own level off their lineups, not off typed powers', () => {
    const pool = heroPool(row(), CATALOGUE);
    expect(pool.readings).toBe(3);
    expect(heroPool(row(), CATALOGUE, { 6: 9_000_000 }).level).toBe(pool.level);
    // Nobody's lineup to read: the middle player's level, and it says so.
    const none = heroPool(row({ lineups: [] }), CATALOGUE);
    expect(none.readings).toBe(0);
    expect(none.level).toBeLessThan(0);
  });
});

describe('what five heroes are worth', () => {
  it('gives a player’s only lineup back at the factor it marched with', () => {
    const only = row({ lineups: [lineup([6, 7, 8, 9, 10], 420, '2026-12-14')] });
    const pool = heroPool(only, CATALOGUE);
    const five = pool.heroes.filter((h) => h.id >= 6);
    expect(lineupCp(five, pool.level, DEFAULT_PARAMS)).toBeCloseTo(
      squadCpOf(420, DEFAULT_PARAMS) ?? 0,
      3,
    );
  });

  it('is more for stronger heroes and for one class, and nothing for none', () => {
    const five = (power: number, classes: (number | null)[]) =>
      classes.map((troopClass) => ({ power, troopClass }));
    const level = Math.log(0.045);
    const cp = (h: ReturnType<typeof five>) => lineupCp(h, level, DEFAULT_PARAMS);
    const mixed = cp(five(5e6, [1, 1, 2, 2, 3]));
    expect(cp(five(6e6, [1, 1, 2, 2, 3]))).toBeGreaterThan(mixed);
    expect(cp(five(5e6, [1, 1, 1, 1, 1]))).toBeGreaterThan(mixed);
    // One class unknown: no bonus rather than a guessed one.
    expect(cp(five(5e6, [1, 1, 1, 1, null]))).toBe(mixed);
    expect(cp([])).toBe(0);
  });
});

describe('the garrison a new lineup is measured against', () => {
  const pool = heroPool(row(), CATALOGUE);

  it('is today’s deck, and the city moves by the ratio to it', () => {
    const member = me(alliance());
    const reference = referenceOf(member, pool, DEFAULT_PARAMS);
    expect(reference).toMatchObject({ fixedDeck: false, deck: names([1, 2, 3, 4, 5]) });
    const by = (ids: number[]) => pool.heroes.filter((h) => ids.includes(h.id));
    const same = memberWith(
      member,
      [by([1, 2, 3, 4, 5]), by([6, 7, 8, 9, 10])],
      pool,
      reference,
      DEFAULT_PARAMS,
    );
    expect(same).toMatchObject({ gFull: 0.9, gOut: 0.585, guardFull: 0.9 });
    expect(same.squads.map((q) => q.home === true)).toEqual([true, false]);
    const weaker = memberWith(
      member,
      [by([16, 17, 18, 19, 20]), by([1, 2, 3, 4, 5])],
      pool,
      reference,
      DEFAULT_PARAMS,
    );
    expect(weaker.gFull).toBeLessThan(0.6);
    // The guard still asks for what the city holds today: wave 22 held at 0.9G
    // is not, at this. Measured against itself the weak garrison would pass.
    expect(weaker.guardFull).toBe(0.9);
    expect(guardOk(weaker, new Set(), 'B', DEFAULT_PARAMS)).toBe(false);
    const { guardFull: _today, ...itself } = weaker;
    expect(guardOk(itself, new Set(), 'B', DEFAULT_PARAMS)).toBe(true);
  });

  it('stays as it is when a deck hero has no known power', () => {
    const half = heroPool(deckless(1), CATALOGUE);
    const reference = referenceOf(me(alliance()), half, DEFAULT_PARAMS);
    expect(reference.fixedDeck).toBe(true);
    // Heroes 6-20 only (2-5 stay in the deck): three squads, no garrison.
    expect(lineupCount(me(alliance()), half, reference)).toBe(3);
  });

  it('is still today’s deck with one of its heroes left out of the search', () => {
    const without = heroPool(row(), CATALOGUE, { 1: null });
    const reference = referenceOf(me(alliance()), without, DEFAULT_PARAMS);
    expect(reference.fixedDeck).toBe(false);
    expect(reference.deckCp).toBe(referenceOf(me(alliance()), pool, DEFAULT_PARAMS).deckCp);
  });

  it('is the five strongest when no deck is on record', () => {
    const { garrisonHeroes: _none, ...bare } = me(alliance());
    expect(referenceOf(bare, pool, DEFAULT_PARAMS).deck).toEqual(names([1, 2, 3, 4, 5]));
  });
});

describe('where the search starts', () => {
  const heroes = heroPool(row(), CATALOGUE).heroes;

  it('uses each hero once, with today’s deck at home first', () => {
    const found = starts(heroes, 4, names([2, 4, 6, 8, 10]));
    expect(found.length).toBeGreaterThan(4);
    expect(found[0]?.[0]?.map((h) => h.id)).toEqual([2, 4, 6, 8, 10]);
    for (const lineups of found) {
      const ids = lineups.flat().map((h) => h.id);
      expect(ids).toHaveLength(20);
      expect(new Set(ids).size).toBe(20);
      expect(lineups.every((l) => l.length === 5)).toBe(true);
    }
  });

  it('has nowhere to start without the heroes', () => {
    expect(starts(heroes.slice(0, 9), 2)).toEqual([]);
    expect(starts(heroes, 0)).toEqual([]);
  });
});

describe('the search', () => {
  const pool = heroPool(row(), CATALOGUE);

  it('finds legal lineups that score at least what today’s do', async () => {
    const members = alliance();
    const steps: number[] = [];
    const { best, today } = await bestFromHeroes(members, {}, DEFAULT_PARAMS, 'me', pool, {
      onStep: (done, of) => {
        steps.push(done / of);
      },
    });
    expect(today).not.toBeNull();
    expect(best).not.toBeNull();
    if (best === null || today === null) {
      return;
    }
    expect(best.total).toBeGreaterThanOrEqual(today.total);
    const heroes = best.member.squads.flatMap((q) => q.heroes);
    expect(new Set(heroes).size).toBe(heroes.length);
    expect(best.member.squads.filter((q) => q.home)).toHaveLength(1);
    for (const phase of PHASES) {
      const sent = sentSet(best.member, best.plan, phase);
      expect(sent.size).toBeLessThanOrEqual(capOf(best.member));
      expect(guardOk(best.member, sent, phase, DEFAULT_PARAMS)).toBe(true);
    }
    expect(Math.max(...steps)).toBeLessThanOrEqual(1);
  });

  it('improves on squads that leave strong heroes at home', async () => {
    // Today: one squad of the five weakest, while heroes 6-15 stand idle.
    const members = alliance({
      squads: [{ id: 's3', cp: 0.15, heroes: names([16, 17, 18, 19, 20]) }],
    });
    const { best, today } = await bestFromHeroes(members, {}, DEFAULT_PARAMS, 'me', pool);
    expect(best?.total ?? 0).toBeGreaterThan((today?.total ?? 0) * 1.02);
  });

  it('does without a hero that was left out', async () => {
    const members = alliance({
      squads: [{ id: 's3', cp: 0.15, heroes: names([16, 17, 18, 19, 20]) }],
    });
    const without = heroPool(row(), CATALOGUE, { 6: null });
    const { best, today } = await bestFromHeroes(members, {}, DEFAULT_PARAMS, 'me', without);
    expect(best?.total ?? 0).toBeGreaterThan(today?.total ?? 0);
    const used = best?.member.squads.flatMap((q) => q.heroes) ?? [];
    expect(used).toContain('H7');
    expect(used).not.toContain('H6');
  });

  it('keeps a deck it cannot cost out of the squads', async () => {
    const half = heroPool(deckless(1), CATALOGUE);
    const { best } = await bestFromHeroes(alliance(), {}, DEFAULT_PARAMS, 'me', half);
    const marching = best?.member.squads.flatMap((q) => q.heroes) ?? [];
    expect(marching.length).toBeGreaterThan(0);
    expect(marching.filter((n) => names([1, 2, 3, 4, 5]).includes(n))).toEqual([]);
    expect(best?.member).toMatchObject({ gFull: 0.9, garrisonHeroes: names([1, 2, 3, 4, 5]) });
  });

  it('leaves everybody else’s part of the plan alone', async () => {
    const members = alliance();
    const helper: Member = {
      id: 'helper',
      name: 'helper',
      gFull: 0.5,
      gOut: 0.4,
      maxOut: 3,
      squads: [{ id: 'h1', cp: 0.2, heroes: [] }],
    };
    const plan = { h1: { A: 'weak', B: 'me' }, s1: { A: 'weak', B: null } };
    const { best } = await bestFromHeroes([...members, helper], plan, DEFAULT_PARAMS, 'me', pool);
    expect(best?.plan.h1).toEqual(plan.h1);
  });

  it('builds squads for somebody with none on record', async () => {
    const members = alliance({ squads: [] });
    const pool = heroPool(row(), CATALOGUE);
    const { best, today } = await bestFromHeroes(members, {}, DEFAULT_PARAMS, 'me', pool);
    expect(today).toBeNull();
    expect(best?.member.squads.length).toBeGreaterThan(1);
    expect(best?.total).toBeGreaterThan(
      evaluate(members, {}, DEFAULT_PARAMS).members.me?.total ?? Number.POSITIVE_INFINITY,
    );
  });

  it('has nothing to say with too few heroes or an unknown garrison', async () => {
    const few = heroPool(row({ lineups: [], garrison: null }), CATALOGUE, { 1: 5e6 });
    const none = await bestFromHeroes(alliance({ squads: [] }), {}, DEFAULT_PARAMS, 'me', few);
    expect(none).toEqual({ best: null, today: null });
    const unknown = await bestFromHeroes(alliance({ gFull: null }), {}, DEFAULT_PARAMS, 'me', pool);
    expect(unknown).toEqual({ best: null, today: null });
  });
});

describe('today’s squads on the same scale', () => {
  it('are costed from their heroes, and unknown with a hero unknown', () => {
    const pool = heroPool(row(), CATALOGUE);
    const member = me(alliance());
    const reference = referenceOf(member, pool, DEFAULT_PARAMS);
    const today = todayOf(member, pool, reference, DEFAULT_PARAMS);
    // The deck can march too, as in the search.
    expect(today?.squads.map((q) => q.home === true)).toEqual([true, false, false, false]);
    expect(today?.squads.find((q) => q.id === 's1')?.cp).not.toBe(0.25);
    const missing = { ...member, squads: [{ id: 'x', cp: 1, heroes: ['Nobody'] }] };
    expect(todayOf(missing, pool, reference, DEFAULT_PARAMS)).toBeNull();
  });
});
