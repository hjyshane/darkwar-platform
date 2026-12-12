// The Teams tab's map (siege sim): every member's city as a dot in their
// team's colour, a window that zooms and moves, and two ways to pick cities —
// a box dragged over them, or a tap on one.
//
// DRIVEN LIKE THE HIVE MAP. Ctrl + wheel (which is also what a trackpad pinch
// sends) zooms about the pointer; a bare wheel scrolls the page, because the
// map is the page's full width and a bare-wheel zoom trapped anyone scrolling
// past it. Ctrl or the middle button drags the map in either mode. On a phone,
// two fingers pinch and move it, and the Move switch gives one finger to the map.
//
// DOTS ARE SIZED IN PIXELS. A city is one tile, and drawn one tile wide it was
// a pixel across on a frame hundreds of tiles wide. Each dot is at least a few
// pixels whatever the zoom, and names appear once there is room for them.

import { type PointerEvent, useEffect, useRef, useState } from 'react';
import { useT } from '../../lib/i18n';
import { FRAME, HOUSE, Icon } from '../hive/MapControls';
import {
  type Extent,
  type MapView,
  coreExtent,
  extentOf,
  fitName,
  fitView,
  panned,
  viewBoxOf,
  wheelFactor,
  zoomAbout,
} from './mapView';
import type { Member } from './model';
import { type Box, type Point, pointOf } from './teams';

/** How far a press must travel before it is a drag, not a tap. */
const DRAG_PX = 4;
/** A dot's smallest radius on screen. */
const DOT_PX = 5;
/** Closest a dot is drawn, in tiles: a city's own size. */
const DOT_TILES = 0.6;
/** Pixels per tile from which names are drawn under the dots, cut to the
 * room a city has: cities stand about three tiles apart, so at this zoom a
 * name gets about thirty pixels — a few letters, enough to tell who is who.
 * Closer in, it gets the whole name. */
const LABEL_SCALE = 11;
const LABEL_TILES = 3;
const LABEL_PX = 10;
/** The ring round a city the member search found. */
const RING_PX = 4;
/** The strip at the top the buttons lie over, kept clear when fitting. */
const TOOLS_PX = 48;
/** Kept clear round a fitted frame, so an edge city's dot is whole. */
const MARGIN_PX = 12;
/** Used until the window has been measured, and in tests (no ResizeObserver). */
const FALLBACK = { w: 640, h: 400 };
const STEP = 1.4;

type Mode = 'box' | 'move';

type Gesture =
  | { kind: 'pan'; x: number; y: number; from: MapView; moved: boolean; member: string | null }
  | {
      kind: 'box';
      x: number;
      y: number;
      at: Point | null;
      end: Point | null;
      moved: boolean;
      member: string | null;
    }
  | { kind: 'pinch'; from: MapView; d0: number; mx: number; my: number };

/** Plain data, so a test can draw the map without a team colour scheme. */
export interface MapCity {
  id: string;
  name: string;
  pos: number;
  team?: number;
}

export function citiesOf(members: readonly Member[]): MapCity[] {
  return members.flatMap((m) =>
    m.pos == null
      ? []
      : [{ id: m.id, name: m.name, pos: m.pos, ...(m.team === undefined ? {} : { team: m.team }) }],
  );
}

export function TeamsMap({
  cities,
  colour,
  found = null,
  onPick,
  onPickBox,
}: {
  cities: readonly MapCity[];
  colour: (team: number | undefined) => string;
  /** The cities a search found: ringed, and named in full at any zoom. */
  found?: ReadonlySet<string> | null;
  /** A tap on one city. */
  onPick: (id: string) => void;
  /** A box dragged over the map, in the game's coordinates. */
  onPickBox: (box: Box) => void;
}) {
  const t = useT();
  const frame = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState(FALLBACK);
  const [mode, setMode] = useState<Mode>('box');
  /** Null while the map is still on the hive, so it follows a resize. */
  const [view, setView] = useState<MapView | null>(null);
  const [drag, setDrag] = useState<Box | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<Gesture | null>(null);

  // The SVG counts rows down from the northernmost city; the game counts y up.
  const tiles = cities.map((c) => ({ city: c, p: pointOf(c.pos) }));
  const top = Math.max(...tiles.map(({ p }) => p.y));
  const toSvg = (p: Point) => ({ x: p.x, y: top - p.y });
  const svgPoints = tiles.map(({ p }) => toSvg(p));
  const all: Extent | null = extentOf(svgPoints);
  const core: Extent | null = coreExtent(svgPoints);

  const shown: MapView =
    view ??
    (core === null
      ? { cx: 0, cy: 0, scale: 1 }
      : fitView(core, size.w, size.h, TOOLS_PX, MARGIN_PX));
  const latest = useRef(shown);
  latest.current = shown;

  useEffect(() => {
    const element = frame.current;
    if (element === null || typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect;
      if (box && box.width > 0 && box.height > 0) {
        setSize({ w: box.width, h: box.height });
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // React's onWheel is passive; this one has to be able to say no to the page.
  useEffect(() => {
    const svg = svgRef.current;
    if (svg === null) {
      return;
    }
    const onWheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey)) {
        return;
      }
      event.preventDefault();
      const box = svg.getBoundingClientRect();
      setView(
        zoomAbout(
          latest.current,
          wheelFactor(event.deltaY, event.deltaMode),
          event.clientX - box.left,
          event.clientY - box.top,
          box.width,
          box.height,
        ),
      );
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, []);

  if (all === null || core === null) {
    return null;
  }

  // Pixels from the window's corner, and the window's size.
  const local = (clientX: number, clientY: number) => {
    const box = svgRef.current?.getBoundingClientRect();
    const w = box && box.width > 0 ? box.width : size.w;
    const h = box && box.height > 0 ? box.height : size.h;
    return { px: clientX - (box?.left ?? 0), py: clientY - (box?.top ?? 0), w, h };
  };
  // The game tile under a pointer, through the SVG's own screen transform.
  const tileAt = (e: PointerEvent<SVGSVGElement>): Point | null => {
    const matrix = e.currentTarget.getScreenCTM?.();
    if (!matrix) {
      return null;
    }
    const at = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse());
    return { x: Math.floor(at.x), y: top - Math.floor(at.y) };
  };
  const pinchOf = () => {
    const [a, b] = [...pointers.current.values()];
    if (a === undefined || b === undefined) {
      return null;
    }
    return {
      d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      ...local((a.x + b.x) / 2, (a.y + b.y) / 2),
    };
  };
  const step = (factor: number) => {
    setView(zoomAbout(shown, factor, size.w / 2, size.h / 2, size.w, size.h));
  };

  const end = () => {
    gesture.current = null;
    setDrag(null);
  };

  const r = Math.max(DOT_TILES, DOT_PX / shown.scale);
  const labelled = shown.scale >= LABEL_SCALE;

  return (
    <div className="siege-map-frame" ref={frame}>
      <svg
        aria-label={t('Member cities')}
        className={mode === 'move' ? 'siege-map siege-map--move' : 'siege-map'}
        onPointerCancel={(e) => {
          pointers.current.delete(e.pointerId);
          end();
        }}
        onPointerDown={(e) => {
          if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 1) {
            return;
          }
          e.currentTarget.setPointerCapture?.(e.pointerId);
          pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          if (pointers.current.size >= 2) {
            const pinch = pinchOf();
            if (pinch !== null) {
              gesture.current = {
                kind: 'pinch',
                from: shown,
                d0: pinch.d,
                mx: pinch.px,
                my: pinch.py,
              };
            }
            setDrag(null);
            return;
          }
          const hit = (e.target as Element).closest?.('[data-city]');
          const member = hit?.getAttribute('data-city') ?? null;
          if (mode === 'move' || e.button === 1 || e.ctrlKey || e.metaKey) {
            // The middle button scrolls the page on Windows unless taken.
            e.preventDefault();
            gesture.current = {
              kind: 'pan',
              x: e.clientX,
              y: e.clientY,
              from: shown,
              moved: false,
              member,
            };
          } else {
            const at = tileAt(e);
            gesture.current = {
              kind: 'box',
              x: e.clientX,
              y: e.clientY,
              at,
              end: at,
              moved: false,
              member,
            };
          }
        }}
        onPointerMove={(e) => {
          if (!pointers.current.has(e.pointerId)) {
            return;
          }
          pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          const g = gesture.current;
          if (g === null) {
            return;
          }
          if (g.kind === 'pinch') {
            const pinch = pinchOf();
            if (pinch !== null) {
              const zoomed = zoomAbout(g.from, pinch.d / g.d0, g.mx, g.my, pinch.w, pinch.h);
              setView(panned(zoomed, pinch.px - g.mx, pinch.py - g.my));
            }
            return;
          }
          const dx = e.clientX - g.x;
          const dy = e.clientY - g.y;
          if (!g.moved && Math.hypot(dx, dy) < DRAG_PX) {
            return;
          }
          g.moved = true;
          if (g.kind === 'pan') {
            setView(panned(g.from, dx, dy));
            return;
          }
          const at = tileAt(e);
          if (g.at !== null && at !== null) {
            g.end = at;
            setDrag({ x0: g.at.x, y0: g.at.y, x1: at.x, y1: at.y });
          }
        }}
        onPointerUp={(e) => {
          pointers.current.delete(e.pointerId);
          const g = gesture.current;
          end();
          if (g === null || g.kind === 'pinch') {
            return;
          }
          if (!g.moved && g.member !== null) {
            onPick(g.member);
          } else if (g.kind === 'box' && g.at !== null && g.end !== null) {
            onPickBox({ x0: g.at.x, y0: g.at.y, x1: g.end.x, y1: g.end.y });
          }
        }}
        ref={svgRef}
        role="img"
        viewBox={viewBoxOf(shown, size.w, size.h)}
      >
        {tiles.map(({ city, p }) => {
          const at = toSvg(p);
          const where = `${city.name} (${p.x}, ${p.y})`;
          const isFound = found?.has(city.id) ?? false;
          // Found cities are named in full in the layer above; the rest are
          // cut to their room so neighbours' names do not run together.
          const name = isFound
            ? ''
            : labelled
              ? fitName(city.name, LABEL_TILES * shown.scale - 4, LABEL_PX)
              : '';
          return (
            <g data-city={city.id} key={city.id}>
              <circle cx={at.x + 0.5} cy={at.y + 0.5} fill={colour(city.team)} r={r}>
                <title>
                  {city.team === undefined
                    ? where
                    : `${where} · ${t('Team {n}', { n: city.team })}`}
                </title>
              </circle>
              {name !== '' && (
                <text
                  className="siege-map-label"
                  fontSize={LABEL_PX / shown.scale}
                  x={at.x + 0.5}
                  y={at.y + 0.5 + r + 2 / shown.scale}
                >
                  {name}
                </text>
              )}
            </g>
          );
        })}
        {found !== null &&
          tiles
            .filter(({ city }) => found.has(city.id))
            .map(({ city, p }) => {
              const at = toSvg(p);
              return (
                <g className="siege-map-found" key={`found-${city.id}`}>
                  <circle cx={at.x + 0.5} cy={at.y + 0.5} r={r + RING_PX / shown.scale} />
                  <text
                    className="siege-map-label"
                    fontSize={(LABEL_PX + 1) / shown.scale}
                    x={at.x + 0.5}
                    y={at.y + 0.5 + r + (RING_PX + 2) / shown.scale}
                  >
                    {city.name}
                  </text>
                </g>
              );
            })}
        {drag !== null && (
          <rect
            className="siege-map-box"
            height={Math.abs(drag.y1 - drag.y0) + 1}
            width={Math.abs(drag.x1 - drag.x0) + 1}
            x={Math.min(drag.x0, drag.x1)}
            y={top - Math.max(drag.y0, drag.y1)}
          />
        )}
      </svg>

      <fieldset className="siege-map-modes">
        <legend className="visually-hidden">{t('What a drag does')}</legend>
        <button aria-pressed={mode === 'box'} onClick={() => setMode('box')} type="button">
          {t('Box select')}
        </button>
        <button aria-pressed={mode === 'move'} onClick={() => setMode('move')} type="button">
          {t('Move')}
        </button>
      </fieldset>
      <fieldset className="siege-map-tools">
        <legend className="visually-hidden">{t('View')}</legend>
        <button
          aria-label={t('Zoom in')}
          onClick={() => step(STEP)}
          title={t('Zoom in')}
          type="button"
        >
          +
        </button>
        <button
          aria-label={t('Zoom out')}
          onClick={() => step(1 / STEP)}
          title={t('Zoom out')}
          type="button"
        >
          −
        </button>
        <button
          aria-label={t('Back to the hive')}
          onClick={() => setView(null)}
          title={t('Back to the hive')}
          type="button"
        >
          <Icon d={HOUSE} />
        </button>
        <button
          aria-label={t('Every city')}
          onClick={() => setView(fitView(all, size.w, size.h, TOOLS_PX, MARGIN_PX))}
          title={t('Every city')}
          type="button"
        >
          <Icon d={FRAME} />
        </button>
      </fieldset>
    </div>
  );
}
