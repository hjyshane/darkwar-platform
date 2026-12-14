import { toFraction } from '@dw/ui';
import { useEffect, useRef, useState } from 'react';
import { useIcons, useItemIcons } from '../../lib/gameIcons';
import { useT } from '../../lib/i18n';
import { shareCoordinate } from '../../lib/shareCoordinate';
import { goldCount, who } from './HuntLists';
import { useMapZoom } from './PannableMap';
import {
  type Mission,
  ORANGE_SKILL_BOOK,
  type Truck,
  currentLeg,
  goldTier,
  legsAhead,
  missionShare,
  timeLeft,
  truckHeading,
  truckPosition,
  truckSpot,
} from './hunt';
import { type TreasureSite, closesAt, isUnlit, shareLabel, siteTitle } from './sites';

/** A clock that ticks every second, so a truck moves along its road and its
 * countdown runs without anything being refetched. */
function useTick(active: boolean): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

/** The dashed roads of the trucks, drawn in the plot's own layout pixels so the
 * stroke can be divided by the zoom and stay a hairline at any scale. Each truck
 * shows the leg it is on, from where it is now; the picked one shows the rest of
 * its route too, station by station to the end of the trip, so a march can be
 * sent to meet it further on. */
function Routes({
  trucks,
  now,
  picked,
}: { trucks: readonly Truck[]; now: Date; picked: string | null }) {
  const ref = useRef<SVGSVGElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const toPoint = (at: { x: number; y: number }) => {
    const f = toFraction(at);
    return `${f.left * box.w},${f.top * box.h}`;
  };
  return (
    <svg
      aria-hidden="true"
      className="atlas-routes"
      ref={ref}
      viewBox={`0 0 ${box.w || 1} ${box.h || 1}`}
    >
      {trucks.flatMap((truck) => {
        const ahead = legsAhead(truck, now);
        const here = truckPosition(truck, now);
        if (ahead.length === 0 || here === null) return [];
        const on = truck.truckUuid === picked;
        const legs = on ? ahead : ahead.slice(0, 1);
        const points = [here.at, ...legs.map((leg) => leg.to)].map(toPoint).join(' ');
        return [
          <polyline
            className={on ? 'atlas-route atlas-route--on' : 'atlas-route'}
            fill="none"
            key={truck.truckUuid}
            points={points}
          />,
        ];
      })}
    </svg>
  );
}

/** The face of the beckoning cat the game stands on a Large Treasure Spot:
 * white, one orange ear and patch, smiling eyes, a red collar with a gold bell.
 * Drawn here rather than fetched: the client's art for it is a 3D model, not
 * an icon. */
function LuckyCat() {
  return (
    <svg aria-hidden="true" className="atlas-pin-cat" viewBox="0 0 32 32">
      <path d="M5 13 L6 3 L13 8 Z" fill="#fff7ec" stroke="#5b3a1e" strokeLinejoin="round" />
      <path d="M27 13 L26 3 L19 8 Z" fill="#f2a23a" stroke="#5b3a1e" strokeLinejoin="round" />
      <ellipse cx="16" cy="16.5" fill="#fff7ec" rx="12" ry="10.5" stroke="#5b3a1e" />
      <path d="M21 7.2 Q27.5 9.5 27.6 16 Q23 14 21 7.2 Z" fill="#f2a23a" />
      <path
        d="M8.5 15.5 Q11 12.8 13.5 15.5 M18.5 15.5 Q21 12.8 23.5 15.5"
        fill="none"
        stroke="#5b3a1e"
        strokeLinecap="round"
        strokeWidth="1.4"
      />
      <path d="M15 18 L17 18 L16 19.3 Z" fill="#e2767a" />
      <path
        d="M13 20.5 Q14.5 22.3 16 20.3 Q17.5 22.3 19 20.5"
        fill="none"
        stroke="#5b3a1e"
        strokeLinecap="round"
      />
      <path
        d="M6.5 25 Q16 30 25.5 25"
        fill="none"
        stroke="#d5352f"
        strokeLinecap="round"
        strokeWidth="3"
      />
      <circle cx="16" cy="28.2" fill="#f5c542" r="2.4" stroke="#5b3a1e" strokeWidth="0.8" />
    </svg>
  );
}

/** Trucks (the game's truck pictures), plunder missions (the game's Orange
 * Skill Book, which is what they pay) and Large Treasure Spots (a cat face: the
 * client calls them lucky cats) over the atlas. A mission falls back to a plain
 * marker for a reader the icons are not served to.
 *
 * Positioned like the base dots, as percentages of the plot, and drawn above
 * them. A faded truck is one whose spot is only where it set off from, or
 * where it was last known: its route runs on to a station the table does not
 * have. A truck with 2, 3 or 4+ gold fragments wears a ring of its own colour
 * and the count, at every zoom. A ringed cat is a spot already open: go
 * explore rather than go light.
 */
export function HuntPins({
  trucks,
  missions,
  sites = [],
  picked,
  onChoose,
}: {
  trucks: readonly Truck[];
  missions: readonly Mission[];
  sites?: readonly TreasureSite[];
  picked: string | null;
  /** `copy` is what the click puts on the clipboard: the game's share form,
   * which for a treasure site is not the tile it is drawn on (0315). */
  onChoose: (id: string, at: { x: number; y: number }, copy: string) => void;
}) {
  const t = useT();
  const now = useTick(trucks.length > 0 || missions.length > 0 || sites.length > 0);
  const zoom = useMapZoom();
  // The client's own truck pictures (0268): colour by quality, facing by heading.
  const sprites = useIcons('truck').data;
  const book = useItemIcons([ORANGE_SKILL_BOOK], missions.length > 0).data?.get(ORANGE_SKILL_BOOK);
  const placed = trucks.flatMap((truck) => {
    const spot = truckSpot(truck, now);
    return spot === null ? [] : [{ truck, spot }];
  });
  const place = (at: { x: number; y: number }) => {
    const f = toFraction(at);
    return { left: `${f.left * 100}%`, top: `${f.top * 100}%` };
  };
  return (
    <>
      <Routes now={now} picked={picked} trucks={trucks} />
      {placed.map(({ truck, spot }) => {
        const tier = goldTier(truck.goldFragments);
        const sprite = sprites?.get(`${truck.quality}-${truckHeading(currentLeg(truck, now))}`);
        const gold = goldCount(truck.goldFragments, t);
        return (
          <button
            className={[
              'map-pin',
              'map-pin--truck',
              'map-pin--clickable',
              tier >= 2 ? `map-pin--gold map-pin--gold-${tier}` : '',
              spot.live ? '' : 'map-pin--faded',
              truck.truckUuid === picked ? 'map-pin--on' : '',
            ]
              .filter(Boolean)
              .join(' ')}
            data-gold={truck.goldFragments}
            key={truck.truckUuid}
            onClick={() =>
              onChoose(truck.truckUuid, spot.at, shareCoordinate(truck.serverId, spot.at))
            }
            style={place(spot.at)}
            title={`${spot.origin ? t('Truck (set off from here)') : t('Truck')} · ${who(truck.ownerName, truck.allianceAbbr, t)} · ${gold}`}
            type="button"
          >
            {sprite ? (
              <img alt="" className="atlas-truck" draggable={false} src={sprite} />
            ) : (
              <span className="map-pin__dot" />
            )}
            {tier >= 2 && (
              <span aria-hidden="true" className="atlas-truck-gold">
                {truck.goldFragments}
              </span>
            )}
            {(truck.truckUuid === picked || zoom >= 6) && (
              <span className="atlas-truck-tag">
                {truck.allianceAbbr ? `[${truck.allianceAbbr}] ` : ''}
                {truck.ownerName ?? t('unknown')} · {gold} · {timeLeft(truck.arriveAt, now, t)}
              </span>
            )}
          </button>
        );
      })}
      {missions.map((mission) => (
        <button
          className={[
            'map-pin',
            'map-pin--mission',
            'map-pin--clickable',
            mission.missionUuid === picked ? 'map-pin--on' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          key={mission.missionUuid}
          onClick={() => onChoose(mission.missionUuid, mission.at, missionShare(mission))}
          style={place(mission.at)}
          title={`${t('Plunder')} · ${who(mission.ownerName, mission.allianceAbbr, t)} · ${t('{count} books', { count: mission.orangeBooks })}`}
          type="button"
        >
          {book ? (
            <img alt="" className="atlas-pin-icon" draggable={false} src={book} />
          ) : (
            <span className="map-pin__dot" />
          )}
        </button>
      ))}
      {sites.map((site) => (
        <button
          className={[
            'map-pin',
            'map-pin--treasure',
            'map-pin--clickable',
            isUnlit(site) ? '' : 'map-pin--treasure-open',
            site.siteUuid === picked ? 'map-pin--on' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          key={site.siteUuid}
          onClick={() => onChoose(site.siteUuid, site.at, shareLabel(site))}
          style={place(site.at)}
          title={siteTitle(site, t)}
          type="button"
        >
          <LuckyCat />
          {(site.siteUuid === picked || zoom >= 6) && (
            <span className="atlas-truck-tag">
              {shareLabel(site)} · {isUnlit(site) ? t('unlit') : t('open')} ·{' '}
              {timeLeft(closesAt(site), now, t)}
            </span>
          )}
        </button>
      ))}
    </>
  );
}
