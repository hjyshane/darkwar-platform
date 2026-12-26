// Preset hives. What goes wrong here is quiet: a lopsided ring round a
// four-wide Frankie looks fine until somebody counts the gap; two bases one
// tile apart look like neighbours and are one piece of ground; a count that
// comes out one short leaves a member with nowhere to go.

import { describe, expect, test } from 'vitest';
import { firstOverlap, isMemberBase, ringOf } from '../../lib/hiveFormation';
import {
  FRANKIE_TILE,
  MAX_GAP,
  PRESET_LAYOUTS,
  PRESET_SHAPES,
  type PresetOptions,
  gapChoices,
  presetGapLines,
  presetTiles,
} from './presets';

const options = (over: Partial<PresetOptions> = {}): PresetOptions => ({
  shape: 'round',
  bases: 80,
  ...over,
});

/** The outlines that are the same north and south of Frankie. A triangle is
 * not: only its east and west sides mirror. */
const EVEN_SHAPES = ['round', 'square', 'diamond', 'wide', 'tall'] as const;

const key = (tile: { dx: number; dy: number }) => `${tile.dx},${tile.dy}`;

describe('a preset hive', () => {
  test('is Frankie on the anchor and exactly as many bases as asked for', () => {
    for (const shape of PRESET_SHAPES) {
      for (const bases of [0, 1, 10, 57, 84, 100]) {
        const tiles = presetTiles(options({ shape, bases }));
        expect(tiles[0]).toEqual(FRANKIE_TILE);
        expect(tiles.filter(isMemberBase)).toHaveLength(bases);
      }
    }
  });

  test('never puts two tiles on the same ground, gaps or none', () => {
    const cuts: Array<Pick<PresetOptions, 'gapsX' | 'gapsY'>> = [
      {},
      { gapsX: [2], gapsY: [1] },
      { gapsX: [0, 1, 0, 2], gapsY: [0, 2, 0, 1] },
      { gapsX: [2, 2, 2, 2, 2, 2], gapsY: [2, 2, 2, 2, 2, 2] },
      // Out of range: held to 0..2, and the middle column line to 0 or 2.
      { gapsX: [1, -3, 7], gapsY: [9, 1.5] },
    ];
    for (const shape of PRESET_SHAPES) {
      for (const cut of cuts) {
        const tiles = presetTiles(options({ shape, bases: 120, ...cut }));
        expect(firstOverlap(tiles)).toBeNull();
        expect(tiles.filter(isMemberBase)).toHaveLength(120);
      }
    }
  });

  test('sits evenly round a four-wide Frankie: every base has its mirror', () => {
    // Frankie covers columns -1..2, so his middle is x = 0.5 and the mirror of
    // a column x is 1 - x. Counts at which each shape's rings close (a count
    // between them cuts a group of equally far bases, and the cut cannot be
    // even): round 4, 6, 10, 14, 20, 24; square 10, 28; diamond 6, 16;
    // wide 22; tall 22.
    const closed: Record<(typeof EVEN_SHAPES)[number], number> = {
      round: 24,
      square: 28,
      diamond: 16,
      wide: 22,
      tall: 22,
    };
    for (const shape of EVEN_SHAPES) {
      const tiles = presetTiles(options({ shape, bases: closed[shape] }));
      const at = new Set(tiles.filter(isMemberBase).map(key));
      for (const tile of tiles.filter(isMemberBase)) {
        expect(at.has(key({ dx: 1 - tile.dx, dy: tile.dy }))).toBe(true);
        expect(at.has(key({ dx: tile.dx, dy: -tile.dy }))).toBe(true);
      }
    }
  });

  test('packs the first ring tight round Frankie: ten bases, all in ring 1', () => {
    const ring = presetTiles(options({ shape: 'square', bases: 10 })).filter(isMemberBase);
    expect(ring.map((tile) => ringOf(tile, [FRANKIE_TILE]))).toEqual(Array(10).fill(1));
    expect(ring.map(key).sort()).toEqual(
      ['-4,-3', '-4,0', '-4,3', '-1,-3', '-1,3', '2,-3', '2,3', '5,-3', '5,0', '5,3'].sort(),
    );
  });

  test('a square fills whole rings before starting the next', () => {
    const tiles = presetTiles(options({ shape: 'square', bases: 28 })).filter(isMemberBase);
    const rings = tiles.map((tile) => ringOf(tile, [FRANKIE_TILE]));
    expect(rings.filter((ring) => ring === 1)).toHaveLength(10);
    expect(rings.filter((ring) => ring === 2)).toHaveLength(18);
  });

  test('a gap opens at its own line and moves only what is beyond it', () => {
    const along = (tiles: ReturnType<typeof presetTiles>, row: number) =>
      [...new Set(tiles.filter((t) => isMemberBase(t) && t.dy === row).map((t) => t.dx))]
        .filter((dx) => dx > 0)
        .sort((a, b) => a - b);
    const plain = presetTiles(options({ shape: 'square', bases: 200 }));
    expect(along(plain, 3).slice(0, 4)).toEqual([2, 5, 8, 11]);
    // Line 2 east runs after the second column out (5): two clear tiles, then 10.
    const cut = presetTiles(options({ shape: 'square', bases: 200, gapsX: [0, 0, 2] }));
    expect(along(cut, 3).slice(0, 4)).toEqual([2, 5, 10, 13]);
    // And it is mirrored: west, -1 -4 then two clear tiles, -9.
    const west = cut.filter((t) => isMemberBase(t) && t.dy === 3 && t.dx < 0).map((t) => t.dx);
    expect(west.sort((a, b) => b - a).slice(0, 3)).toEqual([-1, -4, -9]);
  });

  test("the line through Frankie's middle opens evenly, two tiles or none", () => {
    const row = (gapsX: number[]) =>
      presetTiles(options({ shape: 'square', bases: 10, gapsX }))
        .filter((t) => isMemberBase(t) && t.dy === 3)
        .map((t) => t.dx)
        .sort((a, b) => a - b);
    expect(row([])).toEqual([-4, -1, 2, 5]);
    expect(row([2])).toEqual([-5, -2, 3, 6]);
    // One tile cannot split evenly round a four-wide Frankie: it stays shut.
    expect(row([1])).toEqual(row([]));
  });

  test('a gap between rows moves the rows beyond it north and south', () => {
    const rows = (gapsY: number[]) =>
      [
        ...new Set(
          presetTiles(options({ shape: 'square', bases: 28, gapsY }))
            .filter(isMemberBase)
            .map((t) => t.dy),
        ),
      ].sort((a, b) => a - b);
    expect(rows([])).toEqual([-6, -3, 0, 3, 6]);
    expect(rows([1])).toEqual([-7, -4, 0, 4, 7]);
    expect(rows([0, 2])).toEqual([-8, -3, 0, 3, 8]);
  });

  test('keeps its mirror with gaps open, once a ring closes', () => {
    const tiles = presetTiles(
      options({ shape: 'square', bases: 28, gapsX: [2, 1], gapsY: [1, 2] }),
    ).filter(isMemberBase);
    const at = new Set(tiles.map(key));
    for (const tile of tiles) {
      expect(at.has(key({ dx: 1 - tile.dx, dy: tile.dy }))).toBe(true);
      expect(at.has(key({ dx: tile.dx, dy: -tile.dy }))).toBe(true);
    }
  });

  test('a count that cuts a ring part-way stays even east to west', () => {
    // Bases equally far out are taken a mirror image at a time, so a cut
    // leaves at most one more base east than west, and at most one pair more
    // north than south. Every count, every even shape, gaps or none.
    for (const shape of EVEN_SHAPES) {
      for (const cut of [{}, { gapsX: [2, 0, 2], gapsY: [0, 2] }]) {
        for (let bases = 0; bases <= 120; bases += 1) {
          const tiles = presetTiles(options({ shape, bases, ...cut })).filter(isMemberBase);
          const east = tiles.filter((t) => t.dx > 0.5).length;
          const north = tiles.filter((t) => t.dy > 0).length;
          const south = tiles.filter((t) => t.dy < 0).length;
          expect(Math.abs(east - (tiles.length - east))).toBeLessThanOrEqual(1);
          expect(north - south).toBeGreaterThanOrEqual(0);
          expect(north - south).toBeLessThanOrEqual(2);
        }
      }
    }
  });

  test('is the same every time it is asked for', () => {
    const asked = options({ shape: 'diamond', bases: 63, gapsX: [0, 1], gapsY: [2] });
    expect(presetTiles(asked)).toEqual(presetTiles(asked));
  });

  test('a count out of range is held to what can be drawn', () => {
    expect(presetTiles(options({ bases: -5 })).filter(isMemberBase)).toHaveLength(0);
    expect(presetTiles(options({ bases: 9999 })).filter(isMemberBase)).toHaveLength(200);
  });
});

describe('the ready-made layouts', () => {
  test('have their own id and name', () => {
    expect(new Set(PRESET_LAYOUTS.map((l) => l.id)).size).toBe(PRESET_LAYOUTS.length);
    expect(new Set(PRESET_LAYOUTS.map((l) => l.label)).size).toBe(PRESET_LAYOUTS.length);
  });

  test('hold any roster, never overlap, and look different from each other', () => {
    for (const bases of [1, 60, 84, 100, 200]) {
      const drawn = PRESET_LAYOUTS.map((layout) => {
        const tiles = presetTiles({ ...layout, bases });
        expect(tiles.filter(isMemberBase)).toHaveLength(bases);
        expect(firstOverlap(tiles)).toBeNull();
        return tiles.map(key).sort().join(' ');
      });
      if (bases >= 60) {
        expect(new Set(drawn).size).toBe(PRESET_LAYOUTS.length);
      }
    }
  });

  test('open no lane wide enough for a stranger to put a base in', () => {
    for (const layout of PRESET_LAYOUTS) {
      for (const width of [...layout.gapsX, ...layout.gapsY]) {
        expect(width).toBeLessThanOrEqual(MAX_GAP);
      }
    }
  });

  test('nine blocks is a four by three middle with a lane all round it', () => {
    const layout = PRESET_LAYOUTS.find((l) => l.id === 'nine-blocks');
    const tiles = presetTiles({ ...options(), ...layout, bases: 84 }).filter(isMemberBase);
    const middle = tiles.filter((t) => Math.abs(t.dx - 0.5) < 6 && Math.abs(t.dy) < 5);
    expect(middle).toHaveLength(10);
    // Two clear tiles, then the next block: 5 to 10 across, 3 to 8 up.
    const beyond = tiles.filter((t) => !middle.includes(t));
    expect(beyond.every((t) => t.dx >= 10 || t.dx <= -9 || Math.abs(t.dy) >= 8)).toBe(true);
  });

  test('a triangle narrows to the north and stays even east to west', () => {
    const tiles = presetTiles(options({ shape: 'triangle', bases: 84 })).filter(isMemberBase);
    const widest = (rows: typeof tiles) => Math.max(...rows.map((t) => Math.abs(t.dx - 0.5)));
    const top = Math.max(...tiles.map((t) => t.dy));
    const bottom = Math.min(...tiles.map((t) => t.dy));
    expect(top).toBeGreaterThan(-bottom);
    expect(widest(tiles.filter((t) => t.dy === top))).toBeLessThan(
      widest(tiles.filter((t) => t.dy === bottom)),
    );
    const east = tiles.filter((t) => t.dx > 0.5).length;
    expect(Math.abs(east * 2 - tiles.length)).toBeLessThanOrEqual(1);
  });
});

describe('the lines a gap can open on', () => {
  const lines = (over: Partial<PresetOptions>) => {
    const asked = options(over);
    return presetGapLines(asked, presetTiles(asked));
  };

  test('are every line inside the hive, mirrored, the middle one once', () => {
    // A square of 28: columns -4 -1 | 2 5 and one more each side, rows 0 ±3 ±6.
    const found = lines({ shape: 'square', bases: 28 });
    const xs = found.filter((l) => l.axis === 'x').map((l) => `${l.index}@${l.at}`);
    expect(xs.sort()).toEqual(['0@0.5', '1@-2.5', '1@3.5', '2@-5.5', '2@6.5'].sort());
    const ys = found.filter((l) => l.axis === 'y').map((l) => `${l.index}@${l.at}`);
    expect(ys.sort()).toEqual(['0@-1.5', '0@1.5', '1@-4.5', '1@4.5'].sort());
  });

  test('carry the width the options opened and move with it', () => {
    const found = lines({ shape: 'square', bases: 28, gapsX: [2], gapsY: [0, 1] });
    expect(found.find((l) => l.axis === 'x' && l.index === 0)).toMatchObject({ at: 0.5, width: 2 });
    // Row 3 then a one-tile gap: row 7, so line 1 runs at 5 and -5.
    const y1 = found.filter((l) => l.axis === 'y' && l.index === 1);
    expect(y1.map((l) => [l.at, l.width])).toEqual([
      [5, 1],
      [-5, 1],
    ]);
  });

  test('none without bases', () => {
    expect(lines({ bases: 0 })).toEqual([]);
  });

  test('offer none, one or two tiles; the middle column line none or two', () => {
    expect(gapChoices({ axis: 'y', index: 0 })).toEqual([0, 1, 2]);
    expect(gapChoices({ axis: 'x', index: 3 })).toEqual([0, 1, 2]);
    expect(gapChoices({ axis: 'x', index: 0 })).toEqual([0, 2]);
  });
});
