import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { LineChart } from '../../components/LineChart';
import { isViewedAlliance } from '../../lib/activeAlliance';
import { compactNumber } from '../../lib/compactNumber';
import { useT } from '../../lib/i18n';
import { allianceHash } from '../../lib/route';
import type { Series } from '../../lib/series';
import { supabase } from '../../lib/supabase';

/** Who on this server is growing, and how we compare.
 *
 * The ranking table already says who is BIG. This says who is moving, which is
 * the question that decides preparation: an alliance two places below us and
 * climbing 8% a week is a problem next month, and one above us that has not
 * moved in twelve days is not.
 *
 * `alliance_growth` (0073) does the two-readings-and-a-span arithmetic in SQL,
 * so this is one row per alliance rather than 2,675 rows thinned in the browser.
 * Every figure carries its span because the boards are captured when somebody
 * opens them: one alliance's 8% is over nine days and another's over two, and a
 * table that hid that would rank the second one first for no reason.
 *
 * Alliances seen once are listed with a blank change rather than dropped. The
 * list is "who is on this server", and silently narrowing it to "who we have
 * looked at twice" is a different answer to a question nobody asked.
 */
interface GrowthRow {
  alliance_id: string;
  name: string | null;
  code: string | null;
  is_own: boolean;
  member_count: number | null;
  readings: number;
  power_first: number | null;
  power_last: number | null;
  power_growth: number | null;
  power_growth_pct: number | null;
  rank_climb: number | null;
  rank_first: number | null;
  rank_last: number | null;
  span_days: number;
}

interface HistoryRow {
  alliance_id: string;
  captured_at: string;
  power: number | null;
  name: string | null;
  is_own: boolean;
}

/** How many alliances the tab lists: the ten strongest on the server, always
 * in power order (owner, 2026-11-19). It used to list every alliance seen on
 * the board, sortable, opening on growth — some 160 rows of which the bottom
 * hundred were one-sighting shells nobody was comparing against. */
const TOP = 10;

/** How many lines the comparison chart draws. Six because that is how many
 * hues the palette has, and a seventh line would repeat one — two alliances the
 * same colour in a chart whose whole job is telling them apart. */
const CHART_LINES = 6;

async function fetchGrowth(serverId: number): Promise<GrowthRow[]> {
  const { data, error } = await supabase
    .from('alliance_growth')
    .select(
      'alliance_id, name, code, is_own, member_count, readings, power_first, power_last, power_growth, power_growth_pct, rank_climb, rank_first, rank_last, span_days',
    )
    .eq('server_id', serverId)
    .order('power_last', { ascending: false, nullsFirst: false })
    // A tiebreaker, so two alliances level on power do not swap on a refetch.
    .order('alliance_id')
    .limit(TOP);
  if (error) {
    throw new Error(`growth query failed: ${error.message}`);
  }
  return (data ?? []) as GrowthRow[];
}

/** History for exactly the alliances the chart draws, nothing else.
 *
 * This used to be one server-wide fetch beside the growth query, and it died
 * of statement timeout on 2026-08-12: the invoker view pays a row-level
 * current_app_role() qual per row (0100's class — and 0097 made this view
 * invoker deliberately, so DEFINER is not the way out), and the server's
 * history had grown to 7,201 rows while the growth aggregate ran beside it on
 * the same micro instance. Filtering on alliance_id turns it into a few index
 * probes over the ~6 charted alliances.
 *
 * The fetch after that was still WRONG twice over. `order asc, limit 4000`
 * keeps the OLDEST rows, so the recent end froze in the past; and PostgREST
 * caps a response at 1,000 whatever the limit says, so six alliances shared
 * 1,000 rows between them — CBFW alone had 1,071 readings by 2026-09-27.
 * One request per alliance, newest first and reversed, gives each line its
 * own 1,000 most recent readings.
 */
async function fetchHistory(allianceIds: string[]): Promise<HistoryRow[]> {
  const perAlliance = await Promise.all(
    allianceIds.map((allianceId) =>
      supabase
        .from('alliance_power_history')
        .select('alliance_id, captured_at, power, name, is_own')
        .eq('alliance_id', allianceId)
        .order('captured_at', { ascending: false })
        .limit(1000),
    ),
  );
  const rows: HistoryRow[] = [];
  for (const { data, error } of perAlliance) {
    if (error) {
      throw new Error(`history query failed: ${error.message}`);
    }
    rows.push(...((data ?? []) as HistoryRow[]).reverse());
  }
  return rows;
}

const compact = compactNumber(2);
const plain = new Intl.NumberFormat('ko-KR');

function bigValue(value: number): string {
  return compact.format(value);
}

function moment(t: number): string {
  return `${new Date(t).toISOString().slice(0, 16).replace('T', ' ')}Z`;
}

/** A legend label short enough for six of them on one line.
 *
 * The tag first, because that is what the game puts on the board. An alliance
 * with no tag captured falls back to a clipped name, and one with neither to the
 * id — never to an empty label, which would leave a coloured line with nothing
 * to identify it. */
function shortName(row: GrowthRow): string {
  if (row.code) {
    return row.code;
  }
  if (row.name) {
    return row.name.length > 10 ? `${row.name.slice(0, 9)}…` : row.name;
  }
  return row.alliance_id.slice(0, 6);
}

export function AllianceCompare({ serverId }: { serverId: number }) {
  const t = useT();
  const growth = useQuery({
    queryKey: ['alliance-compare', serverId],
    queryFn: () => fetchGrowth(serverId),
  });

  // Already in power order, strongest first: the query sorts and the table
  // offers no other order.
  const rows = growth.data ?? [];
  const ranked = rows;

  // The chart takes the strongest of them, plus us when we are among the ten:
  // emphasised, because "how do we compare" is the point.
  const chosen = ranked.filter((row) => row.readings > 1).slice(0, CHART_LINES);
  // `is_own` comes down with the row (0073 joins it), so which one is ours needs
  // no second query and no id threaded through the page. Ours displaces the last
  // of the six rather than becoming a seventh line, because a seventh would
  // repeat a hue in a chart whose whole job is telling the lines apart.
  // The alliance being viewed, when two are ours: one highlighted line.
  const ours = ranked.find(
    (row) => isViewedAlliance(row.alliance_id, row.is_own) && row.readings > 1,
  );
  if (ours !== undefined && !chosen.some((row) => row.alliance_id === ours.alliance_id)) {
    chosen.pop();
    chosen.unshift(ours);
  }

  // Sorted, so re-ordering the table without changing WHICH alliances are
  // charted reuses the cached rows instead of asking the database again.
  const chosenIds = chosen.map((row) => row.alliance_id).sort();
  const history = useQuery({
    queryKey: ['alliance-history', serverId, chosenIds],
    queryFn: () => fetchHistory(chosenIds),
    enabled: chosenIds.length > 0,
    // Keep the previous lines on screen while a sort change fetches the new
    // set — a chart that blanks on every header click reads as broken.
    placeholderData: keepPreviousData,
  });

  if (growth.isPending) {
    return <p className="empty loading">{t('Loading…')}</p>;
  }
  if (growth.error) {
    return (
      <p className="error" role="alert">
        {t('Could not load the comparison: {error}', { error: growth.error.message })}
      </p>
    );
  }
  if (rows.length === 0) {
    return (
      <p className="empty">
        {t('No alliance on server {server} has been seen in a captured ranking board yet.', {
          server: serverId,
        })}
      </p>
    );
  }

  const byAlliance = new Map<string, HistoryRow[]>();
  for (const row of history.data ?? []) {
    const bucket = byAlliance.get(row.alliance_id) ?? [];
    bucket.push(row);
    byAlliance.set(row.alliance_id, bucket);
  }

  const series: Series[] = chosen.map((row, index) => ({
    // The tag, not the name. Six full names in one readout wraps to three lines
    // and pushes the chart around as the cursor moves; `[GRDK]` is what the game
    // shows on the board anyway. The table below carries both.
    name: shortName(row),
    slot: index,
    emphasis: isViewedAlliance(row.alliance_id, row.is_own),
    points: (byAlliance.get(row.alliance_id) ?? []).map((point) => ({
      t: Date.parse(point.captured_at),
      v: point.power,
    })),
  }));

  return (
    <>
      <p className="subtle">
        {rows.length === 1
          ? t('The {count} strongest alliance on server {server}, by power', {
              count: rows.length,
              server: serverId,
            })
          : t('The {count} strongest alliances on server {server}, by power', {
              count: rows.length,
              server: serverId,
            })}
      </p>

      {history.error ? (
        <p className="error" role="alert">
          {t('Could not load the history: {error}', { error: history.error.message })}
        </p>
      ) : history.isPending && chosenIds.length > 0 ? (
        <p className="empty">{t('Loading the chart…')}</p>
      ) : series.length === 0 ? (
        <p className="empty">
          {t(
            'No alliance here has been captured twice yet, so there is nothing to compare. The ranking boards are read when somebody opens them, not on a schedule.',
          )}
        </p>
      ) : (
        <LineChart
          formatTime={moment}
          formatValue={bigValue}
          label={t('Power over time for the top {count} alliances on server {server}', {
            count: series.length,
            server: serverId,
          })}
          note={t(
            'Ours is the thick line. Gaps are captures we do not have, not weeks nobody played.',
          )}
          series={series}
        />
      )}

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th className="label" scope="col">
                {t('Alliance')}
              </th>
              <th scope="col">{t('Power')}</th>
              <th scope="col">{t('Change')}</th>
              <th scope="col">{t('Rank')}</th>
              <th scope="col">{t('Climb')}</th>
              <th scope="col">{t('Members')}</th>
              <th className="label" scope="col">
                {t('Measured over')}
              </th>
            </tr>
          </thead>
          <tbody>
            {ranked.map((row) => (
              <tr key={row.alliance_id}>
                <td className="label">
                  <a href={allianceHash(row.alliance_id)}>
                    {row.code ? `[${row.code}] ` : ''}
                    {row.name ?? row.alliance_id.slice(0, 8)}
                  </a>
                  {row.is_own && <span className="subtle"> · {t('ours')}</span>}
                </td>
                <td className="num">{row.power_last === null ? '—' : bigValue(row.power_last)}</td>
                {/* Dash for one reading, and it means unmeasured — the column
                    beside it says how long the measurement covered, which is
                    what makes two percentages here comparable at all. */}
                <td
                  className={`num ${
                    row.power_growth_pct === null
                      ? ''
                      : row.power_growth_pct > 0
                        ? 'growth-up'
                        : row.power_growth_pct < 0
                          ? 'growth-down'
                          : ''
                  }`}
                >
                  {row.power_growth_pct === null
                    ? '—'
                    : `${row.power_growth_pct > 0 ? '+' : ''}${row.power_growth_pct.toFixed(1)}%`}
                </td>
                <td className="num">{row.rank_last ?? '—'}</td>
                {/* Positive is climbing, because rank falls as an alliance
                    improves and 0073 does that flip in SQL. */}
                <td
                  className={`num ${
                    row.rank_climb === null || row.rank_climb === 0
                      ? ''
                      : row.rank_climb > 0
                        ? 'growth-up'
                        : 'growth-down'
                  }`}
                >
                  {row.rank_climb === null
                    ? '—'
                    : row.rank_climb === 0
                      ? '0'
                      : `${row.rank_climb > 0 ? '+' : '−'}${Math.abs(row.rank_climb)}`}
                </td>
                <td className="num">{row.member_count ?? '—'}</td>
                <td className="label">
                  {row.readings < 2
                    ? t('one sighting')
                    : t('{days} days · {count} readings', {
                        days: row.span_days.toFixed(1),
                        count: plain.format(row.readings),
                      })}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
