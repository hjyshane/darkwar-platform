import { describe, expect, it } from 'vitest';
import { countFrom, teamsOffered } from './TeamsView';
import {
  MAX_SCALE,
  MIN_SCALE,
  coreExtent,
  extentOf,
  fitName,
  fitView,
  panned,
  viewBoxOf,
  wheelFactor,
  zoomAbout,
} from './mapView';

describe('the Teams map window', () => {
  it('fits an extent, padded, in the middle of the window', () => {
    const view = fitView({ minX: 10, maxX: 19, minY: 0, maxY: 9 }, 280, 140);
    // 10 tiles + 2 either side = 14 across; the height binds at 140 / 14.
    expect(view).toEqual({ cx: 15, cy: 5, scale: 10 });
    expect(viewBoxOf(view, 280, 140)).toBe('1 -2 28 14');
  });

  it('fits below the buttons laid over the top', () => {
    // 40 of 180 pixels are under the buttons: the same 140 is left, and the
    // picture sits 20 pixels (2 tiles) lower than centred.
    const view = fitView({ minX: 10, maxX: 19, minY: 0, maxY: 9 }, 280, 180, 40);
    expect(view).toEqual({ cx: 15, cy: 3, scale: 10 });
  });

  it('keeps the ground under the pointer where it is while zooming', () => {
    const view = { cx: 50, cy: 50, scale: 4 };
    const under = (v: typeof view, px: number, py: number) => ({
      x: v.cx + (px - 200) / v.scale,
      y: v.cy + (py - 100) / v.scale,
    });
    const before = under(view, 300, 40);
    const after = zoomAbout(view, 2.5, 300, 40, 400, 200);
    expect(after.scale).toBe(10);
    expect(under(after, 300, 40).x).toBeCloseTo(before.x);
    expect(under(after, 300, 40).y).toBeCloseTo(before.y);
  });

  it('stops zooming at either end', () => {
    expect(zoomAbout({ cx: 0, cy: 0, scale: 1 }, 1e6, 0, 0, 10, 10).scale).toBe(MAX_SCALE);
    expect(zoomAbout({ cx: 0, cy: 0, scale: 1 }, 1e-6, 0, 0, 10, 10).scale).toBe(MIN_SCALE);
  });

  it('moves the ground with the drag', () => {
    expect(panned({ cx: 50, cy: 50, scale: 5 }, 25, -10)).toEqual({ cx: 45, cy: 52, scale: 5 });
  });

  it('zooms in on a wheel turned toward the reader, out the other way', () => {
    expect(wheelFactor(-100)).toBeGreaterThan(1);
    expect(wheelFactor(100)).toBeLessThan(1);
    // A flick is capped, so it cannot leap the whole range.
    expect(wheelFactor(-1e6)).toBe(wheelFactor(-240));
  });
});

describe('where the map opens', () => {
  const hive = Array.from({ length: 20 }, (_, i) => ({ x: 400 + (i % 5) * 3, y: 430 + i }));

  it('leaves out a lone city far from the hive', () => {
    const core = coreExtent([...hive, { x: 900, y: 100 }]);
    expect(core).toEqual({ minX: 400, maxX: 412, minY: 430, maxY: 449 });
    expect(extentOf([...hive, { x: 900, y: 100 }])?.maxX).toBe(900);
  });

  it('keeps two hives far apart, rather than picking one', () => {
    const other = hive.map((p) => ({ x: p.x + 300, y: p.y }));
    expect(coreExtent([...hive, ...other])).toEqual(extentOf([...hive, ...other]));
  });

  it('is nothing without a city', () => {
    expect(coreExtent([])).toBeNull();
  });
});

describe('the team pickers', () => {
  it('offer the teams in use, those added, and at least one', () => {
    expect(teamsOffered(0, 0)).toBe(1);
    expect(teamsOffered(2, 0)).toBe(2);
    expect(teamsOffered(2, 5)).toBe(5);
    expect(teamsOffered(6, 3)).toBe(6);
    // The team chosen under "Put in" stays offered after its last member leaves.
    expect(teamsOffered(1, 0, 2)).toBe(2);
  });

  it('read the split count as typed, emptied included', () => {
    expect(countFrom('')).toBe(1);
    expect(countFrom('3')).toBe(3);
    expect(countFrom('2.7')).toBe(2);
    expect(countFrom('-4')).toBe(1);
  });
});

describe('names on the map', () => {
  it('keeps a name that fits, and cuts one that does not', () => {
    // 0.6 em a Latin letter: "Rosa" at 10 px is 24 px.
    expect(fitName('Rosa', 30, 10)).toBe('Rosa');
    expect(fitName('Alexandra', 30, 10)).toBe('Alex…');
  });

  it('counts Hangul and CJK as wide', () => {
    expect(fitName('제이와이', 40, 10)).toBe('제이와이');
    expect(fitName('제이와이샤인', 40, 10)).toBe('제이와…');
    expect(fitName('成员城市名', 30, 10)).toBe('成员…');
  });

  it('draws nothing when not one letter fits', () => {
    expect(fitName('Alexandra', 8, 10)).toBe('');
  });
});
