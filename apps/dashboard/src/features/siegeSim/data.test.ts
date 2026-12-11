import { describe, expect, it } from 'vitest';
import { parseMembers, parseParams, parsePlan } from './data';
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
});

describe('parameters', () => {
  it('are the defaults unless an officer set the guard', () => {
    expect(parseParams({})).toBe(DEFAULT_PARAMS);
    expect(parseParams({ guard: 0.8 }).guard).toBe(0.8);
    expect(parseParams({ guard: 7 })).toBe(DEFAULT_PARAMS);
  });
});
