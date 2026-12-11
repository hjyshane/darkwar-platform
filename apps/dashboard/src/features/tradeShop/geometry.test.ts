import { describe, expect, it } from 'vitest';
import { TRADE_SHOP, baseRect, overlaps, squareAt } from '../basePlacement/placement';
import { SPOTS, placeOf, spotAt, spotCoordinate } from './geometry';

const footprint = squareAt({ x: 0, y: 0 }, TRADE_SHOP.footprint);

/** Every centre a 3x3 base could still land on within `reach` of the shop. */
function freeCentres(spots: readonly { x: number; y: number }[], reach: number) {
  const free: { x: number; y: number }[] = [];
  for (let x = -reach; x <= reach; x++) {
    for (let y = -reach; y <= reach; y++) {
      const r = baseRect({ x, y });
      if (overlaps(r, footprint)) continue;
      if (spots.some((s) => overlaps(r, baseRect(s)))) continue;
      free.push({ x, y });
    }
  }
  return free;
}

const chebyshev = (c: { x: number; y: number }) => Math.max(Math.abs(c.x), Math.abs(c.y));

describe('the spots', () => {
  it('are eight inside and sixteen outside', () => {
    expect(SPOTS.filter((s) => s.ring === 'inner')).toHaveLength(8);
    expect(SPOTS.filter((s) => s.ring === 'outer')).toHaveLength(16);
  });

  it('never overlap each other or the building', () => {
    for (const [i, a] of SPOTS.entries()) {
      expect(overlaps(baseRect(a), footprint)).toBe(false);
      for (const b of SPOTS.slice(i + 1)) {
        expect(overlaps(baseRect(a), baseRect(b))).toBe(false);
      }
    }
  });

  it('the inner ring alone leaves nothing inside the territory', () => {
    const inner = SPOTS.filter((s) => s.ring === 'inner');
    // A base fully inside 17x17 has its centre within 7 of the shop.
    expect(freeCentres(inner, 7)).toEqual([]);
  });

  it('both rings keep the other side 13 tiles out', () => {
    const free = freeCentres(SPOTS, 14);
    expect(Math.min(...free.map(chebyshev))).toBe(13);
  });

  it('fills the outer ring side by side before the corners', () => {
    const outer = SPOTS.filter((s) => s.ring === 'outer');
    expect(outer.slice(0, 4).every((s) => s.x === 0 || s.y === 0)).toBe(true);
    expect(outer.slice(4, 8).every((s) => Math.abs(s.x) === 10 && Math.abs(s.y) === 10)).toBe(true);
  });
});

describe('a spot on the map', () => {
  const team = { serverId: 570, shopX: 377, shopY: 436 };

  it('is the shop plus the offset, in the form chat makes tappable', () => {
    expect(placeOf(team, -5, -5)).toEqual({ x: 372, y: 431 });
    expect(spotCoordinate(team, 0, -6)).toBe('#570[X:377 Y:430]');
  });

  it('has none while the shop has no coordinate, or the person stands by', () => {
    expect(spotCoordinate({ serverId: 580, shopX: null, shopY: null }, 5, 5)).toBeNull();
    expect(spotCoordinate(team, null, null)).toBeNull();
  });

  it('is found by its offset', () => {
    expect(spotAt(0, -10)).toMatchObject({ ring: 'outer', number: 1 });
    expect(spotAt(1, 1)).toBeNull();
  });
});
