import { supabase } from '../../lib/supabase';
import { SERVER_ZONE, zonedDayKey } from '../../lib/timezone';

export interface Fire {
  at: string;
  until: string;
  estimated: boolean;
  offline: boolean | null;
  mine: boolean;
}

export interface DayAlerts {
  day: string;
  attack: number;
  shield: number;
  unmatched: number;
  viewports: number;
  viewportFirst: string | null;
  viewportLast: string | null;
  first: string | null;
  last: string | null;
}

export interface Alert {
  kind: 'attack' | 'shield';
  sent: string;
  at: string | null;
  beforeReset: boolean;
  attacks: number;
  scouts: number;
  rallies: number;
}

export const WINDOWS = [5, 10, 15] as const;
export type Minutes = (typeof WINDOWS)[number];
export interface Opening {
  minutes: Minutes;
  status: 'up' | 'down' | 'unknown';
  /** Even an inconclusive early sighting can have a time. */
  at: string | null;
  /** First direct march after confirmed absence, inside the window and later that day. */
  hit: string | null;
  later: string | null;
}

export interface DayRecord {
  opening: Opening[];
  day: string;
  uid: string;
  name: string;
  first: string | null;
  last: string | null;
  /** First of two consecutive open sightings, not the time a shield ran out. */
  open: string | null;
  single: string | null;
  shieldAlert: string | null;
  attacked: string | null;
  attacks: number;
  offlineAttacks: number;
  firstOfflineAttack: string | null;
  alerts: Alert[];
  fires: Fire[];
}

export interface History {
  alliance: string;
  code: string;
  canLog: boolean;
  server: 580;
  days: string[];
  alerts: DayAlerts[];
  records: DayRecord[];
}

function stamp(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}
const absentOrStamp = (value: unknown) => value === null || stamp(value);
const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object';

const isCount = (n: unknown): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;

function isDayAlerts(value: unknown): value is DayAlerts {
  return (
    isObject(value) &&
    typeof value.day === 'string' &&
    isCount(value.attack) &&
    isCount(value.shield) &&
    isCount(value.unmatched) &&
    value.unmatched <= value.attack + value.shield &&
    isCount(value.viewports) &&
    absentOrStamp(value.viewportFirst) &&
    absentOrStamp(value.viewportLast) &&
    absentOrStamp(value.first) &&
    absentOrStamp(value.last)
  );
}

function isAlert(value: unknown): value is Alert {
  return (
    isObject(value) &&
    (value.kind === 'attack' || value.kind === 'shield') &&
    stamp(value.sent) &&
    absentOrStamp(value.at) &&
    typeof value.beforeReset === 'boolean' &&
    isCount(value.attacks) &&
    isCount(value.scouts) &&
    isCount(value.rallies)
  );
}

function isOpening(value: unknown, index: number): value is Opening {
  return (
    isObject(value) &&
    value.minutes === WINDOWS[index] &&
    (value.status === 'up' || value.status === 'down' || value.status === 'unknown') &&
    (value.status === 'unknown' ? absentOrStamp(value.at) : stamp(value.at)) &&
    (value.status === 'down'
      ? absentOrStamp(value.hit) && absentOrStamp(value.later)
      : value.hit === null && value.later === null)
  );
}

function isRecord(value: unknown): value is DayRecord {
  return (
    isObject(value) &&
    typeof value.day === 'string' &&
    Array.isArray(value.opening) &&
    value.opening.length === WINDOWS.length &&
    value.opening.every(isOpening) &&
    typeof value.uid === 'string' &&
    typeof value.name === 'string' &&
    absentOrStamp(value.first) &&
    absentOrStamp(value.last) &&
    absentOrStamp(value.open) &&
    absentOrStamp(value.single) &&
    absentOrStamp(value.attacked) &&
    isCount(value.attacks) &&
    value.attacks > 0 === (value.attacked !== null) &&
    isCount(value.offlineAttacks) &&
    value.offlineAttacks <= value.attacks &&
    absentOrStamp(value.firstOfflineAttack) &&
    absentOrStamp(value.shieldAlert) &&
    Array.isArray(value.alerts) &&
    value.alerts.every(isAlert) &&
    Array.isArray(value.fires) &&
    value.fires.every(
      (fire) =>
        isObject(fire) &&
        stamp(fire.at) &&
        stamp(fire.until) &&
        typeof fire.estimated === 'boolean' &&
        (fire.offline === null || typeof fire.offline === 'boolean') &&
        typeof fire.mine === 'boolean',
    )
  );
}

// Fail the report rather than silently removing a player from a count.
export function parseHistory(value: unknown, alliance: string): History | null {
  if (value === null) return null;
  if (
    !isObject(value) ||
    typeof value.alliance !== 'string' ||
    alliance !== value.alliance ||
    value.server !== 580 ||
    !Array.isArray(value.alerts) ||
    !value.alerts.every(isDayAlerts) ||
    typeof value.code !== 'string' ||
    typeof value.canLog !== 'boolean' ||
    !Array.isArray(value.days) ||
    !value.days.every((day) => typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)) ||
    !Array.isArray(value.records) ||
    !value.records.every(isRecord)
  ) {
    throw new Error('Unexpected alliance history response');
  }
  // A missing or duplicated day must not look like zero notifications.
  const days = new Set(value.days);
  if (
    days.size !== value.days.length ||
    value.alerts.length !== days.size ||
    new Set(value.alerts.map((a) => a.day)).size !== days.size ||
    !value.alerts.every((a) => days.has(a.day)) ||
    !value.records.every((r) => days.has(r.day)) ||
    new Set(value.records.map((r) => r.day + r.uid)).size !== value.records.length
  ) {
    throw new Error('Incomplete kill day periods');
  }
  return {
    server: value.server,
    alerts: value.alerts,
    alliance: value.alliance,
    code: value.code,
    canLog: value.canLog,
    days: value.days,
    records: value.records,
  };
}

export function historyKey(user: string, alliance: string) {
  return ['killDay', 'history', user, alliance] as const;
}

export async function fetchHistory(alliance: string) {
  const { data, error } = await supabase.rpc('kill_day_history');
  if (error?.code === 'PGRST202') return 'missing' as const;
  if (error) throw new Error(error.message);
  return parseHistory(data, alliance);
}

export async function recordFire(alliance: string, uid: string, at: string, remove: boolean) {
  const { data, error } = await supabase.rpc('record_kill_day_fire', {
    p_alliance: alliance,
    p_game_uid: uid,
    p_seen_at: at,
    p_remove: remove,
  });
  if (error || data !== true) throw new Error('Could not record the observed fire');
}

/** Server midnight is 02:00 UTC, including days that change the local DST offset. */
export function observedAt(day: string, time: string) {
  if (!/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(time)) return null;
  const utc = Date.parse(`${day}T${time}Z`);
  if (!Number.isFinite(utc)) return null;
  const at = new Date(utc + 2 * 60 * 60 * 1000).toISOString();
  return zonedDayKey(at, SERVER_ZONE) === day ? at : null;
}

export type Filter = Opening['status'] | 'downAttacked' | 'attacked' | 'none' | 'all';

/** Use the same half-open game-clock interval for map coverage and direct attacks. */
export function openingWindow(day: string, minutes: Minutes) {
  const start = Date.parse(`${day}T02:00:00Z`);
  const end = start + minutes * 60_000;
  return (time: string | null) => {
    if (!time) return false;
    const at = Date.parse(time);
    return start <= at && at < end;
  };
}

/** 0469 returns the first direct hostile march separately from map/alert evidence.
 * Keep its post-observation hit times intact, even when the first march was earlier. */
export function membersOnDay(records: readonly DayRecord[], day: string, minutes: Minutes) {
  const inWindow = openingWindow(day, minutes);
  return records
    .filter((row) => row.day === day)
    .map((row) => {
      const opening = row.opening.find((item) => item.minutes === minutes);
      if (!opening) throw new Error('Missing opening period');
      const attackFirst =
        row.attacked !== null &&
        inWindow(row.attacked) &&
        (opening.status === 'unknown' ||
          !opening.at ||
          Date.parse(row.attacked) <= Date.parse(opening.at));
      const shield = attackFirst
        ? { status: 'down' as const, at: row.attacked }
        : { status: opening.status, at: opening.at };
      return {
        row,
        uid: row.uid,
        name: row.name || row.uid,
        opening,
        shield,
        attackFirst,
        filters: {
          all: true,
          downAttacked: shield.status === 'down' && row.attacks > 0,
          up: shield.status === 'up',
          down: shield.status === 'down',
          unknown: shield.status === 'unknown',
          attacked: row.attacks > 0,
          none: row.attacks === 0,
        },
      };
    })
    .sort(
      (a, b) =>
        Number(b.filters.downAttacked) - Number(a.filters.downAttacked) ||
        b.row.attacks - a.row.attacks ||
        Number(b.filters.down) - Number(a.filters.down) ||
        a.name.localeCompare(b.name),
    );
}
