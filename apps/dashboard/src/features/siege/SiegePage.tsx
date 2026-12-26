// Zombie Siege (owner, 2026-12-11): one siege at a time, one row per member —
// the score off the siege's personal board, the wave their city held to and
// whom they reinforced (the battle stream, 0415), and whether the roster sweep
// saw them online during it (see data.ts).

import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Explain } from '../../components/Explain';
import { SortableTh } from '../../components/SortableTh';
import { StatTile } from '../../components/StatTile';
import { TableSearch } from '../../components/TableSearch';
import { compactNumber } from '../../lib/compactNumber';
import { useT } from '../../lib/i18n';
import { type SortState, nextSortKeys } from '../../lib/tableControls';
import { SERVER_ZONE, zonedDayKey, zonedTime } from '../../lib/timezone';
import { useActiveAlliance } from '../../lib/useMyAlliances';
import { useSession } from '../../lib/useSession';
import { fetchOnlineHours } from '../participation/activity';
import {
  type SiegeRow,
  fetchSiegeDay,
  fetchSiegeReads,
  fetchSiegeTime,
  onlineDuring,
  onlineRange,
  siegeDayKey,
  siegeDays,
  siegeRows,
  siegeWindow,
  streamSeen,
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

/** `23` held to 23 and fell at 24; `14+` held to 14 and the end was never
 * seen; `—` the city was not seen, or not seen held. */
function WavesCell({ member }: { member: SiegeRow }) {
  const t = useT();
  const { wavesHeld: held, fellAt } = member;
  if (held === null) {
    return (
      <td
        className="num muted"
        title={fellAt === null ? t('Not seen') : t('Fell at wave {wave}', { wave: fellAt })}
      >
        —
      </td>
    );
  }
  return (
    <td
      className="num"
      title={
        fellAt === null
          ? t('Held to wave {wave}; the end was not seen', { wave: held })
          : t('Held to wave {wave}, fell at {fell}', { wave: held, fell: fellAt })
      }
    >
      {fellAt === null ? `${held}+` : held}
    </td>
  );
}

function ReinforcedCell({ member }: { member: SiegeRow }) {
  const t = useT();
  const { reinforcedMembers: cities, reinforcedWaves: waves } = member;
  if (cities === null || waves === null) {
    return (
      <td className="num muted" title={t('Not captured')}>
        —
      </td>
    );
  }
  if (waves === 0) return <td className="num muted">0</td>;
  return (
    <td
      className="num"
      title={t('Members helped: {members} · waves: {waves}', { members: cities, waves })}
    >
      {cities} · {waves}
    </td>
  );
}

function OnlineCell({ seen }: { seen: boolean | null }) {
  const t = useT();
  if (seen === null) return <td className="muted">—</td>;
  return <td className={seen ? 'growth-up' : 'muted'}>{seen ? t('Seen') : t('Not seen')}</td>;
}

function MemberRow({ member, showOnline }: { member: SiegeRow; showOnline: boolean }) {
  return (
    <tr>
      <th className="label" scope="row">
        {member.name ?? '—'}
      </th>
      <td className="num" title={member.score === null ? undefined : n(member.score)}>
        {member.score === null ? '—' : compact.format(member.score)}
      </td>
      <td className="num">{member.rank ?? '—'}</td>
      <WavesCell member={member} />
      <ReinforcedCell member={member} />
      {showOnline && <OnlineCell seen={member.online} />}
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
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<readonly SortState[]>([{ key: 'score', direction: 'desc' }]);
  const onSort = (key: string, additive: boolean) => setSort(nextSortKeys(sort, key, additive));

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
  const rows = siege.data === undefined ? [] : siegeRows(siege.data.members, online, query, sort);
  const stream = siege.data !== undefined && streamSeen(siege.data);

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
        <p className="error" role="alert">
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
          <TableSearch
            label={t('Search members')}
            onChange={setQuery}
            shown={rows.length}
            total={siege.data.members.length}
            unit={t('members')}
            value={query}
          />
          {hours.error && (
            <p className="error" role="alert">
              {t('Could not load who was online: {error}', { error: hours.error.message })}
            </p>
          )}
          <div className="table-wrap">
            <table className="compact">
              <thead>
                <tr>
                  <SortableTh className="label" onSort={onSort} sort={sort} sortKey="name">
                    {t('Member')}
                  </SortableTh>
                  <SortableTh numeric onSort={onSort} sort={sort} sortKey="score">
                    {t('Score')}
                  </SortableTh>
                  <SortableTh numeric onSort={onSort} sort={sort} sortKey="rank">
                    {t('Rank')}
                  </SortableTh>
                  <SortableTh numeric onSort={onSort} sort={sort} sortKey="wavesHeld">
                    {t('Waves held')}
                  </SortableTh>
                  <SortableTh numeric onSort={onSort} sort={sort} sortKey="reinforcedWaves">
                    {t('Reinforced')}
                  </SortableTh>
                  {online !== null && (
                    <SortableTh onSort={onSort} sort={sort} sortKey="online">
                      {t('Online during the siege')}
                    </SortableTh>
                  )}
                </tr>
              </thead>
              <tbody>
                {rows.map((member) => (
                  <MemberRow key={member.playerId} member={member} showOnline={online !== null} />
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
                "Waves held is the last wave the member's city cleared before it first fell; 14+ means it held to 14 and the end was not seen. Reinforced is the other members' cities, and the waves, where the member's marches were seen fighting: 3 · 11 is three cities over eleven waves. Both come from the battle stream the collector's client saw, so a dash is a city it did not see, not a city that held nothing.",
              )}
            </p>
            {!stream && (
              <p className="note">
                {t(
                  'No battle stream was captured for this siege, so waves held and reinforcements are empty.',
                )}
              </p>
            )}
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
