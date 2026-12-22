// New plans from a preset, a saved shape, the map, another plan or a file.
//
// The failures that matter are the ones nobody sees at once: a member brought
// from the map and then moved by the fill; a departed member copied onto the
// new plan; a tile that ran off the map taking its member with it in silence;
// a file that "loads" with a base on top of Frankie.

import { describe, expect, test } from 'vitest';
import type { AssignableMember } from '../../lib/hiveFormation';
import type { BoardSlot, LayoutTile, OccupiedTile } from './hiveFormations';
import {
  copyDraft,
  dealDraft,
  dealPool,
  layoutFile,
  mapDraft,
  needsLeaveOut,
  needsRoster,
  parseLayoutFile,
  placeDraft,
  savePayload,
  templateDraft,
  withFrankie,
} from './newPlan';
import { FRANKIE_TILE, presetTiles } from './presets';
import type { ShapeTile } from './shapeStamp';

const anchor = { x: 500, y: 500 };

function base(dx: number, dy: number, over: Partial<ShapeTile> = {}): ShapeTile {
  return { dx, dy, spanX: 3, spanY: 3, kind: 'base', colour: null, label: '', ...over };
}

function member(playerId: string, over: Partial<AssignableMember> = {}): AssignableMember {
  return { playerId, name: playerId, power: 100, hqLevel: 30, memberRank: 1, ...over };
}

function sighting(playerId: string | null, x: number, y: number, at: string): OccupiedTile {
  return { gameUid: 1, playerId, name: playerId, x, y, hqLevel: 30, capturedAt: at };
}

function slot(over: Partial<BoardSlot>): BoardSlot {
  return {
    slotId: 's',
    ordinal: 1,
    dx: 0,
    dy: 0,
    label: '',
    spanX: 3,
    spanY: 3,
    kind: 'base',
    colour: null,
    x: 500,
    y: 500,
    playerId: null,
    playerName: null,
    hqLevel: null,
    power: null,
    pinned: false,
    stillAMember: null,
    assignedAt: null,
    departedName: null,
    formationVersion: 1,
    ...over,
  };
}

describe('Frankie on the anchor', () => {
  test('is added when nothing stands there', () => {
    expect(withFrankie([base(-4, 0)])[0]).toEqual(FRANKIE_TILE);
  });

  test('is not added twice, nor through a base on the anchor', () => {
    expect(withFrankie([FRANKIE_TILE, base(-4, 0)])).toHaveLength(2);
    expect(withFrankie([base(0, 0)])).toEqual([base(0, 0)]);
  });
});

describe('a saved shape as a new plan', () => {
  test('keeps its tiles and gains Frankie when it had none', () => {
    const tiles: LayoutTile[] = [
      { dx: 5, dy: 0, ordinal: 1, label: '', span_x: 3, span_y: 3, kind: 'base', colour: 'red' },
    ];
    const draft = templateDraft(tiles);
    expect(draft.people).toEqual([]);
    expect(draft.tiles).toEqual([FRANKIE_TILE, base(5, 0, { colour: 'red' })]);
  });
});

describe('a copy of another plan', () => {
  const board = [
    slot({ dx: 5, dy: 0, playerId: 'a', pinned: true, stillAMember: true }),
    slot({ dx: -4, dy: 0, playerId: 'gone', stillAMember: false }),
    slot({ dx: 0, dy: 0, spanX: 4, kind: 'structure', label: 'Frankie' }),
  ];

  test('brings the people still in the alliance, with their pins', () => {
    expect(copyDraft(board, true).people).toEqual([{ dx: 5, dy: 0, playerId: 'a', pinned: true }]);
  });

  test('brings nobody when asked for the shape alone', () => {
    const draft = copyDraft(board, false);
    expect(draft.people).toEqual([]);
    expect(draft.tiles).toHaveLength(3);
  });
});

describe('where members stand now', () => {
  const members = [member('a'), member('b'), member('c')];

  test('puts each member found under their own base, pinned', () => {
    const draft = mapDraft(
      [
        sighting('a', 505, 500, '2026-12-20T10:00:00Z'),
        sighting('b', 496, 497, '2026-12-21T10:00:00Z'),
      ],
      members,
      anchor,
    );
    expect(draft.found).toBe(2);
    expect(draft.people).toEqual(
      expect.arrayContaining([
        { dx: 5, dy: 0, playerId: 'a', pinned: true },
        { dx: -4, dy: -3, playerId: 'b', pinned: true },
      ]),
    );
    expect(draft.oldest).toBe('2026-12-20T10:00:00Z');
    expect(draft.newest).toBe('2026-12-21T10:00:00Z');
    expect(draft.tiles[0]).toEqual(FRANKIE_TILE);
  });

  test('ignores bases that are not the roster', () => {
    const draft = mapDraft(
      [
        sighting(null, 505, 500, '2026-12-21T10:00:00Z'),
        sighting('stranger', 520, 500, '2026-12-21T10:00:00Z'),
      ],
      members,
      anchor,
    );
    expect(draft.found).toBe(0);
    expect(draft.people).toEqual([]);
  });

  test('keeps the newer of two sightings that overlap', () => {
    const draft = mapDraft(
      [
        sighting('a', 520, 520, '2026-12-19T10:00:00Z'),
        sighting('b', 521, 520, '2026-12-21T10:00:00Z'),
      ],
      members,
      anchor,
    );
    expect(draft.overlapping).toBe(1);
    expect(draft.people.map((person) => person.playerId)).toEqual(['b']);
  });
});

describe('putting a draft down round the anchor', () => {
  test('leaves out what runs off the map, and its member with it', () => {
    const draft = {
      tiles: [base(0, 0), base(-500, 0)],
      people: [{ dx: -500, dy: 0, playerId: 'a', pinned: true }],
    };
    const placed = placeDraft(draft, anchor);
    expect(placed.offMap).toBe(1);
    expect(placed.tiles).toEqual([base(0, 0)]);
    expect(placed.people).toEqual([]);
  });

  test('a whole preset fits round a middle anchor with nothing dropped', () => {
    const placed = placeDraft(
      {
        tiles: presetTiles({ shape: 'round', bases: 84, gapsX: [0, 0, 1], gapsY: [1, 0, 1] }),
        people: [],
      },
      anchor,
    );
    expect(placed.offMap + placed.clashing).toBe(0);
    expect(placed.tiles).toHaveLength(85);
  });
});

describe('handing out the bases', () => {
  const tiles = presetTiles({ shape: 'square', bases: 10 });

  test('deals the roster innermost first, in the chosen order', () => {
    const members = [member('weak', { power: 1 }), member('strong', { power: 9 })];
    const { placements, unplaced, emptyBases } = dealDraft({ tiles, people: [] }, members, 'power');
    expect(unplaced).toEqual([]);
    expect(emptyBases).toBe(8);
    expect([...placements.values()].map((p) => p.playerId)).toEqual(['strong', 'weak']);
  });

  test('leaves the people who came with the plan where they are', () => {
    const people = [{ dx: 5, dy: 0, playerId: 'strong', pinned: true }];
    const members = [member('weak', { power: 1 }), member('strong', { power: 9 })];
    const { placements } = dealDraft({ tiles, people }, members, 'power');
    expect(placements.get('5,0')).toEqual({ playerId: 'strong', pinned: true });
    expect([...placements.values()].filter((p) => p.playerId === 'strong')).toHaveLength(1);
  });

  test('without an order, places only the people who came with it', () => {
    const people = [{ dx: 5, dy: 0, playerId: 'a', pinned: true }];
    const { placements, unplaced, emptyBases } = dealDraft(
      { tiles, people },
      [member('a'), member('b')],
      null,
    );
    expect(placements.size).toBe(1);
    expect(unplaced.map((m) => m.playerId)).toEqual(['b']);
    expect(emptyBases).toBe(9);
  });

  test('a person who is no longer on the roster is not placed', () => {
    const people = [{ dx: 5, dy: 0, playerId: 'gone', pinned: true }];
    const { placements } = dealDraft({ tiles, people }, [member('a')], 'power');
    expect([...placements.values()].map((p) => p.playerId)).toEqual(['a']);
  });
});

describe('the leave-out list', () => {
  const tiles = presetTiles({ shape: 'square', bases: 10 });
  const members = [
    member('alt', { power: 99 }),
    member('strong', { power: 9 }),
    member('weak', { power: 1 }),
  ];

  test('a deal skips them, and does not count them as having no tile', () => {
    const { placements, unplaced } = dealDraft(
      { tiles, people: [] },
      members,
      'power',
      new Set(['alt']),
    );
    expect([...placements.values()].map((p) => p.playerId)).toEqual(['strong', 'weak']);
    expect(unplaced).toEqual([]);
  });

  test('somebody the plan brings keeps their tile even when left out', () => {
    const people = [{ dx: 5, dy: 0, playerId: 'alt', pinned: true }];
    const { placements } = dealDraft({ tiles, people }, members, 'power', new Set(['alt']));
    expect(placements.get('5,0')).toEqual({ playerId: 'alt', pinned: true });
  });

  test('without a deal, they are not listed as waiting for a tile', () => {
    const { unplaced } = dealDraft({ tiles, people: [] }, members, null, new Set(['alt']));
    expect(unplaced.map((m) => m.playerId)).toEqual(['strong', 'weak']);
  });

  test('the pool drops them unless the deal keeps them where they are', () => {
    expect(dealPool(members, new Set(['alt']), new Set()).map((m) => m.playerId)).toEqual([
      'strong',
      'weak',
    ]);
    expect(
      dealPool(members, new Set(['alt', 'weak']), new Set(['weak'])).map((m) => m.playerId),
    ).toEqual(['strong', 'weak']);
    expect(dealPool(members, new Set(), new Set())).toHaveLength(3);
  });
});

describe('what is saved', () => {
  test('numbers the bases first, innermost out, and names one person per tile', () => {
    const tiles = [base(11, 0), FRANKIE_TILE, base(5, 0)];
    const { slots, people } = savePayload(
      tiles,
      new Map([['5,0', { playerId: 'a', pinned: true }]]),
    );
    expect(slots.map((s) => [s.dx, s.ordinal, s.kind])).toEqual([
      [5, 1, 'base'],
      [11, 2, 'base'],
      [0, 3, 'structure'],
    ]);
    expect(people).toEqual([
      { dx: 5, dy: 0, player_id: 'a', pinned: true },
      { dx: 11, dy: 0, player_id: null, pinned: false },
      { dx: 0, dy: 0, player_id: null, pinned: false },
    ]);
  });
});

describe('layout files', () => {
  test('come back as the tiles they were written from', () => {
    const tiles = presetTiles({ shape: 'diamond', bases: 20, gapsX: [0, 1], gapsY: [1] });
    const read = parseLayoutFile(layoutFile('Diamond 20', tiles));
    expect(read.ok).toBe(true);
    if (read.ok) {
      expect(read.name).toBe('Diamond 20');
      expect(new Set(read.tiles.map((t) => JSON.stringify(t)))).toEqual(
        new Set(tiles.map((t) => JSON.stringify(t))),
      );
    }
  });

  test('carry nobody', () => {
    expect(layoutFile('x', [base(5, 0)])).not.toContain('player');
  });

  test('are refused by name when they are not one', () => {
    expect(parseLayoutFile('{nope')).toEqual({ ok: false, error: 'not-json' });
    expect(parseLayoutFile('{"tiles": []}')).toEqual({ ok: false, error: 'not-a-layout' });
    const file = (tiles: unknown[]) =>
      JSON.stringify({ format: 'dw-hive-layout', version: 1, name: 'x', tiles });
    expect(parseLayoutFile(file([{ ...base(1.5, 0) }]))).toEqual({ ok: false, error: 'bad-tile' });
    expect(parseLayoutFile(file([{ ...base(0, 0), kind: 'castle' }]))).toEqual({
      ok: false,
      error: 'bad-tile',
    });
    expect(parseLayoutFile(file([base(0, 0), base(1, 0)]))).toEqual({
      ok: false,
      error: 'overlap',
    });
  });
});

describe('whether creating has to wait for the roster', () => {
  // An unread roster is an alliance of nobody, so every choice that reads it
  // must wait; the ones that do not must not be held up by it.
  const choice = (over: Partial<Parameters<typeof needsRoster>[0]>) =>
    needsRoster({ source: 'file', basesTyped: false, copyPeople: false, deal: false, ...over });

  test('handing out bases reads it, from any source that draws some', () => {
    for (const source of ['preset', 'template', 'map', 'copy', 'file'] as const) {
      expect(choice({ source, deal: true, basesTyped: true })).toBe(true);
    }
  });

  test('so do a preset sized by it, the map, and a copy bringing its people', () => {
    expect(choice({ source: 'preset' })).toBe(true);
    expect(choice({ source: 'map' })).toBe(true);
    expect(choice({ source: 'copy', copyPeople: true })).toBe(true);
  });

  test('a typed count, a bare copy, a shape or a file without dealing do not', () => {
    expect(choice({ source: 'preset', basesTyped: true })).toBe(false);
    expect(choice({ source: 'copy' })).toBe(false);
    expect(choice({ source: 'template' })).toBe(false);
    expect(choice({ source: 'file' })).toBe(false);
  });

  test('nor does an empty plan, dealing ticked or not', () => {
    expect(choice({ source: 'empty', deal: true })).toBe(false);
  });
});

describe('whether creating has to wait for the leave-out list', () => {
  // Before it loads the deal would treat it as empty and hand tiles to the
  // players the planners took out (Codex review on #796).
  test('dealing waits for it, from any source that draws bases', () => {
    for (const source of ['preset', 'template', 'map', 'copy', 'file'] as const) {
      expect(needsLeaveOut({ source, deal: true })).toBe(true);
    }
  });

  test('not dealing, or an empty plan, does not', () => {
    expect(needsLeaveOut({ source: 'copy', deal: false })).toBe(false);
    expect(needsLeaveOut({ source: 'empty', deal: true })).toBe(false);
  });
});
