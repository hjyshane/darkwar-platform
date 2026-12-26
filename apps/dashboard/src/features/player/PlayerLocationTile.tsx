import { formatCoordinate } from '@dw/ui';
import { useState } from 'react';
import { formatAge } from '../../lib/freshness';
import { rich, useT } from '../../lib/i18n';
import { serverHash } from '../../lib/route';
import { MapCanvas } from '../map/MapCanvas';
import { LoadFailure } from './LoadFailure';
import { stateOf, usePlayerLocation } from './playerLocation';

/** The sentence beside the opened map, when there is something to explain.
 *
 * THREE ANSWERS, NOT TWO: a coordinate, a stale coordinate, and nothing. The
 * map is only swept where somebody points the collector, so a player on a
 * server nobody visited this week has a real position we have not looked at,
 * and an old coordinate printed as current would send somebody marching at an
 * empty square. The header cell dates it; this says why.
 */
export function PlayerLocationNote({ playerId, now }: { playerId: string; now?: Date }) {
  const t = useT();
  const { data, error } = usePlayerLocation(playerId);
  const at = now ?? new Date();
  const state = stateOf(data ?? null, at);

  if (state.kind === 'known') {
    return (
      <p className="subtle">
        {rich(
          t(
            'Last seen at {place} on {server}. A position is only as recent as the last sweep over that ground.',
          ),
          {
            place: formatCoordinate(state.at),
            server: (
              <a href={serverHash(state.at.serverId)}>
                {t('server {server}', { server: state.at.serverId })}
              </a>
            ),
          },
        )}
      </p>
    );
  }
  if (state.kind === 'stale') {
    return (
      <p className="subtle">
        {rich(
          t(
            'Last seen at {place} on {server}, {age} — treat it as where they {were}. Bases do move.',
          ),
          {
            place: formatCoordinate(state.at),
            server: (
              <a href={serverHash(state.at.serverId)}>
                {t('server {server}', { server: state.at.serverId })}
              </a>
            ),
            age: formatAge(state.at.capturedAt, at, t),
            were: <em>{t('[location] were')}</em>,
          },
        )}
      </p>
    );
  }
  // `data` is null for a player nobody saw, and undefined with no answer yet.
  if (data === undefined) return <LoadFailure errors={[error?.message]} />;
  return (
    <p className="subtle">
      {t(
        "Location unknown: nobody has swept this player's ground. The map is only read where the collector is pointed, so a server has to be visited before anyone on it has a position.",
      )}
    </p>
  );
}

/** The map itself, under the cells, once somebody asks for it.
 *
 * Not rendered until it is opened: the picture is a whole image download, and
 * most visits to a player page are not about where they are.
 */
export function PlayerLocationMap({ playerId, now }: { playerId: string; now?: Date }) {
  const t = useT();
  const { data } = usePlayerLocation(playerId);
  const at = now ?? new Date();
  const state = stateOf(data ?? null, at);

  if (state.kind === 'unknown') {
    return null;
  }
  return (
    <MapCanvas
      caption={
        state.kind === 'stale'
          ? t('Where they were {age}, on server {server}.', {
              age: formatAge(state.at.capturedAt, at, t),
              server: state.at.serverId,
            })
          : t('Server {server}, as of the last sweep over that ground.', {
              server: state.at.serverId,
            })
      }
      markers={[
        {
          at: state.at,
          label: formatCoordinate(state.at),
          faded: state.kind === 'stale',
        },
      ]}
    />
  );
}

/** Whether this player has a place to show at all — so the page knows
 * whether to offer the toggle. */
export function usePlayerHasLocation(playerId: string, now?: Date): boolean {
  const { data } = usePlayerLocation(playerId);
  return stateOf(data ?? null, now ?? new Date()).kind !== 'unknown';
}

// The map needs its own state, but it belongs to the page rather than to any
// one of these components: the coordinate that opens it and the picture that
// opens are siblings.
export function useMapDisclosure() {
  const [open, setOpen] = useState(false);
  return { open, toggle: () => setOpen((was) => !was) };
}
