// A merchant plan made of typed people instead of a roster. The teams, spots
// and coordinates come from the same code as the alliance's plans (autoBuild,
// geometry.ts); this only turns a typed person into what that code takes, and a
// whole plan into what is stored in personal_plans.body and back.
//
// A typed person is a name. It is never matched to a player or an account.

import { looseInt, looseList, looseObject, looseText } from '../personalPlans/personalPlans';
import { MAX_POWER } from '../personalPlans/typedPower';
import { spotAt, spotKey } from './geometry';
import { shopNumberAt } from './shops';
import {
  type Candidate,
  type Draft,
  I5_HQ,
  LEVELS,
  type Level,
  type Seat,
  type TeamDraft,
  type Tier,
  autoBuild,
} from './tradeShop';

export interface TypedPerson {
  /** This page's own key, not a player id. */
  id: string;
  name: string;
  power: number | null;
  /** May lead a team. */
  leader: boolean;
}

export interface TypedPlan {
  level: Level;
  homeServer: number;
  people: readonly TypedPerson[];
  draft: Draft;
}

export const MAX_PEOPLE = 120;
export const MAX_TEAMS = 12;
export const MAX_NAME = 40;
const MAX_SERVER = 99_999;
const MAX_COORDINATE = 9_999;

/** The auto-build picks leaders by "i5 and almost always there". Whoever typed
 * the list has already said who comes and who may lead, so everybody comes and
 * a ticked leader is an i5 to it. */
export function candidateOf(person: TypedPerson): Candidate {
  return {
    playerId: person.id,
    gameUid: 0,
    name: person.name,
    memberRank: null,
    hqLevel: person.leader ? I5_HQ : null,
    power: null,
    arenaPower: person.power,
    arenaSeenAt: null,
    joinedAt: null,
    daysSeen: 0,
    windowDates: [],
  };
}

export function buildTeams(plan: TypedPlan): Seat[] {
  return autoBuild({
    teams: plan.draft.teams,
    homeServer: plan.homeServer,
    candidates: plan.people.map(candidateOf),
    tiers: new Map(plan.people.map((p) => [p.id, 'always' as Tier])),
    absent: new Set(),
  });
}

/** Another level has other shops: a team keeps a coordinate that was typed by
 * hand, and lets go of one that was a shop of the old level. The tab already
 * open answers a click too, and changes nothing. */
export function withLevel(plan: TypedPlan, level: Level): TypedPlan {
  if (level === plan.level) return plan;
  return {
    ...plan,
    level,
    draft: {
      ...plan.draft,
      teams: plan.draft.teams.map((team) =>
        shopNumberAt(plan.level, team.shopX, team.shopY) === null
          ? team
          : { ...team, shopX: null, shopY: null },
      ),
    },
  };
}

const within = (value: number, max: number) => Math.min(max, Math.max(0, value));

/** The editor takes any number; what is kept is what a saved plan can hold, so
 * a plan reopens as it was. */
export function boundedDraft(draft: Draft): Draft {
  return {
    ...draft,
    teams: draft.teams.map((team) => ({
      ...team,
      serverId: within(team.serverId, MAX_SERVER),
      shopX: team.shopX === null ? null : within(team.shopX, MAX_COORDINATE),
      shopY: team.shopY === null ? null : within(team.shopY, MAX_COORDINATE),
    })),
  };
}

export function withoutPerson(plan: TypedPlan, id: string): TypedPlan {
  return {
    ...plan,
    people: plan.people.filter((p) => p.id !== id),
    draft: { ...plan.draft, seats: plan.draft.seats.filter((s) => s.playerId !== id) },
  };
}

// ------------------------------------------------------------- stored plans

export function planToJson(plan: TypedPlan): object {
  const at = new Map(plan.people.map((p, i) => [p.id, i]));
  return {
    level: plan.level,
    homeServer: plan.homeServer,
    people: plan.people.map(({ name, power, leader }) => ({ name, power, leader })),
    teams: plan.draft.teams.map(({ serverId, label, shopX, shopY }) => ({
      serverId,
      label,
      shopX,
      shopY,
    })),
    seats: plan.draft.seats.flatMap((s) => {
      const person = at.get(s.playerId);
      return person === undefined
        ? []
        : [{ person, team: s.team, leader: s.isLeader, dx: s.dx, dy: s.dy }];
    }),
  };
}

/** Untrusted: a body sent straight to the API can hold anything. People, teams
 * and seats are rebuilt within bounds; a seat for nobody or in no team, a second
 * seat, a second leader and a spot already taken are dropped or stand by. */
export function planFromJson(
  value: unknown,
  defaults: { level: Level; homeServer: number },
): TypedPlan {
  const row = looseObject(value);
  const people = looseList(row.people, MAX_PEOPLE).map((p, i) => ({
    id: `p${i + 1}`,
    name: looseText(p.name, MAX_NAME),
    power: looseInt(p.power, 0, MAX_POWER),
    leader: p.leader === true,
  }));
  const teams: TeamDraft[] = looseList(row.teams, MAX_TEAMS).map((team) => ({
    serverId: looseInt(team.serverId, 0, MAX_SERVER) ?? 0,
    label: looseText(team.label, MAX_NAME),
    shopX: looseInt(team.shopX, 0, MAX_COORDINATE),
    shopY: looseInt(team.shopY, 0, MAX_COORDINATE),
  }));
  const seated = new Set<string>();
  const led = new Set<number>();
  const taken = new Set<string>();
  const seats: Seat[] = [];
  for (const s of looseList(row.seats, MAX_PEOPLE)) {
    const person = people[looseInt(s.person, 0, MAX_PEOPLE) ?? -1];
    const team = looseInt(s.team, 0, teams.length - 1);
    if (person === undefined || team === null || seated.has(person.id)) continue;
    seated.add(person.id);
    const isLeader = s.leader === true && !led.has(team);
    if (isLeader) led.add(team);
    const spot = spotAt(looseInt(s.dx, -99, 99), looseInt(s.dy, -99, 99));
    const key = spot === null ? '' : `${team}:${spotKey(spot)}`;
    const free = spot !== null && !taken.has(key);
    if (free) taken.add(key);
    seats.push({
      playerId: person.id,
      team,
      isLeader,
      dx: free ? spot.x : null,
      dy: free ? spot.y : null,
    });
  }
  return {
    level: LEVELS.find((l) => l === row.level) ?? defaults.level,
    homeServer: looseInt(row.homeServer, 1, MAX_SERVER) ?? defaults.homeServer,
    people,
    draft: { teams, seats },
  };
}
