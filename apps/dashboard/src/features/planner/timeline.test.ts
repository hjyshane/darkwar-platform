import { describe, expect, it } from 'vitest';
import { type Step, type StepBook, bookKey, plan } from './plan';
import { type Target, goalsOf } from './targets';
import {
  finishTimes,
  forecast,
  incomeAmount,
  incomeForSave,
  incomeFromJson,
  moveTarget,
  readyDate,
  targetBills,
} from './timeline';

const makeTarget = (subject: string): Target => ({
  kind: 'building',
  subject,
  from: 0,
  to: 1,
  name: subject,
});
const tower = makeTarget('tower');
const lab = makeTarget('lab');
const part = (amount: number) => ({ type: 'item' as const, id: '25', amount });
function step(t: Target, amount: number, overrides: Partial<Step> = {}): Step {
  return {
    kind: t.kind,
    subject_id: t.subject,
    name: t.name,
    level: 1,
    requires: [],
    seconds: 0,
    costs: [part(amount)],
    ...overrides,
  };
}
function price(targets: Target[], steps: Step[], discount = 0) {
  const book: StepBook = new Map();
  for (const s of steps) {
    const key = bookKey(s.kind, s.subject_id);
    const track = book.get(key) ?? new Map();
    track.set(s.level, s);
    book.set(key, track);
  }
  const levels = new Map<string, number>();
  const planned = plan(goalsOf(targets).goals, book, levels);
  return targetBills({
    targets,
    planned,
    book,
    levels,
    researchLevels: levels,
    withPrereqs: true,
    buffs: { constructionSpeed: 0, researchSpeed: 0, costReduction: discount },
  });
}

describe('resource timeline', () => {
  it('allocates a shared balance once, and compares against each goal on its own', () => {
    const targets = new Map([
      ['tower', tower],
      ['lab', lab],
    ]);
    const steps = [step(tower, 70), step(lab, 60)];
    const first = forecast(price([...targets.values()], steps) ?? [], () => 80, {
      'item:25': '20',
    });
    expect(first.schedule.map((s) => [s.days, s.alone])).toEqual([
      [0, 0],
      [3, 0],
    ]);
    expect(first.materials[0]).toMatchObject({ missing: 50, days: 3, owned: 80 });
    expect(first.reserves.get('item:25')).toEqual({ owned: 80, reserve: 130 });
    const next = moveTarget(targets, 1, -1);
    expect([...targets.keys()]).toEqual(['tower', 'lab']);
    const second = forecast(price([...next.values()], steps) ?? [], () => 65, { 'item:25': '20' });
    expect(second.schedule.map((s) => [s.key, s.days, s.alone])).toEqual([
      ['building:lab', 0, 0],
      ['building:tower', 4, 1],
    ]);
  });
  it('shares prerequisites and uses the same final rounding as the existing planner', () => {
    const wood = { type: 'resource' as const, id: '25', amount: 1 };
    const steps = [
      step(tower, 0, { requires: [{ subject: 'lab', level: 1 }], costs: [part(3), wood] }),
      step(lab, 0, { costs: [part(5), wood] }),
    ];
    for (const order of [
      [tower, lab],
      [lab, tower],
    ]) {
      const goals = price(order, steps, 50);
      const f = forecast(goals ?? [], () => 0, { 'resource:25': '2', 'item:25': '2' });
      expect(f.reserves.get('item:25')?.reserve).toBe(8);
      expect(f.reserves.get('resource:25')?.reserve).toBe(1);
      expect(f.schedule.at(-1)?.days).toBe(4);
      expect(f.schedule.find((s) => s.target === tower)?.alone).toBe(4);
      expect(f.schedule.find((s) => s.target === lab)?.alone).toBe(3);
    }
  });
  it('does not predict a date for missing prices, missing stock or unfunded items', () => {
    expect(price([tower], [])).toBeNull();
    expect(price([tower], [step(tower, 40)], 110)).toBeNull();
    const stages = price([tower], [step(tower, 40)]) ?? [];
    for (const raw of ['', '0', '-1', '3.4', '1e6']) {
      const result = forecast(stages, () => 4, { 'item:25': raw });
      expect(result.schedule[0]?.days).toBeNull();
      expect(result.schedule[0]?.limits[0]?.missing).toBe(36);
    }
    expect(forecast(stages, () => null, { 'item:25': '5' }).schedule[0]?.days).toBeNull();
    expect(forecast(stages, () => 40, {}).schedule[0]?.days).toBe(0);
  });
  it('keeps same-quality chip duplicates separate and shares EXP without transferring counters into VS', () => {
    const chip: Target = { kind: 'chip', subject: '5:1', name: 'Chip A', from: 0, to: 1 };
    const stages =
      price(
        [chip, { ...chip, name: 'Chip B', subject: '5:2' }],
        [
          step(chip, 0, {
            subject_id: '5',
            costs: [
              { type: 'counter', id: 'chip_exp', amount: 100 },
              { type: 'counter', id: 'chip_duplicate:5', amount: 2 },
            ],
          }),
        ],
      ) ?? [];
    const result = forecast(
      stages,
      (m) => (m.chip === 'Chip A' ? 4 : m.chip === 'Chip B' ? 0 : 200),
      {},
    );
    expect(result.schedule.map((s) => s.days)).toEqual([0, null]);
    expect(result.materials.map((m) => m.amount)).toEqual([200, 2, 2]);
    expect(result.reserves.size).toBe(0);
  });
  it('keeps a level and a breakthrough as one dated target', () => {
    const pet: Target = { kind: 'pet', subject: '101:4', name: 'Pet', from: 20, to: 21 };
    const stages = price(
      [pet],
      [
        step(pet, 5, { subject_id: '4', level: 21 }),
        step(pet, 10, { kind: 'pet_break', subject_id: '4', level: 20 }),
      ],
    );
    expect(stages).toHaveLength(1);
    expect(stages?.[0]?.combined[0]?.amount).toBe(15);
  });
  it('round-trips only positive whole income and accepts old saved plans', () => {
    expect(incomeFromJson(undefined)).toEqual({});
    expect(incomeFromJson({ 'item:25': 'evil', 'resource:1': -4, stock: 99 })).toEqual({});
    expect(incomeAmount('1.25M')).toBe(1250000);
    expect(
      incomeFromJson(incomeForSave({ 'item:25': '1.2K', 'resource:2': '', 'item:1': '0' })),
    ).toEqual({ 'item:25': '1200' });
  });
  it('lets income accrue during a serial build, waits for reset and propagates unknown time', () => {
    const now = new Date('2027-01-01T22:00:00Z');
    expect(
      finishTimes(now, [
        { days: 0, seconds: 5 * 3600 },
        { days: 1, seconds: 3600 },
        { days: 3, seconds: 1800 },
        { days: 3, seconds: null },
        { days: 4, seconds: 0 },
      ]),
    ).toEqual(['2027-01-02 01:00', '2027-01-02 02:00', '2027-01-04 00:30', null, null]);
  });
  it('uses the server day even across a year boundary', () => {
    expect(readyDate(new Date('2027-01-01T01:59:59Z'), 1)).toBe('2027-01-01');
    expect(readyDate(new Date('2027-01-01T02:00:00Z'), 1)).toBe('2027-01-02');
    expect(readyDate(new Date('2027-01-01T02:00:00Z'), Number.MAX_SAFE_INTEGER)).toBeNull();
  });
});
