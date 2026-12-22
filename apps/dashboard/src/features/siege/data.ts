// Zombie Siege, as an Events tab (owner, 2026-12-11): each member's score on
// one siege, the wave their city held to and whom they reinforced, and
// whether the roster sweep saw them online during it.
//
// FOUR SOURCES:
//   siege_member_scores (0383,   one row per current member: the latest score
//                        0415)   read off the siege's personal board that day,
//                                and from the battle stream the last wave their
//                                city held, the first it fell at, and the other
//                                members' cities and waves they reinforced
//   siege_score_reads (0383)     one row per time the board was opened: which
//                                days have a siege, and when it was read
//   alliance_event_times (0249)  when the alliance set the siege to start
//   member_online_hours (0389)   the hours the roster sweep saw each member
//                                online -- officers and admins only
//
// THE BATTLE STREAM (`push.battle.round.batch`, 0415) is what the client saw
// of the fight, so it has gaps: on 2026-12-10 it saw 1,363 of 2,100 city waves
// to an end. Null is "not seen", never "none": `wavesHeld` null is a city the
// stream never showed, and `reinforcedWaves` is null for everyone on a day
// with no stream at all (0 is "seen, and helped nobody").

import { supabase } from '../../lib/supabase';
import { type SortState, searchRows, sortRows } from '../../lib/tableControls';
import type { OnlineHoursRow } from '../participation/activity';

const HOUR_MS = 3_600_000;
/** The game day turns over at 02:00 UTC (midnight server time). */
const DAY_TURNS_MS = 2 * HOUR_MS;
/** How long a siege is taken to run when the game gave no end: its waves
 * come every 90 seconds and the 2026-12-10 boards were read within 40 minutes
 * of each other, so an hour holds it. */
export const SIEGE_HOURS = 1;

export interface SiegeMember {
  playerId: string;
  name: string | null;
  memberRank: number | null;
  /** Null: not on the board that day (no score yet, or the board was never
   * read after they scored). Not zero. */
  score: number | null;
  rank: number | null;
  /** The last wave their city held before its first fall. Null: the city
   * was never seen held, or no siege start was captured to number the waves. */
  wavesHeld: number | null;
  /** The first wave seen to break the city. Null: no fall was seen, so
   * `wavesHeld` is a floor. */
  fellAt: number | null;
  /** Other members' cities their marches were seen fighting at. */
  reinforcedMembers: number | null;
  /** And at how many waves, all those cities together. */
  reinforcedWaves: number | null;
}

/** The query key of one siege day, shared by this tab and the alliance
 * overview's siege row: the latest siege (`day` null) is one read for both. */
export function siegeDayKey(allianceId: string | null, day: string | null) {
  return ['siege', 'day', allianceId, day] as const;
}

export interface SiegeDay {
  /** The game day of the siege; null when no board has been read at all. */
  heldOn: string | null;
  lastReadAt: string | null;
  members: SiegeMember[];
}

/** Every current member on one siege day; `day` null is the latest one any
 * member scored on. One row per member, so this never meets the 1,000 cap. */
export async function fetchSiegeDay(day: string | null): Promise<SiegeDay> {
  const { data, error } = await supabase.rpc(
    'siege_member_scores',
    day === null ? {} : { p_held_on: day },
  );
  if (error) {
    throw new Error(`siege scores query failed: ${error.message}`);
  }
  const rows = data ?? [];
  return {
    heldOn: rows[0]?.held_on ?? day,
    lastReadAt: rows[0]?.last_read_at ?? null,
    // Null at runtime for "not on the board", whatever the generated type says.
    members: rows.map((row) => ({
      playerId: row.player_id,
      name: row.current_name as string | null,
      memberRank: row.member_rank as number | null,
      score: (row.score as number | null) === null ? null : Number(row.score),
      rank: (row.rank as number | null) === null ? null : Number(row.rank),
      ...waves(row.waves_held as number | null, row.fell_at_wave as number | null),
      reinforcedMembers: row.reinforced_members as number | null,
      reinforcedWaves: row.reinforced_waves as number | null,
    })),
  };
}

/** A city that fell at the first wave held none; that is a measurement, not
 * a gap, so it reads 0. A later first fall with nothing held before it is
 * waves the stream did not see: still unknown. */
export function waves(
  held: number | null,
  fellAt: number | null,
): Pick<SiegeMember, 'wavesHeld' | 'fellAt'> {
  return { wavesHeld: held === null && fellAt === 1 ? 0 : held, fellAt };
}

/** Whether the day had any battle stream: the read gives every member a
 * reinforcement count (0 included) then, and none otherwise. */
export function streamSeen(day: SiegeDay): boolean {
  return day.members.some((member) => member.reinforcedWaves !== null);
}

/** A member's row as the table sorts it. */
export interface SiegeRow extends SiegeMember {
  /** Officers and admins only; null where the column is not shown. */
  online: boolean | null;
}

/** The table: filtered by name, then sorted (unknowns last, tableControls). */
export function siegeRows(
  members: readonly SiegeMember[],
  online: ReadonlyMap<string, boolean> | null,
  query: string,
  sort: SortState | readonly SortState[] | null,
): SiegeRow[] {
  const rows = members.map((member) => ({
    ...member,
    online: online === null ? null : (online.get(member.playerId) ?? null),
  }));
  return sortRows(searchRows(rows, query, ['name']), sort);
}

/** One opening of the siege board. */
export interface SiegeRead {
  heldOn: string;
  capturedAt: string;
}

/** The board's reads on our server, newest first. A read is a row per time
 * somebody opened the board -- a handful per siege -- so the cap is years off;
 * ordered newest first so it would drop the oldest if it ever came. */
export async function fetchSiegeReads(serverId: number): Promise<SiegeRead[]> {
  const { data, error } = await supabase
    .from('siege_score_reads')
    .select('held_on, captured_at')
    .eq('collected_from_server_id', serverId)
    .order('held_on', { ascending: false })
    .order('captured_at', { ascending: false })
    .limit(1000);
  if (error) {
    throw new Error(`siege reads query failed: ${error.message}`);
  }
  return (data ?? []).map((row) => ({ heldOn: row.held_on, capturedAt: row.captured_at }));
}

/** The siege days, newest first. */
export function siegeDays(reads: readonly SiegeRead[]): string[] {
  return [...new Set(reads.map((read) => read.heldOn))].sort((a, b) => b.localeCompare(a));
}

/** When the alliance set the siege to start, as the game reported it. */
export interface SiegeTime {
  startsAt: string;
  endsAt: string | null;
}

/** The siege start the alliance set inside one game day: the newest capture,
 * because a moved siege is a new row and the old one stays (0326). */
export async function fetchSiegeTime(allianceId: string, day: string): Promise<SiegeTime | null> {
  const from = Date.parse(`${day}T00:00:00Z`) + DAY_TURNS_MS;
  const { data, error } = await supabase
    .from('alliance_event_times')
    .select('starts_at, ends_at')
    .eq('alliance_id', allianceId)
    .eq('event_key', 'zombie_siege')
    .gte('starts_at', new Date(from).toISOString())
    .lt('starts_at', new Date(from + 24 * HOUR_MS).toISOString())
    .order('captured_at', { ascending: false })
    .limit(1);
  if (error) {
    throw new Error(`siege time query failed: ${error.message}`);
  }
  const row = data?.[0];
  return row === undefined ? null : { startsAt: row.starts_at, endsAt: row.ends_at };
}

/** The stretch "online during the siege" is judged over. */
export interface SiegeWindow {
  from: number;
  to: number;
  /** `schedule`: the start the alliance set. `reads`: no start captured, so
   * the span of the board's reads that day, which all fall inside the siege. */
  source: 'schedule' | 'reads';
}

export function siegeWindow(
  time: SiegeTime | null,
  reads: readonly SiegeRead[],
  day: string,
): SiegeWindow | null {
  if (time !== null) {
    const from = Date.parse(time.startsAt);
    const end = time.endsAt === null ? Number.NaN : Date.parse(time.endsAt);
    return {
      from,
      to: Number.isNaN(end) || end <= from ? from + SIEGE_HOURS * HOUR_MS : end,
      source: 'schedule',
    };
  }
  const instants = reads
    .filter((read) => read.heldOn === day)
    .map((read) => Date.parse(read.capturedAt))
    .filter((at) => !Number.isNaN(at));
  if (instants.length === 0) return null;
  const last = Math.max(...instants);
  // One read is still a moment inside the siege; give it the hour it fell in.
  return { from: Math.min(...instants), to: last + 1, source: 'reads' };
}

/** The UTC hours the window touches, as [date, hour] pairs. */
export function windowHours(window: SiegeWindow): Array<[string, number]> {
  const hours: Array<[string, number]> = [];
  for (let at = Math.floor(window.from / HOUR_MS) * HOUR_MS; at < window.to; at += HOUR_MS) {
    const iso = new Date(at).toISOString();
    hours.push([iso.slice(0, 10), new Date(at).getUTCHours()]);
  }
  return hours;
}

/** The range to ask `member_online_hours` for: the window's whole hours. */
export function onlineRange(window: SiegeWindow): { from: string; to: string } {
  const from = Math.floor(window.from / HOUR_MS) * HOUR_MS;
  const to = Math.ceil(window.to / HOUR_MS) * HOUR_MS;
  return {
    from: new Date(from).toISOString(),
    to: new Date(Math.max(to, from + HOUR_MS)).toISOString(),
  };
}

/** Player id -> whether the sweep saw them online in one of the window's
 * hours. A FLOOR (0389): false is "not seen", never "offline". */
export function onlineDuring(
  rows: readonly OnlineHoursRow[],
  window: SiegeWindow,
): Map<string, boolean> {
  const hours = windowHours(window);
  const seen = new Map<string, boolean>();
  for (const row of rows) {
    seen.set(
      row.player_id,
      hours.some(([date, hour]) => ((row.hours[date] ?? 0) & (1 << hour)) !== 0),
    );
  }
  return seen;
}

/** One siege across the alliance, for the strip and the alliance overview. */
export interface SiegeSummary {
  heldOn: string;
  /** Members with a score on the board. */
  scored: number;
  members: number;
  /** Null when nobody scored, which is not a total of zero. */
  total: number | null;
  top: number | null;
}

export function summariseSiege(day: SiegeDay): SiegeSummary | null {
  if (day.heldOn === null) return null;
  const scores = day.members
    .map((member) => member.score)
    .filter((score): score is number => score !== null);
  return {
    heldOn: day.heldOn,
    scored: scores.length,
    members: day.members.length,
    total: scores.length === 0 ? null : scores.reduce((sum, score) => sum + score, 0),
    top: scores.length === 0 ? null : Math.max(...scores),
  };
}
