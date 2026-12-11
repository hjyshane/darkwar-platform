// Zombie Siege (owner, 2026-12-11): one siege at a time, one row per member —
// the score off the siege's personal board, whether the roster sweep saw them
// online during it, and the wave and reinforcement columns the battle stream
// will fill once it is promoted (see data.ts).

import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Explain } from '../../components/Explain';
import { StatTile } from '../../components/StatTile';
import { compactNumber } from '../../lib/compactNumber';
import { useT } from '../../lib/i18n';
import { SERVER_ZONE, zonedDayKey, zonedTime } from '../../lib/timezone';
import { useActiveAlliance } from '../../lib/useMyAlliances';
import { useSession } from '../../lib/useSession';
import { fetchOnlineHours } from '../participation/activity';
import {
  type SiegeMember,
  fetchSiegeDay,
  fetchSiegeReads,
  fetchSiegeTime,
  onlineDuring,
  onlineRange,
  siegeDayKey,
  siegeDays,
  siegeWindow,
  summariseSiege,
} from './data';

const STALE_TIME = 5 * 60_000;
const compact = compactNumber(1);

function n(value: number): string {
  return value.toLocaleString('ko-KR');
}

/** `12-10 14:23`, server time. */
function serverStamp(at: number | string): string {
  const iso = typeof at === 'number' ? new Date(at).toISOString() : at;
  return `${zonedDayKey(iso, SERVER_ZONE).slice(5)} ${zonedTime(iso, SERVER_ZONE)}`;
}

function NotCaptured() {
  const t = useT();
  return (
    <td className="num muted" title={t('Not captured yet')}>
      —
    </td>
  );
}

function OnlineCell({ seen }: { seen: boolean | undefined }) {
  const t = useT();
  if (seen === undefined) return <td className="muted">—</td>;
  return <td className={seen ? 'growth-up' : 'muted'}>{seen ? t('Seen') : t('Not seen')}</td>;
}

function MemberRow({
  member,
  online,
}: {
  member: SiegeMember;
  online: Map<string, boolean> | null;
}) {
  return (
    <tr>
      <th className="label" scope="row">
        {member.name ?? '—'}
      </th>
      <td className="num" title={member.score === null ? undefined : n(member.score)}>
        {member.score === null ? '—' : compact.format(member.score)}
      </td>
      <td className="num">{member.rank ?? '—'}</td>
      <NotCaptured />
      <NotCaptured />
      {online !== null && <OnlineCell seen={online.get(member.playerId)} />}
    </tr>
  );
}

export function SiegePage() {
  const t = useT();
  const { active } = useActiveAlliance();
  const { data: session } = useSession();
  const allianceId = active?.alliance_id ?? null;
  const serverId = active?.server_id ?? null;
  const maySeeOnline = session?.role === 'officer' || session?.role === 'admin';
  const [picked, setPicked] = useState<string | null>(null);

  const reads = useQuery({
    queryKey: ['siege', 'reads', serverId],
    queryFn: () => fetchSiegeReads(serverId ?? 0),
    enabled: serverId !== null,
    staleTime: STALE_TIME,
  });
  const siege = useQuery({
    queryKey: siegeDayKey(allianceId, picked),
    queryFn: () => fetchSiegeDay(picked),
    staleTime: STALE_TIME,
  });
  const heldOn = siege.data?.heldOn ?? null;
  const time = useQuery({
    queryKey: ['siege', 'time', allianceId, heldOn],
    queryFn: () => fetchSiegeTime(allianceId ?? '', heldOn ?? ''),
    enabled: allianceId !== null && heldOn !== null,
    staleTime: STALE_TIME,
  });
  const window =
    heldOn === null || time.isPending
      ? null
      : siegeWindow(time.data ?? null, reads.data ?? [], heldOn);
  const range = window === null ? null : onlineRange(window);
  const hours = useQuery({
    queryKey: ['siege', 'online', allianceId, range?.from, range?.to],
    queryFn: () => fetchOnlineHours(range?.from ?? '', range?.to ?? ''),
    enabled: maySeeOnline && range !== null,
    staleTime: STALE_TIME,
  });
  // Gated on the role as well as by the query being off: a member must never
  // see the column, whatever an earlier session left in the cache.
  const online = useMemo(
    () =>
      !maySeeOnline || window === null || hours.data === undefined
        ? null
        : onlineDuring(hours.data, window),
    [maySeeOnline, window, hours.data],
  );

  const listed = siegeDays(reads.data ?? []);
  // The day on screen is always offered, even before the reads arrive.
  const days = heldOn === null || listed.includes(heldOn) ? listed : [heldOn, ...listed];
  const summary = siege.data === undefined ? null : summariseSiege(siege.data);
  const seenCount = online === null ? null : [...online.values()].filter(Boolean).length;

  return (
    <section aria-labelledby="siege-heading" className="participation-screen">
      <div className="entity">
        <header className="entity-head">
          <span aria-hidden="true" className="entity-mark">
            ZS
          </span>
          <div>
            <h2 id="siege-heading">{t('Zombie Siege')}</h2>
            <p className="entity-meta">
              <span>{t('Score per member per siege')}</span>
              <span>{t('Server time, UTC−2')}</span>
            </p>
          </div>
        </header>
        {summary !== null && (
          <div className="strip">
            <StatTile
              hero
              label={t('Total score')}
              note={summary.heldOn}
              value={summary.total === null ? null : compact.format(summary.total)}
            />
            <StatTile
              label={t('Members on the board')}
              note={t('{count} of {total} members', {
                count: summary.scored,
                total: summary.members,
              })}
              value={summary.scored}
            />
            <StatTile
              label={t('Top score')}
              value={summary.top === null ? null : compact.format(summary.top)}
            />
            {seenCount !== null && (
              <StatTile
                label={t('Online during the siege')}
                note={t('{count} of {total} members', {
                  count: seenCount,
                  total: summary.members,
                })}
                value={seenCount}
              />
            )}
            <StatTile
              label={t('Board last read')}
              value={siege.data?.lastReadAt == null ? null : serverStamp(siege.data.lastReadAt)}
            />
          </div>
        )}
      </div>

      {siege.isPending && <p className="empty loading">{t('Loading…')}</p>}
      {siege.error && (
        <p className="error">
          {t('Could not load the siege: {error}', { error: siege.error.message })}
        </p>
      )}
      {siege.data && heldOn === null && (
        <p className="empty">
          {t(
            "No Zombie Siege board has been read yet. It is saved when somebody opens the siege's personal ranking during or after a siege.",
          )}
        </p>
      )}

      {siege.data && heldOn !== null && (
        <div className="panel participation-board">
          <div className="row">
            <label>
              {t('Siege day')}{' '}
              <select onChange={(event) => setPicked(event.target.value)} value={heldOn}>
                {days.map((day) => (
                  <option key={day} value={day}>
                    {day}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {hours.error && (
            <p className="error">
              {t('Could not load who was online: {error}', { error: hours.error.message })}
            </p>
          )}
          <div className="table-wrap">
            <table className="compact">
              <thead>
                <tr>
                  <th className="label" scope="col">
                    {t('Member')}
                  </th>
                  <th className="num" scope="col">
                    {t('Score')}
                  </th>
                  <th className="num" scope="col">
                    {t('Rank')}
                  </th>
                  <th className="num" scope="col">
                    {t('Waves survived')}
                  </th>
                  <th className="num" scope="col">
                    {t('Reinforced')}
                  </th>
                  {online !== null && <th scope="col">{t('Online during the siege')}</th>}
                </tr>
              </thead>
              <tbody>
                {siege.data.members.map((member) => (
                  <MemberRow key={member.playerId} member={member} online={online} />
                ))}
              </tbody>
            </table>
          </div>
          <Explain>
            <p className="note">
              {t(
                "Score is the siege's personal ranking, read whenever somebody opens it; the newest read of the day counts. A dash is a member not on the board when it was last read.",
              )}
            </p>
            <p className="note">
              {t(
                "Waves survived and reinforcements are not captured yet: they are in the siege's battle stream, which is still being worked out.",
              )}
            </p>
            {window !== null && online !== null && (
              <p className="note">
                {t(
                  'Online is whether the roster sweep saw the member in the game between {from} and {to} (server time). Not seen is not offline: the sweep only catches part of the time.',
                  { from: serverStamp(window.from), to: serverStamp(window.to) },
                )}
                {window.source === 'reads'
                  ? ` ${t('No siege start is captured for this day, so the window is the span of the board reads.')}`
                  : ''}
              </p>
            )}
            {!maySeeOnline && (
              <p className="note">
                {t('Online during the siege is shown to officers and admins.')}
              </p>
            )}
          </Explain>
        </div>
      )}
    </section>
  );
}
