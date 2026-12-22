// The hero list under "Squads from heroes": what a reader typed or left out,
// kept per character in this browser, and the rows the table draws.

import { type HeroCatalogue, heroName } from '../../lib/heroes';
import type { GameMember } from './data';
import { type HeroEdits, heroPool } from './heroSquads';

export interface HeroRow {
  id: number;
  name: string;
  troopClass: number | null;
  /** Null for a hero of the arena deck whose power the read did not carry. */
  power: number | null;
  /** YYYY-MM-DD; null for a typed power. */
  seen: string | null;
  source: 'rally' | 'arena' | 'manual';
  /** The search may use it. */
  used: boolean;
}

/** Below this a typed number is not a hero's power: "6.1" with the M forgotten. */
const LEAST_POWER = 1000;

/** "6,103,600", "6.1M" or "850k" as a number; null when it is not a power. */
export function parsePower(text: string): number | null {
  const match = /^([\d.,\s]+)([kKmM])?$/.exec(text.trim());
  const digits = match?.[1]?.replace(/\s/g, '');
  if (digits === undefined || digits === '') {
    return null;
  }
  const suffix = match?.[2]?.toLowerCase();
  // With a suffix the comma or point is a decimal; without, it groups digits.
  const value =
    suffix === undefined
      ? Number(digits.replace(/[.,]/g, ''))
      : Number(digits.replace(',', '.')) * (suffix === 'm' ? 1e6 : 1e3);
  return Number.isFinite(value) && value >= LEAST_POWER ? Math.round(value) : null;
}

/** Every hero to show: the ones seen or typed, the ones left out, and deck
 * heroes that still need a power. */
export function heroRows(
  row: GameMember,
  catalogue: HeroCatalogue | undefined,
  edits: HeroEdits,
): HeroRow[] {
  // With the left-out heroes kept, so that they can be put back.
  const typed = Object.fromEntries(Object.entries(edits).filter(([, power]) => power !== null));
  const rows: HeroRow[] = heroPool(row, catalogue, typed).heroes.map((h) => ({
    id: h.id,
    name: h.name,
    troopClass: h.troopClass,
    power: h.power,
    seen: h.seen ?? null,
    source: h.source,
    used: edits[h.id] !== null,
  }));
  const shown = new Set(rows.map((r) => r.id));
  for (const h of row.garrison?.heroes ?? []) {
    if (!shown.has(h.hero_id)) {
      rows.push({
        id: h.hero_id,
        name: heroName(catalogue, h.hero_id),
        troopClass: catalogue?.get(h.hero_id)?.troop_class ?? null,
        power: null,
        seen: row.garrison?.seenAt.slice(0, 10) || null,
        source: 'arena',
        used: false,
      });
    }
  }
  return rows;
}

/** The edits with one hero changed: a power, null = left out, undefined =
 * back to what the game showed. */
export function withEdit(
  edits: HeroEdits,
  id: number,
  power: number | null | undefined,
): HeroEdits {
  const { [id]: _old, ...rest } = edits;
  return power === undefined ? rest : { ...rest, [id]: power };
}

const keyOf = (gameUid: number) => `dw.siege.heroes.${gameUid}`;

export function parseEdits(raw: string | null): HeroEdits {
  try {
    const value: unknown = raw === null ? null : JSON.parse(raw);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return {};
    }
    return Object.fromEntries(
      Object.entries(value).filter(
        ([id, power]) =>
          /^\d+$/.test(id) && (power === null || (typeof power === 'number' && power > 0)),
      ),
    );
  } catch {
    return {};
  }
}

export function loadEdits(gameUid: number): HeroEdits {
  try {
    return parseEdits(window.localStorage.getItem(keyOf(gameUid)));
  } catch {
    return {};
  }
}

export function storeEdits(gameUid: number, edits: HeroEdits): void {
  try {
    if (Object.keys(edits).length === 0) {
      window.localStorage.removeItem(keyOf(gameUid));
    } else {
      window.localStorage.setItem(keyOf(gameUid), JSON.stringify(edits));
    }
  } catch {
    // Storage refused (private window): kept for this visit only.
  }
}
