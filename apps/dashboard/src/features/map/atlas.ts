// The map of one server: every swept base, coloured by the alliance it was last
// seen in, with a ranking of those alliances (0260 map_atlas).
//
// THE COUNTS ARE BASES SEEN, NOT MEMBERS. A base is on the map where a sweep
// last saw it, and its alliance is the last one the player was seen in — neither
// is cleared when they go. So "99 bases" means 99 swept bases whose player was
// last seen in that alliance, and nothing here claims who is in it today.

import type { Coordinate } from '@dw/ui';
import { useQuery } from '@tanstack/react-query';
import { compactNumber } from '../../lib/compactNumber';
import { supabase } from '../../lib/supabase';

/** A sighting older than this is drawn faded: the base may have moved. */
export const STALE_AFTER_MS = 24 * 60 * 60 * 1000;

/** Fewer than this many characters is not a search. */
export const MIN_SEARCH = 2;

export interface AtlasAlliance {
  id: string;
  code: string | null;
  name: string | null;
  bases: number;
  power: number;
}

export interface AtlasBase {
  gameUid: number;
  at: Coordinate;
  hq: number | null;
  power: number | null;
  /** Index into `alliances`, or -1 when no alliance is known. */
  alliance: number;
  seenAt: Date;
  name: string | null;
  /** The end the map tile carries, which is days later than the real one (0443):
   * only for `isShielded`, never for a time to show. Null when never shielded. */
  shieldEnd: Date | null;
  /** The skin it wore at the sighting (0428); null is the plain HQ tower. */
  skin: number | null;
  /** When that skin runs out; null for one that never does. */
  skinEnd: Date | null;
}

export interface Atlas {
  alliances: AtlasAlliance[];
  bases: AtlasBase[];
}

export const EMPTY_ATLAS: Atlas = { alliances: [], bases: [] };

const num = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;
const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/** The jsonb `map_atlas` returns. A row that is not shaped as expected is
 * dropped rather than guessed at: an unplaceable base is better missing than
 * drawn at (0, 0). */
export function parseAtlas(json: unknown): Atlas {
  if (typeof json !== 'object' || json === null) return EMPTY_ATLAS;
  const { alliances, bases } = json as { alliances?: unknown; bases?: unknown };
  const parsedAlliances: AtlasAlliance[] = [];
  for (const raw of Array.isArray(alliances) ? alliances : []) {
    const row = raw as Record<string, unknown>;
    const id = text(row.id);
    if (id === null) continue;
    parsedAlliances.push({
      id,
      code: text(row.code),
      name: text(row.name),
      bases: num(row.bases) ?? 0,
      power: num(row.power) ?? 0,
    });
  }
  const parsedBases: AtlasBase[] = [];
  for (const raw of Array.isArray(bases) ? bases : []) {
    if (!Array.isArray(raw)) continue;
    const [uid, x, y, hq, power, alliance, seen, name, shield, skin, skinEnd] = raw;
    if (num(uid) === null || num(x) === null || num(y) === null || num(seen) === null) continue;
    const index = num(alliance) ?? -1;
    parsedBases.push({
      gameUid: uid as number,
      at: { x: x as number, y: y as number },
      hq: num(hq),
      power: num(power),
      alliance: index < parsedAlliances.length ? index : -1,
      seenAt: new Date((seen as number) * 1000),
      name: text(name),
      shieldEnd: num(shield) === null ? null : new Date((shield as number) * 1000),
      skin: num(skin),
      skinEnd: num(skinEnd) === null ? null : new Date((skinEnd as number) * 1000),
    });
  }
  return { alliances: parsedAlliances, bases: parsedBases };
}

/** Our own alliance's colour; every other alliance gets one from its id. */
// Ours is the accent (console: amber), read from the stylesheet so it follows
// the scheme; every consumer sets it as a CSS value, never on a canvas.
export const OURS_COLOR = 'var(--accent)';
export const NO_ALLIANCE_COLOR = 'var(--map-fg-muted)';

/** A colour from the alliance's id, so it is the same on every visit and does
 * not shuffle when the ranking does. */
export function allianceColor(id: string | null, ours = false): string {
  if (ours) return OURS_COLOR;
  if (id === null) return NO_ALLIANCE_COLOR;
  // FNV-1a, then a finalizer: ids that differ in one character (and the last one
  // is all that differs in a short id) still land far apart on the colour wheel.
  let hash = 2_166_136_261;
  for (const char of id) hash = Math.imul(hash ^ char.charCodeAt(0), 16_777_619) >>> 0;
  hash = Math.imul(hash ^ (hash >>> 16), 2_246_822_507) >>> 0;
  hash = Math.imul(hash ^ (hash >>> 13), 3_266_489_909) >>> 0;
  hash = (hash ^ (hash >>> 16)) >>> 0;
  return `hsl(${hash % 360} 70% 58%)`;
}

/** A server's last sweep older than this is worth saying out loud: most bases
 * on it have had time to move, and the map looks "glitched" otherwise. */
export const OLD_SWEEP_MS = 3 * 24 * 60 * 60_000;

/** Has this server gone unread long enough that its map is likely out of date? */
export function isOldSweep(sweptAt: string, now: Date): boolean {
  return now.getTime() - new Date(sweptAt).getTime() > OLD_SWEEP_MS;
}

export function isStale(base: Pick<AtlasBase, 'seenAt'>, now: Date): boolean {
  return now.getTime() - base.seenAt.getTime() > STALE_AFTER_MS;
}

/** Shielded when it was seen, which is all the map says: how long a shield has
 * left cannot be known (0443), so show this with the age of the sighting. */
export function isShielded(base: Pick<AtlasBase, 'shieldEnd' | 'seenAt'>): boolean {
  return base.shieldEnd !== null && base.shieldEnd.getTime() > base.seenAt.getTime();
}

/** The skin a base is drawn in now: null without one, or once it has run out. */
export function activeSkin(base: Pick<AtlasBase, 'skin' | 'skinEnd'>, now: Date): number | null {
  return base.skinEnd !== null && base.skinEnd.getTime() <= now.getTime() ? null : base.skin;
}

/** Time left until `end` as `23h 5m`, `42m` or `<1m`; null once it has passed. */
export function timeLeft(end: Date, now: Date): string | null {
  const minutes = Math.floor((end.getTime() - now.getTime()) / 60_000);
  if (end.getTime() <= now.getTime()) return null;
  if (minutes < 1) return '<1m';
  if (minutes < 60) return `${minutes}m`;
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  return `${hours}h ${minutes % 60}m`;
}

/** The server an account was made on: the uid's last six digits (ADR-0001).
 * A base on another server's map belongs to somebody who migrated there. */
export function homeServer(gameUid: number): number {
  return gameUid % 1_000_000;
}

/** How a coordinate is SHOWN beside a base: `[X:123 Y:456]`. What a click puts
 * on the clipboard is `shareCoordinate` instead — the `#580` in front is what
 * makes game chat turn it into a tappable place. */
export function formatCopyCoordinate(at: Coordinate): string {
  return `[X:${at.x} Y:${at.y}]`;
}

/** `446:393`, `446, 393`, `446 393`, `[X:446 Y:393]` or `#580[X:446 Y:393]`.
 * The server in front is accepted and dropped: the search runs on the map
 * already open, and a coordinate copied from the game carries one. */
export function parseCoordinate(query: string): Coordinate | null {
  const match =
    /^\s*(?:#\d{1,4}\s*)?\[?\s*(?:x\s*:?\s*)?(\d{1,3})\s*[:,\s]\s*(?:y\s*:?\s*)?(\d{1,3})\s*\]?\s*$/i.exec(
      query,
    );
  if (match === null) return null;
  return { x: Number(match[1]), y: Number(match[2]) };
}

export type AtlasSearch =
  | { kind: 'none' }
  | { kind: 'coordinate'; at: Coordinate; nearest: AtlasBase[] }
  | { kind: 'text'; alliances: number[]; bases: AtlasBase[] };

const NEAREST = 5;

/** A coordinate finds the bases nearest it; text finds alliances by code or
 * name and players by name. */
export function searchAtlas(atlas: Atlas, query: string): AtlasSearch {
  const at = parseCoordinate(query);
  if (at !== null) {
    const nearest = [...atlas.bases]
      .sort(
        (a, b) =>
          Math.hypot(a.at.x - at.x, a.at.y - at.y) - Math.hypot(b.at.x - at.x, b.at.y - at.y),
      )
      .slice(0, NEAREST);
    return { kind: 'coordinate', at, nearest };
  }
  const term = query.trim().toLowerCase();
  if (term.length < MIN_SEARCH) return { kind: 'none' };
  const alliances = atlas.alliances.flatMap((alliance, index) =>
    (alliance.code ?? '').toLowerCase().includes(term) ||
    (alliance.name ?? '').toLowerCase().includes(term)
      ? [index]
      : [],
  );
  const inAlliance = new Set(alliances);
  const bases = atlas.bases.filter(
    (base) =>
      (base.name ?? '').toLowerCase().includes(term) ||
      // Whole, never part: the last six digits are the server's, not the player's.
      String(base.gameUid) === term ||
      (base.alliance >= 0 && inAlliance.has(base.alliance)),
  );
  return { kind: 'text', alliances, bases };
}

export interface BaseFilter {
  hqMin: number | null;
  hqMax: number | null;
  /** Keep bases with power below this; a base of unknown power is kept out. */
  powerUnder: number | null;
  hideStale: boolean;
  /** Shielded as of the sighting, not shielded, or either. */
  shield: 'all' | 'shielded' | 'open';
}

export const NO_BASE_FILTER: BaseFilter = {
  hqMin: null,
  hqMax: null,
  powerUnder: null,
  hideStale: false,
  shield: 'all',
};

export function filterActive(filter: BaseFilter): boolean {
  return (
    filter.hqMin !== null ||
    filter.hqMax !== null ||
    filter.powerUnder !== null ||
    filter.hideStale ||
    filter.shield !== 'all'
  );
}

export function matchesFilter(base: AtlasBase, filter: BaseFilter, now: Date): boolean {
  if (filter.hqMin !== null && (base.hq === null || base.hq < filter.hqMin)) return false;
  if (filter.hqMax !== null && (base.hq === null || base.hq > filter.hqMax)) return false;
  if (filter.powerUnder !== null && (base.power === null || base.power >= filter.powerUnder)) {
    return false;
  }
  if (filter.hideStale && isStale(base, now)) return false;
  if (filter.shield === 'shielded' && !isShielded(base)) return false;
  if (filter.shield === 'open' && isShielded(base)) return false;
  return true;
}

const SUFFIX: Record<string, number> = { k: 1e3, m: 1e6, g: 1e9, b: 1e9, t: 1e12 };

/** `135m`, `2.5g`, `800k` or plain digits, as the game writes power. `b` is
 * still read as a billion, for figures typed before the site said G. */
export function parsePower(text: string): number | null {
  const match = /^\s*(\d+(?:\.\d+)?)\s*([kmgbt])?\s*$/i.exec(text);
  if (match === null) return null;
  const unit = match[2] ? (SUFFIX[match[2].toLowerCase()] ?? 1) : 1;
  return Math.round(Number(match[1]) * unit);
}

/** Strongest first; the list beside the map is read from the top. */
export function byPower(bases: readonly AtlasBase[]): AtlasBase[] {
  return [...bases].sort((a, b) => (b.power ?? -1) - (a.power ?? -1) || a.gameUid - b.gameUid);
}

/** The middle of an alliance's bases, for sending the map to it. */
export function centroid(bases: readonly AtlasBase[]): Coordinate | null {
  if (bases.length === 0) return null;
  const sum = bases.reduce((s, b) => ({ x: s.x + b.at.x, y: s.y + b.at.y }), { x: 0, y: 0 });
  return { x: Math.round(sum.x / bases.length), y: Math.round(sum.y / bases.length) };
}

const compact = compactNumber(1);
export const formatPower = (power: number | null): string =>
  power === null ? '—' : compact.format(power);

export async function fetchAtlas(serverId: number): Promise<Atlas> {
  const { data, error } = await supabase.rpc('map_atlas', { p_server_id: serverId });
  if (error) {
    if (error.code === '42501') return EMPTY_ATLAS;
    throw new Error(`map query failed: ${error.message}`);
  }
  return parseAtlas(data);
}

export function useAtlas(serverId: number | null) {
  return useQuery({
    queryKey: ['map', 'atlas', serverId],
    queryFn: () => fetchAtlas(serverId as number),
    enabled: serverId !== null,
    // Only a sweep changes it, and a sweep is a deliberate act.
    staleTime: 5 * 60_000,
  });
}

export interface Cluster {
  /** Index into `alliances`. */
  alliance: number;
  at: Coordinate;
  /** How far the alliance spreads from `at`, in tiles: enough to cover most of it. */
  radius: number;
}

/** Fewer bases than this is a scatter, not a clump worth a name. */
export const MIN_CLUSTER = 5;

/** Where each sizeable alliance sits and how wide it is, for the name drawn over
 * its dots. The radius is the 85th-percentile distance from the middle, so a few
 * stragglers across the map do not inflate it. It also sized a glow behind the
 * clump until 2026-11-18, when that was taken off the map. */
export function clusters(atlas: Atlas): Cluster[] {
  const found: Cluster[] = [];
  atlas.alliances.forEach((alliance, index) => {
    if (alliance.bases < MIN_CLUSTER) return;
    const members = atlas.bases.filter((base) => base.alliance === index);
    const middle = centroid(members);
    if (middle === null || members.length < MIN_CLUSTER) return;
    const distances = members
      .map((base) => Math.hypot(base.at.x - middle.x, base.at.y - middle.y))
      .sort((a, b) => a - b);
    const radius = distances[Math.floor(distances.length * 0.85)] ?? 0;
    found.push({ alliance: index, at: middle, radius: Math.max(8, Math.round(radius)) });
  });
  return found;
}

/** Bases shielded when seen, per alliance index: the "2 shielded" under a ranking row. */
export function shieldedCounts(atlas: Atlas): number[] {
  const counts = atlas.alliances.map(() => 0);
  for (const base of atlas.bases) {
    if (base.alliance >= 0 && isShielded(base))
      counts[base.alliance] = (counts[base.alliance] ?? 0) + 1;
  }
  return counts;
}

/** A name pill is about this wide at zoom 1, in tiles of a 1,000-tile map drawn
 * about 700 px across. It stays the same size on screen as the window zooms in, so
 * the room it takes, in tiles, shrinks with the zoom. */
export const LABEL_SPAN_TILES = 90;

/** The clump names that fit without sitting on each other: biggest alliance first,
 * and a clump is dropped when a bigger one already has a name within the room a
 * pill takes at this zoom. Zooming in brings the smaller ones back. */
export function visibleLabels(found: readonly Cluster[], atlas: Atlas, zoom: number): Cluster[] {
  const room = LABEL_SPAN_TILES / Math.max(1, zoom);
  const bySize = [...found].sort(
    (a, b) => (atlas.alliances[b.alliance]?.bases ?? 0) - (atlas.alliances[a.alliance]?.bases ?? 0),
  );
  const kept: Cluster[] = [];
  for (const clump of bySize) {
    const crowded = kept.some(
      (other) => Math.hypot(other.at.x - clump.at.x, (other.at.y - clump.at.y) * 2.2) < room,
    );
    if (!crowded) kept.push(clump);
  }
  return kept;
}

/** How many alliances get their tag on the map: the NAP 5 (operator, 2026-11-19). */
export const TAGGED_ALLIANCES = 5;

/** Indexes of the `count` strongest alliances: by the power of their swept
 * bases, then by how many bases, so a server whose powers were never read still
 * names its five largest. */
export function strongestAlliances(
  atlas: Pick<Atlas, 'alliances'>,
  count = TAGGED_ALLIANCES,
): Set<number> {
  return new Set(
    atlas.alliances
      .map((alliance, index) => ({ alliance, index }))
      .sort(
        (a, b) =>
          b.alliance.power - a.alliance.power ||
          b.alliance.bases - a.alliance.bases ||
          a.index - b.index,
      )
      .slice(0, count)
      .map((entry) => entry.index),
  );
}

/** Zoom from which the alliance clump names step aside for the base names. */
export const CLUMP_NAME_HIDE_ZOOM = 12;

/** Screen width of one tile from which a base is drawn as its tower instead of a
 * dot. Measured in pixels, not zoom: the same zoom is a third as wide on a phone,
 * where the towers would be specks standing on each other. */
export const TOWER_TILE_PX = 7;

/** The same for the shield tags, which are read across the map. */
const TIMER_TILE_PX = 2.8;

/** A tile is 4 wide and 3 tall (lib/tileShape.ts). */
const TILE_TALL = 0.75;
/** Bases in a hive stand exactly three tiles apart, so two sightings closer than
 * this are one spot seen at two times. */
const SAME_SPOT_TILES = 2;

// What a name tag takes on screen, matching `.atlas-tag` in index.css.
const TAG_HEIGHT_PX = 18;
/** A name on two lines, used once two rows of a hive are this far apart. */
const TALL_TAG_HEIGHT_PX = 32;
const HIVE_ROW_TILES = 3;
const TAG_GAP_PX = 3;
const TAG_PADDING_PX = 12;
const CHIP_PX = 46;
/** Below this a name is cut to a few letters, which names nobody. */
const MIN_NAME_PX = 64;
const MIN_TALL_NAME_PX = 44;

function textWidthPx(name: string): number {
  // Wide scripts (Korean, Chinese, Vietnamese stacks) run about twice a Latin letter.
  let width = 0;
  for (const ch of name) width += ch.charCodeAt(0) < 0x250 ? 6.6 : 11.5;
  return width;
}

/** One base's tag: how wide it may be, and which of its two parts it has room for. */
export interface NameTag {
  maxWidth: number;
  name: boolean;
  chip: boolean;
  /** The name runs over two lines. */
  tall: boolean;
}

/** The name tags to draw when a tile is `tilePx` wide on screen.
 *
 * A tag is never wider than the way to the next base in its row, so it cannot
 * cover a neighbour: the figure after a long name goes first, then the name
 * takes two lines where the rows leave the height for it, then it is cut short,
 * and with no room for a readable name there is no tag. Zooming in spreads the
 * bases apart and brings the rest back.
 *
 * `only` narrows it to a highlighted set (a picked alliance, a search result);
 * the dimmed bases neither get a tag nor take room from one. A base with no
 * alliance is named only when it is the `clicked` one: those are the stragglers,
 * and a name over each would bury the alliances that matter. The clicked base is
 * always named in full, and the tags it covers are dropped.
 *
 * `timers` puts the figure before the name (the Shield filter: the shield tag is
 * what is being read). */
export function nameTags(
  atlas: Pick<Atlas, 'bases'>,
  tilePx: number,
  {
    only = null,
    clicked = null,
    timers = false,
  }: { only?: ReadonlySet<number> | null; clicked?: number | null; timers?: boolean } = {},
): Map<number, NameTag> {
  const tags = new Map<number, NameTag>();
  const tileTallPx = tilePx * TILE_TALL;
  const shown = atlas.bases.filter(
    (base) => base.gameUid === clicked || only === null || only.has(base.gameUid),
  );
  const picked = shown.find((base) => base.gameUid === clicked);
  const pickedPx = picked ? textWidthPx(picked.name ?? '') + CHIP_PX + TAG_PADDING_PX : 0;
  if (picked?.name) {
    tags.set(picked.gameUid, {
      maxWidth: Number.POSITIVE_INFINITY,
      name: true,
      chip: true,
      tall: false,
    });
  }
  if (tilePx < (timers ? TIMER_TILE_PX : TOWER_TILE_PX)) return tags;

  // By row, so a base is compared with those whose tags could sit beside its own.
  const rows = new Map<number, AtlasBase[]>();
  for (const base of shown) {
    const row = rows.get(base.at.y);
    if (row) row.push(base);
    else rows.set(base.at.y, [base]);
  }
  // One height for every tag at this zoom, so two of them need comparing only by width.
  const tall = HIVE_ROW_TILES * tileTallPx >= TALL_TAG_HEIGHT_PX + 2;
  const height = tall ? TALL_TAG_HEIGHT_PX : TAG_HEIGHT_PX;
  const least = tall ? MIN_TALL_NAME_PX : MIN_NAME_PX;
  const reach = Math.ceil(height / tileTallPx);

  for (const base of shown) {
    if (!base.name || base.alliance < 0 || base.gameUid === clicked) continue;
    let room = Number.POSITIVE_INFINITY;
    for (let y = base.at.y - reach; y <= base.at.y + reach && room > 0; y += 1) {
      for (const other of rows.get(y) ?? []) {
        if (other === base) continue;
        const dx = Math.abs(other.at.x - base.at.x);
        const dy = Math.abs(y - base.at.y);
        if (dx < SAME_SPOT_TILES && dy < SAME_SPOT_TILES) {
          // The newer sighting is who stands there; the older one keeps quiet,
          // unless it is the clicked one, whose full tag covers the spot.
          const newer =
            base.seenAt.getTime() - other.seenAt.getTime() || base.gameUid - other.gameUid;
          if (newer > 0 && !(other === picked && other.name)) continue;
          room = 0;
          break;
        }
        if (dy * tileTallPx >= height) continue;
        const gap = dx * tilePx - TAG_GAP_PX;
        room = Math.min(room, other === picked ? 2 * gap - pickedPx : gap);
      }
    }
    const text = textWidthPx(base.name) + TAG_PADDING_PX;
    const chipOnly = CHIP_PX + TAG_PADDING_PX;
    if (timers && room >= chipOnly) {
      tags.set(base.gameUid, {
        maxWidth: room,
        name: room >= Math.min(text, least) + CHIP_PX,
        chip: true,
        tall: false,
      });
    } else if (room >= Math.min(text, least)) {
      tags.set(base.gameUid, {
        maxWidth: room,
        name: true,
        chip: room >= text + CHIP_PX,
        tall: tall && room < text,
      });
    }
  }
  return tags;
}

export interface AllianceSummary {
  bases: number;
  shielded: number;
  /** Sum of the bases whose profile has been read; the rest have no power yet. */
  realPower: number;
  profilesRead: number;
  /** The strongest bases with a known power, strongest first. */
  strongest: AtlasBase[];
}

/** The figures on an alliance's detail panel, from its bases on this map. */
export function allianceSummary(atlas: Atlas, index: number, strongestCount = 12): AllianceSummary {
  const members = atlas.bases.filter((base) => base.alliance === index);
  const read = members.filter((base) => base.power !== null);
  return {
    bases: members.length,
    shielded: members.filter((base) => isShielded(base)).length,
    realPower: read.reduce((sum, base) => sum + (base.power ?? 0), 0),
    profilesRead: read.length,
    strongest: byPower(read).slice(0, strongestCount),
  };
}
