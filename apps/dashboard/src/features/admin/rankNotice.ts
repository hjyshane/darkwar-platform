import { compactNumber } from '../../lib/compactNumber';
import { rankPeriodLastDay } from '../../lib/rankPeriod';
import type { ReportRow } from './RankReportTable';

/** A rank period as a notice: the whole roster in one table.
 *
 * Asked for on 2026-12-02, beside "Send to Discord": that message is the
 * movement (who went up, who went down), and this is the full answer an
 * officer points a member at when they ask where they stand. It is written in
 * the notice markup (`lib/richText`), so the board draws a real table and the
 * Discord copy of the notice reads as a legend and one bullet per member
 * (`notify/compose.flatten_tables`).
 *
 * Pure, so what the post says can be pinned without a database.
 */
export interface RankNotice {
  title: string;
  body: string;
}

const compact = compactNumber(1);
const TIERS = ['R3', 'R2', 'R1'] as const;

function day(at: Date): string {
  return at.toISOString().slice(0, 10);
}

/** A cell's text. A pipe in a name would end the cell; the table syntax
 * reads `\|` as a pipe inside one. */
function cell(text: string): string {
  return text.replaceAll('|', '\\|');
}

function figure(value: number | null): string {
  return value === null ? '—' : compact.format(value);
}

function rankCell(row: ReportRow): string {
  if (row.tier === null) {
    return '—';
  }
  if (row.previous_tier === null || row.previous_tier === row.tier) {
    return row.tier;
  }
  const up = (row.tier_order ?? 0) > (row.previous_tier_order ?? 0);
  return `[${row.previous_tier} → ${row.tier}]{${up ? 'green' : 'red'}}`;
}

function changeCell(row: ReportRow): string {
  const delta = row.score_change;
  // Null is "no comparison", not zero; under 0.05 prints as nothing, because
  // "+0.0" reads as movement.
  if (delta === null || Math.abs(delta) < 0.05) {
    return '';
  }
  return `${delta > 0 ? '+' : ''}${delta.toFixed(1)}`;
}

function duelCell(row: ReportRow): string {
  // Under days scoring (0328) the figure that decided the rank is the day
  // count, so that is what the table shows.
  if (row.duel_scoring === 'days' && row.duel_days_met !== null) {
    return `${row.duel_days_met}/${row.duel_days_read ?? '?'} days`;
  }
  return figure(row.duel_total);
}

function powerCell(row: ReportRow): string {
  if (row.power_growth === null) {
    return '—';
  }
  return `${row.power_growth > 0 ? '+' : ''}${row.power_growth.toFixed(1)}%`;
}

/** Highest tier first, best score first inside it; the ungraded last, by name. */
function ordered(rows: readonly ReportRow[]): ReportRow[] {
  return [...rows].sort((left, right) => {
    const l = left.tier_order ?? 0;
    const r = right.tier_order ?? 0;
    if (l !== r) {
      return r - l;
    }
    if (l === 0) {
      return (left.name ?? '').localeCompare(right.name ?? '');
    }
    return (right.activity_score ?? -1) - (left.activity_score ?? -1);
  });
}

export function rankNotice(
  period: { start: Date; end: Date },
  rows: readonly ReportRow[],
): RankNotice {
  const title = `Rank period ${day(period.start)} — ${day(rankPeriodLastDay(period.end))}`;
  const builtAt =
    rows.length === 0
      ? null
      : new Date(Math.max(...rows.map((row) => Date.parse(row.computed_at))));
  const counts = TIERS.map((tier) => `${tier} ${rows.filter((row) => row.tier === tier).length}`);
  const ungraded = rows.filter((row) => row.tier === null).length;
  const summary = [
    builtAt === null ? null : `Worked out ${builtAt.toISOString().slice(0, 16).replace('T', ' ')}Z`,
    ...counts,
    ungraded === 0 ? null : `not ranked ${ungraded}`,
  ]
    .filter((part) => part !== null)
    .join(' · ');

  const table = [
    '| Rank | Member | Score | ± | Donation | Duel | Power | Why |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |',
    ...ordered(rows).map((row) => {
      const cells = [
        rankCell(row),
        cell(row.name ?? row.player_id.slice(0, 8)),
        row.activity_score === null ? '—' : row.activity_score.toFixed(1),
        changeCell(row),
        figure(row.donation_total),
        duelCell(row),
        powerCell(row),
        // The reason is what a demoted member will ask about; under a weekly
        // minimum it is the whole story, so it stands out.
        row.below_minimum === true ? `[${cell(row.why)}]{orange}` : cell(row.why),
      ];
      return `| ${cells.join(' | ')} |`;
    }),
  ];

  const body = [
    summary,
    '',
    ...table,
    '',
    'Score is the period’s activity score; ± is against the previous period scored the same way. ' +
      'Donation and duel are the period’s totals, power its growth. ' +
      '[Up]{green} and [down]{red} are rank changes.',
  ].join('\n');

  return { title, body };
}
