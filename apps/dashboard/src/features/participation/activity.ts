// Who to count on (2026-12-10): one standing per member from two sources —
// the roster's own evidence of play (`member_activity`, 0381) and the events
// they took part in (`member_participation`, 0204/0290).
//
// PLAY is a step between two game days the member was seen on the roster
// across which power or kills CHANGED, in either direction, while they were
// online. A fall counts like a rise: troops die and go to the hospital on a
// kill day or in an event, which is play. A fall while the member stayed
// offline does not: that is a city being hit, and in production it was the
// two biggest falls on the roster (0381's header).
//
// Where the lines sit is judgement, set once here so the screen, its
// explanation and the tests agree. They were checked against CBFW's
// 2026-11-26 to 12-10 fortnight: 60 core, 21 active, 3 low, 7 dormant, and
// every dormant member had last logged in more than four days earlier.

import { supabase } from '../../lib/supabase';
import { type ParticipationRow, blackGoldExpected, tallyCounts } from './data';

// Two figures beside the standing, for planning the battles that matter most
// (2026-12-10). Neither changes a standing.
//
// CAPITAL CLASH HOURS. The clash has started at 14:00 UTC every time and ran
// to about 15:20. At the two with evidence (CBFW, 10-17 and 11-14), no member
// in the weaker half by power who was seen online between 13:00 and 16:00 UTC
// on fewer than three of the fourteen days before took part (0 of 25); of
// those seen then on three days or more, 56% of the weaker half did and 92% of
// the stronger. The hours come from `member_online_hours` (0389), a floor.
//
// SOUL STONE WAR. The season's weekly war, read from its member board: the
// participation report's Furnace Fury. A Tuesday with no board for this
// alliance (12-01, when both sides agreed not to fight) is not a war held.
//
// SOUL STONE WAR HOURS (2026-12-11). Unlike the clash, the war has no one
// start: the record screens (0388) put the season group's battles at 04:00,
// 13:00 and 22:00 UTC, an hour each, and CBFW fought at 13:00 one week and
// 04:00 the next. So the hours are the hour before the chosen start, the
// battle, and the hour after, and the screen offers each start seen. Checked
// on the 12-08 wars from the journal's roster sweeps, 14 days before each:
// CBFW at 04:00 — of members seen in 03:00-06:00 on three days or more, 45 of
// 59 fought; of the rest, 5 of 32. ACE at 13:00 — 47 of 60 against 20 of 37.
// The same split by the OTHER starts' hours told nothing apart (CBFW by
// 13:00: 22 of 38 against 28 of 53), so it is the war's own hours that count.

/** One row of `member_activity` (0381). One per current member. */
export interface ActivityRow {
  player_id: string;
  current_name: string | null;
  game_uid: number;
  member_rank: number | null;
  days_seen: number;
  steps: number;
  steps_moved: number;
  steps_played: number;
  steps_online: number;
  steps_presence_known: number;
  power_rose: number;
  power_fell: number;
  power_first: number | null;
  power_last: number | null;
  largest_fall: number | null;
  kills_gained: number | null;
  last_online_at: string | null;
}

export type Standing = 'core' | 'active' | 'low' | 'dormant' | 'unknown';

/** Best first: the order the screen lists and counts them in. */
export const STANDINGS: readonly Standing[] = ['core', 'active', 'low', 'dormant', 'unknown'];

/** What kept a member out of the standing above theirs. */
export type Reason = 'play' | 'online' | 'duel' | 'events';

export const RULES = {
  /** Fewer steps than this is too little to judge. */
  minSteps: 3,
  /** Share of steps played. */
  playCore: 0.85,
  playActive: 0.6,
  playDormant: 0.3,
  /** Share of read duel days scored on, once at least `duelMinRead` were read. */
  duelCore: 0.8,
  duelActive: 0.5,
  duelMinRead: 3,
  /** Share of the events a member was expected at that they attended, once
   * there were at least `eventsMin` of them. Events gate core only: somebody
   * who plays every day and skips Frankie is still active. */
  eventsCore: 0.5,
  eventsMin: 2,
  /** Hours since last online, at the end of the range. */
  onlineCoreHours: 48,
  onlineActiveHours: 72,
  onlineDormantHours: 168,
  /** UTC hours a member must be seen online in to count for Capital Clash:
   * the hour before its 14:00 start, and the battle. */
  clashHoursUtc: [13, 14, 15],
  /** Days seen in those hours, per fourteen, to count as often there. The
   * Soul Stone war uses the same line: it split the 12-08 wars as well. */
  clashOftenPerFortnight: 3,
  /** The hours around a Soul Stone war's start, as offsets from it: the hour
   * before, the battle, the hour after. */
  warHoursAround: [-1, 0, 1],
} as const;

export interface Share {
  done: number;
  of: number;
}

export interface Judged {
  standing: Standing;
  reasons: Reason[];
  play: Share;
  /** Null when too few duel days were read to judge by. */
  duel: Share | null;
  /** Null when the member was expected at too few events to judge by. */
  events: Share | null;
  /** Null when no unredacted sighting says when they were last online. */
  hoursOffline: number | null;
}

/** Events the member was expected at, and attended. Black Gold counts the
 * battles a member was expected at (`blackGoldExpected`); each typed event
 * counts its present and absent days, not the ones nobody knows about
 * (Capital Clash's ?N), with each event's own rule for a blank (`tallyCounts`). */
export function eventShare(row: ParticipationRow | undefined): Share {
  if (row === undefined) return { done: 0, of: 0 };
  let done = row.black_gold_played;
  let of = blackGoldExpected(row);
  for (const [kind, tally] of Object.entries(row.typed_events)) {
    const counts = tallyCounts(kind, tally);
    done += counts.attended;
    of += counts.attended + counts.missed;
  }
  return { done, of };
}

function ratio(share: Share): number {
  return share.of === 0 ? 0 : share.done / share.of;
}

/** One member's standing. `asOf` is the end of the range, for last online. */
export function judge(
  activity: ActivityRow,
  participation: ParticipationRow | undefined,
  asOf: Date,
): Judged {
  const play: Share = { done: activity.steps_played, of: activity.steps };
  const duelRead = participation?.duel_days_read ?? 0;
  const duel: Share | null =
    participation !== undefined && duelRead >= RULES.duelMinRead
      ? { done: participation.duel_days_scored, of: duelRead }
      : null;
  const allEvents = eventShare(participation);
  const events = allEvents.of >= RULES.eventsMin ? allEvents : null;
  const hoursOffline =
    activity.last_online_at === null
      ? null
      : Math.max(0, (asOf.getTime() - Date.parse(activity.last_online_at)) / 3_600_000);
  const base = { play, duel, events, hoursOffline };

  if (activity.steps < RULES.minSteps) {
    return { ...base, standing: 'unknown', reasons: [] };
  }
  const playShare = ratio(play);
  const gone: Reason[] = [];
  if (playShare < RULES.playDormant) gone.push('play');
  if (hoursOffline !== null && hoursOffline >= RULES.onlineDormantHours) gone.push('online');
  if (gone.length > 0) {
    return { ...base, standing: 'dormant', reasons: gone };
  }

  // Low: any one of these. No last login at all (presence always redacted)
  // is not held against anybody: play already counted their steps.
  const low: Reason[] = [];
  if (playShare < RULES.playActive) low.push('play');
  if (hoursOffline !== null && hoursOffline >= RULES.onlineActiveHours) low.push('online');
  if (duel !== null && ratio(duel) < RULES.duelActive) low.push('duel');
  if (low.length > 0) {
    return { ...base, standing: 'low', reasons: low };
  }

  // Core: all of these. Whatever misses is why they are active instead.
  const short: Reason[] = [];
  if (playShare < RULES.playCore) short.push('play');
  if (hoursOffline !== null && hoursOffline >= RULES.onlineCoreHours) short.push('online');
  if (duel !== null && ratio(duel) < RULES.duelCore) short.push('duel');
  if (events !== null && ratio(events) < RULES.eventsCore) short.push('events');
  return { ...base, standing: short.length === 0 ? 'core' : 'active', reasons: short };
}

/** How a member's hours sit with Capital Clash. `none`: never seen online in
 * the range, which says nothing about the hours. */
export type ClashFit = 'often' | 'sometimes' | 'never' | 'none';

export const CLASH_FITS: readonly ClashFit[] = ['often', 'sometimes', 'never', 'none'];

export interface ClashHours {
  /** Days in the range the member was seen online in the clash hours. */
  days: number;
  /** Whole game days in the range. */
  of: number;
  /** Days seen online at all. */
  seen: number;
  fit: ClashFit;
}

/** A mask with bit h set for each UTC hour h listed. */
export function hourMask(hours: readonly number[]): number {
  return hours.reduce((mask, hour) => mask | (1 << (((hour % 24) + 24) % 24)), 0);
}

const CLASH_MASK = hourMask(RULES.clashHoursUtc);

/** The hours around a Soul Stone war starting at `startHour` (UTC). */
export function warHourMask(startHour: number): number {
  return hourMask(RULES.warHoursAround.map((offset) => startHour + offset));
}

/** The days needed to count as often there, in a range of `windowDays`. */
export function clashOftenDays(windowDays: number): number {
  return Math.ceil((windowDays * RULES.clashOftenPerFortnight) / 14);
}

/** One member's fit for Capital Clash, from their hour masks by UTC date (0389). */
export function clashHours(
  hours: Readonly<Record<string, number>> | undefined,
  windowDays: number,
): ClashHours {
  return hoursFit(hours, windowDays, CLASH_MASK);
}

/** One member's fit for the hours in `within`, from their masks by UTC date. */
export function hoursFit(
  hours: Readonly<Record<string, number>> | undefined,
  windowDays: number,
  within: number,
): ClashHours {
  let days = 0;
  let seen = 0;
  for (const mask of Object.values(hours ?? {})) {
    if (mask !== 0) seen += 1;
    if ((mask & within) !== 0) days += 1;
  }
  const fit: ClashFit =
    seen === 0
      ? 'none'
      : days >= clashOftenDays(windowDays)
        ? 'often'
        : days > 0
          ? 'sometimes'
          : 'never';
  return { days, of: windowDays, seen, fit };
}

/** The participation report's name for the Soul Stone war. */
export const SOUL_STONE_KIND = 'furnace_fury';

/** Wars fought of those held, or null when none was held in the range. */
export function soulStoneShare(row: ParticipationRow | undefined): Share | null {
  const tally = row?.typed_events[SOUL_STONE_KIND];
  if (tally === undefined) return null;
  const counts = tallyCounts(SOUL_STONE_KIND, tally);
  const of = counts.attended + counts.missed;
  return of === 0 ? null : { done: counts.attended, of };
}

export type SoulStoneKey = 'fought' | 'missed' | 'none';

export const SOUL_STONE_KEYS: readonly SoulStoneKey[] = ['fought', 'missed', 'none'];

/** Fought in any war of the range, in none of them, or no war to judge by. */
export function soulStoneKey(share: Share | null): SoulStoneKey {
  return share === null ? 'none' : share.done > 0 ? 'fought' : 'missed';
}

export interface JudgedMember {
  activity: ActivityRow;
  participation: ParticipationRow | undefined;
  judged: Judged;
  /** Null when the hours could not be read. */
  clash: ClashHours | null;
  /** Null when no Soul Stone war was held for this alliance in the range. */
  soulStone: Share | null;
  /** The fit for the Soul Stone war start chosen; null when the hours could
   * not be read or no start is known. */
  war: ClashHours | null;
}

/** Every member of the activity read, joined to their participation row and,
 * when they were read, their hours — for Capital Clash, and for a Soul Stone
 * war starting at `warStart` (a UTC hour) when one is given. */
export function judgeAll(
  activity: readonly ActivityRow[],
  participation: readonly ParticipationRow[],
  asOf: Date,
  hours: readonly OnlineHoursRow[] | null = null,
  windowDays = 14,
  warStart: number | null = null,
): JudgedMember[] {
  const byPlayer = new Map(participation.map((row) => [row.player_id, row]));
  const hoursByPlayer =
    hours === null ? null : new Map(hours.map((row) => [row.player_id, row.hours]));
  const warMask = warStart === null ? null : warHourMask(warStart);
  return activity.map((row) => {
    const match = byPlayer.get(row.player_id);
    const own = hoursByPlayer?.get(row.player_id);
    return {
      activity: row,
      participation: match,
      judged: judge(row, match, asOf),
      clash: hoursByPlayer === null ? null : clashHours(own, windowDays),
      soulStone: soulStoneShare(match),
      war: hoursByPlayer === null || warMask === null ? null : hoursFit(own, windowDays, warMask),
    };
  });
}

/** For each war start, how many members are often online around it: the
 * starts an alliance can fight at, side by side. Counts the members `hours`
 * has, which `member_online_hours` makes the current ones. */
export function oftenByStart(
  hours: readonly OnlineHoursRow[],
  windowDays: number,
  starts: readonly number[],
): Map<number, number> {
  const out = new Map<number, number>();
  for (const start of starts) {
    const mask = warHourMask(start);
    out.set(
      start,
      hours.filter((row) => hoursFit(row.hours, windowDays, mask).fit === 'often').length,
    );
  }
  return out;
}

export function countByStanding(members: readonly JudgedMember[]): Record<Standing, number> {
  const counts: Record<Standing, number> = { core: 0, active: 0, low: 0, dormant: 0, unknown: 0 };
  for (const member of members) counts[member.judged.standing] += 1;
  return counts;
}

/** Names to paste into chat, in the order shown. */
export function namesOf(members: readonly JudgedMember[]): string {
  return members
    .map((member) => member.activity.current_name ?? String(member.activity.game_uid))
    .join(', ');
}

export const REASONS: readonly Reason[] = ['play', 'online', 'duel', 'events'];

/** The game's R1–R5 as the roster reported it, or 'none' when it did not. This
 * is the IN-GAME rank (`member_rank`), not the site's decided one: it is what
 * an officer sees in the game while planning, and where the two differ the
 * roster screen already flags it as work to do. */
export function rankKey(rank: number | null): string {
  return rank === null ? 'none' : `R${rank}`;
}

/** R5 first, 'none' last: the order the chips and the column read in. */
export function rankKeysOf(members: readonly JudgedMember[]): string[] {
  const ranks = [...new Set(members.map((member) => member.activity.member_rank))];
  return ranks.sort((a, b) => (a === null ? 1 : b === null ? -1 : b - a)).map(rankKey);
}

/** What the officer narrowed the list to. Within one group the choices are
 * alternatives (R4 or R5); across groups they all have to hold (R4 or R5, AND
 * dormant). An empty group does not filter. */
export interface MemberFilter {
  standings: readonly Standing[];
  ranks: readonly string[];
  /** A member matches when ANY of their reasons is chosen. */
  reasons: readonly Reason[];
  clash: readonly ClashFit[];
  soulStone: readonly SoulStoneKey[];
  /** The fit for the Soul Stone war start chosen on the screen. */
  war: readonly ClashFit[];
  query: string;
}

export const NO_FILTER: MemberFilter = {
  standings: [],
  ranks: [],
  reasons: [],
  clash: [],
  soulStone: [],
  war: [],
  query: '',
};

type Facet = 'standings' | 'ranks' | 'reasons' | 'clash' | 'soulStone' | 'war';

export function isFiltered(filter: MemberFilter): boolean {
  return (
    filter.standings.length > 0 ||
    filter.ranks.length > 0 ||
    filter.reasons.length > 0 ||
    filter.clash.length > 0 ||
    filter.soulStone.length > 0 ||
    filter.war.length > 0 ||
    filter.query.trim() !== ''
  );
}

/** A member's clash fit, or 'none' when the hours were not read. */
function fitOf(member: JudgedMember): ClashFit {
  return member.clash?.fit ?? 'none';
}

/** A member's Soul Stone war fit, or 'none' when it is not known. */
function warFitOf(member: JudgedMember): ClashFit {
  return member.war?.fit ?? 'none';
}

/** Whether a member passes the filter, leaving one group out when asked: the
 * count on a chip is what choosing it would show given everything else. */
function passes(member: JudgedMember, filter: MemberFilter, skip?: Facet): boolean {
  const { activity, judged } = member;
  if (skip !== 'standings' && filter.standings.length > 0) {
    if (!filter.standings.includes(judged.standing)) return false;
  }
  if (skip !== 'ranks' && filter.ranks.length > 0) {
    if (!filter.ranks.includes(rankKey(activity.member_rank))) return false;
  }
  if (skip !== 'reasons' && filter.reasons.length > 0) {
    if (!judged.reasons.some((reason) => filter.reasons.includes(reason))) return false;
  }
  if (skip !== 'clash' && filter.clash.length > 0) {
    if (!filter.clash.includes(fitOf(member))) return false;
  }
  if (skip !== 'soulStone' && filter.soulStone.length > 0) {
    if (!filter.soulStone.includes(soulStoneKey(member.soulStone))) return false;
  }
  if (skip !== 'war' && filter.war.length > 0) {
    if (!filter.war.includes(warFitOf(member))) return false;
  }
  const needle = filter.query.trim().toLocaleLowerCase();
  if (needle !== '') {
    const name = (activity.current_name ?? '').toLocaleLowerCase();
    if (!name.includes(needle) && !String(activity.game_uid).includes(needle)) return false;
  }
  return true;
}

export function filterMembers(
  members: readonly JudgedMember[],
  filter: MemberFilter,
): JudgedMember[] {
  return members.filter((member) => passes(member, filter));
}

export interface FacetCounts {
  standings: Record<Standing, number>;
  ranks: Record<string, number>;
  reasons: Record<Reason, number>;
  clash: Record<ClashFit, number>;
  soulStone: Record<SoulStoneKey, number>;
  war: Record<ClashFit, number>;
}

/** The number on each chip: members that would show if it were chosen, with
 * every OTHER group (and the search) as it stands. */
export function facetCounts(members: readonly JudgedMember[], filter: MemberFilter): FacetCounts {
  const standings = countByStanding(
    members.filter((member) => passes(member, filter, 'standings')),
  );
  const ranks: Record<string, number> = {};
  for (const member of members) {
    if (!passes(member, filter, 'ranks')) continue;
    const key = rankKey(member.activity.member_rank);
    ranks[key] = (ranks[key] ?? 0) + 1;
  }
  const reasons: Record<Reason, number> = { play: 0, online: 0, duel: 0, events: 0 };
  for (const member of members) {
    if (!passes(member, filter, 'reasons')) continue;
    for (const reason of member.judged.reasons) reasons[reason] += 1;
  }
  const clash: Record<ClashFit, number> = { often: 0, sometimes: 0, never: 0, none: 0 };
  for (const member of members) {
    if (passes(member, filter, 'clash')) clash[fitOf(member)] += 1;
  }
  const soulStone: Record<SoulStoneKey, number> = { fought: 0, missed: 0, none: 0 };
  for (const member of members) {
    if (passes(member, filter, 'soulStone')) soulStone[soulStoneKey(member.soulStone)] += 1;
  }
  const war: Record<ClashFit, number> = { often: 0, sometimes: 0, never: 0, none: 0 };
  for (const member of members) {
    if (passes(member, filter, 'war')) war[warFitOf(member)] += 1;
  }
  return { standings, ranks, reasons, clash, soulStone, war };
}

/** Add a choice to a group, or take it out if it is there. */
export function toggled<T>(chosen: readonly T[], value: T): T[] {
  return chosen.includes(value) ? chosen.filter((item) => item !== value) : [...chosen, value];
}

/** The windows offered: the last N whole game days. */
export const WINDOW_DAYS = [7, 14, 28] as const;
export type WindowDays = (typeof WINDOW_DAYS)[number];

const DAY_MS = 86_400_000;
const RESET_HOUR_MS = 2 * 3_600_000;

export interface ActivityWindow {
  /** The first game day's 02:00 UTC. */
  from: string;
  /** Today's 02:00 UTC: events and the duel count whole days only, so a duel
   * still running today is not counted as missed. Power and presence run on
   * past it, up to the moment they are fetched (`fetchActivity`). */
  eventsTo: string;
}

/** The last `days` whole game days. */
export function activityWindow(now: Date, days: WindowDays): ActivityWindow {
  const today = Math.floor((now.getTime() - RESET_HOUR_MS) / DAY_MS) * DAY_MS + RESET_HOUR_MS;
  return {
    from: new Date(today - days * DAY_MS).toISOString(),
    eventsTo: new Date(today).toISOString(),
  };
}

/** The roster's evidence, and the instant it was asked up to. */
export interface ActivitySnapshot {
  rows: ActivityRow[];
  asOf: string;
}

/** One member per row: a roster is far under PostgREST's 1,000.
 *
 * The cutoff is taken HERE, on every call, not handed in by the page. The page
 * keeps one clock for its whole life; a refresh that asked up to that instant
 * again would never see a sweep that landed after it, and the screen would sit
 * frozen through every Refresh (Codex review on #739). `asOf` goes back with the
 * rows so the last-online ages are measured from the same instant. */
export async function fetchActivity(
  from: string,
  clock: () => Date = () => new Date(),
): Promise<ActivitySnapshot> {
  const asOf = clock().toISOString();
  const { data, error } = await supabase.rpc('member_activity', { p_from: from, p_to: asOf });
  if (error) {
    throw new Error(`activity query failed: ${error.message}`);
  }
  return { rows: (data ?? []) as unknown as ActivityRow[], asOf };
}

/** One row of `member_online_hours` (0389): UTC date -> a mask with bit h set
 * for each hour h (UTC) the member was seen online. One per current member. */
export interface OnlineHoursRow {
  player_id: string;
  hours: Record<string, number>;
}

/** The hours over whole game days only, [from, to): a fit judged on today's
 * first hours would move through the day. */
export async function fetchOnlineHours(from: string, to: string): Promise<OnlineHoursRow[]> {
  const { data, error } = await supabase.rpc('member_online_hours', { p_from: from, p_to: to });
  if (error) {
    throw new Error(`hours query failed: ${error.message}`);
  }
  return (data ?? []) as unknown as OnlineHoursRow[];
}
