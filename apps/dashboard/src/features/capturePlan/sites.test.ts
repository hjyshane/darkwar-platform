import { describe, expect, it } from 'vitest';
import {
  CAMPS,
  CLIENT_VERSION,
  GUILDS,
  SITES,
  type Site,
  type SiteKind,
  baseArea,
  isPlannable,
} from './sites';

const all = [...SITES.values()];
const count = (kind: SiteKind, level?: number): number =>
  all.filter((site) => site.kind === kind && (level === undefined || site.level === level)).length;
const days = (match: (site: Site) => boolean): number[] =>
  [...new Set(all.filter(match).map((site) => site.opens))].sort((a, b) => a - b);
const inArea = (area: number): Site[] => all.filter((site) => site.area === area);
const campOutposts = (sites: Site[]): Site[] =>
  sites.filter((site) => site.kind === 'outpost' && site.level === 1);

describe('the Ragnarok season map', () => {
  it('has every site and guild of the client tables', () => {
    expect(CLIENT_VERSION).not.toBe('');
    expect(count('outpost', 1)).toBe(48);
    expect(count('outpost', 2)).toBe(292);
    expect(count('fortress', 3)).toBe(24);
    expect(count('fortress', 4)).toBe(24);
    expect(count('fortress', 5)).toBe(16);
    expect(count('altar')).toBe(4);
    expect(count('pass')).toBe(40);
    expect(count('temple')).toBe(11);
    expect(GUILDS).toHaveLength(28);
    expect(all.filter(isPlannable)).toHaveLength(408);
  });

  it('lists every link between plannable sites from both ends', () => {
    const oneWay: string[] = [];
    for (const site of all.filter(isPlannable)) {
      for (const id of site.near) {
        const other = SITES.get(id);
        if (other && isPlannable(other) && !other.near.includes(site.id)) {
          oneWay.push(`${site.id} -> ${id}`);
        }
      }
    }
    expect(oneWay).toEqual([]);
  });

  it('falls into eight camp bases, eight middle areas and a centre', () => {
    const sizes = new Map<number, number>();
    for (const site of all) {
      if (site.area !== null) sizes.set(site.area, (sizes.get(site.area) ?? 0) + 1);
    }
    expect([...sizes.values()].sort((a, b) => a - b)).toEqual([
      ...Array(8).fill(16),
      ...Array(8).fill(28),
      56,
    ]);
    expect(all.every((site) => (site.area === null) !== isPlannable(site))).toBe(true);
  });

  it('gives each camp its own base of 28 sites with six Lv.1 outposts', () => {
    const areas = CAMPS.map((camp) => baseArea(SITES, camp));
    expect(new Set(areas).size).toBe(8);
    for (const camp of CAMPS) {
      const base = inArea(baseArea(SITES, camp));
      expect(base).toHaveLength(28);
      expect(campOutposts(base).map((site) => site.camp)).toEqual(Array(6).fill(camp));
    }
  });

  it("starts camp 1 at the client's outposts", () => {
    const ids = campOutposts(all.filter((site) => site.camp === 1)).map((site) => site.id);
    expect(ids.sort((a, b) => a - b)).toEqual([1046, 1047, 1048, 1049, 1050, 1051]);
  });

  it('opens fortresses, altars and passes on their days, counted from 1', () => {
    expect(days((site) => site.kind === 'fortress' && site.level === 4)).toEqual([3]);
    expect(days((site) => site.kind === 'fortress' && site.level === 5)).toEqual([10]);
    expect(days((site) => site.kind === 'altar')).toEqual([39]);
    expect(days((site) => site.kind === 'pass')).toEqual([6, 8, 13, 16, 23, 30]);
  });
});
