// The participation report as a spreadsheet: every board in one file, so an
// export does not depend on which tab was open when the button was pressed.
//
// Headers stay in English, as on the members export: a column name is a key
// a formula refers to, and it should not change with the reader's language.
// Missing stays empty (lib/csv.ts) — a board nobody read is not a zero.

import type { CsvColumn } from '../../lib/csv';
import {
  type Bars,
  type EventKind,
  type ParticipationRow,
  blackGoldExpected,
  tallyCounts,
} from './data';

function typedColumns(
  kind: EventKind,
  rows: readonly ParticipationRow[],
): CsvColumn<ParticipationRow>[] {
  const tally = (row: ParticipationRow) => row.typed_events[kind.kind];
  const counts = (row: ParticipationRow) => {
    const found = tally(row);
    return found === undefined ? undefined : tallyCounts(kind.kind, found);
  };
  const columns: CsvColumn<ParticipationRow>[] = [
    { header: `${kind.label} held`, value: (row) => tally(row)?.held },
    { header: `${kind.label} present`, value: (row) => counts(row)?.attended },
    { header: `${kind.label} absent`, value: (row) => counts(row)?.missed },
    { header: `${kind.label} not recorded`, value: (row) => counts(row)?.unrecorded },
  ];
  // Score and damage only where some member has one: most events have
  // neither, and a column that is empty on every row is noise.
  if (rows.some((row) => tally(row)?.score != null)) {
    columns.push({ header: `${kind.label} score`, value: (row) => tally(row)?.score });
  }
  if (rows.some((row) => tally(row)?.damage != null)) {
    columns.push({ header: `${kind.label} damage`, value: (row) => tally(row)?.damage });
  }
  return columns;
}

/** The columns for `rows`. `levelOf` is the member's current tower level
 * (lib/memberLevels.ts) — the one the filter used — next to the Watchtower
 * reading at the end of the range, which is the report's own. */
export function participationCsv(
  rows: readonly ParticipationRow[],
  kinds: readonly EventKind[],
  bars: Bars,
  levelOf: (playerId: string) => number | null,
): CsvColumn<ParticipationRow>[] {
  const columns: CsvColumn<ParticipationRow>[] = [
    { header: 'Member', value: (row) => row.current_name },
    { header: 'Game UID', value: (row) => row.game_uid },
    { header: 'Game rank (R1-R5)', value: (row) => row.member_rank },
    { header: 'Tower level (now)', value: (row) => levelOf(row.player_id) },
    { header: 'Duel days scored', value: (row) => row.duel_days_scored },
    { header: 'Duel days read', value: (row) => row.duel_days_read },
  ];
  if (bars.duel !== null) {
    columns.push({ header: `Duel days >= ${bars.duel}`, value: (row) => row.duel_days_over });
  }
  columns.push(
    { header: 'Duel total', value: (row) => row.duel_total },
    { header: 'Donation days scored', value: (row) => row.donation_days_scored },
    { header: 'Donation days read', value: (row) => row.donation_days_read },
  );
  if (bars.donation !== null) {
    columns.push({
      header: `Donation days >= ${bars.donation}`,
      value: (row) => row.donation_days_over,
    });
  }
  columns.push(
    { header: 'Donation total', value: (row) => row.donation_total },
    { header: 'Black Gold played', value: (row) => row.black_gold_played },
    { header: 'Black Gold expected', value: (row) => blackGoldExpected(row) },
    { header: 'Season building levels gained', value: (row) => row.season_levels_gained },
    { header: 'Watchtower level (end of range)', value: (row) => row.watchtower_level },
    { header: 'Watchtower levels gained', value: (row) => row.watchtower_gained },
  );
  for (const kind of kinds) {
    columns.push(...typedColumns(kind, rows));
  }
  return columns;
}
