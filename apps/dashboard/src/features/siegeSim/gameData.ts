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
//   * a fourth squad out (the monthly pass) when four of their marches were
//     seen out at once in the last PASS_EVIDENCE_DAYS, or a pass on record
//     still runs. The game stopped showing anyone's pass in 2026-10 (0390),
//     so this is the evidence there is - and fewer than four seen is NOT "no
//     pass": the cap is raised by evidence and never lowered by its absence.
//
// What an officer typed is marked `manual` (garrison, squad, march cap) and
// an update never overwrites it. What a member put in about themselves (0390)
// is laid over all of it by applyOwn, and is not saved into the row.
//
// Saved members are not replaced by this: mergeFromGame fills what they lack
// and refreshes what came from the game before, and keeps what an officer
// typed or imported.

import type { GameHero, GameLineup, GameMember, OwnEntry } from './data';
import type { Member, Params, Plan, Squad } from './model';

const MAX_SQUADS = 4;

/** Four marches out this recently is taken as a pass now: a month's pass. */
export const PASS_EVIDENCE_DAYS = 30;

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

/** Evidence of a monthly pass now: four out at once lately, or a pass on
 * record that has not run out. */
function passNow(row: GameMember, now: Date): boolean {
  const four =
    row.fourAtOnceAt !== null &&
    now.getTime() - Date.parse(row.fourAtOnceAt) <= PASS_EVIDENCE_DAYS * 86_400_000;
  const running = row.passUntil !== null && Date.parse(row.passUntil) > now.getTime();
  return four || running;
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
    maxOut: passNow(row, now) ? 4 : 3,
    // Only evidence of a pass says anything; none seen says nothing.
    ...(passNow(row, now) ? { maxOutSource: 'game' } : {}),
    ...(row.fourAtOnceAt && day(row.fourAtOnceAt) ? { fourAtOnce: day(row.fourAtOnceAt) } : {}),
    ...(row.passUntil && day(row.passUntil) ? { passUntil: day(row.passUntil) } : {}),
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
      // Nothing to plan with, but where the city stands still counts: an
      // officer or the member may put the squads in themselves.
      applyWalks(member, row, name);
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
  applyWalks(member, row, name);
  return member;
}

function median(values: readonly number[]): number | null {
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  if (n === 0) {
    return null;
  }
  return n % 2 === 1
    ? (sorted[(n - 1) / 2] ?? null)
    : ((sorted[n / 2 - 1] ?? 0) + (sorted[n / 2] ?? 0)) / 2;
}

const round3 = (x: number) => Math.round(x * 1000) / 1000;

/** Where the city stands and how fast its squads walk out (0394). The city:
 * the newest map sighting, unless the rally it was inferred from is newer.
 * The speed: legs that leave the city for somewhere else, the middle one;
 * per squad, those of the squad slot a rally showed with its heroes. A leg
 * toward home is left out: a beaten squad walks home at a flat 0.9. */
export function applyWalks(
  member: Member,
  row: GameMember,
  name: (heroId: number) => string,
): void {
  const walks = row.walks;
  if (walks === undefined) {
    return;
  }
  if (walks.city !== null && (member.pos == null || walks.city.seenAt >= (row.citySeenAt ?? ''))) {
    member.pos = walks.city.pos;
    const seen = day(walks.city.seenAt);
    if (seen) {
      member.posSeen = seen;
    }
  }
  const home = member.pos;
  if (home == null) {
    return;
  }
  const out = walks.legs.filter((l) => l.fromPos === home && l.toPos !== null && l.toPos !== home);
  const all = median(out.map((l) => l.speed));
  if (all !== null) {
    member.speed = round3(all);
  }
  for (const f of walks.formations) {
    const heroes = f.heroes.map((h) => name(h.hero_id));
    const squad = member.squads.find((q) => q.heroes.length > 0 && sameHeroes(q.heroes, heroes));
    const legs = out.filter((l) => l.formation === f.formation);
    const speed = median(legs.map((l) => l.speed));
    if (squad !== undefined && speed !== null) {
      squad.speed = round3(speed);
      const seen = day(legs[0]?.seenAt ?? '');
      if (seen) {
        squad.speedSeen = seen;
      }
    }
  }
}

/** Every member the game read has, plannable or not: the hints (a city,
 * speeds, a pass) reach saved members the game has no lineup for. */
export function membersFromGame(
  rows: readonly GameMember[],
  name: (heroId: number) => string,
  params: Params,
  now: Date,
): Member[] {
  return rows.map((row) => memberFromGame(row, name, params, now));
}

/** The members there is something to plan with: a garrison or a squad. Only
 * these are added to the list from the game. */
export function plannable(members: readonly Member[]): Member[] {
  return members.filter((m) => m.gFull !== null || m.squads.length > 0);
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
    const walked = (squad: Squad): Squad =>
      match.speed === undefined
        ? squad
        : {
            ...squad,
            speed: match.speed,
            ...(match.speedSeen !== undefined ? { speedSeen: match.speedSeen } : {}),
          };
    if (q.source === 'manual' || (q.seen !== undefined && (match.seen ?? '') < q.seen)) {
      return walked(q);
    }
    return walked({
      ...q,
      cp: match.cp,
      heroes: match.heroes,
      stars: match.stars,
      source: match.source,
      seen: match.seen,
    });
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
    // The day the city was seen goes with whichever city is kept.
    const { posSeen: _seen, ...rest } = c;
    const posSeen = g.pos != null ? g.posSeen : c.posSeen;
    const next: Member = {
      ...rest,
      pos: g.pos ?? c.pos ?? null,
      pace: g.pace ?? c.pace ?? null,
      squads: mergeSquads(c, g),
      ...(posSeen !== undefined ? { posSeen } : {}),
    };
    if (g.speed != null) {
      next.speed = g.speed;
    }
    // Evidence of a pass raises the cap; its absence never lowers it. An
    // officer's choice, or the member's own, stands.
    if (c.maxOutSource !== 'manual' && c.maxOutSource !== 'own' && g.maxOutSource === 'game') {
      next.maxOut = g.maxOut;
      next.maxOutSource = 'game';
    }
    if (g.fourAtOnce) {
      next.fourAtOnce = g.fourAtOnce;
    }
    if (g.passUntil) {
      next.passUntil = g.passUntil;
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
  return [...merged, ...plannable([...byUid.values()])];
}

/** The plan with squads and cities that no longer exist taken out. */
export function prunePlan(plan: Plan, members: readonly Member[]): Plan {
  const ids = new Set(members.map((m) => m.id));
  const squads = new Set(members.flatMap((m) => m.squads.map((q) => q.id)));
  const keep = (t: string | null) => (t !== null && ids.has(t) ? t : null);
  const next: Plan = {};
  for (const [id, entry] of Object.entries(plan)) {
    if (squads.has(id)) {
      next[id] = {
        A: keep(entry.A),
        B: keep(entry.B),
        ...(entry.recall != null ? { recall: entry.recall } : {}),
      };
    }
  }
  return next;
}

/** Members with what they put in about themselves (0390) laid over them:
 * garrison, cap and squads become theirs. Entries for characters not in the
 * list are left out: the list says who is planned for. */
export function applyOwn(members: Member[], own: readonly OwnEntry[]): Member[] {
  if (own.length === 0) {
    return members;
  }
  const byUid = new Map(own.map((o) => [o.gameUid, o]));
  return members.map((m) => {
    const o = m.gameUid === undefined ? undefined : byUid.get(m.gameUid);
    if (o === undefined) {
      return m;
    }
    const seen = day(o.updatedAt);
    const next: Member = {
      ...m,
      gFull: o.gFull ?? m.gFull,
      gOut: o.gOut ?? m.gOut,
      maxOut: o.maxOut,
      maxOutSource: 'own',
      garrisonHeroes: o.garrisonHeroes.length > 0 ? o.garrisonHeroes : m.garrisonHeroes,
      garrisonSource: 'own',
      squads: o.squads.map((q) => ({ ...q, source: 'own', ...(seen ? { seen } : {}) })),
    };
    if (seen) {
      next.garrisonSeen = seen;
      next.own = seen;
    } else {
      next.own = '';
    }
    return next;
  });
}

/** The latest game read laid over saved members each visit, unsaved: the
 * evidence of a pass for showing (0390: four out at once, and a pass on
 * record; the pass date is not saved with the members, membersForSave, and
 * the cap itself is not touched), and since 0394 how fast they walk and a
 * city the map has seen since. */
export function withGameHints(members: Member[], game: readonly Member[] | null): Member[] {
  if (game === null || game.length === 0) {
    return members;
  }
  const byUid = new Map(
    game.flatMap((g) => (g.gameUid === undefined ? [] : [[g.gameUid, g] as const])),
  );
  return members.map((m) => {
    const g = m.gameUid === undefined ? undefined : byUid.get(m.gameUid);
    if (g === undefined) {
      return m;
    }
    // A newer map sighting moves the city: teams and walks follow it.
    const moved = g.pos != null && (m.pos == null || (g.posSeen ?? '') > (m.posSeen ?? ''));
    // How fast a squad walks is the game's to say, whoever typed the squad.
    const walked = m.squads.map((q) => {
      const match = g.squads.find(
        (x) => x.speed !== undefined && q.heroes.length > 0 && sameHeroes(q.heroes, x.heroes),
      );
      return match?.speed === undefined || match.speed === q.speed
        ? q
        : {
            ...q,
            speed: match.speed,
            ...(match.speedSeen !== undefined ? { speedSeen: match.speedSeen } : {}),
          };
    });
    const squadsMoved = walked.some((q, i) => q !== m.squads[i]);
    if (
      g.fourAtOnce === undefined &&
      g.passUntil === undefined &&
      g.speed == null &&
      !moved &&
      !squadsMoved
    ) {
      return m;
    }
    const next: Member = {
      ...m,
      ...(g.fourAtOnce !== undefined ? { fourAtOnce: g.fourAtOnce } : {}),
      ...(g.passUntil !== undefined ? { passUntil: g.passUntil } : {}),
      ...(g.speed != null ? { speed: g.speed } : {}),
      ...(squadsMoved ? { squads: walked } : {}),
    };
    if (moved) {
      next.pos = g.pos;
      if (g.posSeen !== undefined) {
        next.posSeen = g.posSeen;
      }
    }
    return next;
  });
}
