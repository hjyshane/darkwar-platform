// Trade Shop war teams (owner, 2026-12-11; design
// docs/superpowers/specs/2026-12-11-trade-shop-teams-design.md).
//
// The war runs Monday (level 1 shops), Wednesday (level 2) and Friday (level
// 3) at 12:00 server time for about an hour. Each team holds one shop, is led
// by an i5 (headquarters 55), and the strongest go to the expedition server.
// "Strongest" is squad 1 power, which is the arena defence number.
//
// Pure functions only: who is usually online, which war is when, and the
// auto-build the planner starts from. The page draws what these return.

import { SPOTS, type Spot, spotKey } from './geometry';

export type Level = 1 | 2 | 3;
export const LEVELS: readonly Level[] = [1, 2, 3];

/** The war's weekday per level, 0 = Sunday. */
export const LEVEL_WEEKDAY: Readonly<Record<Level, number>> = { 1: 1, 2: 3, 3: 5 };

/** i5: headquarters level 55 (owner, 2026-12-11). */
export const I5_HQ = 55;

/** Where the expedition goes in season 4 (owner, 2026-12-11). Only the
 * default for a new team: every team names its own server. */
export const EXPEDITION_SERVER = 570;

/** The owner's targets, the top of each range: 580 3–4 / 2–3 / 2 and 570
 * 2–3 / 1–2 / 1 shops for levels 1 / 2 / 3. */
export const USUAL_TEAMS: Readonly<Record<Level, { home: number; away: number }>> = {
  1: { home: 4, away: 3 },
  2: { home: 3, away: 2 },
  3: { home: 2, away: 1 },
};

/** A current member as `trade_war_candidates` (0393) reads them. */
export interface Candidate {
  playerId: string;
  gameUid: number;
  name: string;
  memberRank: number | null;
  hqLevel: number | null;
  power: number | null;
  arenaPower: number | null;
  arenaSeenAt: string | null;
  joinedAt: string | null;
  daysSeen: number;
  /** UTC dates with a mark in the war's window (13:40–15:00 UTC). */
  windowDates: readonly string[];
}

/** `unknown` is "no record to judge by" (owner, 2026-12-11): never seen in the
 * game at any hour, or no watched day at all. `rarely` is a judgement — watched
 * and missed — and must not stand in for having no data. */
export type Tier = 'always' | 'often' | 'sometimes' | 'rarely' | 'new' | 'unknown';

export const TIER_ORDER: readonly Tier[] = [
  'always',
  'often',
  'sometimes',
  'new',
  'unknown',
  'rarely',
];

export const isI5 = (c: Pick<Candidate, 'hqLevel'>): boolean => (c.hqLevel ?? 0) >= I5_HQ;

const arenaOf = (c: Pick<Candidate, 'arenaPower'>): number => c.arenaPower ?? 0;

/** Strongest first; the name breaks a tie so the order never flickers. */
export function byArena(a: Candidate, b: Candidate): number {
  return arenaOf(b) - arenaOf(a) || a.name.localeCompare(b.name);
}

export function weekdayOf(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

export function levelOf(date: string): Level | null {
  const day = weekdayOf(date);
  return day === 1 ? 1 : day === 3 ? 2 : day === 5 ? 3 : null;
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The next `count` war dates from `today` (a server-time date) on, each with
 * its level. Today counts: the war is at noon and a member may say at breakfast
 * that they cannot make it. */
export function upcomingWars(today: string, count: number): { date: string; level: Level }[] {
  const out: { date: string; level: Level }[] = [];
  for (let i = 0; out.length < count && i < 7 * count; i++) {
    const date = addDays(today, i);
    const level = levelOf(date);
    if (level !== null) out.push({ date, level });
  }
  return out;
}

/** The next `count` dates of one level's war, from `today` on. */
export function warDatesOf(level: Level, today: string, count: number): string[] {
  return upcomingWars(today, count * 3)
    .filter((w) => w.level === level)
    .slice(0, count)
    .map((w) => w.date);
}

/** Dates on which the window was watched well enough to count: at least 40%
 * of the members have a mark in it. Most days no sweep falls in the window,
 * and a member missing from such a day says nothing about them. */
export function coveredDates(candidates: readonly Candidate[]): string[] {
  if (candidates.length === 0) return [];
  const seen = new Map<string, number>();
  for (const c of candidates) {
    for (const d of c.windowDates) seen.set(d, (seen.get(d) ?? 0) + 1);
  }
  return [...seen.entries()]
    .filter(([, n]) => n >= 0.4 * candidates.length)
    .map(([d]) => d)
    .sort();
}

/** How often a member is in the game at the war's hour (design §4). */
export function tierOf(c: Candidate, covered: readonly string[]): Tier {
  // No mark at any hour: nothing to judge them by.
  if (c.daysSeen === 0 && c.windowDates.length === 0) return 'unknown';
  const first = covered[0];
  if (
    first !== undefined &&
    c.joinedAt !== null &&
    c.joinedAt.slice(0, 10) > first &&
    c.daysSeen < 8
  ) {
    return 'new';
  }
  const mine = new Set(c.windowDates);
  const coveredSet = new Set(covered);
  const uncovered = c.windowDates.filter((d) => !coveredSet.has(d)).length;
  // No watched day: the hour was never looked at, so missing it says nothing.
  if (covered.length === 0) return uncovered >= 2 ? 'sometimes' : 'unknown';
  const share = covered.filter((d) => mine.has(d)).length / covered.length;
  const war = covered.filter((d) => levelOf(d) !== null);
  const warSeen = war.filter((d) => mine.has(d)).length;
  const warShare = war.length === 0 ? 1 : warSeen / war.length;
  if (share >= 0.7 && warShare >= 0.6) return 'always';
  if (share >= 0.55 || (share >= 0.4 && warSeen >= 1)) return 'often';
  if (share >= 0.25 || uncovered >= 2) return 'sometimes';
  return 'rarely';
}

export function tiersOf(candidates: readonly Candidate[]): Map<string, Tier> {
  const covered = coveredDates(candidates);
  return new Map(candidates.map((c) => [c.playerId, tierOf(c, covered)]));
}

// ---------------------------------------------------------------- the draft

export interface TeamDraft {
  serverId: number;
  label: string;
  shopX: number | null;
  shopY: number | null;
}

/** One person in a plan: their team (an index into the teams), whether they
 * lead it, and their spot as an offset from the shop (null = standing by). */
export interface Seat {
  playerId: string;
  team: number;
  isLeader: boolean;
  dx: number | null;
  dy: number | null;
}

export interface Draft {
  teams: TeamDraft[];
  seats: Seat[];
}

/** The usual teams for a level: expedition teams first, as the plan reads. */
export function usualTeams(level: Level, homeServer: number): TeamDraft[] {
  const { home, away } = USUAL_TEAMS[level];
  const team = (serverId: number): TeamDraft => ({ serverId, label: '', shopX: null, shopY: null });
  return [
    ...Array.from({ length: away }, () => team(EXPEDITION_SERVER)),
    ...Array.from({ length: home }, () => team(homeServer)),
  ];
}

function pickLeastLoaded(
  teams: readonly number[],
  roster: ReadonlyMap<number, Candidate[]>,
): number | undefined {
  let best: number | undefined;
  let bestKey: [number, number] | null = null;
  for (const team of teams) {
    const people = roster.get(team) ?? [];
    const key: [number, number] = [people.length, people.reduce((s, c) => s + arenaOf(c), 0)];
    if (bestKey === null || key[0] < bestKey[0] || (key[0] === bestKey[0] && key[1] < bestKey[1])) {
      best = team;
      bestKey = key;
    }
  }
  return best;
}

/** The plan the planner starts from (design §5). The teams are the planner's;
 * this fills them. */
export function autoBuild(input: {
  teams: readonly TeamDraft[];
  homeServer: number;
  candidates: readonly Candidate[];
  tiers: ReadonlyMap<string, Tier>;
  absent: ReadonlySet<string>;
}): Seat[] {
  const { teams, homeServer, tiers, absent } = input;
  const tier = (c: Candidate): Tier => tiers.get(c.playerId) ?? 'unknown';
  const present = input.candidates.filter((c) => !absent.has(c.playerId));
  const indexes = teams.map((_, i) => i);
  const away = indexes.filter((i) => teams[i]?.serverId !== homeServer);
  const home = indexes.filter((i) => teams[i]?.serverId === homeServer);

  // 1. Leaders: the i5 almost always there; the often-there fill in when short.
  const sure = present.filter((c) => isI5(c) && tier(c) === 'always').sort(byArena);
  const fill = present
    .filter((c) => isI5(c) && tier(c) === 'often')
    .sort(byArena)
    .slice(0, Math.max(0, teams.length - sure.length));
  const leaders = [...sure, ...fill].sort(byArena);
  const leaderOf = new Map<number, Candidate>();
  for (const [i, team] of away.entries()) {
    const c = leaders[i];
    if (c) leaderOf.set(team, c);
  }
  // Home teams take the weakest of the rest; a strong i5 left over goes on
  // the expedition as a member.
  const rest = leaders.slice(away.length);
  const homeLeaders = rest.slice(Math.max(0, rest.length - home.length));
  for (const [i, team] of home.entries()) {
    const c = homeLeaders[i];
    if (c) leaderOf.set(team, c);
  }

  // 2. Members: the almost-always and often there, strongest first; the
  // expedition's share of the places goes to the strongest.
  const leading = new Set([...leaderOf.values()].map((c) => c.playerId));
  const members = present
    .filter((c) => !leading.has(c.playerId) && (tier(c) === 'always' || tier(c) === 'often'))
    .sort(byArena);
  const people = leaderOf.size + members.length;
  const awayLeaders = away.filter((i) => leaderOf.has(i)).length;
  const awayCount =
    home.length === 0
      ? members.length
      : away.length === 0
        ? 0
        : Math.min(
            members.length,
            Math.max(0, Math.round((people * away.length) / teams.length) - awayLeaders),
          );

  const roster = new Map<number, Candidate[]>(
    indexes.map((i) => {
      const leader = leaderOf.get(i);
      return [i, leader ? [leader] : []];
    }),
  );
  const place = (list: readonly Candidate[], among: readonly number[]) => {
    for (const c of list) {
      const team = pickLeastLoaded(among, roster);
      if (team !== undefined) roster.get(team)?.push(c);
    }
  };
  place(members.slice(0, awayCount), away);
  place(members.slice(awayCount), home);

  // 3. Spots: the leader, then the strongest, take the inner ring, then the
  // outer; the rest stand by.
  return indexes.flatMap((team) => {
    const leader = leaderOf.get(team);
    const others = (roster.get(team) ?? []).filter((c) => c !== leader).sort(byArena);
    const ordered = leader ? [leader, ...others] : others;
    return ordered.map((c, i) => {
      const spot: Spot | undefined = SPOTS[i];
      return {
        playerId: c.playerId,
        team,
        isLeader: c === leader,
        dx: spot?.x ?? null,
        dy: spot?.y ?? null,
      };
    });
  });
}

// ------------------------------------------------------ editing the draft

export function seatsOf(draft: Draft, team: number): Seat[] {
  return draft.seats.filter((s) => s.team === team);
}

/** The first spot nobody in the team stands on, in fill order. */
export function firstFreeSpot(draft: Draft, team: number, except?: string): Spot | null {
  const taken = new Set(
    seatsOf(draft, team)
      .filter((s) => s.playerId !== except && s.dx !== null && s.dy !== null)
      .map((s) => spotKey({ x: s.dx ?? 0, y: s.dy ?? 0 })),
  );
  return SPOTS.find((s) => !taken.has(spotKey(s))) ?? null;
}

/** Put somebody in a team (or take them out, `team` null). A move lands on the
 * team's first free spot and drops the lead, which belonged to the old team. */
export function moveSeat(draft: Draft, playerId: string, team: number | null): Draft {
  const without = draft.seats.filter((s) => s.playerId !== playerId);
  if (team === null) return { ...draft, seats: without };
  const current = draft.seats.find((s) => s.playerId === playerId);
  if (current?.team === team) return draft;
  const spot = firstFreeSpot({ ...draft, seats: without }, team);
  return {
    ...draft,
    seats: [
      ...without,
      { playerId, team, isLeader: false, dx: spot?.x ?? null, dy: spot?.y ?? null },
    ],
  };
}

/** Give somebody a spot, or none. Whoever held it takes the mover's old one. */
export function setSpot(draft: Draft, playerId: string, spot: Spot | null): Draft {
  const me = draft.seats.find((s) => s.playerId === playerId);
  if (!me) return draft;
  return {
    ...draft,
    seats: draft.seats.map((s) => {
      if (s.playerId === playerId) return { ...s, dx: spot?.x ?? null, dy: spot?.y ?? null };
      if (spot !== null && s.team === me.team && s.dx === spot.x && s.dy === spot.y) {
        return { ...s, dx: me.dx, dy: me.dy };
      }
      return s;
    }),
  };
}

/** Make somebody the team's leader, or stop them being it. One per team. */
export function setLeader(draft: Draft, playerId: string, lead: boolean): Draft {
  const me = draft.seats.find((s) => s.playerId === playerId);
  if (!me) return draft;
  return {
    ...draft,
    seats: draft.seats.map((s) => {
      if (s.playerId === playerId) return { ...s, isLeader: lead };
      if (lead && s.team === me.team) return { ...s, isLeader: false };
      return s;
    }),
  };
}

export function addTeam(draft: Draft, team: TeamDraft): Draft {
  return { ...draft, teams: [...draft.teams, team] };
}

export function updateTeam(draft: Draft, index: number, patch: Partial<TeamDraft>): Draft {
  return {
    ...draft,
    teams: draft.teams.map((t, i) => (i === index ? { ...t, ...patch } : t)),
  };
}

/** Remove a team and everyone in it; the teams after it move up one. */
export function removeTeam(draft: Draft, index: number): Draft {
  return {
    teams: draft.teams.filter((_, i) => i !== index),
    seats: draft.seats
      .filter((s) => s.team !== index)
      .map((s) => (s.team > index ? { ...s, team: s.team - 1 } : s)),
  };
}

/** What `save_trade_war_plan` takes. Seats in team order, leader first, then
 * by spot, so the stored ordinal reads the way the plan does. */
export function payloadOf(draft: Draft): {
  teams: { server_id: number; label: string; shop_x: number | null; shop_y: number | null }[];
  assignments: {
    team: number;
    player_id: string;
    is_leader: boolean;
    dx: number | null;
    dy: number | null;
  }[];
} {
  const spotIndex = (s: Seat) => {
    const i = SPOTS.findIndex((p) => p.x === s.dx && p.y === s.dy);
    return i === -1 ? SPOTS.length : i;
  };
  const seats = [...draft.seats].sort(
    (a, b) =>
      a.team - b.team ||
      Number(b.isLeader) - Number(a.isLeader) ||
      spotIndex(a) - spotIndex(b) ||
      a.playerId.localeCompare(b.playerId),
  );
  return {
    teams: draft.teams.map((t) => ({
      server_id: t.serverId,
      label: t.label.trim(),
      shop_x: t.shopX,
      shop_y: t.shopY,
    })),
    assignments: seats.map((s) => ({
      team: s.team,
      player_id: s.playerId,
      is_leader: s.isLeader,
      dx: s.dx,
      dy: s.dy,
    })),
  };
}

export function isUnsaved(draft: Draft, saved: Draft): boolean {
  return JSON.stringify(payloadOf(draft)) !== JSON.stringify(payloadOf(saved));
}

/** What the database would refuse, said before the save is sent. */
export function problemsOf(draft: Draft): ('half-shop' | 'no-server')[] {
  const out = new Set<'half-shop' | 'no-server'>();
  for (const t of draft.teams) {
    if ((t.shopX === null) !== (t.shopY === null)) out.add('half-shop');
    if (!Number.isInteger(t.serverId) || t.serverId <= 0) out.add('no-server');
  }
  return [...out];
}

/** Per team: total arena power and how many are seated, for the summary. */
export function teamTotals(
  draft: Draft,
  byId: ReadonlyMap<string, Pick<Candidate, 'arenaPower'>>,
): { people: number; spots: number; arena: number }[] {
  return draft.teams.map((_, i) => {
    const seats = seatsOf(draft, i);
    return {
      people: seats.length,
      spots: seats.filter((s) => s.dx !== null).length,
      arena: seats.reduce((sum, s) => sum + (byId.get(s.playerId)?.arenaPower ?? 0), 0),
    };
  });
}
