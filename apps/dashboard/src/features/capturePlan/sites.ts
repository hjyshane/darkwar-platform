/** The Ragnarok season map: every site, where it is and what it touches.
 *
 * `ragnarokSites.json` is written by `dw-collector season-map` from the game
 * client's tables (docs/runbooks/game-data.md). Do not edit it by hand.
 */
import data from './ragnarokSites.json';

export type SiteKind = 'outpost' | 'fortress' | 'altar' | 'pass' | 'temple';
export type Camp = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export interface Site {
  id: number;
  x: number;
  y: number;
  kind: SiteKind;
  level: number;
  /** First day it can be attacked, from 1. */
  opens: number;
  camp: Camp | null;
  near: readonly number[];
  /** Index of its area; null for passes and temples. */
  area: number | null;
}

export type SiteMap = ReadonlyMap<number, Site>;

/** One site as the file holds it; camp 0 is none. */
export type SiteRow = readonly [
  id: number,
  x: number,
  y: number,
  kind: SiteKind,
  level: number,
  opens: number,
  camp: number,
  near: readonly number[],
];

export const CAMPS: readonly Camp[] = [1, 2, 3, 4, 5, 6, 7, 8];

/** Passes and temples are never captured. */
export function isPlannable(site: Pick<Site, 'kind'>): boolean {
  return site.kind === 'outpost' || site.kind === 'fortress' || site.kind === 'altar';
}

/** An area is what can be reached through neighbours without crossing a pass. */
function areasOf(sites: ReadonlyMap<number, Omit<Site, 'area'>>): Map<number, number> {
  const areas = new Map<number, number>();
  let next = 0;
  for (const start of sites.values()) {
    if (!isPlannable(start) || areas.has(start.id)) continue;
    const queue = [start];
    areas.set(start.id, next);
    for (let site = queue.pop(); site; site = queue.pop()) {
      for (const id of site.near) {
        const other = sites.get(id);
        if (!other || !isPlannable(other) || areas.has(id)) continue;
        areas.set(id, next);
        queue.push(other);
      }
    }
    next += 1;
  }
  return areas;
}

export function buildSites(rows: readonly SiteRow[]): SiteMap {
  const bare = new Map(
    rows.map(([id, x, y, kind, level, opens, camp, near]) => [
      id,
      { id, x, y, kind, level, opens, camp: CAMPS.find((c) => c === camp) ?? null, near },
    ]),
  );
  const areas = areasOf(bare);
  return new Map([...bare].map(([id, site]) => [id, { ...site, area: areas.get(id) ?? null }]));
}

export const SITES: SiteMap = buildSites(data.sites as unknown as SiteRow[]);

export const GUILDS: readonly { x: number; y: number }[] = (
  data.guilds as unknown as [number, number][]
).map(([x, y]) => ({ x, y }));

export const CLIENT_VERSION: string = data.client;

/** The area a camp starts in: the one holding its Lv.1 Camp Outposts. */
export function baseArea(sites: SiteMap, camp: Camp): number {
  for (const site of sites.values()) {
    if (site.camp === camp && site.kind === 'outpost' && site.level === 1 && site.area !== null) {
      return site.area;
    }
  }
  throw new Error(`no Camp Outpost for camp ${camp}`);
}
