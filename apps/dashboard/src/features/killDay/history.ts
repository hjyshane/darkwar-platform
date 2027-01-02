import { supabase } from '../../lib/supabase';
import { SERVER_ZONE, zonedDayKey } from '../../lib/timezone';

export interface Fire {
  at: string;
  until: string;
  estimated: boolean;
  offline: boolean | null;
  mine: boolean;
}

export interface DayRecord {
  day: string;
  uid: string;
  name: string;
  first: string | null;
  last: string | null;
  /** First of two consecutive open sightings, not the time a shield ran out. */
  open: string | null;
  single: string | null;
  attacked: string | null;
  attacks: number;
  fires: Fire[];
}

export interface History {
  alliance: string;
  code: string;
  canLog: boolean;
  days: string[];
  records: DayRecord[];
}

function stamp(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}
const absentOrStamp = (value: unknown) => value === null || stamp(value);
const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object';

function isRecord(value: unknown): value is DayRecord {
  return (
    isObject(value) &&
    typeof value.day === 'string' &&
    typeof value.uid === 'string' &&
    typeof value.name === 'string' &&
    absentOrStamp(value.first) &&
    absentOrStamp(value.last) &&
    absentOrStamp(value.open) &&
    absentOrStamp(value.single) &&
    absentOrStamp(value.attacked) &&
    typeof value.attacks === 'number' &&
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
export function parseHistory(value: unknown, alliance: string | null): History | null {
  if (value === null) return null;
  if (
    !isObject(value) ||
    typeof value.alliance !== 'string' ||
    (alliance !== null && alliance !== value.alliance) ||
    typeof value.code !== 'string' ||
    typeof value.canLog !== 'boolean' ||
    !Array.isArray(value.days) ||
    !value.days.every((day) => typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)) ||
    !Array.isArray(value.records) ||
    !value.records.every(isRecord)
  ) {
    throw new Error('Unexpected alliance history response');
  }
  return {
    alliance: value.alliance,
    code: value.code,
    canLog: value.canLog,
    days: value.days,
    records: value.records,
  };
}

export function historyKey(user: string, alliance: string | null) {
  return ['killDay', 'history', user, alliance] as const;
}

export async function fetchHistory(alliance: string | null) {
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

export type Filter =
  | 'first'
  | 'open'
  | 'fire'
  | 'offline'
  | 'attacked'
  | 'missing'
  | 'all'
  | 'signal'
  | 'possibleOffline';
export const matches = (day: DayRecord, filter: Filter) => {
  switch (filter) {
    case 'first':
      return day.open !== null && day.open === day.first;
    case 'open':
      return day.open !== null;
    case 'fire':
      return day.fires.some((fire) => !fire.estimated);
    case 'signal':
      return day.fires.some((fire) => fire.estimated);
    case 'possibleOffline':
      return day.fires.some((fire) => fire.estimated && fire.offline === true);
    case 'offline':
      return day.fires.some((fire) => !fire.estimated && fire.offline === true);
    case 'attacked':
      return day.attacks > 0;
    case 'missing':
      return day.first === null;
    case 'all':
      return true;
  }
};

export function byMember(rows: readonly DayRecord[]) {
  const grouped = new Map<string, DayRecord[]>();
  for (const row of rows) {
    const list = grouped.get(row.uid);
    if (list) list.push(row);
    else grouped.set(row.uid, [row]);
  }
  const members = [...grouped].map(([uid, days]) => {
    days.sort((a, b) => b.day.localeCompare(a.day));
    const count = (filter: Filter) => days.filter((day) => matches(day, filter)).length;
    return {
      uid,
      name: days[0]?.name || uid,
      days,
      first: count('first'),
      open: count('open'),
      fire: count('fire'),
      offline: count('offline'),
      signal: count('signal'),
      possibleOffline: count('possibleOffline'),
      attacked: count('attacked'),
      missing: count('missing'),
    };
  });
  return members.sort(
    (a, b) =>
      b.offline - a.offline ||
      b.possibleOffline - a.possibleOffline ||
      b.fire - a.fire ||
      b.signal - a.signal ||
      b.first - a.first ||
      b.open - a.open ||
      b.attacked - a.attacked ||
      a.name.localeCompare(b.name),
  );
}
