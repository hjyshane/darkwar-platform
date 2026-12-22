import { beforeEach, describe, expect, it } from 'vitest';
import type { Hero } from '../../lib/heroes';
import type { GameMember } from './data';
import { heroRows, loadEdits, parseEdits, parsePower, storeEdits, withEdit } from './heroTable';

const CATALOGUE = new Map<number, Hero>(
  [1, 2, 3, 4].map((id) => [
    id,
    { hero_id: id, name: `H${id}`, troop_class: 1, grade: 3, notes: '' },
  ]),
);
const ROW: GameMember = {
  gameUid: 1001,
  name: 'Me',
  cityPos: null,
  joinPace: null,
  joinLegs: 0,
  maxAtOnce: null,
  fourAtOnceAt: null,
  passUntil: null,
  garrison: {
    power: 9e8,
    seenAt: '2026-12-10T10:00:00Z',
    heroes: [
      { hero_id: 1, star: 5, power: 6_000_000 },
      { hero_id: 2, star: 5 },
    ],
  },
  lineups: [
    {
      heroes: [{ hero_id: 3, star: 5, power: 5_000_000 }],
      units: null,
      troop_factor: 400,
      seen_at: '2026-12-14T12:00:00Z',
    },
  ],
};

describe('a typed power', () => {
  it('is read the ways people write one', () => {
    expect(parsePower('6,103,600')).toBe(6_103_600);
    expect(parsePower('6.103.600')).toBe(6_103_600);
    expect(parsePower(' 6103600 ')).toBe(6_103_600);
    expect(parsePower('6.1M')).toBe(6_100_000);
    expect(parsePower('6,1m')).toBe(6_100_000);
    expect(parsePower('850k')).toBe(850_000);
  });

  it('is refused rather than guessed', () => {
    for (const text of ['', 'strong', '6.1', '-5', '6.1.2M', 'M']) {
      expect(parsePower(text)).toBeNull();
    }
  });
});

describe('the hero list', () => {
  const byId = (edits: Parameters<typeof heroRows>[2]) =>
    new Map(heroRows(ROW, CATALOGUE, edits).map((r) => [r.id, r]));

  it('shows a deck hero with no power as one to fill in', () => {
    const rows = byId({});
    expect(rows.size).toBe(3);
    expect(rows.get(1)).toMatchObject({ power: 6_000_000, used: true, source: 'arena' });
    expect(rows.get(2)).toMatchObject({ power: null, used: false, seen: '2026-12-10' });
    expect(rows.get(3)).toMatchObject({ used: true, source: 'rally', seen: '2026-12-14' });
  });

  it('keeps a hero that was left out, at the power it was seen with', () => {
    expect(byId({ 3: null }).get(3)).toMatchObject({ used: false, power: 5_000_000 });
  });

  it('takes a typed power for a seen hero, a deck hero and a new one', () => {
    const rows = byId({ 2: 7_000_000, 3: 5_500_000, 4: 1_000_000 });
    for (const [id, power] of [
      [2, 7_000_000],
      [3, 5_500_000],
      [4, 1_000_000],
    ] as const) {
      expect(rows.get(id)).toMatchObject({ power, used: true, source: 'manual', seen: null });
    }
  });
});

describe('the changes kept in the browser', () => {
  beforeEach(() => window.localStorage.clear());

  it('are per character and come back as they were', () => {
    storeEdits(1001, { 3: null, 4: 1_000_000 });
    expect(loadEdits(1001)).toEqual({ 3: null, 4: 1_000_000 });
    expect(loadEdits(1002)).toEqual({});
    storeEdits(1001, withEdit(withEdit(loadEdits(1001), 3, undefined), 4, undefined));
    expect(window.localStorage.length).toBe(0);
  });

  it('are dropped where they are not a power', () => {
    expect(parseEdits('{"3":"x","abc":5,"4":-1,"5":null,"6":2000}')).toEqual({ 5: null, 6: 2000 });
    expect(parseEdits('not json')).toEqual({});
    expect(parseEdits('[1]')).toEqual({});
    expect(parseEdits(null)).toEqual({});
  });
});
