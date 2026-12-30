// Home's Today and Tomorrow (owner, 2026-12-22): the big things on, day by day
// on the game's clock, decided from plain rows.
//
// Three sources. What the game told the collector about OUR alliance (siege,
// Frankie, Black Gold, the season's alliance war); the server's own calendar;
// and the season events the calendar carries no hours for, written down here as
// the owner gave them. The alliance war can also be entered on the Alarms page.

import type { Season } from '../../lib/seasons';
import { seasonPhase } from '../../lib/seasons';
import { SERVER_ZONE, zonedDayKey } from '../../lib/timezone';
import type { CalendarConfig } from '../calendar/categoryModel';
import {
  type CalendarEvent,
  addDays,
  endWithSeason,
  isStanding,
  isUnidentified,
  lastServerDay,
  runsOn,
  serverDay,
} from '../calendar/data';
import { categoryOf } from '../calendar/data';
import { levelOf, weekdayOf } from '../tradeShop/tradeShop';

export interface DayEvent {
  key: string;
  title: string;
  /** When it starts, one or several times; empty for something on all day. */
  times: string[];
  /** For something on all day that finishes this day: when. */
  endsAt: string | null;
  blackGold: boolean;
  /** It has an hour, and nobody has entered it yet. */
  timeUnset?: boolean;
}

/** The season these hours belong to. */
const TIMED_SEASON = 4;
/** When it ends, for as long as the season table has no end of its own: the
 * owner read "26d 7h left" off the game on 2026-12-22, which is this reset. */
export const TIMED_SEASON_END = '2027-01-18T02:00:00Z';
const MIASMA_BURSTS = ['00:15', '09:15', '17:15'];
const TRADE_WAR = '12:00';
const TUESDAY = 2;

/** An instant given as a server day and a server clock time. */
const at = (day: string, clock: string) => new Date(`${day}T${clock}:00-02:00`).toISOString();

/** A captured time with no end is taken to be over an hour after it starts. */
const ASSUMED_MS = 60 * 60 * 1000;
/** Up to this long, an event is worth naming on every day it runs. A longer one
 * is named on the day it starts and the day it ends. */
const SHORT_MS = 3 * 24 * 60 * 60 * 1000;

function seasonEvents(day: string, seasons: readonly Season[], now: Date): DayEvent[] {
  const phase = seasonPhase(seasons, now);
  if (phase.phase !== 'active' || phase.season.id !== TIMED_SEASON) return [];
  const end = Date.parse(phase.season.endsAt ?? TIMED_SEASON_END);
  const event = (key: string, title: string, clocks: string[]): DayEvent => ({
    key,
    title,
    times: clocks.map((clock) => at(day, clock)).filter((iso) => Date.parse(iso) < end),
    endsAt: null,
    blackGold: false,
  });
  const out = [event('miasma', 'Miasma Burst', MIASMA_BURSTS)];
  const level = levelOf(day);
  if (level !== null) out.push(event('trade', `Trade Shop · Lv ${level}`, [TRADE_WAR]));
  return out.filter((entry) => entry.times.length > 0);
}

/** The season's alliance war under the name on its entry, so a new season needs
 * nothing here. The game's hour wins over a typed one for the same day. In
 * Season 4 a Tuesday with no hour still names the fight and says it is missing. */
function warEvents(day: string, sources: DaySources, now: Date): DayEvent[] {
  if (sources.war === null) return [];
  const base = { key: 'war', endsAt: null, blackGold: false };
  const known = sources.war.filter((entry) => serverDay(entry.startsAt) === day);
  const told = known.filter((entry) => entry.fromGame);
  const used = told.length > 0 ? told : known;
  const [first] = used;
  if (first !== undefined) {
    const times = used.filter((entry) => !isOver(entry, now)).map((entry) => entry.startsAt);
    return times.length > 0 ? [{ ...base, title: first.title, times }] : [];
  }
  const phase = seasonPhase(sources.seasons, now);
  if (phase.phase !== 'active' || phase.season.id !== TIMED_SEASON) return [];
  if (weekdayOf(day) !== TUESDAY) return [];
  if (Date.parse(at(day, '00:00')) >= Date.parse(phase.season.endsAt ?? TIMED_SEASON_END))
    return [];
  return [{ ...base, title: 'Soulstone Scramble', times: [], timeUnset: true }];
}

/** What a calendar event shares with one already listed from a better source:
 * the calendar knows the week, the others know the hour. Bio-Mutant is Frankie,
 * at the hours the alliance picked. */
const TOLD_ELSEWHERE =
  /black gold|alliance duel|frankie|bio.?mutant|zombie siege|miasma|soul.?stone|trade shop|merchant guild|survival preparedness/i;
/** Not worth a line on Home (owner, 2026-12-22, 2026-12-24 and 2026-12-30; Lucky
 * Chest takes Tech Lucky Chest with it). King Scorpion is Season 3's, still in
 * the calendar the game sends a Season 4 server (2026-12-26). */
const NOT_LISTED =
  /\btyrant[\s-]?[cdv]\b|killing spree|good goodies|king scorpion|sunken treasure|wilderness fishing|lucky chest/i;
/** Half an hour on one day of the week the calendar gives it. */
const ONI_KING = /oni king/i;
/** Something to buy, whatever category it was filed under: the game's own shop,
 * pack and draw types (`SHOP_TYPES`, gamedata/names.py), and the names of those
 * that share a type with an event. */
const SHOP_TYPES: ReadonlySet<number> = new Set([
  20, 27, 36, 43, 45, 46, 93, 205, 240, 250, 257, 274, 288, 998,
]);
const SHOP_NAME = /customi[sz]e|\b(shop|store|market|pack|package|bundle|gift|exchange|sale)s?\b/i;
/** Only that it is on matters: every day it runs, with no hour. */
const DAY_ONLY = /muta.?beast/i;

/** The Oni King fight, on its own day at the hour our server's president picked.
 * With no hour picked it is on the event's last day, which is when every slot
 * is, and says so. Nothing until the hours are read. */
function oniKingEvent(
  day: string,
  event: { key: string; title: string; start: string; end: string },
  fights: DaySources['oniKing'],
  now: Date,
): DayEvent[] {
  if (fights === null) return [];
  const { key, title } = event;
  const base = { key, title, endsAt: null, blackGold: false };
  const fight = fights.find(
    ({ startsAt }) =>
      Date.parse(startsAt) >= Date.parse(event.start) &&
      Date.parse(startsAt) < Date.parse(event.end),
  );
  if (fight === undefined) {
    return lastServerDay(event.end) === day ? [{ ...base, times: [], timeUnset: true }] : [];
  }
  if (serverDay(fight.startsAt) !== day || Date.parse(fight.endsAt) <= now.getTime()) return [];
  return [{ ...base, times: [fight.startsAt] }];
}

function calendarEvents(day: string, sources: DaySources, now: Date): DayEvent[] {
  const { calendar, serverId, config } = sources;
  const ours = calendar.filter((event) => event.server_id === serverId);
  return endWithSeason(ours).flatMap((event): DayEvent[] => {
    const { name, starts_at: start, ends_at: end } = event;
    const category = categoryOf(event, config.knownKeys);
    if (
      name === null ||
      start === null ||
      end === null ||
      Date.parse(end) <= now.getTime() ||
      isUnidentified(event) ||
      isStanding(event, config.standingMs) ||
      config.hiddenEvents.has(event.activity_id) ||
      !config.visibleKeys.has(category) ||
      category === 'pass' ||
      category === 'premium' ||
      TOLD_ELSEWHERE.test(name) ||
      NOT_LISTED.test(name) ||
      SHOP_NAME.test(name) ||
      (event.activity_type !== null && SHOP_TYPES.has(event.activity_type)) ||
      !runsOn(event, day)
    ) {
      return [];
    }
    if (ONI_KING.test(name)) {
      const key = `cal:${event.activity_id}`;
      return oniKingEvent(day, { key, title: name, start, end }, sources.oniKing, now);
    }
    if (DAY_ONLY.test(name)) {
      return [
        {
          key: `cal:${event.activity_id}`,
          title: name,
          times: [],
          endsAt: null,
          blackGold: false,
        },
      ];
    }
    const first = serverDay(start) === day;
    const last = lastServerDay(end) === day;
    if (Date.parse(end) - Date.parse(start) > SHORT_MS && !first && !last) return [];
    return [
      {
        key: `cal:${event.activity_id}`,
        title: name,
        // Midnight is the day turning over, not an hour to turn up at.
        times: first && start !== at(day, '00:00') ? [new Date(start).toISOString()] : [],
        endsAt: last ? end : null,
        blackGold: false,
      },
    ];
  });
}

interface TimedEntry {
  id: string;
  title: string;
  startsAt: string;
  endsAt: string | null;
}

const isOver = (entry: TimedEntry, now: Date) =>
  (entry.endsAt === null ? Date.parse(entry.startsAt) + ASSUMED_MS : Date.parse(entry.endsAt)) <=
  now.getTime();

export interface DaySources {
  captured: readonly TimedEntry[];
  /** The alliance war's hours, told by the game or typed; null until read. */
  war: readonly (TimedEntry & { fromGame: boolean })[] | null;
  /** Our server's Oni King fights, the newest pick first; null until read. */
  oniKing: readonly { startsAt: string; endsAt: string }[] | null;
  calendar: readonly CalendarEvent[];
  serverId: number | null;
  config: Pick<CalendarConfig, 'hiddenEvents' | 'visibleKeys' | 'knownKeys' | 'standingMs'>;
  seasons: readonly Season[];
  /** 1 = A, 2 = B: the other team's Black Gold is left out. Null shows both. */
  team: number | null;
}

/** What is on for server day `day`, soonest first, what is on all day last.
 * Anything already over by `now` is gone, an earlier burst today included. */
export function dayEvents(day: string, sources: DaySources, now: Date): DayEvent[] {
  const other = sources.team === 1 ? 'team b' : sources.team === 2 ? 'team a' : null;
  // The war is among the captured times too: it is listed once, by warEvents.
  const wars = new Set(sources.war?.map((entry) => entry.id));
  const captured = sources.captured
    .filter((entry) => !wars.has(entry.id))
    .filter((entry) => serverDay(entry.startsAt) === day)
    .map((entry) => ({ ...entry, blackGold: /black gold/i.test(entry.title) }))
    .filter((e) => !(e.blackGold && other !== null && e.title.toLowerCase().includes(other)))
    .filter((e) => !isOver(e, now))
    .map(
      (e): DayEvent => ({
        key: e.id,
        title: e.title,
        times: [e.startsAt],
        endsAt: null,
        blackGold: e.blackGold,
      }),
    );
  const season = seasonEvents(day, sources.seasons, now)
    .map((event) => ({
      ...event,
      times: event.times.filter((iso) => Date.parse(iso) + ASSUMED_MS > now.getTime()),
    }))
    .filter((event) => event.times.length > 0);
  const calendar = calendarEvents(day, sources, now);
  return [...captured, ...season, ...warEvents(day, sources, now), ...calendar].sort(
    (a, b) =>
      (a.times[0] ?? '9').localeCompare(b.times[0] ?? '9') || a.title.localeCompare(b.title),
  );
}

/** Today and tomorrow on the game's clock. */
export function twoDays(now: Date): [string, string] {
  const today = zonedDayKey(now.toISOString(), SERVER_ZONE);
  return [today, addDays(today, 1)];
}
