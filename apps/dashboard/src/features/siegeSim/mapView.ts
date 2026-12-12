// Where the Teams map looks and how close (siege sim). Kept in tiles and
// screen pixels per tile, so the viewBox follows the window's own shape and a
// dot stays under the pointer while the map is zoomed about it.
//
// WHY IT OPENS ON THE HIVE, NOT ON EVERY CITY. The map used to frame every
// city it knew of, and one member far away — moved off, or placed from a stale
// rally — stretched the frame across hundreds of tiles and left the hive a
// speck in the middle of it. "Every city" is a button away.

export interface Extent {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface MapView {
  /** The point at the middle of the window, in the SVG's units (tiles). */
  cx: number;
  cy: number;
  /** Screen pixels per tile. */
  scale: number;
}

/** Far enough out for the whole world (1,000 tiles) in a narrow window. */
export const MIN_SCALE = 0.2;
/** Close enough that a city is a thumb wide. */
export const MAX_SCALE = 48;
/** Tiles kept clear round a fitted frame. */
export const FIT_PAD = 2;

export function clampScale(scale: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
}

/** The view that shows the whole extent in a w x h window, below the top
 * `inset` pixels (where the buttons lie over the map) and `margin` pixels in
 * from every edge — two tiles of padding is a pixel when every city is shown,
 * and a dot drawn on the edge is cut in half. Each city is a tile, so the
 * extent's far edges are one past its largest coordinates. */
export function fitView(extent: Extent, w: number, h: number, inset = 0, margin = 0): MapView {
  const spanX = extent.maxX - extent.minX + 1 + FIT_PAD * 2;
  const spanY = extent.maxY - extent.minY + 1 + FIT_PAD * 2;
  const roomX = Math.max(1, w - margin * 2);
  const roomY = Math.max(1, h - inset - margin * 2);
  const scale = clampScale(Math.min(roomX / spanX, roomY / spanY));
  return {
    cx: (extent.minX + extent.maxX + 1) / 2,
    // The window's middle sits inset/2 pixels above the room's.
    cy: (extent.minY + extent.maxY + 1) / 2 - inset / 2 / scale,
    scale,
  };
}

/** The viewBox for a view in a w x h window: the same shape as the window, so
 * nothing is letterboxed and a pixel is the same size both ways. */
export function viewBoxOf(view: MapView, w: number, h: number): string {
  const vw = w / view.scale;
  const vh = h / view.scale;
  return `${view.cx - vw / 2} ${view.cy - vh / 2} ${vw} ${vh}`;
}

/** Zoom by `factor`, keeping the ground under (px, py) — pixels from the
 * window's top-left corner — where it is. */
export function zoomAbout(
  view: MapView,
  factor: number,
  px: number,
  py: number,
  w: number,
  h: number,
): MapView {
  const scale = clampScale(view.scale * factor);
  const ux = view.cx + (px - w / 2) / view.scale;
  const uy = view.cy + (py - h / 2) / view.scale;
  return { scale, cx: ux - (px - w / 2) / scale, cy: uy - (py - h / 2) / scale };
}

/** The view after the ground has been dragged (dx, dy) pixels: it follows the
 * pointer, so the middle moves the other way. */
export function panned(view: MapView, dx: number, dy: number): MapView {
  return { ...view, cx: view.cx - dx / view.scale, cy: view.cy - dy / view.scale };
}

/** How much one wheel event zooms. Proportional to how far the wheel moved,
 * so a mouse notch is a step and a trackpad pinch's stream of small deltas is
 * smooth; capped so a flick is not a leap. */
export function wheelFactor(deltaY: number, deltaMode = 0): number {
  const lines = deltaMode === 1 ? 33 : deltaMode === 2 ? 400 : 1;
  const moved = Math.max(-240, Math.min(240, deltaY * lines));
  return Math.exp(-moved * 0.002);
}

export function extentOf(points: readonly { x: number; y: number }[]): Extent | null {
  if (points.length === 0) {
    return null;
  }
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  return {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minY: Math.min(...ys),
    maxY: Math.max(...ys),
  };
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] as number)
    : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

/** Never trim inside this many tiles of the middle: a tight hive is all core. */
const CORE_FLOOR = 15;
/** How far past the typical member a city may stand and still be the hive. */
const CORE_REACH = 3;

/** Where most of the cities are: those within a few times the typical
 * member's distance of the median city. A lone city hundreds of tiles off is
 * left out; two hives far apart make the typical distance large, so both stay. */
export function coreExtent(points: readonly { x: number; y: number }[]): Extent | null {
  if (points.length === 0) {
    return null;
  }
  const mx = median(points.map((p) => p.x));
  const my = median(points.map((p) => p.y));
  const away = points.map((p) => Math.hypot(p.x - mx, p.y - my));
  const sorted = [...away].sort((a, b) => a - b);
  const typical = sorted[Math.floor((sorted.length - 1) * 0.75)] as number;
  const reach = Math.max(CORE_FLOOR, typical * CORE_REACH);
  return extentOf(points.filter((_, i) => (away[i] as number) <= reach));
}

/** Roughly how wide a character is, in ems: Hangul, CJK, full-width forms and
 * anything past the basic plane (emoji) take a full em, the rest about 0.6.
 * An estimate — the map has no text measuring to hand — erring wide. */
function charEms(ch: string): number {
  const code = ch.codePointAt(0) ?? 0;
  const wide =
    (code >= 0x1100 && code <= 0x11ff) ||
    (code >= 0x2e80 && code <= 0x9fff) ||
    (code >= 0xac00 && code <= 0xd7af) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xff00 && code <= 0xffef) ||
    code > 0xffff;
  return wide ? 1 : 0.6;
}

/** A name cut to about `px` pixels at `fontPx`, with an ellipsis when cut,
 * so neighbouring names do not run into each other. Empty when not even one
 * character and the ellipsis fit. */
export function fitName(name: string, px: number, fontPx: number): string {
  const chars = Array.from(name);
  const width = (list: readonly string[]) => list.reduce((s, ch) => s + charEms(ch), 0) * fontPx;
  if (width(chars) <= px) {
    return name;
  }
  const room = px - 0.6 * fontPx;
  let kept = 0;
  let used = 0;
  for (const ch of chars) {
    const next = used + charEms(ch) * fontPx;
    if (next > room) {
      break;
    }
    used = next;
    kept += 1;
  }
  return kept === 0 ? '' : `${chars.slice(0, kept).join('')}…`;
}
