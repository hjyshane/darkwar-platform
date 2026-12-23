import { formatCoordinate } from '@dw/ui';
import { useMemo } from 'react';
import { formatAge } from '../../lib/freshness';
import { useT } from '../../lib/i18n';
import { formatPower, isShielded, isStale, shieldLeft } from './atlas';
import {
  CELLS_PER_SIDE,
  type FoundBase,
  type MapScan,
  unreadPath,
  type useFindBases,
} from './findBase';

const percent = (share: number) => Math.round(share * 100);

/** "Scanned 4m ago · 62% of this map in the last day". Nothing while unknown. */
export function ScanNote({ scan, now }: { scan: MapScan | null | undefined; now: Date }) {
  const t = useT();
  if (scan === undefined) return null;
  return (
    <p className="subtle atlas-scan">
      {scan === null
        ? t('Not scanned in the last day')
        : t('Scanned {age} · {percent}% of this map in the last day', {
            age: formatAge(scan.lastScanAt, now, t),
            percent: percent(scan.share),
          })}
    </p>
  );
}

/** The search's answers from every other map, below this map's own. */
export function FindEverywhere({
  search,
  hereCount,
  onThisMap,
  now,
  onOpen,
}: {
  search: ReturnType<typeof useFindBases>;
  /** How many bases this map's own search lists. */
  hereCount: number;
  /** Whether this map already lists that base. */
  onThisMap: (base: FoundBase) => boolean;
  now: Date;
  onOpen: (base: FoundBase) => void;
}) {
  const t = useT();
  if (!search.asking) return null;
  if (search.searching) return <p className="subtle">{t('Looking on every map…')}</p>;
  if (search.failed) return <p className="error">{t('Could not search the other maps.')}</p>;
  const elsewhere = search.found.filter((base) => !onThisMap(base));
  if (elsewhere.length === 0) {
    return hereCount === 0 ? (
      <p className="empty">{t('No base by that name or UID on any scanned map.')}</p>
    ) : null;
  }
  return (
    <section aria-labelledby="map-elsewhere">
      <h3 className="atlas-elsewhere" id="map-elsewhere">
        {t('On other maps')}
      </h3>
      <ul className="map-results">
        {elsewhere.map((base) => (
          <li key={base.gameUid}>
            <button onClick={() => onOpen(base)} type="button">
              <strong>
                #{base.serverId} {base.code ? `[${base.code}] ` : ''}
                {base.name ?? t('unnamed')}
              </strong>
              <span className="subtle">
                {formatCoordinate(base.at)}
                {base.hq !== null && ` · ${t('HQ {level}', { level: base.hq })}`} ·{' '}
                {formatPower(base.power)} · {formatAge(base.seenAt.toISOString(), now, t)}
                {base.shieldEnd !== null && isShielded(base, now)
                  ? ` · 🛡 ${t('{time} left', { time: shieldLeft(base.shieldEnd, now) ?? '' })}`
                  : ` · ${t('no shield')}`}
                {isStale(base, now) && ` (${t('may have moved')})`}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A shade over the ground nobody read in the last day. */
export function UnscannedShade({ cells }: { cells: readonly number[] }) {
  const path = useMemo(() => unreadPath(cells), [cells]);
  return (
    <svg
      aria-hidden="true"
      className="atlas-unscanned"
      preserveAspectRatio="none"
      viewBox={`0 0 ${CELLS_PER_SIDE} ${CELLS_PER_SIDE}`}
    >
      <path d={path} />
    </svg>
  );
}
