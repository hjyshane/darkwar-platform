// Members built from what the game has shown (0386), so the simulator needs
// no file to start from.
//
// A member here is their garrison, up to four squads, a city and a pace:
//   * squads are the distinct lineups they marched with in rallies, newest
//     first, no two sharing a hero and none sharing more than one with the
//     garrison — the same rule the 2026-12-10 analysis used. Their CP comes
//     from the per-troop factor through the fitted curve in the params;
//   * the garrison is their arena defence deck (it matched the home garrison
//     in the siege), or, without one, their strongest lineup, which then is
//     not also a squad;
//   * the monthly pass, when the newest march says it runs past now, lets a
//     fourth squad out; a pass the march says has ended holds them to three.
//
// What an officer typed is marked `manual` (garrison, squad, march cap) and
// an update never overwrites it.
//
// Saved members are not replaced by this: mergeFromGame fills what they lack
// and refreshes what came from the game before, and keeps what an officer
// typed or imported.

import type { GameHero, GameLineup, GameMember } from './data';
import type { Member, Params, Plan, Squad } from './model';

const MAX_SQUADS = 4;

/** Squad CP in G from a march's per-troop factor. */
export function squadCpOf(factor: number | null, params: Params): number | null {
  if (factor === null || !(factor > 0)) {
    return null;
  }
  const cp = (Math.exp(params.squadCp.a) * factor ** params.squadCp.b) / 1e9;
  return Math.round(cp * 1000) / 1000;
}

function day(instant: string): string | undefined {
  return /^\d{4}-\d{2}-\d{2}/.test(instant) ? instant.slice(0, 10) : undefined;
}

function heroKey(heroes: readonly GameHero[]): string {
  return heroes
    .map((h) => h.hero_id)
    .sort((x, y) => x - y)
    .join('.');
}

function shared(a: ReadonlySet<string>, b: readonly string[]): number {
  return b.reduce((n, h) => n + (a.has(h) ? 1 : 0), 0);
}

/** The id a member built from the game gets: stable across refreshes. */
export function gameMemberId(gameUid: number): string {
  return `u${gameUid}`;
}

/** One member from their game row; `name` resolves hero ids. */
export function memberFromGame(
  row: GameMember,
  name: (heroId: number) => string,
  params: Params,
  now: Date,
): Member {
  const id = gameMemberId(row.gameUid);
  const candidates = row.lineups
    .filter((l) => l.heroes.length >= 4)
    .map((l: GameLineup) => ({
      key: heroKey(l.heroes),
      cp: squadCpOf(l.troop_factor, params),
      heroes: l.heroes.map((h) => name(h.hero_id)),
      stars: l.heroes.map((h) => h.star),
      seen: day(l.seen_at),
    }))
    .filter((c): c is typeof c & { cp: number } => c.cp !== null);

  const member: Member = {
    id,
    name: row.name,
    gameUid: row.gameUid,
    gFull: null,
    gOut: null,
    maxOut: row.monthCardUntil !== null && Date.parse(row.monthCardUntil) > now.getTime() ? 4 : 3,
    // Only a pass state the game showed is evidence; no pass seen is not.
    ...(row.monthCardUntil !== null ? { maxOutSource: 'game' } : {}),
    squads: [],
    pos: row.cityPos,
    pace: row.joinLegs > 0 ? row.joinPace : null,
  };

  let garrison: Set<string>;
  if (row.garrison !== null) {
    member.gFull = Math.round((row.garrison.power / 1e9) * 1000) / 1000;
    member.garrisonHeroes = row.garrison.heroes.map((h) => name(h.hero_id));
    member.garrisonSource = 'arena';
    const seen = day(row.garrison.seenAt);
    if (seen) {
      member.garrisonSeen = seen;
    }
    garrison = new Set(member.garrisonHeroes);
  } else {
    const strongest = candidates.reduce<(typeof candidates)[number] | null>(
      (best, c) => (best === null || c.cp > best.cp ? c : best),
      null,
    );
    if (strongest === null) {
      return member;
    }
    member.gFull = strongest.cp;
    member.garrisonHeroes = strongest.heroes;
    member.garrisonSource = 'rally';
    if (strongest.seen) {
      member.garrisonSeen = strongest.seen;
    }
    garrison = new Set(strongest.heroes);
    candidates.splice(candidates.indexOf(strongest), 1);
  }
  member.gOut = Math.round(member.gFull * params.outShare * 1000) / 1000;

  // Newest first (the read's order); a hero is in one squad at a time.
  const used = new Set<string>();
  for (const c of candidates) {
    if (member.squads.length >= MAX_SQUADS) {
      break;
    }
    if (shared(garrison, c.heroes) > 1 || shared(used, c.heroes) > 0) {
      continue;
    }
    for (const h of c.heroes) {
      used.add(h);
    }
    const squad: Squad = {
      id: `${id}-${c.key}`,
      cp: c.cp,
      heroes: c.heroes,
      stars: c.stars,
      source: 'rally',
    };
    if (c.seen) {
      squad.seen = c.seen;
    }
    member.squads.push(squad);
  }
  member.squads.sort((x, y) => y.cp - x.cp);
  return member;
}

export function membersFromGame(
  rows: readonly GameMember[],
  name: (heroId: number) => string,
  params: Params,
  now: Date,
): Member[] {
  return rows
    .map((row) => memberFromGame(row, name, params, now))
    .filter((m) => m.gFull !== null || m.squads.length > 0);
}

function sameHeroes(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  const set = new Set(a);
  return b.every((h) => set.has(h));
}

const FROM_GAME = new Set(['rally', 'arena']);

function mergeSquads(current: Member, game: Member): Squad[] {
  const pool = [...game.squads];
  const take = (squad: Squad) => {
    pool.splice(pool.indexOf(squad), 1);
    return squad;
  };
  // A lineup the game showed again: its newer reading, unless typed by hand.
  // The id is the hero ids, so it matches even where the names did not
  // resolve last time (a squad saved as numbers gets its names).
  const squads = current.squads.map((q) => {
    const match = pool.find(
      (g) => g.id === q.id || (q.heroes.length > 0 && sameHeroes(q.heroes, g.heroes)),
    );
    if (match === undefined) {
      return q;
    }
    take(match);
    if (q.source === 'manual' || (q.seen !== undefined && (match.seen ?? '') < q.seen)) {
      return q;
    }
    return {
      ...q,
      cp: match.cp,
      heroes: match.heroes,
      stars: match.stars,
      source: match.source,
      seen: match.seen,
    };
  });
  const heroesIn = () => new Set(squads.flatMap((q) => q.heroes));
  // A squad whose heroes were never seen: the game lineup closest in CP that
  // fits, if within 10%. The measured CP stays.
  for (const [index, q] of squads.entries()) {
    if (q.heroes.length > 0) {
      continue;
    }
    const inUse = heroesIn();
    const fit = pool
      .filter((g) => shared(inUse, g.heroes) === 0 && q.cp > 0)
      .map((g) => ({ g, off: Math.abs(g.cp - q.cp) / q.cp }))
      .filter((x) => x.off <= 0.1)
      .sort((x, y) => x.off - y.off)[0];
    if (fit !== undefined) {
      take(fit.g);
      squads[index] = {
        ...q,
        heroes: fit.g.heroes,
        stars: fit.g.stars,
        source: fit.g.source,
        seen: fit.g.seen,
      };
    }
  }
  // Room left (a squad kept home as the garrison is not one that marches):
  // lineups that share no hero with what is there.
  for (const g of [...pool]) {
    if (squads.filter((q) => !q.home).length >= MAX_SQUADS) {
      break;
    }
    if (shared(heroesIn(), g.heroes) === 0) {
      squads.push(take(g));
    }
  }
  return squads;
}

/** Saved members with the game's newer readings: members the game knows and
 * the list lacks are added; a garrison or squad that came from the game is
 * refreshed; anything imported or typed stays. */
export function mergeFromGame(current: readonly Member[], game: readonly Member[]): Member[] {
  const byUid = new Map(game.map((g) => [g.gameUid, g]));
  const merged = current.map((c) => {
    const g = c.gameUid === undefined ? undefined : byUid.get(c.gameUid);
    if (g === undefined) {
      return c;
    }
    byUid.delete(c.gameUid);
    const fromGame = c.gFull === null || FROM_GAME.has(c.garrisonSource ?? '');
    const next: Member = {
      ...c,
      pos: g.pos ?? c.pos ?? null,
      pace: g.pace ?? c.pace ?? null,
      squads: mergeSquads(c, g),
    };
    // The pass the game showed, up or down; an officer's choice stands.
    if (c.maxOutSource !== 'manual' && g.maxOutSource === 'game') {
      next.maxOut = g.maxOut;
      next.maxOutSource = 'game';
    }
    if (fromGame && g.gFull !== null) {
      next.gFull = g.gFull;
      next.gOut = g.gOut;
      if (g.garrisonHeroes) {
        next.garrisonHeroes = g.garrisonHeroes;
      }
      if (g.garrisonSource) {
        next.garrisonSource = g.garrisonSource;
      }
      if (g.garrisonSeen) {
        next.garrisonSeen = g.garrisonSeen;
      }
    }
    return next;
  });
  return [...merged, ...byUid.values()];
}

/** The plan with squads and cities that no longer exist taken out. */
export function prunePlan(plan: Plan, members: readonly Member[]): Plan {
  const ids = new Set(members.map((m) => m.id));
  const squads = new Set(members.flatMap((m) => m.squads.map((q) => q.id)));
  const keep = (t: string | null) => (t !== null && ids.has(t) ? t : null);
  const next: Plan = {};
  for (const [id, entry] of Object.entries(plan)) {
    if (squads.has(id)) {
      next[id] = { A: keep(entry.A), B: keep(entry.B) };
    }
  }
  return next;
}
