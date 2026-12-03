import { SortableTh } from '../../components/SortableTh';
import type { SortState } from '../../lib/tableControls';
import { useTableView } from '../../lib/useTableView';
import type { RankRow } from './RankReportSetting';

/** One row of the Rank Rebuild table: the period's answer, the previous
 * period's beside it, and the derived figures the headers sort by.
 *
 * The derived ones are columns rather than computed in the comparator because
 * `sortRows` reads plain fields — and because a null here means "no
 * comparison", which has to sort last both ways like every other unknown
 * (FR-ACT-004), not as a change of zero. */
export interface ReportRow extends RankRow {
  previous_tier: string | null;
  /** R1 = 1 … R3 = 3, null for anybody the period did not rank (officers,
   * newcomers). What the Rank header sorts by: R2 < R10 is not a concern with
   * three tiers, but "—" sorting between letters would be. */
  tier_order: number | null;
  previous_tier_order: number | null;
  score_change: number | null;
  /** `whyLabel`, worked out once so the column sorts by what it prints. */
  why: string;
}

/** No search box on this table. The hook wants a stable list of fields, and
 * an empty one turns its search off. */
const NO_SEARCH: readonly (keyof ReportRow & string)[] = [];

export interface RankReportTableProps {
  rows: readonly ReportRow[];
  /** The order the rows arrive in, so the header says what it is (see
   * `useTableView`'s `initialSort`). */
  initialSort: SortState;
  showsDuelDays: boolean;
  showsLab: boolean;
}

/** The members of one rebuilt period, sortable by any column.
 *
 * Asked for on 2026-12-02: the list after a Build was in one fixed order —
 * tier, then score — and an officer reading it for "who donated least" or
 * "who lost power" had to scan the whole column. Sorting is by click on the
 * header and shift-click for a second key, the same as every other table. */
export function RankReportTable({
  rows,
  initialSort,
  showsDuelDays,
  showsLab,
}: RankReportTableProps) {
  const view = useTableView(rows, NO_SEARCH, initialSort);
  const th = (sortKey: string, label: string, numeric: boolean) => (
    <SortableTh
      className={numeric ? undefined : 'label'}
      numeric={numeric}
      onSort={view.onSort}
      sort={view.sort}
      sortKey={sortKey}
    >
      {label}
    </SortableTh>
  );
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {th('name', 'Member', false)}
            {th('tier_order', 'Rank', false)}
            {th('activity_score', 'Score', true)}
            {th('score_change', '±', true)}
            {th('donation_total', 'Donation', true)}
            {th('duel_total', 'Duel', true)}
            {showsDuelDays && th('duel_days_met', 'Duel days', true)}
            {th('power_growth', 'Power', true)}
            {showsLab && th('lab_level', 'Season', true)}
            {th('why', 'Why', false)}
          </tr>
        </thead>
        <tbody>
          {view.view.map((row) => {
            const moved =
              row.tier !== null && row.previous_tier !== null && row.previous_tier !== row.tier;
            const up = (row.tier_order ?? 0) > (row.previous_tier_order ?? 0);
            const delta = row.score_change;
            return (
              <tr key={row.player_id}>
                <td className="label">
                  {row.below_minimum === true && (
                    // The demotion is already in the tier; this says WHY,
                    // and says it to the person who has to defend it.
                    <span
                      aria-label={`Below the weekly ${row.minimum_missed ?? ''} minimum`}
                      className="below-minimum"
                      title={`Below the weekly ${row.minimum_missed ?? 'minimum'}`}
                    >
                      ●
                    </span>
                  )}
                  {row.name ?? row.player_id.slice(0, 8)}
                </td>
                <td className={`label ${moved ? (up ? 'growth-up' : 'growth-down') : ''}`}>
                  {moved ? `${row.previous_tier} → ${row.tier}` : (row.tier ?? '—')}
                </td>
                <td className="num">
                  {row.activity_score === null ? '—' : row.activity_score.toFixed(1)}
                </td>
                <td className="num">
                  {/* Null is not a delta of zero — a member with no score last
                      period has not stood still, they were unmeasured. Under
                      0.05 prints as nothing, because "+0.0" reads as movement. */}
                  {delta === null ? (
                    '—'
                  ) : Math.abs(delta) < 0.05 ? (
                    ''
                  ) : (
                    <span className={delta > 0 ? 'growth-up' : 'growth-down'}>
                      {delta > 0 ? '+' : ''}
                      {delta.toFixed(1)}
                    </span>
                  )}
                </td>
                <td className="num">{row.donation_total?.toLocaleString('ko-KR') ?? '—'}</td>
                <td className="num">{row.duel_total?.toLocaleString('ko-KR') ?? '—'}</td>
                {showsDuelDays && (
                  <td className="num">
                    {/* Met out of read. "4 / 5" says the fifth day was read
                        and missed; a day the collector never read is in
                        neither number, so a short denominator is our gap and
                        not the member's. */}
                    {row.duel_days_met === null
                      ? '—'
                      : `${row.duel_days_met} / ${row.duel_days_read ?? '?'}`}
                  </td>
                )}
                <td className={`num ${(row.power_growth ?? 0) < 0 ? 'growth-down' : ''}`}>
                  {row.power_growth === null ? '—' : `${row.power_growth.toFixed(1)}%`}
                </td>
                {showsLab && (
                  <td className="num">
                    {/* The level and what it cost, together. The level alone
                        does not say whether it mattered, and the points alone
                        do not say what to go and build. */}
                    {row.lab_level === null ? '—' : row.lab_level}
                    {(row.lab_adjustment ?? 0) !== 0 && (
                      <span
                        className={(row.lab_adjustment as number) > 0 ? 'growth-up' : 'growth-down'}
                      >
                        {' '}
                        {(row.lab_adjustment as number) > 0 ? '+' : ''}
                        {row.lab_adjustment}
                      </span>
                    )}
                  </td>
                )}
                {/* Away is not the same as idle, and the person being demoted
                    will ask which one it was. */}
                <td className="label">{row.why}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
