import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Explain } from '../../components/Explain';
import { Tabs } from '../../components/ui/Tabs';
import { formatAge } from '../../lib/freshness';
import { useT } from '../../lib/i18n';
import { playerHash } from '../../lib/route';
import {
  type ServerFlowRow,
  type Since,
  byOtherServer,
  fetchServerFlow,
  sinceIso,
  splitFlow,
} from '../migration/moveHistory';
import { type Atlas, type AtlasBase, formatPower } from './atlas';

/** Who moved to this server and who left it, from the move log (0320), which
 * since 0334 also learns from the map: a base seen on a server's map is a
 * player living there. So every server the sweep reaches has both lists, not
 * only the ones whose rosters are read.
 *
 * An arrival whose base is on this map is a button that picks it (and copies
 * its coordinate); a departure is not on this map at all, so it links to the
 * player instead. */
export function MovesPanel({
  serverId,
  atlas,
  onChoose,
}: {
  serverId: number;
  atlas: Atlas;
  onChoose: (base: AtlasBase) => void;
}) {
  const t = useT();
  const [since, setSince] = useState<Since>('30d');
  const flow = useQuery({
    queryKey: ['map', 'moves', serverId, since],
    queryFn: () => fetchServerFlow(serverId, sinceIso(since, Date.now())),
    staleTime: 5 * 60_000,
  });
  const now = new Date();
  const onMap = new Map(atlas.bases.map((base) => [base.gameUid, base]));
  const { arrived, departed } = splitFlow(flow.data ?? []);

  return (
    <section aria-label={t('Moves')} className="atlas-moves">
      <Tabs
        label={t('Since')}
        items={[
          { id: '7d' as const, label: t('7 days') },
          { id: '30d' as const, label: t('30 days') },
          { id: 'all' as const, label: t('All') },
        ]}
        onChange={setSince}
        value={since}
      />
      {flow.isPending && <p className="empty loading">{t('Loading…')}</p>}
      {flow.error && (
        <p className="error" role="alert">
          {t('Could not load the moves: {message}', { message: (flow.error as Error).message })}
        </p>
      )}
      {flow.data && (
        <>
          <MoveList
            empty={t('Nobody seen arriving on {server} in this window.', { server: serverId })}
            now={now}
            onChoose={onChoose}
            onMap={onMap}
            rows={arrived}
            title={t('Migrated in ({count})', { count: arrived.length })}
            verb="from"
          />
          <MoveList
            empty={t('Nobody seen leaving {server} in this window.', { server: serverId })}
            now={now}
            onChoose={onChoose}
            onMap={onMap}
            rows={departed}
            title={t('Migrated out ({count})', { count: departed.length })}
            verb="to"
          />
          <Explain>
            <p className="subtle">
              {t(
                'A move is dated when the player was first seen on the new server — on its map, a board or a roster — not when they moved. Name, alliance and power are their current ones.',
              )}
            </p>
          </Explain>
        </>
      )}
    </section>
  );
}

function MoveList({
  title,
  rows,
  verb,
  empty,
  onMap,
  onChoose,
  now,
}: {
  title: string;
  rows: readonly ServerFlowRow[];
  verb: 'from' | 'to';
  empty: string;
  onMap: ReadonlyMap<number, AtlasBase>;
  onChoose: (base: AtlasBase) => void;
  now: Date;
}) {
  const t = useT();
  const others = byOtherServer(rows).slice(0, 6);
  return (
    <>
      <h3 className="atlas-detail__title">{title}</h3>
      {rows.length === 0 ? (
        <p className="empty">{empty}</p>
      ) : (
        <p className="subtle">
          {others
            .map((o) =>
              verb === 'from'
                ? t('from {server}: {count}', { server: o.server, count: o.count })
                : t('to {server}: {count}', { server: o.server, count: o.count }),
            )
            .join(' · ')}
        </p>
      )}
      <ul className="map-results">
        {rows.map((row) => {
          const base = onMap.get(row.game_uid);
          const line = (
            <>
              <strong>
                {row.alliance_code ? `[${row.alliance_code}] ` : ''}
                {row.player_name ?? `UID ${row.game_uid}`}
              </strong>
              <span className="subtle">
                {verb === 'from'
                  ? t('from {server}', { server: row.other_server_id })
                  : t('to {server}', { server: row.other_server_id })}{' '}
                · {t('seen {age}', { age: formatAge(row.seen_at, now, t) })} ·{' '}
                {formatPower(row.power)}
                {base !== undefined && ` · ${t('on this map')}`}
              </span>
            </>
          );
          return (
            <li key={row.move_id}>
              {base !== undefined ? (
                <button onClick={() => onChoose(base)} type="button">
                  {line}
                </button>
              ) : (
                <a className="atlas-moves__link" href={playerHash(row.player_id)}>
                  {line}
                </a>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}
