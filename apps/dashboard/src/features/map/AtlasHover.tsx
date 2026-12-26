import { formatCoordinate, toFraction } from '@dw/ui';
import { type CSSProperties, useEffect, useMemo, useState } from 'react';
import { formatAge } from '../../lib/freshness';
import { useT } from '../../lib/i18n';
import { type Atlas, activeSkin, allianceColor, formatPower, isShielded } from './atlas';
import { useSkinName } from './skins';

/** The card that follows the pointer over a base: who, HQ, where, how strong,
 * whether it was shielded when seen, and the skin it wears.
 *
 * It listens on the plot from the outside, so the two thousand dots are not
 * re-rendered on every move. It sits in the plot at the base's own position.
 */
export function AtlasHover({ atlas, oursIndex }: { atlas: Atlas; oursIndex: number }) {
  const t = useT();
  const nameOf = useSkinName();
  const [uid, setUid] = useState<number | null>(null);
  const [host, setHost] = useState<HTMLSpanElement | null>(null);
  const byUid = useMemo(() => new Map(atlas.bases.map((b) => [b.gameUid, b])), [atlas]);

  useEffect(() => {
    const plot = host?.parentElement;
    if (!plot) return;
    const read = (event: Event) => {
      const dot = (event.target as Element | null)?.closest?.('[data-uid]');
      const value = dot?.getAttribute('data-uid');
      setUid(value === null || value === undefined ? null : Number(value));
    };
    const leave = () => setUid(null);
    plot.addEventListener('pointerover', read);
    plot.addEventListener('pointerleave', leave);
    return () => {
      plot.removeEventListener('pointerover', read);
      plot.removeEventListener('pointerleave', leave);
    };
  }, [host]);

  const base = uid === null ? undefined : byUid.get(uid);
  const now = new Date();
  const alliance = base && base.alliance >= 0 ? atlas.alliances[base.alliance] : undefined;
  const shielded = base !== undefined && isShielded(base);
  const skin = base ? nameOf(activeSkin(base, now)) : null;
  const f = base ? toFraction(base.at) : null;
  const color = allianceColor(alliance?.id ?? null, !!base && base.alliance === oursIndex);

  return (
    <span aria-hidden="true" className="atlas-hover-host" ref={setHost}>
      {base && f && (
        <span
          className="atlas-hover"
          style={{ left: `${f.left * 100}%`, top: `${f.top * 100}%` } as CSSProperties}
        >
          <span className="atlas-hover__card">
            <strong className="atlas-hover__name">{base.name ?? t('unnamed')}</strong>
            <span className="atlas-hover__meta">
              <span className="atlas-hover__dot" style={{ background: color }} />
              {alliance?.code ? `[${alliance.code}] · ` : ''}
              {base.hq !== null && `${t('HQ {level}', { level: base.hq })} · `}
              {formatCoordinate(base.at)}
            </span>
            <span className="atlas-hover__row">
              <span>{t('Real power')}</span>
              <b>{formatPower(base.power)}</b>
            </span>
            <span className="atlas-hover__row">
              <span>{t('Shield')}</span>
              <b className={shielded ? 'atlas-hover__shield' : undefined}>
                {shielded ? t('Shielded') : t('No shield')} ·{' '}
                {t('seen {age}', { age: formatAge(base.seenAt.toISOString(), now, t) })}
              </b>
            </span>
            {skin !== null && (
              <span className="atlas-hover__row">
                <span>{t('Skin')}</span>
                <b>{skin}</b>
              </span>
            )}
          </span>
        </span>
      )}
    </span>
  );
}
