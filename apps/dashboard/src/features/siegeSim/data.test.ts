import { describe, expect, it, vi } from 'vitest';

// The two reads and writes below go through this, not a server.
const db = vi.hoisted(() => ({ row: null as unknown, upserted: [] as unknown[] }));
vi.mock('../../lib/supabase', () => ({
  supabase: {
    from: () => ({
      select: () => ({ maybeSingle: async () => ({ data: db.row, error: null }) }),
      upsert: async (row: unknown) => {
        db.upserted.push(row);
        return { error: null };
      },
    }),
  },
}));

import {
  fetchSimData,
  ownEntryOf,
  paramsPatch,
  parseMembers,
  parseOwnEntry,
  parseParams,
  parsePlan,
  saveSimData,
} from './data';
import { DEFAULT_PARAMS } from './model';

const FILE = {
  source: 'iPhone journal 2026-12-10',
  members: [
    {
      id: 'm1',
      name: 'Alpha',
      gameUid: 9100000001000580,
      gFull: 2.38,
      gOut: 1.7,
      maxOut: 4,
      garrisonHeroes: ['Darian', 'Lan'],
      squads: [
        {
          id: 'm1s0',
          cp: 2.0,
          heroes: ['Darian'],
          home: true,
          source: 'siege',
          seen: '2026-12-10',
        },
        { id: 'm1s1', cp: '1.1', heroes: ['Rosa'], stars: [5, null] },
      ],
    },
    { name: 'Bravo', gFull: null, squads: [] },
  ],
};

describe('importing members', () => {
  it('reads a file with members, keeping what the plan needs', () => {
    const members = parseMembers(FILE);
    expect(members).toHaveLength(2);
    expect(members[0]).toMatchObject({
      id: 'm1',
      name: 'Alpha',
      gameUid: 9100000001000580,
      gFull: 2.38,
      gOut: 1.7,
      maxOut: 4,
      garrisonHeroes: ['Darian', 'Lan'],
    });
    expect(members[0]?.squads[0]).toMatchObject({
      home: true,
      source: 'siege',
      seen: '2026-12-10',
    });
    // A CP written as text still counts.
    expect(members[0]?.squads[1]?.cp).toBe(1.1);
    expect(members[0]?.squads[1]?.stars).toEqual([5, null]);
  });

  it('gives a member without an id one, and three squads out unless it says four', () => {
    const members = parseMembers(FILE);
    expect(members[1]).toMatchObject({ id: 'm2', name: 'Bravo', gFull: null, maxOut: 3 });
  });

  it('reads a bare list too', () => {
    expect(parseMembers(FILE.members)).toHaveLength(2);
  });

  it('refuses what a plan cannot run on, saying where', () => {
    expect(() => parseMembers({ nope: true })).toThrow('expected a list of members');
    expect(() => parseMembers([{ id: 'a', squads: [{ heroes: [] }] }])).toThrow(
      'member a: squad 1 has no CP',
    );
    expect(() => parseMembers([{ id: 'a' }, { id: 'a' }])).toThrow('member id a appears twice');
    // Squad ids key the plan across the whole alliance.
    expect(() =>
      parseMembers([
        { id: 'a', squads: [{ id: 's1', cp: 1 }] },
        { id: 'b', squads: [{ id: 's1', cp: 1 }] },
      ]),
    ).toThrow('squad id s1 appears twice');
    expect(() =>
      parseMembers([
        {
          id: 'a',
          squads: [
            { id: 's1', cp: 1 },
            { id: 's1', cp: 2 },
          ],
        },
      ]),
    ).toThrow('squad id s1 appears twice');
    // A generated id that collides with a given one is caught too.
    expect(() =>
      parseMembers([
        { id: 'a', squads: [{ cp: 1 }] },
        { id: 'b', squads: [{ id: 'as1', cp: 1 }] },
      ]),
    ).toThrow('squad id as1 appears twice');
  });
});

describe('a stored plan', () => {
  const members = parseMembers(FILE);

  it('keeps only squads that exist and targets that are members', () => {
    expect(
      parsePlan(
        { m1s1: { A: 'm2', B: 'gone' }, ghost: { A: 'm2', B: null }, m1s0: 'bad' },
        members,
      ),
    ).toEqual({ m1s1: { A: 'm2', B: null } });
  });

  it('is none when nothing was saved', () => {
    expect(parsePlan(null, members)).toBeNull();
  });

  it('keeps every well-formed entry when no members are given', () => {
    expect(parsePlan({ 'own-1': { A: 'm2', B: 7 }, m1s0: 'bad' })).toEqual({
      'own-1': { A: 'm2', B: null },
    });
  });

  it("survives the reload with a member's own squad in it (0390)", async () => {
    // Own squads are not in the saved members; the page prunes the plan once
    // they are laid over, so the read must not drop their entries first.
    db.row = {
      alliance_id: 'a1',
      members: FILE.members,
      params: {},
      plan: { 'own-1': { A: 'm2', B: null }, m1s1: { A: null, B: 'm2' } },
      source: null,
      updated_at: '2026-12-11T05:00:00Z',
    };
    expect((await fetchSimData()).plan).toEqual({
      'own-1': { A: 'm2', B: null },
      m1s1: { A: null, B: 'm2' },
    });
  });
});

describe('members as the row stores them (0390)', () => {
  it('keeps when four were seen out, and reads it back', () => {
    const [first] = parseMembers([{ ...FILE.members[0], fourAtOnce: '2026-12-02' }]);
    expect(first?.fourAtOnce).toBe('2026-12-02');
    const [odd] = parseMembers([{ ...FILE.members[0], fourAtOnce: 'yesterday' }]);
    expect(odd?.fourAtOnce).toBeUndefined();
  });

  it('leaves out the officers-only pass date and the own-squads mark', async () => {
    db.upserted = [];
    const [member] = parseMembers(FILE);
    await saveSimData('a1', {
      members: [{ ...(member as NonNullable<typeof member>), fourAtOnce: '2026-12-02' }].map(
        (m) => ({ ...m, passUntil: '2027-04-04', own: '2026-12-11' }),
      ),
    });
    const [row] = db.upserted as { members: Record<string, unknown>[] }[];
    expect(row?.members[0]).toMatchObject({ id: 'm1', fourAtOnce: '2026-12-02' });
    expect(row?.members[0]).not.toHaveProperty('passUntil');
    expect(row?.members[0]).not.toHaveProperty('own');
  });
});

describe('parameters', () => {
  it('are the defaults with the guard an officer set', () => {
    expect(parseParams(null)).toBe(DEFAULT_PARAMS);
    expect(parseParams({})).toEqual(DEFAULT_PARAMS);
    expect(parseParams({ guard: 0.8 }).guard).toBe(0.8);
    expect(parseParams({ guard: 7 })).toEqual(DEFAULT_PARAMS);
  });

  it('take a refit, value by value: a bad one keeps its default', () => {
    const params = parseParams({
      basePoints: 90000,
      pointsPerUnit: 0.009,
      reinforcePace: 'fast',
      maxReinforcements: 7.5,
      outShare: 3,
      clear: { a: 3, b: 2.5 },
      squadCp: { a: 8.4 },
      waves: [{ zombies: 1 }],
    });
    expect(params.basePoints).toBe(90000);
    expect(params.pointsPerUnit).toBe(0.009);
    expect(params.reinforcePace).toBe(DEFAULT_PARAMS.reinforcePace);
    expect(params.maxReinforcements).toBe(DEFAULT_PARAMS.maxReinforcements);
    expect(params.outShare).toBe(DEFAULT_PARAMS.outShare);
    expect(params.clear).toEqual({ a: 3, b: 2.5 });
    expect(params.squadCp).toEqual(DEFAULT_PARAMS.squadCp);
    expect(params.waves).toBe(DEFAULT_PARAMS.waves);
  });

  it('a refit survives a plan being saved: only what differs is stored', () => {
    expect(paramsPatch(DEFAULT_PARAMS)).toEqual({ guard: DEFAULT_PARAMS.guard });
    const refit = parseParams({ guard: 0.5, basePoints: 90000, clear: { a: 3, b: 2.5 } });
    const patch = paramsPatch(refit);
    expect(patch).toEqual({ guard: 0.5, basePoints: 90000, clear: { a: 3, b: 2.5 } });
    expect(parseParams(patch)).toEqual(refit);
    const waves = DEFAULT_PARAMS.waves.map((w) => ({ ...w, ownPoints: w.ownPoints + 1 }));
    expect(parseParams(paramsPatch(parseParams({ waves }))).waves).toEqual(waves);
  });
});

describe('members keep where they live', () => {
  it('city, pace and where the garrison figure came from survive a save', () => {
    const [member] = parseMembers([
      {
        id: 'a',
        gFull: 1,
        pos: 441425,
        pace: 0.83,
        garrisonSource: 'arena',
        garrisonSeen: '2026-12-04',
        squads: [],
      },
    ]);
    expect(member).toMatchObject({
      pos: 441425,
      pace: 0.83,
      garrisonSource: 'arena',
      garrisonSeen: '2026-12-04',
    });
    const [bad] = parseMembers([{ id: 'b', gFull: 1, pos: -3, pace: 0, squads: [] }]);
    expect(bad?.pos).toBeUndefined();
    expect(bad?.pace).toBeUndefined();
  });
});

describe("a member's own squads (0390)", () => {
  it('stores garrison, cap and squads, and reads them back', () => {
    const entry = ownEntryOf({
      id: 'm1',
      name: 'Me',
      gameUid: 1001,
      gFull: 2.4,
      gOut: 1.1,
      maxOut: 4,
      garrisonHeroes: ['Darian'],
      squads: [
        { id: 's1', cp: 1.1, heroes: ['Rosa'], source: 'rally', seen: '2026-12-01' },
        { id: 's2', cp: 2.0, heroes: ['Darian'], home: true },
      ],
    });
    // Only what the member says: no sources or days from elsewhere.
    expect(entry).toEqual({
      gFull: 2.4,
      gOut: 1.1,
      maxOut: 4,
      garrisonHeroes: ['Darian'],
      squads: [
        { id: 's1', cp: 1.1, heroes: ['Rosa'] },
        { id: 's2', cp: 2.0, heroes: ['Darian'], home: true },
      ],
    });
    expect(parseOwnEntry(entry, 'p1')).toMatchObject({
      gFull: 2.4,
      maxOut: 4,
      squads: [{ id: 's1' }, { id: 's2', home: true }],
    });
  });

  it('reads an odd cap as three, and refuses what is not an entry', () => {
    expect(parseOwnEntry({ maxOut: 7, squads: [] }, 'p1')).toMatchObject({
      gFull: null,
      maxOut: 3,
      squads: [],
    });
    expect(() => parseOwnEntry([], 'p1')).toThrow(/not an object/);
  });
});
