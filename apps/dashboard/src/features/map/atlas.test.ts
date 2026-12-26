import { describe, expect, it } from 'vitest';
import {
  NO_ALLIANCE_COLOR,
  NO_BASE_FILTER,
  OURS_COLOR,
  TOWER_TILE_PX,
  activeSkin,
  allianceColor,
  allianceSummary,
  byPower,
  centroid,
  clusters,
  filterActive,
  formatCopyCoordinate,
  homeServer,
  isOldSweep,
  isShielded,
  isStale,
  matchesFilter,
  nameTags,
  parseAtlas,
  parseCoordinate,
  parsePower,
  searchAtlas,
  shieldedCounts,
  strongestAlliances,
  timeLeft,
  visibleLabels,
} from './atlas';

const json = {
  alliances: [
    { id: 'a-big', code: 'BIG', name: 'Big Ones', bases: 2, power: 400 },
    { id: 'a-small', code: 'SML', name: 'Small', bases: 1, power: 50 },
  ],
  bases: [
    [1, 10, 20, 30, 100, 0, 1_790_000_000, 'Alpha'],
    [2, 11, 21, 31, 300, 0, 1_790_000_000, 'Bravo'],
    [3, 12, 22, 29, 50, 1, 1_790_000_000, 'Charlie'],
    [4, 13, 23, 28, null, -1, 1_790_000_000, null],
  ],
};

describe('activeSkin', () => {
  const now = new Date('2026-12-26T00:00:00Z');
  const later = new Date(now.getTime() + 1);

  it('is the skin until it runs out, and for good when it never does', () => {
    expect(activeSkin({ skin: 10016, skinEnd: null }, now)).toBe(10016);
    expect(activeSkin({ skin: 10029, skinEnd: later }, now)).toBe(10029);
    expect(activeSkin({ skin: 10029, skinEnd: now }, now)).toBeNull();
    expect(activeSkin({ skin: null, skinEnd: null }, now)).toBeNull();
  });
});

describe('parseAtlas', () => {
  it('reads alliances and bases, with the alliance as an index', () => {
    const atlas = parseAtlas(json);

    expect(atlas.alliances.map((a) => a.code)).toEqual(['BIG', 'SML']);
    expect(atlas.bases).toHaveLength(4);
    expect(atlas.bases[1]).toMatchObject({
      gameUid: 2,
      at: { x: 11, y: 21 },
      alliance: 0,
      power: 300,
    });
    expect(atlas.bases[3]?.alliance).toBe(-1);
    expect(atlas.bases[3]?.power).toBeNull();
  });

  it('reads the skin a base wears, and none from a server without 0428', () => {
    const atlas = parseAtlas({
      ...json,
      bases: [
        [1, 10, 20, 30, 100, 0, 1_790_000_000, 'Alpha', null, 10016, null],
        [2, 11, 21, 31, 300, 0, 1_790_000_000, 'Bravo', null, 10029, 1_790_000_600],
        [3, 12, 22, 29, 50, 1, 1_790_000_000, 'Charlie'],
      ],
    });

    expect(atlas.bases.map((b) => b.skin)).toEqual([10016, 10029, null]);
    expect(atlas.bases.map((b) => b.skinEnd?.getTime() ?? null)).toEqual([
      null,
      1_790_000_600_000,
      null,
    ]);
  });

  it('drops a base it cannot place instead of drawing it at the corner', () => {
    const atlas = parseAtlas({
      ...json,
      bases: [[1, null, 20, 30, 1, 0, 1], 'junk', ...json.bases],
    });

    expect(atlas.bases).toHaveLength(4);
  });

  it('treats an alliance index it does not know as none', () => {
    const atlas = parseAtlas({ ...json, bases: [[1, 1, 1, 1, 1, 7, 1_790_000_000, 'x']] });

    expect(atlas.bases[0]?.alliance).toBe(-1);
  });

  it('is empty for anything that is not the expected object', () => {
    expect(parseAtlas(null).bases).toEqual([]);
    expect(parseAtlas('x').alliances).toEqual([]);
  });
});

describe('allianceColor', () => {
  it('is the same for the same id and differs between ids', () => {
    expect(allianceColor('a-big')).toBe(allianceColor('a-big'));
    expect(allianceColor('a-big')).not.toBe(allianceColor('a-small'));
  });

  it('gives our alliance its own colour and no alliance a grey', () => {
    expect(allianceColor('a-big', true)).toBe(OURS_COLOR);
    expect(allianceColor(null)).toBe(NO_ALLIANCE_COLOR);
  });
});

describe('parseCoordinate', () => {
  it('reads the ways a coordinate is written', () => {
    expect(parseCoordinate('446:393')).toEqual({ x: 446, y: 393 });
    expect(parseCoordinate(' 446, 393 ')).toEqual({ x: 446, y: 393 });
    expect(parseCoordinate('446 393')).toEqual({ x: 446, y: 393 });
  });

  it('does not take a name or a lone number for one', () => {
    expect(parseCoordinate('Alpha')).toBeNull();
    expect(parseCoordinate('446')).toBeNull();
    expect(parseCoordinate('1234:5')).toBeNull();
  });
});

describe('searchAtlas', () => {
  const atlas = parseAtlas(json);

  it('finds an alliance by its code or name and brings its bases along', () => {
    const found = searchAtlas(atlas, 'big');

    expect(found).toMatchObject({ kind: 'text', alliances: [0] });
    expect(found.kind === 'text' && found.bases.map((b) => b.gameUid)).toEqual([1, 2]);
  });

  it('finds a player by name', () => {
    const found = searchAtlas(atlas, 'charl');

    expect(found.kind === 'text' && found.bases.map((b) => b.gameUid)).toEqual([3]);
  });

  it('finds a base by its whole uid, never by part of one', () => {
    const [first] = atlas.bases;
    const one = { ...atlas, bases: first ? [{ ...first, gameUid: 1_000_000_900_000_579 }] : [] };
    const whole = searchAtlas(one, '1000000900000579');
    const part = searchAtlas(one, '000579');

    expect(whole.kind === 'text' && whole.bases).toHaveLength(1);
    expect(part.kind === 'text' && part.bases).toHaveLength(0);
  });

  it('finds the bases nearest a coordinate', () => {
    const found = searchAtlas(atlas, '12:22');

    expect(found.kind === 'coordinate' && found.nearest[0]?.gameUid).toBe(3);
  });

  it('is not a search under two characters', () => {
    expect(searchAtlas(atlas, 'a')).toEqual({ kind: 'none' });
    expect(searchAtlas(atlas, '')).toEqual({ kind: 'none' });
  });
});

describe('byPower, centroid, isStale', () => {
  const atlas = parseAtlas(json);

  it('lists the strongest first and the unknown last', () => {
    expect(byPower(atlas.bases).map((b) => b.gameUid)).toEqual([2, 1, 3, 4]);
  });

  it('finds the middle of a set of bases', () => {
    expect(centroid(atlas.bases.slice(0, 2))).toEqual({ x: 11, y: 21 });
    expect(centroid([])).toBeNull();
  });

  it('calls a sighting older than a day stale', () => {
    const base = { seenAt: new Date('2026-10-09T00:00:00Z') };

    expect(isStale(base, new Date('2026-10-09T12:00:00Z'))).toBe(false);
    expect(isStale(base, new Date('2026-10-10T01:00:00Z'))).toBe(true);
  });
});

describe('base filters', () => {
  const atlas = parseAtlas(json);
  const now = new Date('2026-10-09T00:00:00Z');
  const keep = (filter: Partial<typeof NO_BASE_FILTER>) =>
    atlas.bases
      .filter((b) => matchesFilter(b, { ...NO_BASE_FILTER, ...filter }, now))
      .map((b) => b.gameUid);

  it('keeps everything when no filter is set', () => {
    expect(filterActive(NO_BASE_FILTER)).toBe(false);
    expect(keep({})).toEqual([1, 2, 3, 4]);
  });

  it('keeps an HQ range, both ends included', () => {
    expect(keep({ hqMin: 30 })).toEqual([1, 2]);
    expect(keep({ hqMax: 29 })).toEqual([3, 4]);
    expect(keep({ hqMin: 29, hqMax: 30 })).toEqual([1, 3]);
  });

  it('keeps power under a limit and drops a base whose power is unknown', () => {
    expect(keep({ powerUnder: 150 })).toEqual([1, 3]);
  });

  it('can hide what was last seen over a day ago', () => {
    const old = new Date('2026-10-12T00:00:00Z');
    const stale = atlas.bases.filter((b) =>
      matchesFilter(b, { ...NO_BASE_FILTER, hideStale: true }, old),
    );

    expect(stale).toEqual([]);
    expect(filterActive({ ...NO_BASE_FILTER, hideStale: true })).toBe(true);
  });
});

describe('parsePower', () => {
  it('reads the way power is written', () => {
    expect(parsePower('135m')).toBe(135_000_000);
    expect(parsePower('2.5B')).toBe(2_500_000_000);
    expect(parsePower('800k')).toBe(800_000);
    expect(parsePower('1200')).toBe(1200);
  });

  it('is null for anything else', () => {
    expect(parsePower('')).toBeNull();
    expect(parsePower('lots')).toBeNull();
    expect(parsePower('12x')).toBeNull();
  });
});

describe('shield, copy format and clusters', () => {
  const NOW = new Date('2026-10-09T12:00:00Z');
  const future = Math.floor(NOW.getTime() / 1000) + 7200;
  const past = Math.floor(NOW.getTime() / 1000) - 7200;
  const shieldJson = {
    alliances: [{ id: 'a-big', code: 'BIG', name: 'Big Ones', bases: 5, power: 1 }],
    bases: [
      [1, 10, 10, 30, 1, 0, past, 'S1', future],
      [2, 12, 10, 30, 1, 0, past, 'S2', past],
      [3, 10, 12, 30, 1, 0, past, 'S3', null],
      [4, 12, 12, 30, 1, 0, past, 'S4'],
      [5, 11, 11, 30, 1, 0, past, 'S5', future],
    ],
  };
  const atlas = parseAtlas(shieldJson);
  const keep = (shield: 'all' | 'shielded' | 'open') =>
    atlas.bases
      .filter((b) => matchesFilter(b, { ...NO_BASE_FILTER, shield }, NOW))
      .map((b) => b.gameUid);

  it('reads a shield as it was when the base was seen', () => {
    expect(atlas.bases.map((b) => isShielded(b))).toEqual([true, false, false, false, true]);
    expect(atlas.bases[3]?.shieldEnd).toBeNull();
    // The end the map carries is not the real one, so its passing says nothing.
    const seenAt = new Date(past * 1000);
    expect(isShielded({ seenAt, shieldEnd: new Date(seenAt.getTime() + 60_000) })).toBe(true);
  });

  it('filters to shielded or open bases, and counts shielded ones per alliance', () => {
    expect(keep('shielded')).toEqual([1, 5]);
    expect(keep('open')).toEqual([2, 3, 4]);
    expect(keep('all')).toEqual([1, 2, 3, 4, 5]);
    expect(filterActive({ ...NO_BASE_FILTER, shield: 'open' })).toBe(true);
    expect(shieldedCounts(atlas)).toEqual([2]);
  });

  it('writes a coordinate the way it is pasted, and reads that back', () => {
    expect(formatCopyCoordinate({ x: 123, y: 45 })).toBe('[X:123 Y:45]');
    expect(parseCoordinate('[X:123 Y:45]')).toEqual({ x: 123, y: 45 });
    expect(parseCoordinate('x:123 y:45')).toEqual({ x: 123, y: 45 });
    // What the site now copies, and what the game shares, both carry the
    // server in front; the search box must read it back.
    expect(parseCoordinate('#580[X:123 Y:45]')).toEqual({ x: 123, y: 45 });
    expect(parseCoordinate(' #583 [X:7 Y:999] ')).toEqual({ x: 7, y: 999 });
  });

  it('finds a sizeable alliance clump, its middle and a radius that covers it', () => {
    const found = clusters(atlas);

    expect(found).toHaveLength(1);
    expect(found[0]?.at).toEqual({ x: 11, y: 11 });
    expect(found[0]?.radius).toBeGreaterThanOrEqual(8);
  });

  it('leaves a small alliance without a clump', () => {
    const small = parseAtlas({ ...shieldJson, bases: shieldJson.bases.slice(0, 3) });

    expect(clusters(small)).toEqual([]);
  });
});

describe('strongestAlliances', () => {
  const alliance = (id: string, power: number, bases: number) => ({
    id,
    code: id,
    name: id,
    bases,
    power,
  });

  it('keeps the five with the most power, whatever order they are ranked in', () => {
    // Ranked by bases, as map_atlas sends them: the strongest is last.
    const alliances = [
      alliance('a', 10, 90),
      alliance('b', 60, 80),
      alliance('c', 50, 70),
      alliance('d', 40, 60),
      alliance('e', 30, 50),
      alliance('f', 20, 40),
      alliance('g', 99, 5),
    ];

    expect([...strongestAlliances({ alliances })].sort()).toEqual([1, 2, 3, 4, 6]);
  });

  it('falls back to the base count where no power was ever read', () => {
    const alliances = [9, 8, 7, 6, 5, 4].map((bases, i) => alliance(`x${i}`, 0, bases));

    expect([...strongestAlliances({ alliances })].sort()).toEqual([0, 1, 2, 3, 4]);
  });
});

describe('visibleLabels', () => {
  const near = (id: string, x: number, y: number, bases: number) => ({ id, x, y, bases });
  const build = (list: Array<{ id: string; x: number; y: number; bases: number }>) => {
    const alliances = list.map((a) => ({
      id: a.id,
      code: a.id,
      name: a.id,
      bases: a.bases,
      power: 0,
    }));
    const found = list.map((a, i) => ({ alliance: i, at: { x: a.x, y: a.y }, radius: 10 }));
    return { atlas: { alliances, bases: [] }, found };
  };

  it('keeps the bigger of two clumps that sit on each other and drops the smaller', () => {
    const { atlas, found } = build([near('small', 100, 100, 6), near('big', 110, 100, 50)]);

    expect(visibleLabels(found, atlas, 1).map((c) => atlas.alliances[c.alliance]?.id)).toEqual([
      'big',
    ]);
  });

  it('keeps both when they are far apart', () => {
    const { atlas, found } = build([near('a', 100, 100, 10), near('b', 600, 700, 9)]);

    expect(visibleLabels(found, atlas, 1)).toHaveLength(2);
  });

  it('brings the smaller one back once zoomed in far enough to tell them apart', () => {
    const { atlas, found } = build([near('small', 100, 100, 6), near('big', 130, 100, 50)]);

    expect(visibleLabels(found, atlas, 1)).toHaveLength(1);
    expect(visibleLabels(found, atlas, 4)).toHaveLength(2);
  });
});

describe('nameTags', () => {
  // A hive row: three tiles apart, as the game packs them.
  const T = 1_790_000_000;
  const row = parseAtlas({
    alliances: [{ id: 'a', code: 'A', name: 'A', bases: 4, power: 1 }],
    bases: [
      [1, 100, 100, 30, 900_000_000, 0, T, 'A very long player name'],
      [2, 103, 100, 30, 100_000_000, 0, T, 'Bo'],
      [3, 106, 100, 30, 100_000_000, 0, T, 'Another long one'],
      [4, 500, 500, 30, 50_000_000, 0, T, 'Far away from everybody'],
    ],
  });

  it('draws none until the bases are drawn as towers', () => {
    expect(nameTags(row, TOWER_TILE_PX - 0.1).size).toBe(0);
  });

  it('gives a base standing alone its whole name and figure', () => {
    expect(nameTags(row, 10).get(4)).toEqual({
      maxWidth: Number.POSITIVE_INFINITY,
      name: true,
      chip: true,
      tall: false,
    });
  });

  it('never lets a tag reach the next base in its row', () => {
    for (const tilePx of [7, 10, 16, 24, 40, 60]) {
      for (const [uid, tag] of nameTags(row, tilePx)) {
        if (uid !== 4) expect(tag.maxWidth).toBeLessThan(3 * tilePx);
      }
    }
  });

  it('leaves out a name there is no room to read, and brings it back closer in', () => {
    expect(nameTags(row, 10).has(1)).toBe(false);
    expect(nameTags(row, 16).get(1)).toMatchObject({ name: true, chip: false, tall: true });
    expect(nameTags(row, 80).get(1)).toMatchObject({ name: true, chip: true, tall: false });
  });

  it('names the clicked base in full and drops the tags under it', () => {
    const tags = nameTags(row, 16, { clicked: 2 });
    expect(tags.get(2)).toMatchObject({
      maxWidth: Number.POSITIVE_INFINITY,
      name: true,
      chip: true,
    });
    expect(tags.has(1)).toBe(false);
    expect(nameTags(row, 1, { clicked: 2 }).has(2)).toBe(true);
  });

  it('takes no room for the bases outside the highlighted set', () => {
    const tags = nameTags(row, 10, { only: new Set([1]) });
    expect([...tags.keys()]).toEqual([1]);
    expect(tags.get(1)?.maxWidth).toBe(Number.POSITIVE_INFINITY);
  });

  it('puts the shield tag before the name in the Shield filter', () => {
    expect(nameTags(row, 21, { timers: true }).get(1)).toMatchObject({ name: false, chip: true });
  });

  it('names a base with no alliance only once clicked', () => {
    const loner = parseAtlas({
      alliances: [],
      bases: [[9, 500, 500, 30, 700, -1, T, 'Loner']],
    });
    expect(nameTags(loner, 20).size).toBe(0);
    expect(nameTags(loner, 20, { clicked: 9 }).has(9)).toBe(true);
  });

  it('names the newer of two sightings on one spot', () => {
    const twice = parseAtlas({
      alliances: [{ id: 'a', code: 'A', name: 'A', bases: 2, power: 1 }],
      bases: [
        [1, 100, 100, 30, 1, 0, T, 'Left'],
        [2, 100, 100, 30, 1, 0, T + 60, 'Here now'],
      ],
    });
    expect([...nameTags(twice, 20).keys()]).toEqual([2]);
    // The older one, once clicked, is the only tag on the spot.
    expect([...nameTags(twice, 20, { clicked: 1 }).keys()]).toEqual([1]);
  });
});

describe('allianceSummary', () => {
  const atlas = parseAtlas({
    alliances: [{ id: 'a', code: 'A', name: 'A', bases: 3, power: 1 }],
    bases: [
      [1, 10, 10, 30, 300, 0, 1_790_000_000, 'Top'],
      [2, 11, 11, 30, 100, 0, 1_790_000_000, 'Mid'],
      [3, 12, 12, 30, null, 0, 1_790_000_000, 'Unread'],
      [4, 13, 13, 30, 999, -1, 1_790_000_000, 'Other'],
    ],
  });
  it('sums only the profiles read and says how many that is', () => {
    const s = allianceSummary(atlas, 0);
    expect(s).toMatchObject({ bases: 3, realPower: 400, profilesRead: 2 });
    expect(s.strongest.map((b) => b.name)).toEqual(['Top', 'Mid']);
  });
});

describe('timeLeft', () => {
  const now = new Date('2026-10-09T12:00:00Z');
  const at = (minutes: number) => new Date(now.getTime() + minutes * 60_000);

  it('reads hours and minutes under a day', () => {
    expect(timeLeft(at(23 * 60 + 5), now)).toBe('23h 5m');
  });

  it('reads minutes under an hour and under a minute', () => {
    expect(timeLeft(at(42), now)).toBe('42m');
    expect(timeLeft(new Date(now.getTime() + 20_000), now)).toBe('<1m');
  });

  it('reads days and hours from a day up', () => {
    expect(timeLeft(at(2 * 1440 + 3 * 60 + 10), now)).toBe('2d 3h');
  });

  it('is null once it has passed', () => {
    expect(timeLeft(at(-1), now)).toBeNull();
  });
});

describe('isOldSweep', () => {
  const now = new Date('2026-11-18T12:00:00Z');
  it('is false inside three days and true past them', () => {
    expect(isOldSweep('2026-11-16T12:00:01Z', now)).toBe(false);
    expect(isOldSweep('2026-11-15T11:59:00Z', now)).toBe(true);
  });
});

describe('homeServer', () => {
  it('is the last six digits of the uid, which a migration does not change', () => {
    expect(homeServer(1_034_779_077_000_567)).toBe(567);
    // A real uid stays under 2^53, so the browser holds it exactly.
    expect(homeServer(1_665_823_116_000_580)).toBe(580);
  });
});
