import { describe, expect, test } from 'vitest';
import { bannerCode, compose, mix } from './compose';
import { ART_SIZES, type ArtSize, COLUMNS, type Grid, type Rgb, pictureCode } from './grid';
import { type Light, frameAt, lightAt } from './lights';
import { SIGN, signCode } from './neon';
import { averages, tune } from './raster';

const RED: Rgb = [255, 0, 0];
const BLUE: Rgb = [0, 0, 255];

const gridOf = (rows: readonly (readonly Rgb[])[], lights = new Map<number, Light>()): Grid => ({
  columns: rows[0]?.length ?? 0,
  rows: rows.length,
  cells: rows.flat(),
  lights,
});

/** A picture with no two neighbours alike. */
const noise = (rows: number): Rgb[] =>
  Array.from({ length: rows * COLUMNS }, (_, index) => [
    (index * 97) % 256,
    (index * 57) % 256,
    (index * 31) % 256,
  ]);

/** Cells per row as the game would count them. */
const widths = (code: string) =>
  code.split('<br>').map((row) => (row.match(/M|<sprite/g) ?? []).length);

describe('a picture as code', () => {
  test('writes a mark only where the colour changes, and afresh on each row', () => {
    const { code } = pictureCode(
      gridOf([
        [RED, RED, BLUE],
        [BLUE, BLUE, BLUE],
      ]),
      9999,
    );
    expect(code).toBe(
      '<size=6><mspace=0.5em><line-height=1.683em><mark=#ff0000>MM<mark=#0000ff>M' +
        '<alpha=#00><br><alpha=#ff><mark=#0000ff>MMM<alpha=#00>',
    );
  });

  test('is cut down to the limit without losing a cell', () => {
    const size = ART_SIZES[1] as ArtSize;
    const art = pictureCode(
      { columns: COLUMNS, rows: size.rows, cells: noise(size.rows), lights: new Map() },
      size.limit,
    );
    expect(art.fits).toBe(true);
    expect(art.code.length).toBeLessThanOrEqual(size.limit);
    // And not cut further than it has to be.
    expect(art.code.length).toBeGreaterThan(size.limit - 20);
    expect(widths(art.code)).toEqual(Array(size.rows).fill(COLUMNS));
    expect(art.drawn.colours).toHaveLength(COLUMNS * size.rows);
  });

  test('gives up the smallest difference first', () => {
    const near: Rgb = [250, 0, 0];
    const { drawn } = pictureCode(gridOf([[RED, near, BLUE]]), 0);
    expect(drawn.colours).toHaveLength(3);
    const roomy = pictureCode(gridOf([[RED, near, BLUE]]), 100).drawn.colours;
    expect(roomy[0]).toBe(roomy[1]);
    expect(roomy[2]).toBe('#0000ff');
  });

  test('says so when lights alone are over the limit', () => {
    const light: Light = { from: 9, to: 11, fps: 4, tint: '#ffffff' };
    const art = pictureCode(gridOf([[RED, BLUE]], new Map([[0, light]])), 60);
    expect(art.fits).toBe(false);
    expect(art.code).toContain('<sprite anim="9,11,4">');
  });

  test('a tint is set once for the lights that share it', () => {
    const light: Light = { from: 9, to: 11, fps: 4, tint: '#ff0000' };
    const lights = new Map([
      [0, light],
      [1, light],
    ]);
    const { code } = pictureCode(gridOf([[RED, RED, BLUE]], lights), 9999);
    expect(code).toContain(
      '<mark=#ff0000><color=#ff0000><sprite anim="9,11,4" tint=1><sprite anim="9,11,4" tint=1><mark=#0000ff>M',
    );
  });
});

describe('lights', () => {
  test('a flicker keeps the tint’s own colour; steady has no light at all', () => {
    const light = lightAt('flicker', 4, '#0000ff', 0) as Light;
    const { colour } = frameAt(light, 0);
    expect(colour[0]).toBe(0);
    expect(colour[2]).toBeGreaterThan(150);
    expect(lightAt('steady', 4, '#0000ff', 0)).toBeNull();
  });

  test('the shine is always six emoji of the sheet, and passes along the columns', () => {
    const all = Array.from({ length: COLUMNS }, (_, column) =>
      lightAt('shimmer', 4, '#ffffff', column),
    ) as Light[];
    expect(new Set(all.map((light) => light.to - light.from))).toEqual(new Set([5]));
    expect(new Set(all.map((light) => light.from)).size).toBe(6);
  });

  test('frames go round', () => {
    const light: Light = { from: 9, to: 11, fps: 1, tint: '#ffffff' };
    expect(frameAt(light, 3)).toEqual(frameAt(light, 0));
    expect(frameAt(light, 1)).not.toEqual(frameAt(light, 0));
  });
});

describe('words over a picture', () => {
  const rows = 4;
  const base: Rgb[] = Array.from({ length: rows * COLUMNS }, () => [100, 100, 100]);
  const mask = base.map((_, index) => index >= COLUMNS + 10 && index < COLUMNS + 20);
  const layer = { mask, colours: ['#ff0000', '#0000ff'], movement: 'flicker', fps: 4 } as const;

  test('are coloured, edged in the dark, and lit on every other cell', () => {
    const { cells, lights } = compose(base, rows, [layer], [], { step: 2, shades: 8 });
    expect(cells[COLUMNS + 10]).toEqual([255, 0, 0]);
    expect(cells[COLUMNS + 19]?.[2]).toBeGreaterThan(200);
    expect(cells[COLUMNS + 9]?.[0]).toBeCloseTo(30);
    expect(cells[COLUMNS + 40]).toEqual([100, 100, 100]);
    expect(lights.size).toBe(5);
  });

  test('the edge does not wrap round to the next row', () => {
    const last = base.map((_, index) => index === COLUMNS - 1);
    const { cells } = compose(base, rows, [{ ...layer, mask: last }], [], { step: 2, shades: 8 });
    expect(cells[COLUMNS]).toEqual([100, 100, 100]);
  });

  test('a star never sits on the words', () => {
    const star = { x: 12 / COLUMNS, y: 1.5 / rows, tint: '#ffffff' };
    const { lights } = compose(base, rows, [{ ...layer, movement: 'steady' }], [star], {
      step: 2,
      shades: 8,
    });
    expect(lights.size).toBe(0);
  });

  test('a big word still fits, by using fewer lights', () => {
    const size = ART_SIZES[1] as ArtSize;
    const cells = noise(size.rows);
    const big = cells.map((_, index) => index % COLUMNS > 20 && index % COLUMNS < 80);
    const art = bannerCode(cells, size, [{ ...layer, mask: big }], []);
    expect(art.fits).toBe(true);
    expect(art.drawn.lights.size).toBeGreaterThan(0);
    expect(widths(art.code)).toEqual(Array(size.rows).fill(COLUMNS));
  });

  test('colours run from the first to the last', () => {
    expect(mix(['#000000', '#ff0000', '#ffffff'], 0.5)).toEqual([255, 0, 0]);
    expect(mix(['#123456'], 0.7)).toEqual([18, 52, 86]);
  });
});

describe('a neon sign', () => {
  const lamps = Array.from({ length: SIGN.columns * SIGN.rows }, (_, index) => index === 1);

  test('has a lamp in every cell, and only the lit ones move', () => {
    const { code } = signCode({ lamps, colour: '#36e2ff', background: '#0a1030', fps: 4 }, 32000);
    const rows = code.split('\n');
    expect(rows).toHaveLength(SIGN.rows);
    for (const row of rows) expect(row.match(/<sprite/g)).toHaveLength(SIGN.columns);
    expect(code.match(/anim="9,11,4" tint=1/g)).toHaveLength(1);
  });

  test('a steady one has no moving lamp', () => {
    const { code } = signCode({ lamps, colour: '#36e2ff', background: '#0a1030', fps: 0 }, 32000);
    expect(code).not.toContain('anim');
    expect(code.match(/<sprite index=9 tint=1>/g)).toHaveLength(1);
  });

  test('fits even with every lamp lit', () => {
    const all = lamps.map(() => true);
    const sign = { lamps: all, colour: '#36e2ff', background: '#0a1030', fps: 4 };
    expect(signCode(sign, 32000).fits).toBe(true);
  });
});

describe('reading a canvas', () => {
  test('averages each cell', () => {
    const shape = { columns: 2, rows: 1, cell: { width: 1, height: 2 } };
    // Two pixels across, two down.
    const data = [0, 0, 0, 255, 10, 0, 0, 255, 100, 0, 0, 255, 30, 0, 0, 255];
    expect(averages(data, shape).map(([red]) => red)).toEqual([50, 20]);
  });

  test('colour and brightness', () => {
    expect(tune([RED], 1, 1)[0]?.map(Math.round)).toEqual([255, 0, 0]);
    const [grey] = tune([RED], 1, 0);
    expect(grey?.[0]).toBeCloseTo(grey?.[2] ?? 0);
  });
});
