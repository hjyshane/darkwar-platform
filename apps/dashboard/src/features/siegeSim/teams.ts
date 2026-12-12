// Teams for the siege (0394): members who reinforce each other, picked by
// where their cities stand, as officers already do for the Trade Shop war.
//
// With walking in the model a team of neighbours is worth more than it
// looks: a squad beaten in wave 23 at a city 5 tiles off is back for wave 24,
// one 40 tiles off is not. And seven people who only ever help each other can
// agree on it in one chat.
//
// The search keeps a member's squads inside their team when the plan asks it
// to (SearchOptions.teams). A member with no team sends anywhere.

import type { Member } from './model';

export interface Point {
  x: number;
  y: number;
}

/** A map point id as the coordinates the game shows: point 438405 is X 404,
 * Y 438 (world_city_snapshots stores both). */
export function pointOf(pos: number): Point {
  return { x: (pos % 1000) - 1, y: Math.floor(pos / 1000) };
}

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Members whose city lies inside the box (either corner first). */
export function inBox(members: readonly Member[], box: Box): string[] {
  const x0 = Math.min(box.x0, box.x1);
  const x1 = Math.max(box.x0, box.x1);
  const y0 = Math.min(box.y0, box.y1);
  const y1 = Math.max(box.y0, box.y1);
  return members.flatMap((m) => {
    if (m.pos == null) {
      return [];
    }
    const p = pointOf(m.pos);
    return p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1 ? [m.id] : [];
  });
}

/** What a tap or a box over these cities does with `team` chosen: puts them
 * in it — or, when every one of them is in it already, takes them out, so the
 * same tap or box twice is undone. Team 0 takes them out of any team. */
export function paintTeams(
  members: readonly Member[],
  ids: readonly string[],
  team: number,
): Map<string, number | null> {
  const teamOf = new Map(members.map((m) => [m.id, m.team]));
  const already = team !== 0 && ids.every((id) => teamOf.get(id) === team);
  const to = team === 0 || already ? null : team;
  return new Map(ids.map((id) => [id, to]));
}

/** member id → team, for the search. */
export function teamMap(members: readonly Member[]): Map<string, number> {
  return new Map(members.flatMap((m) => (m.team === undefined ? [] : [[m.id, m.team] as const])));
}

/** The members with these teams set (null clears one); the rest as they were. */
export function withTeams(
  members: readonly Member[],
  assign: ReadonlyMap<string, number | null>,
): Member[] {
  return members.map((m) => {
    if (!assign.has(m.id)) {
      return m;
    }
    const team = assign.get(m.id) ?? null;
    if (team === null) {
      const { team: _team, ...rest } = m;
      return rest;
    }
    return { ...m, team };
  });
}

const d2 = (a: Point, b: Point) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

/** Splits the members with a known city into `count` teams of neighbours,
 * of near-equal size: k-means where each city goes to the nearest centre
 * that still has room, nearest pairs first. Teams are numbered from the
 * top-left of the map, so the same hive splits the same way every time.
 * Members with no city get no team. */
export function autoTeams(members: readonly Member[], count: number): Map<string, number | null> {
  const placed = members.filter((m) => m.pos != null);
  const result = new Map<string, number | null>(members.map((m) => [m.id, null]));
  const k = Math.max(1, Math.min(Math.floor(count), placed.length));
  if (placed.length === 0) {
    return result;
  }
  const points = placed.map((m) => pointOf(m.pos as number));
  // Seeds: the city nearest the top-left corner, then each next the
  // farthest from those picked.
  const first = points.reduce((best, p, i) => {
    const q = points[best] as Point;
    return p.y < q.y || (p.y === q.y && p.x < q.x) ? i : best;
  }, 0);
  const centres: Point[] = [{ ...(points[first] as Point) }];
  while (centres.length < k) {
    let far = 0;
    let farD = -1;
    points.forEach((p, i) => {
      const near = Math.min(...centres.map((c) => d2(p, c)));
      if (near > farD) {
        farD = near;
        far = i;
      }
    });
    centres.push({ ...(points[far] as Point) });
  }
  const room = Math.ceil(points.length / k);
  let assigned: number[] = points.map(() => -1);
  for (let round = 0; round < 25; round++) {
    const pairs: { i: number; c: number; d: number }[] = [];
    points.forEach((p, i) => {
      centres.forEach((c, j) => {
        pairs.push({ i, c: j, d: d2(p, c) });
      });
    });
    pairs.sort((a, b) => a.d - b.d || a.i - b.i || a.c - b.c);
    const next = points.map(() => -1);
    const filled = centres.map(() => 0);
    for (const { i, c } of pairs) {
      if (next[i] === -1 && (filled[c] ?? 0) < room) {
        next[i] = c;
        filled[c] = (filled[c] ?? 0) + 1;
      }
    }
    const same = next.every((c, i) => c === assigned[i]);
    assigned = next;
    centres.forEach((c, j) => {
      const mine = points.filter((_, i) => assigned[i] === j);
      if (mine.length > 0) {
        c.x = mine.reduce((s, p) => s + p.x, 0) / mine.length;
        c.y = mine.reduce((s, p) => s + p.y, 0) / mine.length;
      }
    });
    if (same) {
      break;
    }
  }
  const order = centres
    .map((c, j) => ({ c, j }))
    .sort((a, b) => Math.round(a.c.y) - Math.round(b.c.y) || a.c.x - b.c.x)
    .map((x) => x.j);
  placed.forEach((m, i) => {
    result.set(m.id, order.indexOf(assigned[i] ?? 0) + 1);
  });
  return result;
}
