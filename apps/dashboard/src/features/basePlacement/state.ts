// What the Merchant tester remembers between visits, and how it reads back
// what an older build wrote. Local to the browser: nothing here touches the
// database.

import { DEFAULT_SERVER } from '../migration/boards';
import { type Base, type Structure, TRADE_SHOP, validSide } from './placement';

export const STORE_KEY = 'dw.basePlacement.v1';

export interface State {
  /** The server whose map this is: the `#580` a copied coordinate starts with. */
  server: number;
  structures: Structure[];
  bases: Base[];
}

export const DEFAULT_STATE: State = {
  server: DEFAULT_SERVER,
  structures: [{ id: 's1', name: 'Trade Shop', x: 377, y: 436, ...TRADE_SHOP }],
  bases: [],
};

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** What a browser gave back, or the default when it is missing, damaged or
 * from a version that wrote something else. */
export function parseState(raw: string | null): State {
  if (raw === null) return DEFAULT_STATE;
  try {
    const data = JSON.parse(raw) as { server?: unknown; structures?: unknown; bases?: unknown };
    if (!Array.isArray(data.structures) || !Array.isArray(data.bases)) return DEFAULT_STATE;
    const structures: Structure[] = [];
    for (const s of data.structures as Record<string, unknown>[]) {
      if (
        typeof s.id !== 'string' ||
        typeof s.name !== 'string' ||
        !isNum(s.x) ||
        !isNum(s.y) ||
        !isNum(s.footprint) ||
        !validSide(s.footprint) ||
        !(s.area === null || (isNum(s.area) && validSide(s.area)))
      ) {
        return DEFAULT_STATE;
      }
      structures.push({
        id: s.id,
        name: s.name,
        x: s.x,
        y: s.y,
        footprint: s.footprint,
        area: s.area,
      });
    }
    const bases: Base[] = [];
    for (const b of data.bases as Record<string, unknown>[]) {
      if (!isNum(b.x) || !isNum(b.y)) return DEFAULT_STATE;
      // Bases saved before they could be named have no label; anything that
      // is not a string is treated the same way rather than thrown out.
      bases.push({ x: b.x, y: b.y, label: typeof b.label === 'string' ? b.label : '' });
    }
    // Layouts saved before the server was asked for have none: they keep
    // their bases and take the default. Any server number is kept: the group
    // is data now (`servers.is_tracked`), and the picker lists a saved one
    // that has left it rather than silently moving the layout.
    const server =
      typeof data.server === 'number' && Number.isInteger(data.server) && data.server > 0
        ? data.server
        : DEFAULT_SERVER;
    return { server, structures, bases };
  } catch {
    return DEFAULT_STATE;
  }
}

export function load(): State {
  try {
    return parseState(window.localStorage.getItem(STORE_KEY));
  } catch {
    return DEFAULT_STATE;
  }
}

export function save(state: State) {
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(state));
  } catch {
    // Private window or blocked storage: the page works, it just forgets.
  }
}
