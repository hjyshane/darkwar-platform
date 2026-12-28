import { describe, expect, it } from 'vitest';
import {
  BLANK_SIEGE,
  NO_WAVES,
  type SiegeInput,
  defenceOf,
  extraFor,
  holdsTo,
  powerFor,
  roundRows,
  wavesOf,
} from './calculator';

const input = (patch: Partial<SiegeInput>): SiegeInput => ({ ...BLANK_SIEGE, ...patch });
const squad = (id: string, power: number | null, out = false) => ({ id, name: id, power, out });

describe('the defence', () => {
  it('is not a number until the garrison is typed', () => {
    const d = defenceOf(input({ helpers: [{ id: 'h', name: '', power: 5e8 }] }));
    expect(d).toMatchObject({ total: null, missing: 'garrison', helpers: 5e8 });
  });

  it('is the garrison and the helpers, with every squad at home', () => {
    const d = defenceOf(
      input({
        garrison: 1e9,
        squads: [squad('a', 2e8)],
        helpers: [
          { id: 'h', name: '', power: 5e8 },
          { id: 'i', name: 'blank', power: null },
        ],
      }),
    );
    expect(d.total).toBeCloseTo(1.5e9, 0);
    expect(d.estimated).toBe(false);
  });

  it('shrinks toward the typed garrison as squads leave, by their share', () => {
    const base = { garrison: 1e9, garrisonOut: 6e8 };
    const one = defenceOf(input({ ...base, squads: [squad('a', 1e8, true), squad('b', 3e8)] }));
    expect(one.total).toBeCloseTo(9e8, 0);
    const all = defenceOf(
      input({ ...base, squads: [squad('a', 1e8, true), squad('b', 3e8, true)] }),
    );
    expect(all.total).toBeCloseTo(6e8, 0);
    expect(all.estimated).toBe(false);
  });

  it('says when what the garrison keeps is an estimate', () => {
    const d = defenceOf(input({ garrison: 1e9, squads: [squad('a', 1e8, true)] }));
    expect(d.total).toBeCloseTo(6.5e8, 0);
    expect(d.estimated).toBe(true);
  });

  it('asks for a power it needs instead of counting it as nothing', () => {
    const squads = [squad('a', 1e8, true), squad('b', null)];
    expect(defenceOf(input({ garrison: 1e9, squads })).missing).toBe('squad-power');
    const home = squads.map((s) => ({ ...s, out: false }));
    expect(defenceOf(input({ garrison: 1e9, squads: home })).total).toBeCloseTo(1e9, 0);
  });
});

describe('the round held to', () => {
  const five = wavesOf(input({ difficulty: 5 }));

  it('counts matching the full power as safe, and one less as not', () => {
    expect(holdsTo(788_000_000, five)).toEqual({ round: 21, stop: 'beaten' });
    expect(holdsTo(787_999_999, five)).toEqual({ round: 20, stop: 'beaten' });
  });

  it('knows the ends', () => {
    expect(holdsTo(1, five)).toEqual({ round: 0, stop: 'beaten' });
    expect(holdsTo(9e9, five)).toEqual({ round: 25, stop: 'end' });
  });

  it('stops at a round nobody has typed', () => {
    const waves = NO_WAVES.map((_, i) => (i < 3 ? 10 : null));
    expect(holdsTo(20, waves)).toEqual({ round: 3, stop: 'unknown' });
    expect(powerFor(3, waves)).toBe(10);
    expect(powerFor(4, waves)).toBeNull();
    expect(extraFor(4, 20, waves)).toBeNull();
  });

  it('stops at the first round that is too strong, even with weaker ones after', () => {
    const waves = [10, 50, 20];
    expect(holdsTo(30, waves)).toEqual({ round: 1, stop: 'beaten' });
    expect(extraFor(3, 30, waves)).toBe(20);
  });

  it('gives the least extra power for the round aimed at', () => {
    expect(extraFor(25, 2_000_000_000, five)).toBe(687_000_000);
    expect(extraFor(24, 2_000_000_000, five)).toBe(0);
    const defence = 2_000_000_000 + 687_000_000;
    expect(holdsTo(defence, five).round).toBe(25);
  });
});

describe('a garrison typed as exactly a round', () => {
  it('holds that round, whatever the round', () => {
    for (const difficulty of [1, 2, 3, 4, 5, 6, 7, 8]) {
      for (const [i, power] of wavesOf(input({ difficulty })).entries()) {
        const { total } = defenceOf(input({ garrison: power }));
        expect(holdsTo(total ?? 0, wavesOf(input({ difficulty }))).round).toBe(i + 1);
      }
    }
  });
});

describe('the table', () => {
  it('leaves an unknown difficulty blank rather than borrowing numbers', () => {
    const rows = roundRows(input({ difficulty: null }), 1e9);
    expect(rows).toHaveLength(25);
    expect(rows.every((r) => r.power === null && r.margin === null && r.chance === null)).toBe(
      true,
    );
    expect(rows.every((r) => r.zombies === null)).toBe(true);
  });

  it('shows the margin and the estimate beside the power', () => {
    const row = roundRows(input({ difficulty: 5 }), 788_000_000)[20];
    expect(row).toMatchObject({ round: 21, power: 788_000_000, zombies: 34000, margin: 0 });
    expect(row?.chance).toBeCloseTo(0.96, 2);
  });
});
