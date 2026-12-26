import { type Coordinate, MAP_INSET, toFraction } from '@dw/ui';
import {
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import { useT } from '../../lib/i18n';
import { shiftToShow, useKeyboardFocus } from './focusInView';

export const MIN_ZOOM = 1;
/** Deep enough that one base fills a few hundred pixels and its name has room. */
export const MAX_ZOOM = 64;
/** Zoom a list click lands on: close enough to tell neighbouring pins apart. */
export const FOCUS_ZOOM = 12;
const DRAG_THRESHOLD_PX = 4;

export interface View {
  zoom: number;
  /** Where the top-left corner of the picture sits, in screen pixels, <= 0. */
  x: number;
  y: number;
}

export const HOME: View = { zoom: 1, x: 0, y: 0 };

/** The window's zoom, in half steps, for what is drawn inside it and has to
 * decide what to show (the clump names). Half steps so a slow wheel does not
 * redraw the map on every tick. */
const ZoomContext = createContext(1);
export const useMapZoom = () => useContext(ZoomContext);

/** How wide one tile is on screen, from the same stepped zoom. What fits beside
 * what depends on this, and a phone's map is a third as wide as a desktop's. */
const TilePxContext = createContext(1);
export const useTilePx = () => useContext(TilePxContext);
const TILES_ACROSS = 1000;

/** How much one wheel event zooms by. Proportional to how far the wheel moved,
 * so a notch of a mouse is a small step (about 13%) and a trackpad's stream of
 * tiny deltas is smooth, where a fixed 25% per event jumped a whole level at a
 * time. Capped so a fast flick cannot cross several levels at once. */
export function wheelFactor(deltaY: number, deltaMode = 0): number {
  const lines = deltaMode === 1 ? 33 : deltaMode === 2 ? 400 : 1;
  const moved = Math.max(-240, Math.min(240, deltaY * lines));
  return Math.exp(-moved * 0.0012);
}

/** Keeps the picture covering the window: dragging past an edge stops there. */
export function clampView(view: View, width: number, height: number): View {
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, view.zoom));
  return {
    zoom,
    x: Math.min(0, Math.max(width * (1 - zoom), view.x)),
    y: Math.min(0, Math.max(height * (1 - zoom), view.y)),
  };
}

/** Zoom by `factor` keeping the point under the cursor where it is. */
export function zoomAt(view: View, factor: number, px: number, py: number, w: number, h: number) {
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, view.zoom * factor));
  const k = zoom / view.zoom;
  return clampView({ zoom, x: px - (px - view.x) * k, y: py - (py - view.y) * k }, w, h);
}

export interface Point {
  x: number;
  y: number;
}

/** Two fingers that landed at `was` and are now at `now`, in the window's own
 * pixels: spreading them zooms, and moving them together carries the picture
 * along, so the spot between them stays between them. */
export function pinchView(
  from: View,
  was: readonly [Point, Point],
  now: readonly [Point, Point],
  w: number,
  h: number,
): View {
  const apart = ([a, b]: readonly [Point, Point]) => Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
  const middle = ([a, b]: readonly [Point, Point]) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, (from.zoom * apart(now)) / apart(was)));
  const k = zoom / from.zoom;
  const start = middle(was);
  const end = middle(now);
  return clampView(
    { zoom, x: end.x - (start.x - from.x) * k, y: end.y - (start.y - from.y) * k },
    w,
    h,
  );
}

/** Where a tile sits in the whole picture, as fractions of it. The plot is the
 * picture minus its frame, which is what MAP_INSET measures. */
export function pictureFraction(at: Coordinate): { fx: number; fy: number } {
  const f = toFraction(at);
  return {
    fx: MAP_INSET.left + f.left * (1 - MAP_INSET.left - MAP_INSET.right),
    fy: MAP_INSET.top + f.top * (1 - MAP_INSET.top - MAP_INSET.bottom),
  };
}

/** The view that puts `at` in the middle of a w x h window at `zoom`. */
export function centreOn(
  at: Coordinate,
  zoom: number,
  w: number,
  h: number,
  locate = pictureFraction,
): View {
  const { fx, fy } = locate(at);
  return clampView({ zoom, x: w / 2 - fx * w * zoom, y: h / 2 - fy * h * zoom }, w, h);
}

/** A window onto the map that can be dragged, zoomed with the wheel, two fingers
 * or the buttons, and sent to a tile with `focus`.
 *
 * Pins keep their size while the picture scales under them. A drag that moves further than a few pixels is not a click, so
 * letting go over a pin does not select it.
 */
export function PannableMap({
  children,
  focus,
  locate = pictureFraction,
  focusZoom = FOCUS_ZOOM,
}: {
  children: ReactNode;
  /** Change `nonce` to send the window to `at` again, even to the same tile.
   * A null `at` sends it back to the whole map. */
  focus: { at: Coordinate | null; nonce: number } | null;
  /** Where a tile sits in what is drawn, if that is not the server map's picture. */
  locate?: (at: Coordinate) => { fx: number; fy: number };
  /** The least zoom a `focus` lands on. */
  focusZoom?: number;
}) {
  const t = useT();
  const frame = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [view, setView] = useState<View>(HOME);
  const drag = useRef<{ x: number; y: number; from: View; moved: boolean } | null>(null);
  /** Every finger (or the mouse) that is down, where it is now. */
  const down = useRef(new Map<number, Point>());
  const pinch = useRef<{ ids: [number, number]; was: [Point, Point]; from: View } | null>(null);
  const latest = useRef(view);
  latest.current = view;
  const justDragged = useRef(false);
  const focusFrom = useKeyboardFocus();

  const size = useCallback(() => {
    const el = frame.current;
    return { w: el?.clientWidth ?? 1, h: el?.clientHeight ?? 1 };
  }, []);

  // The wheel needs preventDefault, and React registers wheel passively. It is
  // taken on the whole stage, not just the picture: the picture keeps its shape
  // and the stage around it is often wider, and a wheel over that empty ground
  // that did nothing read as "zoom works sometimes".
  useEffect(() => {
    const el = root.current;
    const picture = frame.current;
    if (!el || !picture) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const box = picture.getBoundingClientRect();
      const factor = wheelFactor(event.deltaY, event.deltaMode);
      setView((v) =>
        zoomAt(v, factor, event.clientX - box.left, event.clientY - box.top, box.width, box.height),
      );
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    setWidth(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(() => setWidth(el.clientWidth));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const nonce = focus?.nonce;
  const target = focus?.at;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new nonce is the trigger; `target` is read with it
  useEffect(() => {
    if (target === undefined) return;
    if (target === null) {
      setView(HOME);
      return;
    }
    const { w, h } = size();
    setView((v) => centreOn(target, Math.max(v.zoom, focusZoom), w, h, locate));
  }, [nonce, size]);

  const step = (factor: number) => {
    const { w, h } = size();
    setView((v) => zoomAt(v, factor, w / 2, h / 2, w, h));
  };

  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === root.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  // Not every browser lets a page do this (iPhone Safari does not); the button
  // is simply a no-op there rather than a thrown error.
  const toggleFullscreen = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen?.();
    } else {
      void root.current?.requestFullscreen?.().catch(() => undefined);
    }
  };

  // One finger of a pinch lifted: the other goes on dragging from here.
  const lift = (pointerId: number) => {
    if (!down.current.delete(pointerId)) return;
    drag.current = null;
    if (pinch.current === null) return;
    if (!pinch.current.ids.includes(pointerId)) return;
    pinch.current = null;
    const [left] = down.current.values();
    if (left !== undefined) drag.current = { ...left, from: latest.current, moved: true };
  };

  const zoom = Math.round(view.zoom * 2) / 2;
  const tilePx = (width * zoom * (1 - MAP_INSET.left - MAP_INSET.right)) / TILES_ACROSS;

  return (
    <ZoomContext.Provider value={zoom}>
      <TilePxContext.Provider value={tilePx}>
        <div
          className="pan-map"
          onClickCapture={(event) => {
            // A drag that ends over a pin is not a click on it.
            if (justDragged.current) {
              event.stopPropagation();
              event.preventDefault();
              justDragged.current = false;
            }
          }}
          onPointerDown={(event) => {
            // A fresh press clears a drag whose click never came (it ended on
            // empty ground), so it cannot swallow this press's click.
            justDragged.current = false;
            focusFrom.pressed();
            if ((event.target as Element).closest('.pan-map__tools')) return;
            const point = { x: event.clientX, y: event.clientY };
            down.current.set(event.pointerId, point);
            const [first, second] = [...down.current];
            if (first !== undefined && second !== undefined) {
              // A second finger turns the drag into a pinch. A third is ignored.
              pinch.current ??= {
                ids: [first[0], second[0]],
                was: [first[1], second[1]],
                from: latest.current,
              };
              drag.current = null;
              return;
            }
            drag.current = { ...point, from: latest.current, moved: false };
          }}
          onPointerMove={(event) => {
            if (down.current.has(event.pointerId)) {
              down.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
            }
            const { w, h } = size();
            const p = pinch.current;
            if (p) {
              const a = down.current.get(p.ids[0]);
              const b = down.current.get(p.ids[1]);
              const box = frame.current?.getBoundingClientRect();
              if (!a || !b || !box) return;
              const inside = (at: Point) => ({ x: at.x - box.left, y: at.y - box.top });
              setView(
                pinchView(
                  p.from,
                  [inside(p.was[0]), inside(p.was[1])],
                  [inside(a), inside(b)],
                  w,
                  h,
                ),
              );
              return;
            }
            const d = drag.current;
            if (!d) return;
            const dx = event.clientX - d.x;
            const dy = event.clientY - d.y;
            if (!d.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
            d.moved = true;
            setView(clampView({ ...d.from, x: d.from.x + dx, y: d.from.y + dy }, w, h));
          }}
          onPointerUp={(event) => {
            justDragged.current = pinch.current !== null || (drag.current?.moved ?? false);
            lift(event.pointerId);
          }}
          onPointerCancel={(event) => lift(event.pointerId)}
          onPointerLeave={(event) => lift(event.pointerId)}
          ref={root}
        >
          <div className="pan-map__tools">
            <button
              aria-label={fullscreen ? t('Leave full screen') : t('Full screen')}
              onClick={toggleFullscreen}
              type="button"
            >
              {fullscreen ? '✕' : '⛶'}
            </button>
            <button aria-label={t('Zoom in')} onClick={() => step(1.3)} type="button">
              +
            </button>
            <button aria-label={t('Zoom out')} onClick={() => step(1 / 1.3)} type="button">
              −
            </button>
            <button
              aria-label={t('Show the whole map')}
              onClick={() => setView(HOME)}
              type="button"
            >
              ⌂
            </button>
          </div>
          <div
            className={
              view.zoom > 1 ? 'pan-map__window pan-map__window--zoomed' : 'pan-map__window'
            }
            onScroll={(event) => {
              // The browser scrolls even a hidden overflow to show what is
              // focused; take that into the view, or the two drift apart.
              const el = event.currentTarget;
              const { scrollLeft, scrollTop, clientWidth, clientHeight } = el;
              if (scrollLeft === 0 && scrollTop === 0) return;
              el.scrollLeft = 0;
              el.scrollTop = 0;
              setView((v) =>
                clampView(
                  { ...v, x: v.x - scrollLeft, y: v.y - scrollTop },
                  clientWidth,
                  clientHeight,
                ),
              );
            }}
            onFocus={(event) => {
              const el = event.currentTarget;
              const by = focusFrom.byPress() ? null : shiftToShow(event.target, el);
              if (!by) return;
              // Moved before the browser looks, so it has nothing left to scroll.
              flushSync(() =>
                setView((v) =>
                  clampView(
                    { ...v, x: v.x + by.x, y: v.y + by.y },
                    el.clientWidth,
                    el.clientHeight,
                  ),
                ),
              );
            }}
            ref={frame}
          >
            <div
              className="pan-map__sheet"
              data-zoom={Math.min(MAX_ZOOM, Math.floor(view.zoom))}
              style={
                {
                  // Laid out at its real size, not scaled up: browsers round a box's
                  // place to a whole pixel BEFORE a scale, so at zoom 26 the towers of
                  // an even row stood up to 13px off. Only the picture is scaled.
                  width: `${view.zoom * 100}%`,
                  transform: `translate(${view.x}px, ${view.y}px)`,
                  '--sheet-zoom': view.zoom,
                } as React.CSSProperties
              }
            >
              {children}
            </div>
          </div>
        </div>
      </TilePxContext.Provider>
    </ZoomContext.Provider>
  );
}
