import { describe, expect, it } from 'vitest';
import { DUEL, SURVIVAL, type ScoreSource } from './guide';
import { scoreItemMapFrom } from './scoreItems';
import { type VsInput, duelMaterials, optimizeVs } from './vsPlan';

function input(key: string, points: number, owned: number, reserve = 0, per = 1): VsInput {
  return { key, points, owned, reserve, per, prepPoints: null };
}

describe('Alliance Duel optimizer', () => {
  const stock = [input('A', 100, 20, 10), input('B', 400, 3, 1)];
  it('uses 10 A and 2 B for 1,800, leaving the reserves intact', () => {
    expect(optimizeVs(0, 1_800, stock)).toEqual({
      kind: 'plan',
      duel: 1_800,
      prep: null,
      short: 0,
      excess: 0,
      rows: [
        { used: 10, left: 10, points: 1_000 },
        { used: 2, left: 1, points: 800 },
      ],
    });
    expect(optimizeVs(0, 1_900, stock)).toMatchObject({ duel: 1_800, short: 100 });
    expect(optimizeVs(100, 1_900, stock)).toMatchObject({ duel: 1_800, short: 0 });
    expect(optimizeVs(2_000, 1_900, stock)).toMatchObject({ duel: 0, short: 0, excess: 0 });
  });

  it('minimizes excess before saving the preferred item and counts both scores for one spend', () => {
    const items = [input('A', 100, 16, 6), { ...input('B', 400, 8, 3, 2), prepPoints: 33 }];
    expect(optimizeVs(0, 600, items, 'A')).toMatchObject({
      duel: 600,
      prep: 33,
      rows: [
        { used: 2, left: 14 },
        { used: 2, left: 6 },
      ],
    });
    expect(optimizeVs(0, 600, items, 'B')).toMatchObject({
      duel: 600,
      prep: 0,
      rows: [{ used: 6 }, { used: 0 }],
    });
    expect(optimizeVs(0, 1_901, items)).toMatchObject({
      duel: 1_800,
      short: 101,
      prep: 66,
      rows: [{ used: 10 }, { used: 4, left: 4 }],
    });
  });

  it('finds a non-greedy combination and handles a reserve above owned stock', () => {
    expect(
      optimizeVs(0, 15, [input('A', 10, 1), input('B', 8, 3), input('C', 1, 1, 9)]),
    ).toMatchObject({
      duel: 16,
      excess: 1,
      rows: [{ used: 0 }, { used: 2 }, { used: 0 }],
    });
    expect(optimizeVs(0, 15, [])).toMatchObject({ duel: 0, short: 15 });
  });

  it('checks every result against exhaustive enumeration of small bounded plans', () => {
    // Deterministic with varied units, caps, rates and preferred items.
    let seed = 20270101;
    function draw(n: number) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return Math.floor((seed / 2 ** 32) * n);
    }
    for (let run = 0; run < 500; run++) {
      const items = ['A', 'B', 'C'].map((key) =>
        input(key, 1 + draw(15), 2 + draw(11), draw(3), 1 + draw(3)),
      );
      const current = draw(20);
      const target = draw(130);
      const focus = draw(items.length);
      const need = Math.max(0, target - current);
      let maximum = 0;
      let best = Number.POSITIVE_INFINITY;
      let preferred = Number.POSITIVE_INFINITY;
      function enumerate(i: number, score: number, savedUse: number) {
        const item = items[i];
        if (item) {
          for (let count = 0; count * item.per <= item.owned - item.reserve; count++) {
            enumerate(
              i + 1,
              score + count * item.points,
              i === focus ? count * item.per : savedUse,
            );
          }
        } else {
          maximum = Math.max(maximum, score);
          if (score >= need && (score < best || (score === best && savedUse < preferred))) {
            best = score;
            preferred = savedUse;
          }
        }
      }
      enumerate(0, 0, 0);
      const plan = optimizeVs(current, target, items, items[focus]?.key);
      if (plan.kind !== 'plan') throw new Error('Small case exceeded limits');
      expect(plan.duel).toBe(need > maximum ? maximum : best);
      if (need <= maximum) expect(plan.rows[focus]?.used).toBe(preferred);
      expect(plan.rows.reduce((total, row) => total + row.points, 0)).toBe(plan.duel);
    }
  });

  it('handles very large inventories and refuses inexact or duplicate inputs', () => {
    const huge = input('A', 3, Number.MAX_SAFE_INTEGER);
    expect(optimizeVs(0, 900_000_000, [huge, input('B', 100, 1_000_000_000)], 'A')).toMatchObject({
      duel: 900_000_000,
      rows: [{ used: 0 }, { used: 9_000_000 }],
    });
    for (const bad of [
      { owned: -1 },
      { reserve: Number.NaN },
      { points: 1.1 },
      { per: 0 },
      { prepPoints: 0 },
    ]) {
      expect(optimizeVs(0, 100, [{ ...huge, ...bad }])).toEqual({ kind: 'invalid' });
    }
    expect(optimizeVs(0, 100, [huge, huge])).toEqual({ kind: 'invalid' });
    expect(optimizeVs(0, Number.MAX_SAFE_INTEGER, [huge])).toEqual({ kind: 'large' });
    expect(optimizeVs(0, 6, [{ ...huge, prepPoints: Number.MAX_SAFE_INTEGER }])).toEqual({
      kind: 'large',
    });
  });
});

function score(id: string, activity = DUEL, per = 1, action = 'Consume {0} gears'): ScoreSource {
  return {
    score_id: id,
    activity_id: activity,
    event_id: 'today',
    action,
    points: 50,
    per_value: per,
    sort_order: 0,
  };
}
const mapRow = (id: string, per: number | null = 1, kind = 'item') => ({
  score_id: id,
  item_ref: { kind, id: '10' },
  per,
});

describe('Duel item eligibility', () => {
  it('requires a confirmed item, rate, and the exact unit, even when the VS mark matches', () => {
    for (const rows of [[], [mapRow('1', 2)], [mapRow('1', null)], [mapRow('1', 1, 'hero')]]) {
      expect(duelMaterials([score('1')], scoreItemMapFrom(rows), 'today', null)).toEqual([]);
    }
    const mappings = scoreItemMapFrom([mapRow('1'), mapRow('2')]);
    expect(duelMaterials([score('1'), score('2')], mappings, 'today', null)).toEqual([]);
    expect(duelMaterials([score('1')], mappings, 'tomorrow', null)).toEqual([]);
    expect(duelMaterials([score('1')], mappings, 'today', null)[0]?.prep).toBeNull();
  });

  it('only pairs exact actions for the same mapped stock and unit in the active slot', () => {
    const mappings = scoreItemMapFrom([
      mapRow('1'),
      mapRow('2'),
      mapRow('3', 100),
      mapRow('4', 1, 'resource'),
    ]);
    const duel = score('1');
    const prep = { ...score('2', SURVIVAL), points: 18 };
    expect(duelMaterials([duel, prep], mappings, 'today', 'today')[0]).toMatchObject({
      key: 'item:10',
      duel,
      prep,
    });
    for (const unmatched of [
      { ...prep, action: 'Open {0} gears' },
      { ...prep, event_id: 'next' },
      score('3', SURVIVAL, 100),
      score('4', SURVIVAL),
      score('unmapped', SURVIVAL),
    ]) {
      expect(duelMaterials([duel, unmatched], mappings, 'today', 'today')[0]?.prep).toBeNull();
    }
  });
});
