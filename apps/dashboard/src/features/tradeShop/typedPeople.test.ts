import { describe, expect, it, vi } from 'vitest';
import { SPOTS } from './geometry';
import { SHOPS } from './shops';
import { seatsOf, usualTeams } from './tradeShop';
import {
  type TypedPerson,
  type TypedPlan,
  boundedDraft,
  buildTeams,
  planFromJson,
  planToJson,
  withLevel,
  withoutPerson,
} from './typedPeople';

vi.mock('../../lib/supabase', () => ({ supabase: {} }));

const DEFAULTS = { level: 3, homeServer: 580 } as const;

const person = (n: number, power: number | null, leader = false): TypedPerson => ({
  id: `p${n}`,
  name: `P${n}`,
  power,
  leader,
});

function plan(people: TypedPerson[]): TypedPlan {
  return { ...DEFAULTS, people, draft: { teams: usualTeams(3, 580), seats: [] } };
}

const built = (p: TypedPlan): TypedPlan => ({ ...p, draft: { ...p.draft, seats: buildTeams(p) } });

describe('teams from typed people', () => {
  it('places everybody, with ticked leaders leading and the strongest away', () => {
    // Level 3: one team on 570, two on 580.
    const p = built(
      plan([
        person(1, 900, true),
        person(2, 800, true),
        person(3, 700, true),
        ...Array.from({ length: 9 }, (_, i) => person(i + 4, 600 - i * 10)),
      ]),
    );
    expect(p.draft.seats).toHaveLength(12);
    expect(new Set(p.draft.seats.map((s) => s.playerId)).size).toBe(12);
    expect(seatsOf(p.draft, 0).find((s) => s.isLeader)?.playerId).toBe('p1');
    expect(seatsOf(p.draft, 0).map((s) => s.playerId)).toEqual(['p1', 'p4', 'p5', 'p6']);
    expect(p.draft.seats.filter((s) => s.isLeader)).toHaveLength(3);
    // The leader stands on the first inner spot.
    expect(seatsOf(p.draft, 0)[0]).toMatchObject({ dx: SPOTS[0]?.x, dy: SPOTS[0]?.y });
  });

  it('leaves a team without a leader rather than naming one nobody ticked', () => {
    const p = built(plan([person(1, 900, true), person(2, 5000), person(3, 4000)]));
    expect(p.draft.seats.filter((s) => s.isLeader).map((s) => s.playerId)).toEqual(['p1']);
  });

  it('counts a person with no power as the weakest, and still places them', () => {
    const p = built(plan([person(1, null), person(2, 5)]));
    expect(p.draft.seats).toHaveLength(2);
  });

  it('has nobody share a spot, and the rest stand by', () => {
    const p = built({
      ...plan(Array.from({ length: 30 }, (_, i) => person(i + 1, i))),
      draft: { teams: [{ serverId: 580, label: '', shopX: null, shopY: null }], seats: [] },
    });
    const spots = p.draft.seats.filter((s) => s.dx !== null).map((s) => `${s.dx},${s.dy}`);
    expect(new Set(spots).size).toBe(24);
    expect(p.draft.seats.filter((s) => s.dx === null)).toHaveLength(6);
  });

  it('takes a removed person out of their team', () => {
    const p = withoutPerson(built(plan([person(1, 1), person(2, 2)])), 'p1');
    expect(p.draft.seats.map((s) => s.playerId)).toEqual(['p2']);
  });

  it('keeps only team numbers that a saved plan can hold', () => {
    const teams = [{ serverId: 1_234_567, label: '', shopX: -5, shopY: 123_456 }];
    const draft = boundedDraft({ teams, seats: [] });
    const p = { ...plan([]), draft };
    expect(planFromJson(planToJson(p), DEFAULTS)).toEqual(p);
  });

  it('lets go of the old level’s shops and keeps a typed coordinate', () => {
    const shop = SHOPS[3][0] as { x: number; y: number };
    const p: TypedPlan = {
      ...plan([]),
      draft: {
        teams: [
          { serverId: 580, label: '', shopX: shop.x, shopY: shop.y },
          { serverId: 580, label: '', shopX: 111, shopY: 222 },
        ],
        seats: [],
      },
    };
    expect(withLevel(p, 1).draft.teams.map((team) => team.shopX)).toEqual([null, 111]);
    // The tab of the level already open answers a click too.
    expect(withLevel(p, p.level)).toBe(p);
  });
});

describe('a stored merchant plan', () => {
  it('comes back as it was', () => {
    const p = built(plan([person(1, 9e8, true), person(2, null), person(3, 7)]));
    expect(planFromJson(JSON.parse(JSON.stringify(planToJson(p))), DEFAULTS)).toEqual(p);
  });

  it.each([null, 7, 'x', [], {}, { people: 'no', teams: {}, seats: [null, 3] }])(
    'survives %j',
    (value) => {
      expect(planFromJson(value, DEFAULTS)).toEqual({
        ...DEFAULTS,
        people: [],
        draft: { teams: [], seats: [] },
      });
    },
  );

  it('drops seats that cannot be', () => {
    const spot = { dx: SPOTS[0]?.x, dy: SPOTS[0]?.y };
    const p = planFromJson(
      {
        level: 9,
        homeServer: -1,
        people: [{ name: 'A' }, { name: 'B', power: 1e99 }, { name: 'C' }],
        teams: [{ serverId: 570, shopX: 1.5 }],
        seats: [
          { person: 0, team: 0, leader: true, ...spot },
          { person: 0, team: 0 },
          { person: 1, team: 0, leader: true, ...spot },
          { person: 2, team: 5 },
          { person: 77, team: 0 },
          { person: 2, team: 0, dx: 1, dy: 1 },
        ],
      },
      DEFAULTS,
    );
    expect(p).toMatchObject({ level: 3, homeServer: 580 });
    expect(p.people.every((x) => x.power === null)).toBe(true);
    expect(p.draft.teams[0]?.shopX).toBeNull();
    expect(p.draft.seats).toEqual([
      { playerId: 'p1', team: 0, isLeader: true, ...spot },
      { playerId: 'p2', team: 0, isLeader: false, dx: null, dy: null },
      { playerId: 'p3', team: 0, isLeader: false, dx: null, dy: null },
    ]);
  });

  it('stays under the size the database takes, full of long names', () => {
    const name = '漢'.repeat(40);
    const teams = Array.from({ length: 12 }, () => ({
      serverId: 580,
      label: name,
      shopX: 100,
      shopY: 100,
    }));
    const people = Array.from({ length: 120 }, (_, i) => ({ ...person(i + 1, 1e15), name }));
    const p = built({ ...plan(people), draft: { teams, seats: [] } });
    const bytes = new TextEncoder().encode(JSON.stringify(planToJson(p), null, 1)).length;
    expect(p.draft.seats).toHaveLength(120);
    expect(bytes).toBeLessThan(65_536);
  });
});
