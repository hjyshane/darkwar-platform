import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { fetchAllPages } from '../../lib/fetchAllPages';
import { formatAge } from '../../lib/freshness';
import { type Translate, rich, useT } from '../../lib/i18n';
import {
  type HistoryRow,
  collapseHistory,
  delta,
  observedOnlineState,
} from '../../lib/memberHistory';
import { supabase } from '../../lib/supabase';
import { TERMS } from '../../lib/terms';
import { useSession } from '../../lib/useSession';

/** One member's roster history, for that member and for officers (0066).
 *
 * The table has been filled since 0003 and nothing rendered it. What it adds
 * over `player_power_growth` is the shape: that view gives one delta against
 * one reference time, and the question this answers — when did this change,
 * and what else changed with it — needs the sequence.
 *
 * RLS is the boundary. This component's job is to make the three ways it can
 * come back empty tell three different stories, because the database returns
 * the same empty list for all of them and "—" would be a lie in two:
 *
 *   not signed in         → sign in
 *   signed in, unlinked   → an admin has to say which player you are
 *   signed in, not yours  → this is somebody else's history
 *
 * That last one is the whole point of the migration and is the one a bare
 * empty table would misreport as "we have never observed this member".
 */
export async function fetchHistory(playerId: string): Promise<HistoryRow[]> {
  const rows = await fetchAllPages<HistoryRow>(async (from, to) => {
    const { data, error } = await supabase
      .from('alliance_member_snapshots')
      // No offline_since: 0024 added the column and never granted it, so
      // naming it here would 42501 the whole query rather than that column.
      // No month_card_expires_at or raw either — admin-only by column grant
      // since 0016, and the pass has its own screen.
      .select(
        'snapshot_id, captured_at, power, kills, member_rank, presence_redacted, online_state',
      )
      .eq('player_id', playerId)
      // Paged: PostgREST stops at 1,000 rows and ignores a larger limit, and a
      // member captured every half hour passes that in three weeks. Newest
      // first, so the page limit could only ever cost the oldest rows; the id
      // breaks ties, so no row falls between two pages.
      .order('captured_at', { ascending: false })
      .order('snapshot_id', { ascending: false })
      .range(from, to);
    if (error) {
      throw new Error(`history query failed: ${error.message}`);
    }
    return { data, error: null };
  });
  // Oldest first: collapseHistory reasons forwards, because "when did this
  // become true" is a question about the earliest row of a run.
  return rows.reverse();
}

/** How many changes the section shows before it needs asking. Enough to see a
 * trend over a day or two of captures, short enough that the section below it
 * is still reachable. */
const COLLAPSED_ROWS = 10;

const plain = new Intl.NumberFormat('ko-KR');

function num(value: number | null): string {
  return value === null ? '—' : plain.format(value);
}

/** A delta, signed, or nothing at all when either end was unobserved. */
function signed(value: number | null): string {
  if (value === null) {
    return '';
  }
  return value === 0 ? '' : `${value > 0 ? '+' : '−'}${plain.format(Math.abs(value))}`;
}

/** The collector writes exactly these two words (normalize/al_rank.py). */
function presenceText(state: string | null, t: Translate): string | null {
  if (state === 'online') return t('online');
  return state === 'offline' ? t('offline') : state;
}

export function MemberHistory({ playerId, now }: { playerId: string; now?: Date }) {
  const t = useT();
  const current = now ?? new Date();
  // Before the early returns: a hook cannot be called conditionally, and the
  // three empty cases below all return before the table exists.
  const [expanded, setExpanded] = useState(false);
  const { data: session } = useSession();
  const { data, error, isPending } = useQuery({
    queryKey: ['member-history', playerId],
    queryFn: () => fetchHistory(playerId),
  });

  if (session?.email == null) {
    return (
      <p className="empty">
        {rich(
          t(
            'Roster history is for the member it is about, and for officers. {signin} to see yours.',
          ),
          { signin: <a href="#/login">{t('Sign in')}</a> },
        )}
      </p>
    );
  }
  if (isPending) {
    return <p className="empty loading">{t('Loading…')}</p>;
  }
  if (error) {
    return (
      <p className="error">{t('Could not load the history: {error}', { error: error.message })}</p>
    );
  }

  const rows = data ?? [];
  if (rows.length === 0) {
    const isOfficer = session.role === 'officer' || session.role === 'admin';
    if (isOfficer) {
      // An officer may read every row, so empty here really is empty.
      return <p className="empty">{t('No roster snapshot has ever recorded this member.')}</p>;
    }
    return (
      <p className="empty">
        {t(
          "This is somebody else's history, or your account has not been linked to a player yet. An admin sets that link on the Members screen.",
        )}
      </p>
    );
  }

  // Newest first for reading; the collapse ran forwards.
  const kept = collapseHistory(rows);
  const ordered = [...kept].reverse();
  // Collapsed to the newest few by default. The collector runs continuously,
  // so this list only grows — a member captured every half hour accumulates
  // changes indefinitely, and a page whose last section is a thousand rows
  // long buries everything under it. The recent ones answer "what happened
  // lately"; the rest is an archive somebody asks for.
  const display = expanded ? ordered : ordered.slice(0, COLLAPSED_ROWS);
  const hidden = ordered.length - display.length;
  const counts = { changes: kept.length, captures: rows.length };
  // Never more changes than captures, so "changes across 1 capture" cannot be.
  const summary =
    rows.length === 1
      ? t('{changes} change across {captures} capture.', counts)
      : kept.length === 1
        ? t('{changes} change across {captures} captures.', counts)
        : t('{changes} changes across {captures} captures.', counts);

  return (
    <>
      <p className="subtle">
        {summary} {t('Captures that repeated the previous reading are not listed.')}
      </p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th className="label" scope="col">
                {t('When')}
              </th>
              <th className="num" scope="col">
                {t(TERMS.power)}
              </th>
              <th className="num" scope="col">
                {t(TERMS.kills)}
              </th>
              <th className="num" scope="col">
                {t(TERMS.rank)}
              </th>
              <th scope="col">{t('Presence')}</th>
            </tr>
          </thead>
          <tbody>
            {display.map((entry, index) => {
              // The row before this one in TIME, which is the next one down
              // the reversed list.
              const previous = display[index + 1] ?? null;
              const state = observedOnlineState(entry);
              return (
                <tr key={entry.snapshot_id}>
                  <td className="label" title={entry.captured_at}>
                    {formatAge(entry.captured_at, current, t)}
                  </td>
                  <td className="num">
                    {num(entry.power)}
                    {previous !== null && (
                      <span className="subtle"> {signed(delta(entry.power, previous.power))}</span>
                    )}
                  </td>
                  <td className="num">
                    {num(entry.kills)}
                    {previous !== null && (
                      <span className="subtle"> {signed(delta(entry.kills, previous.kills))}</span>
                    )}
                  </td>
                  <td className="num">{num(entry.member_rank)}</td>
                  <td>
                    {/* Redacted is not offline. The capture came from outside
                        the alliance, where the game reports everyone online,
                        so nobody observed this member's presence at all. */}
                    {entry.presence_redacted ? (
                      <span className="badge badge-missing">{t('Not observed')}</span>
                    ) : (
                      (presenceText(state, t) ?? '—')
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {/* Only when there is something folded away. A button that says "show 0
          more" is worse than no button — the count is the whole reason to
          press it. */}
      {(hidden > 0 || expanded) && (
        <button aria-expanded={expanded} onClick={() => setExpanded(!expanded)} type="button">
          {expanded
            ? t('Show only the latest {count}', { count: COLLAPSED_ROWS })
            : hidden === 1
              ? t('Show {count} older change', { count: hidden })
              : t('Show {count} older changes', { count: hidden })}
        </button>
      )}
    </>
  );
}
