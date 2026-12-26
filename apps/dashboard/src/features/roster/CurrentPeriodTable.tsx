// The fortnight now running, week by week.
//
// The members table shows the rank and score of the LAST period that was
// worked out, finished or not (0281 undid 0134's wait). Mid-fortnight that
// answer can rest on half the readings, so the alliance still wants to see the
// two weeks they are actually in, which is where this tab comes in.
//
// SO IT SHOWS READINGS, NOT A SCORE. No percentile, no weights, no tier: the
// same two numbers the game puts on its own weekly boards, straight out of
// `member_current_period_contribution` (0157). Nothing here can move anybody's
// rank, which is what makes showing an unfinished fortnight safe.

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { type Translate, rich, useT } from '../../lib/i18n';
import { underFloor, useRankMinimums } from '../../lib/rankMinimums';
import { supabase } from '../../lib/supabase';

interface PeriodRow {
  player_id: string;
  current_name: string | null;
  period_start: string;
  /** 0316: the period's own end and week count. A period set by hand can run
   * one to four weeks; the two week columns are the first two readings and
   * the totals cover every week read. */
  period_end: string;
  weeks: number;
  week1_end: string;
  week2_end: string | null;
  donation_week1: number | null;
  donation_week2: number | null;
  duel_week1: number | null;
  duel_week2: number | null;
  donation_total: number | null;
  duel_total: number | null;
}

/** Which slice of the fortnight the table is showing. `both` is the fortnight
 * to date, which is the figure the scorer will eventually work from. */
type Scope = 'week1' | 'week2' | 'both';

async function fetchCurrentPeriod(): Promise<PeriodRow[]> {
  const { data, error } = await supabase
    .from('member_current_period_contribution')
    .select(
      'player_id, current_name, period_start, period_end, weeks, week1_end, week2_end, donation_week1, donation_week2, duel_week1, duel_week2, donation_total, duel_total',
    )
    // One row per member (0157), so this counts people and PostgREST's
    // thousand-row cap is nowhere near.
    .limit(200);
  if (error) {
    if (error.code === '42501') {
      return [];
    }
    throw new Error(`current period query failed: ${error.message}`);
  }
  return (data ?? []) as PeriodRow[];
}

function day(iso: string | undefined): string {
  return iso === undefined ? '—' : iso.slice(0, 10);
}

/** The figures for the chosen slice. Null stays null all the way through:
 * a member with no reading has not contributed nothing, they have not been
 * read, and the table says "—" for exactly that reason. */
function slice(row: PeriodRow, scope: Scope): { donation: number | null; duel: number | null } {
  if (scope === 'week1') {
    return { donation: row.donation_week1, duel: row.duel_week1 };
  }
  if (scope === 'week2') {
    return { donation: row.donation_week2, duel: row.duel_week2 };
  }
  return { donation: row.donation_total, duel: row.duel_total };
}

/** Which period this is and when its weeks are read, one whole sentence each so
 * a translation never has to fit round a clause that comes and goes. */
function PeriodNote({ period }: { period: PeriodRow }) {
  const t = useT();
  const started = { date: <strong>{day(period.period_start)}</strong> };
  const weekOne = day(period.week1_end);
  return (
    <p className="subtle">
      {period.weeks === 2
        ? rich(t('The fortnight that started {date}.'), started)
        : rich(
            t('The {weeks}-week period that started {date}, set by hand.', {
              weeks: period.weeks,
            }),
            started,
          )}{' '}
      {period.week2_end === null
        ? t(
            'Week one is read on {first} — at 00:00Z, 22:00 Sunday server time, two hours before the game clears each board.',
            { first: weekOne },
          )
        : t(
            'Week one is read on {first}, week two on {second} — at 00:00Z, 22:00 Sunday server time, two hours before the game clears each board.',
            { first: weekOne, second: day(period.week2_end) },
          )}{' '}
      {period.weeks > 2 && (
        <>
          {period.weeks > 3
            ? t('Weeks three and four are in the period total only.')
            : t('Week three is in the period total only.')}{' '}
        </>
      )}
      {t(
        'These are the readings themselves, not a score: the rank and score columns on the members table come from the last period worked out, and move when it is rebuilt.',
      )}
    </p>
  );
}

/** What a red figure means, naming only the minimums that are set. */
function floorNote(floors: { donation: number; duel: number }, t: Translate): string {
  const donation = floors.donation.toLocaleString('ko-KR');
  const duel = floors.duel.toLocaleString('ko-KR');
  if (floors.duel <= 0) {
    return t('Red marks a week under the alliance minimum — donation {donation}.', { donation });
  }
  if (floors.donation <= 0) {
    return t('Red marks a week under the alliance minimum — duel {duel}.', { duel });
  }
  return t('Red marks a week under the alliance minimum — donation {donation} — duel {duel}.', {
    donation,
    duel,
  });
}

export function CurrentPeriodTable() {
  const t = useT();
  const [scope, setScope] = useState<Scope>('both');
  const { data, error, isPending } = useQuery({
    queryKey: ['current-period-contribution'],
    queryFn: fetchCurrentPeriod,
  });
  const { data: minimums } = useRankMinimums();

  if (isPending) {
    return <p className="empty loading">{t('Loading…')}</p>;
  }
  if (error) {
    return (
      <p className="error" role="alert">
        {t('Could not load this period: {error}', { error: (error as Error).message })}
      </p>
    );
  }
  const rows = data ?? [];
  if (rows.length === 0) {
    return <p className="empty">{t('Nothing captured for this period yet.')}</p>;
  }

  const first = rows[0] as PeriodRow;
  // The floor only applies per WEEK. Against the fortnight-to-date column it
  // would compare one number to a weekly figure and mark half the alliance.
  const floors =
    minimums?.enabled === true && scope !== 'both'
      ? { donation: minimums.donationWeekly, duel: minimums.duelWeekly }
      : { donation: 0, duel: 0 };

  const ordered = [...rows].sort((left, right) => {
    const l = slice(left, scope);
    const r = slice(right, scope);
    return (r.donation ?? -1) + (r.duel ?? -1) - ((l.donation ?? -1) + (l.duel ?? -1));
  });

  return (
    <>
      <PeriodNote period={first} />

      <div className="row">
        {(
          [
            ['week1', t('Week {week}', { week: 1 })],
            ...(first.weeks >= 2 ? [['week2', t('Week {week}', { week: 2 })] as const] : []),
            ['both', first.weeks === 2 ? t('Both weeks') : t('Whole period')],
          ] as const
        ).map(([id, label]) => (
          <button
            className={scope === id ? 'active' : ''}
            key={id}
            onClick={() => setScope(id)}
            type="button"
          >
            {label}
          </button>
        ))}
      </div>

      {floors.donation > 0 || floors.duel > 0 ? (
        <p className="subtle">
          {floorNote(floors, t)}{' '}
          {t(
            'A week with no reading is never marked: it has not happened, or the collector missed it.',
          )}
        </p>
      ) : null}

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th className="label">{t('Member')}</th>
              <th className="num">{t('Donation')}</th>
              <th className="num">{t('Duel')}</th>
            </tr>
          </thead>
          <tbody>
            {ordered.map((row) => {
              const { donation, duel } = slice(row, scope);
              const donationLow = underFloor(donation, floors.donation);
              const duelLow = underFloor(duel, floors.duel);
              return (
                <tr key={row.player_id}>
                  <td className="label">{row.current_name ?? row.player_id.slice(0, 8)}</td>
                  <td className={`num ${donationLow ? 'growth-down' : ''}`}>
                    {donationLow && (
                      <span
                        aria-label={t('Under the weekly donation minimum')}
                        className="below-minimum"
                      >
                        ●
                      </span>
                    )}
                    {donation === null ? '—' : donation.toLocaleString('ko-KR')}
                  </td>
                  <td className={`num ${duelLow ? 'growth-down' : ''}`}>
                    {duelLow && (
                      <span
                        aria-label={t('Under the weekly duel minimum')}
                        className="below-minimum"
                      >
                        ●
                      </span>
                    )}
                    {duel === null ? '—' : duel.toLocaleString('ko-KR')}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
