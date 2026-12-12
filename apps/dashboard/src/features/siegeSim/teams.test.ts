import { describe, expect, it } from 'vitest';
import type { Member } from './model';
import { autoTeams, inBox, paintTeams, pointOf, teamMap, withTeams } from './teams';

const at = (id: string, x: number, y: number, team?: number): Member => ({
  id,
  name: id,
  gFull: 1,
  gOut: 0.6,
  maxOut: 3,
  squads: [],
  pos: y * 1000 + x + 1,
  ...(team !== undefined ? { team } : {}),
});

// Two clusters of three, far apart, and one member with no city.
const MEMBERS: Member[] = [
  at('a', 400, 420),
  at('b', 402, 421),
  at('c', 401, 423),
  at('d', 430, 450),
  at('e', 431, 452),
  at('f', 433, 451),
  { ...at('g', 0, 0), pos: null },
];

describe('teams', () => {
  it('reads a map point as the coordinates the game shows', () => {
    expect(pointOf(438405)).toEqual({ x: 404, y: 438 });
  });

  it('finds the cities inside a box, either corner first', () => {
    expect(inBox(MEMBERS, { x0: 399, y0: 419, x1: 402, y1: 421 })).toEqual(['a', 'b']);
    expect(inBox(MEMBERS, { x0: 435, y0: 455, x1: 429, y1: 449 })).toEqual(['d', 'e', 'f']);
  });

  it('splits neighbours into teams of equal size, numbered from the top-left', () => {
    const teams = autoTeams(MEMBERS, 2);
    expect(['a', 'b', 'c'].map((id) => teams.get(id))).toEqual([1, 1, 1]);
    expect(['d', 'e', 'f'].map((id) => teams.get(id))).toEqual([2, 2, 2]);
    expect(teams.get('g')).toBeNull();
  });

  it('keeps teams near-equal when the clusters are not', () => {
    const lopsided = [...MEMBERS.slice(0, 6), at('h', 403, 422), at('i', 399, 424)];
    const teams = autoTeams(lopsided, 2);
    const sizes = [1, 2].map((n) => [...teams.values()].filter((t) => t === n).length);
    expect(sizes).toEqual([4, 4]);
  });

  it('never makes more teams than cities, nor fewer than one', () => {
    expect(new Set(autoTeams(MEMBERS.slice(0, 2), 5).values())).toEqual(new Set([1, 2]));
    expect(new Set(autoTeams(MEMBERS.slice(0, 3), 0).values())).toEqual(new Set([1]));
  });

  it('sets and clears teams, and maps them for the search', () => {
    const next = withTeams(
      [at('a', 1, 1, 3), at('b', 2, 2)],
      new Map([
        ['a', null],
        ['b', 2],
      ]),
    );
    expect(next[0]?.team).toBeUndefined();
    expect(next[1]?.team).toBe(2);
    expect(teamMap(next)).toEqual(new Map([['b', 2]]));
  });

  it('puts tapped or boxed cities in the team chosen, and takes them out when all are in it', () => {
    const members = [at('a', 1, 1, 2), at('b', 2, 2, 2), at('c', 3, 3, 1), at('d', 4, 4)];
    // Some are not in Team 2 yet: all go in.
    expect(paintTeams(members, ['a', 'c', 'd'], 2)).toEqual(
      new Map([
        ['a', 2],
        ['c', 2],
        ['d', 2],
      ]),
    );
    // Every one is in Team 2 already: the same box takes them out.
    expect(paintTeams(members, ['a', 'b'], 2)).toEqual(
      new Map([
        ['a', null],
        ['b', null],
      ]),
    );
    // A tap on one already in the team is the same rule with one city.
    expect(paintTeams(members, ['c'], 1)).toEqual(new Map([['c', null]]));
    // "No team" chosen takes them out of whatever team they are in.
    expect(paintTeams(members, ['a', 'c'], 0)).toEqual(
      new Map([
        ['a', null],
        ['c', null],
      ]),
    );
  });
});
