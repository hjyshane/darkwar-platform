import { describe, expect, it } from 'vitest';
import type { GameLineup, GameMember, OwnEntry } from './data';
import {
  applyOwn,
  gameMemberId,
  memberFromGame,
  membersFromGame,
  mergeFromGame,
  prunePlan,
  squadCpOf,
  withGameHints,
} from './gameData';
import { DEFAULT_PARAMS, type Member } from './model';

const NOW = new Date('2026-12-10T16:00:00Z');
const NAMES: Record<number, string> = {
  1: 'Lan',
  2: 'Darian',
  3: 'Rosa',
  4: 'Margaret',
  5: 'Natasha',
  6: 'Cyrus',
  7: 'Francis',
  8: 'Katrina',
  9: 'Marcia',
  10: 'Noah',
  11: 'Corleone',
  12: 'Guy',
  13: 'Lucas',
  14: 'Megan',
  15: 'Tristan',
};
const name = (id: number) => NAMES[id] ?? String(id);

function lineup(ids: number[], factor: number, seen: string): GameLineup {
  return {
    heroes: ids.map((id) => ({ hero_id: id, star: 5 })),
    units: Math.round(factor * 10000),
    troop_factor: factor,
    seen_at: `${seen}T12:00:00Z`,
  };
}

const ROW: GameMember = {
  gameUid: 9100000001000580,
  name: 'Guaplee',
  cityPos: 441425,
  joinPace: 0.82,
  joinLegs: 12,
  // Four of their marches out together eight days ago: a pass now.
  maxAtOnce: 4,
  fourAtOnceAt: '2026-12-02T20:00:00Z',
  passUntil: null,
  garrison: {
    power: 3156000000,
    seenAt: '2026-12-04T10:00:00Z',
    heroes: [1, 2, 3, 4, 5].map((id) => ({ hero_id: id, star: 5 })),
  },
  lineups: [
    // Newest first, as the read gives them.
    lineup([6, 7, 8, 9, 10], 500, '2026-12-09'),
    // Shares Rosa and Lan with the garrison: it IS the garrison, re-sorted.
    lineup([1, 3, 11, 12, 13], 700, '2026-12-08'),
    lineup([11, 12, 13, 14, 15], 400, '2026-12-07'),
    // Shares Cyrus with the first squad: a hero is in one squad at a time.
    lineup([6, 11, 12, 13, 14], 300, '2026-12-01'),
    // Four heroes is a lineup; three is not.
    lineup([21, 22, 23], 800, '2026-12-06'),
  ],
};

describe('squad CP from the factor a march carries', () => {
  it('follows the fitted curve, in G', () => {
    // e^8.30 x 442^1.82 = 2.6 G: the 2026-12-10 fit at a strong squad's factor.
    expect(squadCpOf(442, DEFAULT_PARAMS)).toBeCloseTo((Math.exp(8.3) * 442 ** 1.82) / 1e9, 2);
    expect(squadCpOf(null, DEFAULT_PARAMS)).toBeNull();
    expect(squadCpOf(0, DEFAULT_PARAMS)).toBeNull();
  });
});

describe('a member from the game', () => {
  const member = memberFromGame(ROW, name, DEFAULT_PARAMS, NOW);

  it('takes the garrison from the arena deck', () => {
    expect(member.id).toBe(gameMemberId(ROW.gameUid));
    expect(member.gFull).toBe(3.156);
    expect(member.gOut).toBeCloseTo(3.156 * DEFAULT_PARAMS.outShare, 3);
    expect(member.garrisonHeroes).toEqual(['Lan', 'Darian', 'Rosa', 'Margaret', 'Natasha']);
    expect(member.garrisonSource).toBe('arena');
    expect(member.garrisonSeen).toBe('2026-12-04');
  });

  it('takes squads newest first, none sharing a hero or more than one with the garrison', () => {
    expect(member.squads.map((q) => q.heroes[0])).toEqual(['Cyrus', 'Corleone']);
    const heroes = member.squads.flatMap((q) => q.heroes);
    expect(new Set(heroes).size).toBe(heroes.length);
    expect(member.squads.every((q) => q.source === 'rally' && q.seen !== undefined)).toBe(true);
    // Strongest first; ids stay put while the heroes do.
    expect(member.squads[0]?.cp).toBeGreaterThan(member.squads[1]?.cp ?? 0);
    expect(member.squads[0]?.id).toBe(`${member.id}-6.7.8.9.10`);
  });

  it('knows the city, the pace, and a pass from four marches out at once', () => {
    expect(member.pos).toBe(441425);
    expect(member.pace).toBe(0.82);
    expect(member).toMatchObject({ maxOut: 4, maxOutSource: 'game', fourAtOnce: '2026-12-02' });
    // Four out 51 days ago: a pass then, not evidence of one now.
    const old = memberFromGame(
      { ...ROW, fourAtOnceAt: '2026-10-20T00:00:00Z', joinLegs: 0 },
      name,
      DEFAULT_PARAMS,
      NOW,
    );
    expect(old).toMatchObject({ maxOut: 3, fourAtOnce: '2026-10-20' });
    expect(old.maxOutSource).toBeUndefined();
    // No measured leg: the pace is the default's to fill.
    expect(old.pace).toBeNull();
  });

  it('takes a pass on record that still runs, and shows one that ran out', () => {
    const none = { ...ROW, maxAtOnce: 3, fourAtOnceAt: null };
    const running = memberFromGame(
      { ...none, passUntil: '2027-04-04T00:00:00Z' },
      name,
      DEFAULT_PARAMS,
      NOW,
    );
    expect(running).toMatchObject({ maxOut: 4, maxOutSource: 'game', passUntil: '2027-04-04' });
    const ended = memberFromGame(
      { ...none, passUntil: '2026-11-07T00:00:00Z' },
      name,
      DEFAULT_PARAMS,
      NOW,
    );
    expect(ended).toMatchObject({ maxOut: 3, passUntil: '2026-11-07' });
    expect(ended.maxOutSource).toBeUndefined();
    expect(ended.fourAtOnce).toBeUndefined();
  });

  it('without an arena deck, makes the strongest lineup the garrison, not a squad', () => {
    const bare = memberFromGame({ ...ROW, garrison: null }, name, DEFAULT_PARAMS, NOW);
    expect(bare.garrisonSource).toBe('rally');
    expect(bare.gFull).toBe(squadCpOf(700, DEFAULT_PARAMS));
    expect(bare.garrisonHeroes?.[0]).toBe('Lan');
    expect(bare.squads.some((q) => q.heroes.includes('Lan'))).toBe(false);
  });

  it('leaves out a member the game has shown nothing of', () => {
    const empty = { ...ROW, gameUid: 9100000002000580, garrison: null, lineups: [] };
    expect(membersFromGame([ROW, empty], name, DEFAULT_PARAMS, NOW)).toHaveLength(1);
  });
});

describe('merging the game into saved members', () => {
  const game = membersFromGame([ROW], name, DEFAULT_PARAMS, NOW);
  const saved: Member[] = [
    {
      id: 'm25',
      name: 'Guaplee (saved)',
      gameUid: ROW.gameUid,
      gFull: 3.0,
      gOut: 1.83,
      maxOut: 3,
      squads: [
        // The game saw this lineup again since.
        {
          id: 'm25s1',
          cp: 1.0,
          heroes: ['Cyrus', 'Francis', 'Katrina', 'Marcia', 'Noah'],
          source: 'siege',
          seen: '2026-11-30',
        },
        // Heroes never seen; its CP was measured. Corleone's lineup is close.
        { id: 'm25s2', cp: squadCpOf(400, DEFAULT_PARAMS) ?? 0, heroes: [] },
      ],
    },
    { id: 'm9', name: 'Gone from the game', gFull: 0.4, gOut: 0.3, maxOut: 3, squads: [] },
  ];
  const merged = mergeFromGame(saved, game);
  const guaplee = merged[0] as Member;

  it('keeps the member and squad ids a saved plan points at', () => {
    expect(guaplee.id).toBe('m25');
    expect(guaplee.name).toBe('Guaplee (saved)');
    expect(guaplee.squads.map((q) => q.id)).toEqual(['m25s1', 'm25s2']);
  });

  it('keeps an imported garrison, and takes the city, pace and pass', () => {
    expect(guaplee.gFull).toBe(3.0);
    expect(guaplee.garrisonSource).toBeUndefined();
    expect(guaplee.pos).toBe(441425);
    expect(guaplee.pace).toBe(0.82);
    expect(guaplee.maxOut).toBe(4);
  });

  it('refreshes a lineup the game saw again, and names a squad whose heroes were unknown', () => {
    expect(guaplee.squads[0]?.cp).toBe(squadCpOf(500, DEFAULT_PARAMS));
    expect(guaplee.squads[0]?.seen).toBe('2026-12-09');
    expect(guaplee.squads[1]?.heroes[0]).toBe('Corleone');
    // The measured CP stays.
    expect(guaplee.squads[1]?.cp).toBe(saved[0]?.squads[1]?.cp);
  });

  it('keeps a lineup typed by hand, and members the game no longer shows', () => {
    const typed: Member[] = [
      {
        ...(saved[0] as Member),
        squads: [{ ...(saved[0]?.squads[0] as Member['squads'][number]), cp: 9, source: 'manual' }],
      },
    ];
    expect(mergeFromGame(typed, game)[0]?.squads[0]?.cp).toBe(9);
    expect(merged.map((m) => m.id)).toEqual(['m25', 'm9']);
  });

  it('fills up to four marching squads; a squad kept home as the garrison is not one', () => {
    const full: Member[] = [
      {
        ...(saved[0] as Member),
        squads: [
          { id: 'h', cp: 2, heroes: ['Lan', 'Darian'], home: true },
          { id: 'x1', cp: 0.1, heroes: ['A1'] },
          { id: 'x2', cp: 0.1, heroes: ['A2'] },
          { id: 'x3', cp: 0.1, heroes: ['A3'] },
        ],
      },
    ];
    const squads = mergeFromGame(full, game)[0]?.squads ?? [];
    expect(squads.filter((q) => !q.home)).toHaveLength(4);
    expect(squads.at(-1)?.heroes[0]).toBe('Cyrus');
  });

  it('raises the cap on evidence of a pass, and never lowers it for want of one', () => {
    const three = { ...(game[0] as Member), maxOut: 3 as const, maxOutSource: undefined };
    expect(mergeFromGame([three], game)[0]).toMatchObject({
      maxOut: 4,
      maxOutSource: 'game',
      fourAtOnce: '2026-12-02',
    });
    // Nothing seen lately: fewer than four seen is not "no pass".
    const quiet = membersFromGame(
      [{ ...ROW, fourAtOnceAt: '2026-10-20T00:00:00Z' }],
      name,
      DEFAULT_PARAMS,
      NOW,
    );
    const four = { ...three, maxOut: 4 as const, maxOutSource: 'game' };
    expect(mergeFromGame([four], quiet)[0]).toMatchObject({ maxOut: 4, fourAtOnce: '2026-10-20' });
    expect(mergeFromGame([{ ...four, maxOutSource: undefined }], quiet)[0]?.maxOut).toBe(4);
    // An officer's 3 stands against the evidence, and so does a member's own.
    for (const source of ['manual', 'own']) {
      expect(mergeFromGame([{ ...three, maxOutSource: source }], game)[0]?.maxOut).toBe(3);
    }
  });

  it("keeps a garrison and squad CP an officer corrected over the game's reading", () => {
    const corrected: Member[] = [
      {
        ...(game[0] as Member),
        gFull: 2.9,
        gOut: 1.7,
        garrisonSource: 'manual',
        squads: (game[0] as Member).squads.map((q, i) =>
          i === 0 ? { ...q, cp: 1.234, source: 'manual' } : q,
        ),
      },
    ];
    const merged = mergeFromGame(corrected, game)[0] as Member;
    expect(merged).toMatchObject({ gFull: 2.9, gOut: 1.7, garrisonSource: 'manual' });
    expect(merged.squads[0]).toMatchObject({ cp: 1.234, source: 'manual' });
  });

  it('names a squad saved with hero numbers by its id, instead of adding it again', () => {
    const numbered = membersFromGame([ROW], String, DEFAULT_PARAMS, NOW);
    expect(numbered[0]?.squads[0]?.heroes[0]).toBe('6');
    const merged = mergeFromGame(numbered, game)[0] as Member;
    expect(merged.squads.map((q) => q.id)).toEqual(numbered[0]?.squads.map((q) => q.id));
    expect(merged.squads[0]?.heroes[0]).toBe('Cyrus');
  });

  it('refreshes a garrison that came from the game, and adds members it lacks', () => {
    const before = [{ ...(game[0] as Member), gFull: 1, garrisonSource: 'arena' }];
    expect(mergeFromGame(before, game)[0]?.gFull).toBe(3.156);
    expect(mergeFromGame([], game).map((m) => m.id)).toEqual([gameMemberId(ROW.gameUid)]);
  });

  it('drops plan entries for squads and cities that are gone', () => {
    expect(
      prunePlan({ m25s1: { A: 'm9', B: 'gone' }, gone: { A: 'm25', B: null } }, merged),
    ).toEqual({ m25s1: { A: 'm9', B: null } });
  });
});

describe("a member's own squads laid over the saved ones (0390)", () => {
  const saved: Member[] = [
    {
      id: 'm25',
      name: 'Guaplee',
      gameUid: 1001,
      gFull: 3.0,
      gOut: 1.8,
      maxOut: 3,
      maxOutSource: 'manual',
      garrisonHeroes: ['Lan'],
      garrisonSource: 'arena',
      squads: [{ id: 'm25s1', cp: 1.0, heroes: ['Cyrus'], source: 'rally' }],
    },
    { id: 'm9', name: 'Other', gameUid: 1002, gFull: 0.4, gOut: 0.3, maxOut: 3, squads: [] },
  ];
  const own: OwnEntry = {
    playerId: 'p1',
    gameUid: 1001,
    updatedAt: '2026-12-11T09:30:00Z',
    gFull: 2.7,
    gOut: null,
    maxOut: 4,
    garrisonHeroes: ['Darian', 'Lan'],
    squads: [
      { id: 'm25s1', cp: 1.4, heroes: ['Rosa'] },
      { id: 'm25-own-x', cp: 0.6, heroes: ['Lucas'], home: true },
    ],
  };

  it('takes their garrison, cap and squads, keeping what they left blank', () => {
    const [mine, other] = applyOwn(saved, [own]);
    expect(mine).toMatchObject({
      id: 'm25',
      name: 'Guaplee',
      gFull: 2.7,
      gOut: 1.8,
      maxOut: 4,
      maxOutSource: 'own',
      garrisonHeroes: ['Darian', 'Lan'],
      garrisonSource: 'own',
      garrisonSeen: '2026-12-11',
      own: '2026-12-11',
    });
    expect(mine?.squads).toEqual([
      { id: 'm25s1', cp: 1.4, heroes: ['Rosa'], source: 'own', seen: '2026-12-11' },
      {
        id: 'm25-own-x',
        cp: 0.6,
        heroes: ['Lucas'],
        home: true,
        source: 'own',
        seen: '2026-12-11',
      },
    ]);
    expect(other).toBe(saved[1]);
  });

  it('leaves the saved members alone, and ignores a character not planned for', () => {
    applyOwn(saved, [own]);
    expect(saved[0]?.gFull).toBe(3.0);
    expect(applyOwn(saved, [])).toBe(saved);
    expect(applyOwn(saved, [{ ...own, gameUid: 4242 }])).toEqual(saved);
  });
});

describe('the pass evidence from the latest game read (0390)', () => {
  const saved: Member[] = [
    { id: 'm1', name: 'A', gameUid: 1, gFull: 1, gOut: 0.5, maxOut: 4, squads: [] },
    { id: 'm2', name: 'B', gameUid: 2, gFull: 1, gOut: 0.5, maxOut: 3, squads: [] },
  ];
  const game: Member[] = [
    { ...(saved[0] as Member), fourAtOnce: '2026-12-02', passUntil: '2027-04-04', maxOut: 3 },
    { ...(saved[1] as Member) },
  ];

  it('shows it on saved members without touching the cap', () => {
    const [a, b] = withGameHints(saved, game);
    expect(a).toMatchObject({ maxOut: 4, fourAtOnce: '2026-12-02', passUntil: '2027-04-04' });
    expect(b).toBe(saved[1]);
  });

  it('leaves members alone without a game read', () => {
    expect(withGameHints(saved, null)).toBe(saved);
    expect(withGameHints(saved, [])).toBe(saved);
  });
});
