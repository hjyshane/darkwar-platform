import { MAP_IMAGE_URL, MAP_INSET, toFraction } from '@dw/ui';
import { type CSSProperties, type ReactNode, useMemo, useState } from 'react';
import { formatAge } from '../../lib/freshness';
import { useIcons } from '../../lib/gameIcons';
import { useT } from '../../lib/i18n';
import { AtlasHover } from './AtlasHover';
import { useMapZoom, useTilePx } from './PannableMap';
import {
  type Atlas,
  type AtlasBase,
  CLUMP_NAME_HIDE_ZOOM,
  type NameTag,
  TOWER_TILE_PX,
  activeSkin,
  allianceColor,
  clusters,
  formatPower,
  isShielded,
  isStale,
  nameTags,
  strongestAlliances,
  visibleLabels,
} from './atlas';
import type { PlanTile } from './plan';

/** Zoom from which a planned tile with nobody on it names who it is for. */
const PLAN_NAME_ZOOM = 6;

/** Lower on the map stands in front, as towers in the client do. y grows upwards. */
const depth = (y: number) => 10 + (999 - y);
/** Every name tag is over every tower: a tag inside its own base was covered by
 * the towers in front of it. */
const TAG_DEPTH = 1100;

/** Every swept base as a dot on the map picture, coloured by alliance.
 *
 * Dots are positioned boxes rather than SVG circles: the plot is not square
 * (3,054 x 2,554 px for a 1,000 x 1,000 tile map), so an SVG stretched over it
 * would draw ovals. They keep their pixel size while the window zooms.
 *
 * `lit` is the set of bases to keep bright; everything else is dimmed, which is
 * how a picked alliance or a search result stands out of two thousand dots.
 */
export function AtlasMap({
  atlas,
  oursIndex,
  lit,
  selectedUid,
  pickedAlliance = null,
  shieldMode = false,
  territory = false,
  planTiles = null,
  onSelect,
  children,
}: {
  atlas: Atlas;
  /** Index of our own alliance in `atlas.alliances`, or -1. */
  oursIndex: number;
  lit: ReadonlySet<number> | null;
  selectedUid: number | null;
  /** The alliance picked in the ranking, or null: only its glow and name stay. */
  pickedAlliance?: number | null;
  /** The Shield filter is on: names, and how long ago each was seen shielded, show
   * from further out so they can be read across the map. */
  shieldMode?: boolean;
  /** Territory mode: alliance names at every zoom, no player names or towers. */
  territory?: boolean;
  /** The hive plan laid over the map (Plan mode), or null. */
  planTiles?: readonly PlanTile[] | null;
  onSelect: (base: AtlasBase) => void;
  /** Extra layers drawn over the dots (trucks and plunder missions). */
  children?: ReactNode;
}) {
  const t = useT();
  const [hasImage, setHasImage] = useState(true);
  const now = new Date();
  const clumps = useMemo(() => clusters(atlas), [atlas]);
  const zoom = useMapZoom();
  const tilePx = useTilePx();
  const asTowers = tilePx >= TOWER_TILE_PX;
  const planning = planTiles !== null;
  // The tower picture per HQ level (0268); nothing for a visitor, who gets rings.
  const towers = useIcons('tower').data;
  // What a base wears instead of it (0428), by skin id.
  const skins = useIcons('skin').data;
  // The alliance names give way to the base names once zoomed in. Only the
  // five strongest are tagged; an alliance picked in the ranking is tagged
  // whatever its rank, since it was asked for by name.
  const named = useMemo(() => {
    if (zoom >= CLUMP_NAME_HIDE_ZOOM && !territory) return [];
    const strongest = strongestAlliances(atlas);
    const wanted = clumps.filter((clump) =>
      pickedAlliance === null ? strongest.has(clump.alliance) : clump.alliance === pickedAlliance,
    );
    return visibleLabels(wanted, atlas, zoom);
  }, [clumps, atlas, zoom, pickedAlliance, territory]);
  const tags = useMemo(
    () =>
      // Territory and Plan are not about who a base is: no name tags under them.
      territory || planning
        ? new Map<number, NameTag>()
        : nameTags(atlas, tilePx, { only: lit, clicked: selectedUid, timers: shieldMode }),
    [atlas, tilePx, lit, selectedUid, shieldMode, territory, planning],
  );

  const dots = useMemo(
    () =>
      atlas.bases.map((base) => {
        const f = toFraction(base.at);
        const alliance = base.alliance >= 0 ? atlas.alliances[base.alliance] : undefined;
        return {
          base,
          left: `${f.left * 100}%`,
          top: `${f.top * 100}%`,
          color: allianceColor(alliance?.id ?? null, base.alliance === oursIndex && oursIndex >= 0),
        };
      }),
    [atlas, oursIndex],
  );

  const plotStyle = {
    left: `${MAP_INSET.left * 100}%`,
    top: `${MAP_INSET.top * 100}%`,
    right: `${MAP_INSET.right * 100}%`,
    bottom: `${MAP_INSET.bottom * 100}%`,
  };

  return (
    <figure className="map-canvas">
      <div className={hasImage ? 'map-frame' : 'map-frame map-frame--empty'}>
        {hasImage && (
          <img
            alt={t('World map')}
            className="map-frame__image"
            draggable={false}
            onError={() => setHasImage(false)}
            src={MAP_IMAGE_URL}
          />
        )}
        <div className="map-plot" style={plotStyle}>
          {/* No glow behind a clump any more: it read as a pink density cloud
              over the towers rather than as an alliance (operator, 2026-11-18).
              The clump's NAME below is what says whose ground it is. */}
          {dots.map(({ base, left, top, color }) => {
            const classes = ['atlas-dot'];
            if (lit !== null && !lit.has(base.gameUid)) classes.push('atlas-dot--dim');
            else if (isStale(base, now)) classes.push('atlas-dot--stale');
            if (isShielded(base)) classes.push('atlas-dot--shield');
            if (base.gameUid === selectedUid) classes.push('atlas-dot--on');
            const pictured = asTowers && !territory;
            // A skin with no picture yet is drawn as the tower, like no skin at all.
            const skin = pictured ? skins?.get(String(activeSkin(base, now))) : undefined;
            const sprite =
              skin ?? (pictured && base.hq !== null ? towers?.get(String(base.hq)) : undefined);
            if (asTowers) classes.push('atlas-dot--tower');
            if (sprite) classes.push('atlas-dot--sprite');
            if (planning) classes.push('atlas-dot--plan');
            return (
              <button
                aria-label={base.name ?? t('unnamed')}
                className={classes.join(' ')}
                data-uid={base.gameUid}
                key={base.gameUid}
                onClick={() => onSelect(base)}
                style={
                  {
                    left,
                    top,
                    '--dot': color,
                    zIndex: sprite ? depth(base.at.y) : undefined,
                  } as CSSProperties
                }
                tabIndex={-1}
                title={`${base.name ?? t('unnamed')} — ${base.at.x}, ${base.at.y}`}
                type="button"
              >
                {sprite && (
                  <img
                    alt=""
                    className={
                      skin ? 'atlas-dot__tower atlas-dot__tower--skin' : 'atlas-dot__tower'
                    }
                    draggable={false}
                    src={sprite}
                  />
                )}
              </button>
            );
          })}
          {dots.map(({ base, left, top }) => {
            const tag = tags.get(base.gameUid);
            if (!tag) return null;
            const on = base.gameUid === selectedUid;
            return (
              <span
                aria-hidden="true"
                className={`atlas-tag${on ? ' atlas-tag--on' : ''}${tag.tall ? ' atlas-tag--tall' : ''}`}
                key={`tag-${base.gameUid}`}
                style={{
                  left,
                  top,
                  zIndex: on ? TAG_DEPTH + 1 : TAG_DEPTH,
                  maxWidth: Number.isFinite(tag.maxWidth) ? tag.maxWidth : undefined,
                }}
              >
                {tag.name && <span className="atlas-tag__name">{base.name}</span>}
                {tag.chip && <NameChip base={base} now={now} />}
              </span>
            );
          })}
          {/* The alliance's name over its clump, kept the same size on screen. */}
          {named.map((clump) => {
            const alliance = atlas.alliances[clump.alliance];
            const f = toFraction(clump.at);
            return (
              <span
                className="atlas-label"
                key={`label-${alliance?.id}`}
                style={
                  {
                    left: `${f.left * 100}%`,
                    top: `${f.top * 100}%`,
                    '--dot': allianceColor(alliance?.id ?? null, clump.alliance === oursIndex),
                  } as CSSProperties
                }
              >
                {alliance?.code ?? '?'}
              </span>
            );
          })}
          {planTiles?.map(({ slot, base }) => {
            const f = toFraction({ x: slot.x, y: slot.y });
            return (
              <span
                className={base ? 'atlas-plan atlas-plan--ok' : 'atlas-plan atlas-plan--miss'}
                key={slot.slotId}
                style={{
                  left: `${f.left * 100}%`,
                  top: `${f.top * 100}%`,
                  // In front of the tower standing on it, behind the one in front.
                  zIndex: depth(slot.y) + 1,
                }}
                title={`${slot.playerName ?? t('Open tile')} · X:${slot.x} Y:${slot.y} · ${
                  base ? t('in place') : t('not on its tile')
                }`}
              >
                {/* One label a tile, and only where it says something: a base
                    on its tile needs none (hover gives its card), a tile with
                    nobody on it says who was meant to be there. */}
                {base === null && zoom >= PLAN_NAME_ZOOM && slot.playerName && (
                  <span className="atlas-plan__name">{slot.playerName}</span>
                )}
              </span>
            );
          })}
          <AtlasHover atlas={atlas} oursIndex={oursIndex} />
          {children}
        </div>
      </div>
    </figure>
  );
}

/** The tag after a base's name: how long ago it was seen shielded when it was, the
 * real power otherwise, and the HQ level when neither is known. */
function NameChip({ base, now }: { base: AtlasBase; now: Date }) {
  const t = useT();
  if (isShielded(base)) {
    return <em className="atlas-tag__shield">🛡 {formatAge(base.seenAt.toISOString(), now, t)}</em>;
  }
  if (base.power !== null) return <em>{formatPower(base.power)}</em>;
  return base.hq !== null ? <em>{t('HQ{level}', { level: base.hq })}</em> : null;
}
