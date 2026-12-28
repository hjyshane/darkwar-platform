import { describe, expect, it, vi } from 'vitest';
import { BLANK_SIEGE, NO_WAVES, type SiegeInput } from './calculator';
import { siegeFromJson, siegeToJson } from './siegePlan';

vi.mock('../../lib/supabase', () => ({ supabase: {} }));

const roundTrip = (input: SiegeInput) =>
  siegeFromJson(JSON.parse(JSON.stringify(siegeToJson(input))));

describe('a stored siege calculation', () => {
  it('comes back as it was', () => {
    const input: SiegeInput = {
      difficulty: null,
      waves: NO_WAVES.map((_, i) => (i < 5 ? i * 1000 : null)),
      garrison: 1_200_000_000,
      garrisonOut: 700_000_000,
      squads: [{ id: 's1', name: 'Tanks', power: 3e8, out: true }],
      helpers: [{ id: 'h1', name: 'Ann', power: null }],
      goal: 22,
    };
    expect(roundTrip(input)).toEqual(input);
    expect(roundTrip(BLANK_SIEGE)).toEqual(BLANK_SIEGE);
    // Typed rounds survive a save made while looking at difficulty 5.
    expect(roundTrip({ ...input, difficulty: 5 }).waves).toEqual(input.waves);
  });

  it.each([null, 7, 'x', [], {}, { squads: 'no', waves: { 0: 1 }, helpers: [null, 3] }])(
    'survives %j',
    (value) => {
      const read = siegeFromJson(value);
      expect(read.waves).toHaveLength(25);
      expect(read.garrison).toBeNull();
      expect(read.goal).toBe(25);
    },
  );

  it('drops what is out of bounds', () => {
    const read = siegeFromJson({
      difficulty: 12,
      garrison: -5,
      garrisonOut: 1e300,
      goal: 99,
      squads: Array.from({ length: 500 }, () => ({ name: 'n'.repeat(500), power: '9', out: 1 })),
    });
    expect(read.difficulty).toBeNull();
    expect(read.garrison).toBeNull();
    expect(read.garrisonOut).toBeNull();
    expect(read.goal).toBe(25);
    expect(read.squads).toHaveLength(10);
    expect(read.squads[0]).toEqual({ id: 's1', name: 'n'.repeat(40), power: null, out: false });
    expect(new Set(read.squads.map((s) => s.id)).size).toBe(10);
  });
});
