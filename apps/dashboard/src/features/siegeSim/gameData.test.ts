import { describe, expect, it } from 'vitest';
import type { GameLineup, GameMember } from './data';
import {
  gameMemberId,
  memberFromGame,
  membersFromGame,
  mergeFromGame,
  prunePlan,
  squadCpOf,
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
  monthCardUntil: '2027-01-08T02:00:00Z',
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

  it('knows the city, the pace and the monthly pass', () => {
    expect(member.pos).toBe(441425);
    expect(member.pace).toBe(0.82);
    expect(member.maxOut).toBe(4);
    const lapsed = memberFromGame(
      { ...ROW, monthCardUntil: '2026-12-01T00:00:00Z', joinLegs: 0 },
      name,
      DEFAULT_PARAMS,
      NOW,
    );
    expect(lapsed.maxOut).toBe(3);
    // No measured leg: the pace is the default's to fill.
    expect(lapsed.pace).toBeNull();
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

  it("lowers the cap when the game shows the pass ended, but keeps an officer's choice", () => {
    const lapsed = membersFromGame(
      [{ ...ROW, monthCardUntil: '2026-12-01T00:00:00Z' }],
      name,
      DEFAULT_PARAMS,
      NOW,
    );
    const before = { ...(game[0] as Member), maxOut: 4 as const, maxOutSource: 'game' };
    expect(mergeFromGame([before], lapsed)[0]).toMatchObject({ maxOut: 3, maxOutSource: 'game' });
    // An imported 4 is lowered too: the pass state is newer evidence.
    expect(mergeFromGame([{ ...before, maxOutSource: undefined }], lapsed)[0]?.maxOut).toBe(3);
    // An officer's choice stands.
    const chosen = { ...before, maxOutSource: 'manual' };
    expect(mergeFromGame([chosen], lapsed)[0]?.maxOut).toBe(4);
    // No pass seen at all says nothing: the saved cap stays.
    const unseen = membersFromGame([{ ...ROW, monthCardUntil: null }], name, DEFAULT_PARAMS, NOW);
    expect(unseen[0]?.maxOutSource).toBeUndefined();
    expect(mergeFromGame([{ ...before, maxOutSource: undefined }], unseen)[0]?.maxOut).toBe(4);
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
