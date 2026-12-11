// One event day, member by member: who took part, who was not there, who is
// not known, with the score and damage. The same rows on Capital Clash, Server
// Clash, Frankie and Participation, so one table (EventDetail) draws them all.
//
// Pure, so it is tested alone.

import type { CsvColumn } from '../../lib/csv';
import type { BossReport } from '../frankie/data';
import type { BoardReport } from './data';

export interface EventDetailRow {
  player_id: string;
  name: string;
  member_rank: number | null;
  /** True took part, false was not there, null is not known — never absent. */
  attended: boolean | null;
  score: number | null;
  damage: number | null;
}

/** Every member on `day` from an `event_board` fold: the database's verdict,
 * which is what Participation tallies too. */
export function boardDetail(
  report: Pick<BoardReport, 'days' | 'members'>,
  day: string,
): EventDetailRow[] {
  const index = report.days.indexOf(day);
  if (index < 0) return [];
  return report.members.map((member) => ({
    player_id: member.player_id,
    name: member.name,
    member_rank: member.member_rank,
    attended: member.marks[index] ?? null,
    score: member.scores[index] ?? null,
    damage: member.damages[index] ?? null,
  }));
}

/** Frankie on `day`: the members who were in the alliance that day. Damage is
 * taking part; no damage is not being there — for Frankie a blank counts
 * (0277), so there is no "not known" here. */
export function bossDetail(
  report: Pick<BossReport, 'days' | 'members'>,
  day: string,
): EventDetailRow[] {
  const index = report.days.indexOf(day);
  if (index < 0) return [];
  return report.members
    .filter((member) => member.present[index] === true)
    .map((member) => {
      const damage = member.damages[index] ?? null;
      return {
        player_id: member.player_id,
        name: member.name,
        member_rank: member.member_rank,
        attended: damage !== null,
        score: null,
        damage,
      };
    });
}

export interface DetailTotals {
  present: number;
  absent: number;
  unknown: number;
  /** Null when nobody has one: no score is not a score of zero. */
  score: number | null;
  damage: number | null;
}

export function detailTotals(rows: readonly EventDetailRow[]): DetailTotals {
  const sum = (values: (number | null)[]) => {
    const known = values.filter((value): value is number => value !== null);
    return known.length === 0 ? null : known.reduce((total, value) => total + value, 0);
  };
  return {
    present: rows.filter((row) => row.attended === true).length,
    absent: rows.filter((row) => row.attended === false).length,
    unknown: rows.filter((row) => row.attended === null).length,
    score: sum(rows.map((row) => row.score)),
    damage: sum(rows.map((row) => row.damage)),
  };
}

export type DetailSortKey = 'name' | 'rank' | 'level' | 'result' | 'score' | 'damage';

/** Took part above not known above not there: descending reads best first. */
function resultOrder(attended: boolean | null): number {
  return attended === true ? 2 : attended === null ? 1 : 0;
}

function sortValue(
  row: EventDetailRow,
  key: DetailSortKey,
  levelOf: (playerId: string) => number | null,
): number | string | null {
  switch (key) {
    case 'name':
      return row.name;
    case 'rank':
      return row.member_rank;
    case 'level':
      return levelOf(row.player_id);
    case 'result':
      return resultOrder(row.attended);
    case 'score':
      return row.score;
    case 'damage':
      return row.damage;
  }
}

/** Sort a copy. A row with no value sorts last in both directions; ties fall
 * back to the name, so the order never shuffles between renders. */
export function sortDetail(
  rows: readonly EventDetailRow[],
  key: DetailSortKey,
  descending: boolean,
  levelOf: (playerId: string) => number | null,
): EventDetailRow[] {
  const sign = descending ? -1 : 1;
  return [...rows].sort((a, b) => {
    const x = sortValue(a, key, levelOf);
    const y = sortValue(b, key, levelOf);
    if (x === null && y === null) return a.name.localeCompare(b.name);
    if (x === null) return 1;
    if (y === null) return -1;
    const order =
      typeof x === 'number' && typeof y === 'number'
        ? x - y
        : String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' });
    return order === 0 ? a.name.localeCompare(b.name) : order * sign;
  });
}

/** The day as a spreadsheet (headers in English, as on every export). The
 * day itself is in the file name. */
export function eventDetailCsv(
  hasScore: boolean,
  hasDamage: boolean,
  levelOf: (playerId: string) => number | null,
): CsvColumn<EventDetailRow>[] {
  const columns: CsvColumn<EventDetailRow>[] = [
    { header: 'Member', value: (row) => row.name },
    { header: 'Game rank (R1-R5)', value: (row) => row.member_rank },
    { header: 'Tower level (now)', value: (row) => levelOf(row.player_id) },
    {
      header: 'Result',
      value: (row) => (row.attended === null ? null : row.attended ? 'took part' : 'not there'),
    },
  ];
  if (hasScore) columns.push({ header: 'Score', value: (row) => row.score });
  if (hasDamage) columns.push({ header: 'Damage', value: (row) => row.damage });
  return columns;
}
