import { describe, expect, it } from 'vitest';
import { SHOPS, shopNumberAt } from './shops';

describe('Trade Shop positions', () => {
  it('has five, four and three shops, as on every server', () => {
    expect([SHOPS[1].length, SHOPS[2].length, SHOPS[3].length]).toEqual([5, 4, 3]);
  });

  it('keeps every territory clear of every other', () => {
    const all = [...SHOPS[1], ...SHOPS[2], ...SHOPS[3]];
    for (const [i, a] of all.entries()) {
      for (const b of all.slice(i + 1)) {
        expect(Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))).toBeGreaterThanOrEqual(17);
      }
    }
  });

  it('names a shop by its number and nothing else', () => {
    expect(shopNumberAt(3, 577, 644)).toBe(3);
    expect(shopNumberAt(1, 725, 617)).toBe(1);
    expect(shopNumberAt(1, 577, 644)).toBeNull();
    expect(shopNumberAt(2, 310, null)).toBeNull();
  });
});
