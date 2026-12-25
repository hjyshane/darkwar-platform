// Reading the participation report (0204) and writing typed attendance.

import { fetchAllPages } from '../../lib/fetchAllPages';
import { LOW_PARTICIPATION_PERCENT } from '../../lib/settings/registry';
import { useSiteSetting } from '../../lib/settings/useSiteSetting';
import { supabase } from '../../lib/supabase';

/** One event's typed attendance for one member over the range. `held` is how
 * many days the event was recorded for anybody, so attended + missed can be
 * less than it: the rest were not ticked either way. */
export interface TypedTally {
  held: number;
  attended: number;
  missed: number;
  /** The member's total score over the held days: typed, or scanned where
   * nobody typed one (0241). Null when no day has a score. */
  score: number | null;
  /** The member's total damage over the held days, from the battle log (0274).
   * Absent before that migration; null when no day has one. */
  damage?: number | null;
}

/** Events where a member nobody ticked took no part. Bio-Mutant is
 * ticked for the people who fought, so a blank is an absence rather than a
 * gap in the record (2026-10-11). Every other typed event keeps "not
 * recorded": a blank there may just be nobody's tick. */
export const UNRECORDED_IS_ABSENT: ReadonlySet<string> = new Set(['frankie']);

/** A typed tally's three counts, with the event's blank rule applied. */
export function tallyCounts(
  kind: string,
  tally: Pick<TypedTally, 'held' | 'attended' | 'missed'>,
): { attended: number; missed: number; unrecorded: number } {
  const blank = Math.max(0, tally.held - tally.attended - tally.missed);
  return UNRECORDED_IS_ABSENT.has(kind)
    ? { attended: tally.attended, missed: tally.missed + blank, unrecorded: 0 }
    : { attended: tally.attended, missed: tally.missed, unrecorded: blank };
}

/** Battles a member was expected at in Black Gold. A starter who did not play
 * missed; a substitute who did not play was simply not needed, so only the
 * substitutes who played count (2026-10-11). */
export function blackGoldExpected(
  row: Pick<ParticipationRow, 'black_gold_listed' | 'black_gold_substitute_missed'>,
): number {
  return row.black_gold_listed - row.black_gold_substitute_missed;
}

/** One row of `member_participation`. One per current member.
 *
 * `*_read` is the same on every row: how many days or weeks the board was read
 * for the alliance at all. `*_on_board` is the member's own readings, and
 * `*_scored` those above zero. Totals are null when nothing was read — not
 * zero, which is a reading. */
export interface ParticipationRow {
  player_id: string;
  current_name: string | null;
  game_uid: number;
  member_rank: number | null;
  duel_days_read: number;
  duel_days_on_board: number;
  duel_days_scored: number;
  duel_weeks_read: number;
  duel_weeks_on_board: number;
  duel_weeks_scored: number;
  duel_total: number | null;
  donation_days_read: number;
  donation_days_on_board: number;
  donation_days_scored: number;
  donation_weeks_read: number;
  donation_weeks_on_board: number;
  donation_weeks_scored: number;
  donation_total: number | null;
  black_gold_listed: number;
  black_gold_played: number;
  black_gold_starter_missed: number;
  black_gold_substitute_missed: number;
  season_levels_gained: number | null;
  /** The Watchtower (main building, 1-55) at the end of the range, and
   * levels gained in it — null when no reading falls inside it (0214). */
  watchtower_level: number | null;
  watchtower_gained: number | null;
  typed_events: Record<string, TypedTally>;
  /** Days the daily board reached the alliance's bar (0239). Null when no bar
   * is set for that board: no bar is not the same as nobody reaching it. */
  duel_days_over: number | null;
  donation_days_over: number | null;
}

/** The daily score bars an officer set, in settings (0239). Null is no bar. */
export interface Bars {
  duel: number | null;
  donation: number | null;
}

export const NO_BARS: Bars = { duel: null, donation: null };

export interface EventKind {
  kind: string;
  label: string;
  sort_order: number;
  captured: boolean;
  /** Which tab of the report the event sits on (0213). */
  board: 'event' | 'season';
  /** Hidden from the report and the recorder (0240); its history is kept. */
  archived: boolean;
}

/** One member per row, so a whole alliance is far under PostgREST's 1,000. */
export async function fetchParticipation(
  from: string,
  to: string,
  bars: Bars = NO_BARS,
): Promise<ParticipationRow[]> {
  const { data, error } = await supabase.rpc('member_participation', {
    p_from: from,
    p_to: to,
    // Left out entirely when there is no bar, so the function's own default
    // (null) applies and the report is the one it always was.
    ...(bars.duel === null ? {} : { p_duel_min: bars.duel }),
    ...(bars.donation === null ? {} : { p_donation_min: bars.donation }),
  });
  if (error) {
    if (error.code === '42501') {
      return [];
    }
    throw new Error(`participation query failed: ${error.message}`);
  }
  return (data ?? []) as unknown as ParticipationRow[];
}

/** Every event, archived ones included: what the settings screen edits. */
export async function fetchAllEventKinds(): Promise<EventKind[]> {
  const { data, error } = await supabase
    .from('attendance_event_kinds')
    .select('kind, label, sort_order, captured, board, archived')
    .order('sort_order');
  if (error) {
    throw new Error(`event list query failed: ${error.message}`);
  }
  return (data ?? []) as EventKind[];
}

/** The events the report and the recorder show: archived ones are left out. */
export async function fetchEventKinds(): Promise<EventKind[]> {
  return (await fetchAllEventKinds()).filter((entry) => !entry.archived);
}

/** An event key from its name: lowercase letters, digits and underscores, and
 * starting with a letter, which is what the database accepts. Null when the name
 * has nothing usable in it (all punctuation, or another script). */
export function eventKey(label: string): string | null {
  const key = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40)
    .replace(/_+$/g, '');
  return /^[a-z][a-z0-9_]{1,39}$/.test(key) ? key : null;
}

export async function saveEventKind(entry: {
  kind: string;
  label: string;
  board: 'event' | 'season';
  sortOrder?: number;
  archived?: boolean;
}): Promise<void> {
  const { error } = await supabase.rpc('save_event_kind', {
    p_kind: entry.kind,
    p_label: entry.label,
    p_board: entry.board,
    ...(entry.sortOrder === undefined ? {} : { p_sort_order: entry.sortOrder }),
    p_archived: entry.archived ?? false,
  });
  if (error) {
    throw new Error(error.message);
  }
}

/** Say an event was held on a game day, or take that back. */
export async function declareEventDay(
  kind: string,
  heldOn: string,
  declared: boolean,
  note?: string,
): Promise<void> {
  const { error } = await supabase.rpc('declare_event_day', {
    p_kind: kind,
    p_held_on: heldOn,
    p_declared: declared,
    ...(note ? { p_note: note } : {}),
  });
  if (error) {
    throw new Error(error.message);
  }
}

/** One day an event was held (0212), with the level or outcome if known. */
export interface EventDay {
  held_on: string;
  note: string | null;
}

/** The days one event was held, newest first: declared in 0212 or by later
 * migrations. A day an officer ticks counts as held whether or not it is here. */
export async function fetchEventDays(kind: string): Promise<EventDay[]> {
  const { data, error } = await supabase
    .from('attendance_event_days')
    .select('held_on, note')
    .eq('kind', kind)
    .order('held_on', { ascending: false })
    .limit(400);
  if (error) {
    throw new Error(`event days query failed: ${error.message}`);
  }
  return (data ?? []) as EventDay[];
}

/** Days somebody was ticked for one event, newest first. A day with ticks is a
 * day the event was held whether or not anyone declared it (0204), so the
 * recorder offers it beside the declared ones. */
export async function fetchTickedDays(kind: string): Promise<string[]> {
  // One row per member per day: 1,000 rows, all one request answers, is about
  // ten days of a full alliance. The last two sort keys only keep pages stable.
  const rows = await fetchAllPages((from, to) =>
    supabase
      .from('event_attendance')
      .select('held_on')
      .eq('kind', kind)
      .order('held_on', { ascending: false })
      .order('alliance_id')
      .order('player_id')
      .range(from, to),
  ).catch((error: Error) => {
    throw new Error(`ticked days query failed: ${error.message}`);
  });
  return [...new Set(rows.map((row) => row.held_on))];
}

/** The days to offer for an event: declared and ticked, one entry per day,
 * newest first. A declared day keeps its note. Pure, so it is tested alone. */
export function pickableDays(declared: readonly EventDay[], ticked: readonly string[]): EventDay[] {
  const byDay = new Map<string, EventDay>(declared.map((day) => [day.held_on, day] as const));
  for (const day of ticked) {
    if (!byDay.has(day)) {
      byDay.set(day, { held_on: day, note: null });
    }
  }
  return [...byDay.values()].sort((a, b) => b.held_on.localeCompare(a.held_on));
}

/** What is on record for one event on one day: player_id → attended. */
export async function fetchAttendance(kind: string, heldOn: string): Promise<Map<string, boolean>> {
  const { data, error } = await supabase
    .from('event_attendance')
    .select('player_id, attended')
    .eq('kind', kind)
    .eq('held_on', heldOn)
    .limit(1000);
  if (error) {
    throw new Error(`attendance query failed: ${error.message}`);
  }
  return new Map((data ?? []).map((row) => [row.player_id, row.attended]));
}

/** What is on record for one event on one day: the ticks and the typed scores. */
export interface AttendanceDay {
  marks: Map<string, boolean>;
  scores: Map<string, number>;
}

export async function fetchAttendanceDay(kind: string, heldOn: string): Promise<AttendanceDay> {
  const { data, error } = await supabase
    .from('event_attendance')
    .select('player_id, attended, score')
    .eq('kind', kind)
    .eq('held_on', heldOn)
    .limit(1000);
  if (error) {
    throw new Error(`attendance query failed: ${error.message}`);
  }
  const marks = new Map<string, boolean>();
  const scores = new Map<string, number>();
  for (const row of data ?? []) {
    marks.set(row.player_id, row.attended);
    if (row.score !== null && row.score !== undefined) {
      scores.set(row.player_id, Number(row.score));
    }
  }
  return { marks, scores };
}

/** The score the collector read for each member that day, by game uid. Furnace
 * Fury and Capital Clash have a board to read; the rest have none to show. A
 * board can be read more than once a day and a score only grows, so the highest
 * wins. Capital Clash's board is the top 100 of the server group, so a member
 * missing from it is simply not shown, never "scored nothing". */
const SCANNED_BOARDS = {
  furnace_fury: 'furnace_fury_scores',
  capital_clash: 'capital_clash_scores',
} as const;

export async function fetchScannedScores(
  kind: string,
  heldOn: string,
  gameUids: readonly number[],
): Promise<Map<number, number>> {
  const table = SCANNED_BOARDS[kind as keyof typeof SCANNED_BOARDS];
  if (table === undefined || gameUids.length === 0) {
    return new Map();
  }
  const best = new Map<number, number>();
  // The board is read many times a day and PostgREST stops at 1,000 rows without
  // saying so, so read it in pages until one comes back short.
  const PAGE = 1000;
  for (let from = 0; from < 10 * PAGE; from += PAGE) {
    const { data, error } = await supabase
      .from(table)
      .select('game_uid, score')
      .eq('held_on', heldOn)
      .in('game_uid', [...gameUids])
      .order('snapshot_id')
      .range(from, from + PAGE - 1);
    if (error) {
      throw new Error(`scanned scores query failed: ${error.message}`);
    }
    for (const row of data ?? []) {
      if (row.score === null || row.score === undefined) continue;
      const uid = Number(row.game_uid);
      best.set(uid, Math.max(best.get(uid) ?? 0, Number(row.score)));
    }
    if ((data ?? []).length < PAGE) break;
  }
  return best;
}

/** A tick on the form: there, not there, or not recorded. */
export type Mark = boolean | null;

export interface AttendanceEntry {
  player_id: string;
  attended: Mark;
  /** Left out: keep what is stored. A number sets it; null clears it (0241). */
  score?: number | null;
}

/** A typed score box's text as a score: a whole number of 0 or more, or null
 * for an empty box. Undefined for text that is neither, so the form can refuse
 * it instead of sending something the database will. */
export function parseScore(text: string): number | null | undefined {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  if (!/^[0-9]{1,15}$/.test(trimmed)) return undefined;
  return Number(trimmed);
}

/** The entries to send: a member whose tick changed, or whose score box was
 * touched. A member left as they were on record is not sent. A score only rides
 * with a tick, so a member with no tick is sent without one (which clears the
 * row), and a score box edited on an untouched member sends their current tick
 * with the new score. */
export function buildEntries(
  stored: AttendanceDay,
  draftMarks: ReadonlyMap<string, Mark>,
  draftScores: ReadonlyMap<string, number | null>,
): AttendanceEntry[] {
  const ids = new Set([...draftMarks.keys(), ...draftScores.keys()]);
  const entries: AttendanceEntry[] = [];
  for (const playerId of ids) {
    const before = stored.marks.get(playerId) ?? null;
    const mark = draftMarks.has(playerId) ? (draftMarks.get(playerId) ?? null) : before;
    if (mark === null) {
      if (before !== null) entries.push({ player_id: playerId, attended: null });
      continue;
    }
    const scoreBefore = stored.scores.get(playerId) ?? null;
    // Somebody marked absent has no score: it is cleared, not kept beside "absent".
    const scoreEdited = draftScores.has(playerId) || (mark === false && scoreBefore !== null);
    const score =
      mark === false
        ? null
        : draftScores.has(playerId)
          ? (draftScores.get(playerId) ?? null)
          : scoreBefore;
    if (mark === before && (!scoreEdited || score === scoreBefore)) continue;
    entries.push(
      scoreEdited
        ? { player_id: playerId, attended: mark, score }
        : { player_id: playerId, attended: mark },
    );
  }
  return entries;
}

/** Only what changed. A member left as they were on record is not sent, so
 * saving one correction does not restamp everybody else's row. */
export function changedEntries(
  stored: ReadonlyMap<string, boolean>,
  draft: ReadonlyMap<string, Mark>,
): AttendanceEntry[] {
  const entries: AttendanceEntry[] = [];
  for (const [playerId, mark] of draft) {
    const before = stored.get(playerId) ?? null;
    if (mark !== before) {
      entries.push({ player_id: playerId, attended: mark });
    }
  }
  return entries;
}

export async function recordAttendance(
  kind: string,
  heldOn: string,
  entries: AttendanceEntry[],
): Promise<number> {
  const { data, error } = await supabase.rpc('record_event_attendance', {
    p_kind: kind,
    p_held_on: heldOn,
    // Json is an alias these plain objects do not satisfy (no index signature).
    p_entries: entries as unknown as never,
  });
  if (error) {
    throw new Error(error.message);
  }
  return data ?? 0;
}

/** `part` out of `whole`, or null when there was nothing to be part of. */
export function share(part: number, whole: number): number | null {
  return whole > 0 ? part / whole : null;
}

/** The default for Settings › Shared › Site values › Low participation mark
 * (LOW_PARTICIPATION_PERCENT), which every screen reads through
 * useLowShare(). Below this share of the days or events read, a cell is marked.
 * Half: a member who shows up every other day is on the edge of the line an
 * officer would want to see without hunting for it. */
export const LOW_SHARE = 0.5;

export function isLow(part: number, whole: number, threshold: number = LOW_SHARE): boolean {
  const s = share(part, whole);
  return s !== null && s < threshold;
}

export type SortKey =
  | 'name'
  | 'duel_days'
  | 'duel_over'
  | 'duel_total'
  | 'donation_days'
  | 'donation_over'
  | 'donation_total'
  | 'black_gold'
  | 'buildings'
  | 'watchtower'
  | `typed:${string}`;

/** The figure a column sorts by. Null is "nothing to judge" and sorts last
 * whichever way the column is turned — an unread member is not the worst. */
export function sortValue(row: ParticipationRow, key: SortKey): number | string | null {
  switch (key) {
    case 'name':
      return (row.current_name ?? '').toLocaleLowerCase();
    case 'duel_days':
      return share(row.duel_days_scored, row.duel_days_read);
    case 'duel_over':
      return row.duel_days_over === null ? null : share(row.duel_days_over, row.duel_days_read);
    case 'duel_total':
      return row.duel_total;
    case 'donation_days':
      return share(row.donation_days_scored, row.donation_days_read);
    case 'donation_over':
      return row.donation_days_over === null
        ? null
        : share(row.donation_days_over, row.donation_days_read);
    case 'donation_total':
      return row.donation_total;
    case 'black_gold':
      return share(row.black_gold_played, blackGoldExpected(row));
    case 'buildings':
      return row.season_levels_gained;
    case 'watchtower':
      return row.watchtower_gained;
    default: {
      const tally = row.typed_events[key.slice('typed:'.length)];
      return tally === undefined ? null : share(tally.attended, tally.held);
    }
  }
}

export function sortRows(
  rows: readonly ParticipationRow[],
  key: SortKey,
  descending: boolean,
): ParticipationRow[] {
  return [...rows].sort((left, right) => {
    const l = sortValue(left, key);
    const r = sortValue(right, key);
    if (l === null && r === null) return 0;
    if (l === null) return 1;
    if (r === null) return -1;
    const order = l < r ? -1 : l > r ? 1 : 0;
    return descending ? -order : order;
  });
}

/** The bars set for the alliance on screen. A viewer who may not read them gets
 * no bars (and the report without the extra columns), not an error. */
export async function fetchBars(): Promise<Bars> {
  const { data, error } = await supabase
    .from('participation_thresholds')
    .select('board, daily_min');
  if (error) {
    if (error.code === '42501') {
      return NO_BARS;
    }
    throw new Error(`participation bars query failed: ${error.message}`);
  }
  const bars: Bars = { duel: null, donation: null };
  for (const row of data ?? []) {
    if (row.board === 'duel') bars.duel = Number(row.daily_min);
    if (row.board === 'donation') bars.donation = Number(row.daily_min);
  }
  return bars;
}

/** Set a bar, or clear it with null (or 0). */
export async function saveBar(board: 'duel' | 'donation', value: number | null): Promise<void> {
  const { error } = await supabase.rpc('set_participation_threshold', {
    p_board: board,
    p_daily_min: value ?? 0,
  });
  if (error) {
    throw new Error(error.message);
  }
}

/** The low-participation line as a share (0..1), from Settings. */
export function useLowShare(): number {
  return useSiteSetting(LOW_PARTICIPATION_PERCENT) / 100;
}
