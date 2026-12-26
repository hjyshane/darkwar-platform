import { rich, useT } from '../../lib/i18n';
import { serverHash } from '../../lib/route';
import { TERMS } from '../../lib/terms';
import { SERVER_ZONE, zonedDayKey } from '../../lib/timezone';
import type { ServerPath } from './serverPath';

function day(iso: string | null): string | null {
  return iso === null ? null : zonedDayKey(iso, SERVER_ZONE);
}

/** Every server the player has stood on, oldest first: the one the account
 * was made on, then each move as the collector first saw it. A move is dated
 * by the first sighting on the new server, so "arrived by" is an upper bound,
 * and "left after" the lower one when we saw them on the old server at all. */
export function ServerHistory({ path }: { path: ServerPath }) {
  const t = useT();
  const count = path.stops.length - 1;
  const started = !path.moved
    ? t('Started on {server}.')
    : count === 1
      ? t('Started on {server}, moved {count} time.')
      : t('Started on {server}, moved {count} times.');
  return (
    <>
      <p className="note">
        {rich(started, {
          server: (
            <a href={serverHash(path.homeServerId)}>
              {t('Server {server}', { server: path.homeServerId })}
            </a>
          ),
          count,
        })}{' '}
        {t(
          'A move is seen only when a board or roster naming the player is read, so the dates bracket the move rather than mark it.',
        )}
      </p>
      <div className="table-wrap">
        <table className="compact">
          <thead>
            <tr>
              <th scope="col">{t(TERMS.server)}</th>
              <th scope="col">{t('Arrived by')}</th>
              <th scope="col">{t('Last seen on the previous server')}</th>
            </tr>
          </thead>
          <tbody>
            {path.stops.map((stop, at) => (
              // Position, not server: a player can return to a server.
              // biome-ignore lint/suspicious/noArrayIndexKey: the path is append-only and never reordered
              <tr key={at}>
                <th scope="row">
                  <a href={serverHash(stop.serverId)}>{stop.serverId}</a>
                  {at === 0 && <span className="subtle"> · {t('first server')}</span>}
                  {stop.current && <span className="subtle"> · {t('now')}</span>}
                </th>
                <td>{stop.arrivedBy === null ? '—' : day(stop.arrivedBy)}</td>
                <td>
                  {at === 0
                    ? '—'
                    : (day(stop.leftPreviousAfter) ?? (
                        <span className="subtle">{t('not seen there')}</span>
                      ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
