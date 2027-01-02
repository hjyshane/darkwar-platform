import { describe, expect, it } from 'vitest';
import { readAmount } from '../../lib/gameAmount';
import {
  defaultForm,
  exampleForm,
  formFromJson,
  parseForm,
  resetAttempts,
  savedForm,
} from './form';

describe('T11 manual quantities', () => {
  it.each([
    ['0', 0],
    ['1,200', 1200],
    ['1 200', 1200],
    ['1.5K', 1500],
    ['1.001K', 1001],
    ['2.01K', 2010],
    ['700M', 700_000_000],
    ['1.2B', 1_200_000_000],
    ['1G', 1_000_000_000],
    ['2.01T', 2_010_000_000_000],
  ])('reads %s as a whole count', (text, expected) => expect(readAmount(text)).toBe(expected));

  it.each(['', '-1', '1.5', '1,2', '1,000,20', '0x10', 'NaN', 'Infinity', '9e20', '1Q'])(
    'rejects an ambiguous or invalid amount: %s',
    (text) => expect(readAmount(text)).toBeNull(),
  );
});

describe('T11 form to model', () => {
  it('starts with zero inventory, and does not mistake a blank input for zero', () => {
    const form = defaultForm();
    const result = parseForm(form);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.simulation.remainingHammers).toBe(766);
    expect(result.repair.totals).toEqual({ hammers: 766, medals: 35000, coins: 700_000_000 });
    expect(result.simulation.initialParts).toBe(0);
    form.amounts.parts = '';
    expect(parseForm(form)).toMatchObject({ ok: false, fields: ['parts'], reason: 'amounts' });
  });

  it('subtracts owned hammers and completed repairs exactly once', () => {
    const form = exampleForm();
    form.repairs.helmet = 1;
    form.amounts.hammers = '100';
    const result = parseForm(form);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.simulation.remainingHammers).toBe(665);
      expect(result.amounts.coins).toBe(700_000_000);
    }
  });

  it('keeps the building target and protected spare parts separate', () => {
    const result = parseForm(exampleForm());
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.simulation.buildingGoalParts).toBe(result.building.totalParts);
      expect(result.simulation.reserveParts).toBe(2000);
    }
  });

  it('treats an explicit zero next-step balance as a completed payment', () => {
    const form = defaultForm();
    const original = parseForm(form);
    form.nextRemaining.watchtower = '0';
    const partial = parseForm(form);
    expect(original.ok && partial.ok).toBe(true);
    if (original.ok && partial.ok)
      expect(original.building.totalParts - partial.building.totalParts).toBe(1500);
    form.nextRemaining.watchtower = '1501';
    expect(parseForm(form)).toMatchObject({ ok: false, reason: 'buildings' });
  });

  it('requires both an I5 watchtower and server availability for forging', () => {
    const form = defaultForm();
    form.buildings.watchtower = 4;
    const belowI5 = parseForm(form);
    expect(belowI5.ok && belowI5.simulation.workshopAvailable).toBe(false);
    form.buildings.watchtower = 5;
    form.serverOpen = false;
    const closed = parseForm(form);
    expect(closed.ok && closed.simulation.workshopAvailable).toBe(false);
  });

  it('rejects a higher heat entered before a lower heat is complete', () => {
    const form = defaultForm();
    form.amounts.yellowUsed = '1';
    expect(parseForm(form)).toMatchObject({ ok: false, reason: 'forge' });
    form.amounts.greenUsed = '20';
    expect(parseForm(form).ok).toBe(true);
  });

  it('bounds horizons and quotas before scheduling expensive work', () => {
    const form = defaultForm();
    form.amounts.deadlineResets = '53';
    expect(parseForm(form)).toMatchObject({ ok: false, fields: ['deadlineResets'] });
    form.amounts.deadlineResets = '0';
    form.amounts.greenCap = '1000000';
    expect(parseForm(form)).toMatchObject({ ok: false, fields: ['greenCap'] });
  });
});

describe('saved T11 inputs', () => {
  it('dates the same inventory separately from weekly attempts at Monday 02:00 UTC', () => {
    const form = exampleForm();
    const before = savedForm({ version: 1, form, savedAt: '2027-01-04T01:59:59.999Z' });
    const after = savedForm({ version: 1, form, savedAt: '2027-01-04T02:00:00.000Z' });
    expect(before?.week).toBe(Date.parse('2026-12-28T02:00:00.000Z'));
    expect(after?.week).toBe(Date.parse('2027-01-04T02:00:00.000Z'));
    expect(savedForm({ version: 1, form })?.week).toBeNull();
    expect(savedForm({ version: 1, form, savedAt: 'invalid' })?.week).toBeNull();
  });

  it('resets only the four usage fields and leaves the saved form intact', () => {
    const base = exampleForm();
    const used = {
      ...base,
      amounts: {
        ...base.amounts,
        greenUsed: '20',
        yellowUsed: '20',
        orangeUsed: '20',
        redUsed: '2',
      },
    };
    expect(resetAttempts(used)).toEqual(base);
    expect(used.amounts.greenUsed).toBe('20');
  });

  it('round-trips a validated form, not its calculated results', () => {
    const form = exampleForm();
    expect(formFromJson(JSON.parse(JSON.stringify({ version: 1, form })))).toEqual(form);
  });

  it.each([
    null,
    {},
    [],
    { version: 2, form: exampleForm() },
    { version: 1, form: { amounts: {} } },
  ])('rejects malformed or unknown storage versions', (value) =>
    expect(formFromJson(value)).toBeNull(),
  );

  it('validates nested values rather than trusting stored JSON', () => {
    const form = exampleForm();
    form.repairs.helmet = 6;
    expect(formFromJson({ version: 1, form })).toBeNull();
    form.repairs.helmet = 0;
    form.amounts.parts = '<script>';
    expect(formFromJson({ version: 1, form })).toBeNull();
  });
});
