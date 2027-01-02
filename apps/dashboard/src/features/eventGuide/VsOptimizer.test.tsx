import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { replaceHash } from '../../lib/useHash';
import type { EventGuide } from './data';
import { DUEL, SURVIVAL, type ScoreSource } from './guide';
import { scoreItemMapFrom } from './scoreItems';

const theme = {
  activity_id: DUEL,
  event_id: 'D',
  day: 2,
  name: 'Duel',
  name_ko: null,
  min_day_score: 1_800,
  min_week_score: null,
};
function score(id: string, points: number): ScoreSource {
  return {
    activity_id: DUEL,
    event_id: 'D',
    score_id: id,
    action: `Use {0} ${id}`,
    per_value: 1,
    points,
    sort_order: 0,
  };
}
const guide: EventGuide = {
  themes: [theme],
  calendar: [{ activity_id: SURVIVAL, day: 2, slot: 2, event_id: 'P' }],
  scores: [
    score('A', 100),
    score('B', 400),
    score('X', 1000),
    { ...score('A', 20), score_id: 'P-A', activity_id: SURVIVAL, event_id: 'P' },
  ],
};

const mappings = scoreItemMapFrom([
  { score_id: 'A', item_ref: { kind: 'item', id: '1' }, per: 1 },
  { score_id: 'B', item_ref: { kind: 'item', id: '2' }, per: 1 },
  { score_id: 'P-A', item_ref: { kind: 'item', id: '1' }, per: 1 },
]);
vi.mock('./guideData', () => ({
  useScoreItems: () => ({ data: mappings, isPending: false, error: null }),
  useRefCatalogue: () => ({
    data: {
      catalogue: {
        names: new Map([
          ['item:1', 'Alloy'],
          ['item:2', 'Plans'],
        ]),
      },
    },
  }),
}));
vi.mock('../../components/shell/useShellNav', () => ({ useNow: () => new Date() }));

import { VsOptimizer } from './VsOptimizer';

const stock = new Map([
  ['item:1', { owned: 20, reserve: 10 }],
  ['item:2', { owned: 3, reserve: 1 }],
]);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-22T06:30:00Z'));
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '#/');
  vi.useRealTimers();
});

const material = (name: string) => within(screen.getByRole('group', { name }));
const change = (input: HTMLElement, value: string) =>
  fireEvent.change(input, { target: { value } });

describe('VS optimizer in Game guide and Planner', () => {
  it('opens on demand and reacts to targets, preferred items, invalid input and personal rates', () => {
    render(<VsOptimizer guide={guide} />);
    expect(screen.queryByLabelText('Target Duel score')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'VS resource optimizer' }));
    expect(screen.queryByText('Use 1 X')).toBeNull();
    const a = material('Alloy');
    const b = material('Plans');
    change(a.getByLabelText('Have'), '20');
    change(a.getByLabelText('Keep for later'), '10');
    change(b.getByLabelText('Have'), '3');
    change(b.getByLabelText('Keep for later'), '1');
    expect(a.getByText('Use 10')).toBeTruthy();
    expect(b.getByText('Use 2')).toBeTruthy();
    expect(screen.getByText(/Alliance Duel \+1,800 · Survival Preparedness \+200/)).toBeTruthy();
    change(screen.getByLabelText('Target Duel score'), '1,900');
    expect(screen.getByText('At most 1,800 points. Still short by 100.')).toBeTruthy();
    expect(a.queryByText('Use 10')).toBeNull();
    change(screen.getByLabelText('Current Duel score'), '1.5K');
    fireEvent.click(b.getByRole('button', { name: 'Save first' }));
    expect(a.getByText('Use 4')).toBeTruthy();
    change(a.getByLabelText('Alliance Duel · Points per 1'), '200');
    change(a.getByLabelText('Survival Preparedness · Points per 1'), '35');
    expect(a.getByText('Use 2')).toBeTruthy();
    expect(screen.getByText(/Alliance Duel \+400 · Survival Preparedness \+70/)).toBeTruthy();
    change(a.getByLabelText('Have'), '0.01');
    expect(a.getByLabelText('Have').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText(/Use whole amounts/)).toBeTruthy();
    expect(a.queryByText('Use 2')).toBeNull();
  });

  it('opens and focuses the optimizer when the palette jumps from the same page', () => {
    window.history.replaceState(null, '', '#/event-guide');
    render(<VsOptimizer guide={guide} />);
    act(() => replaceHash('#/event-guide?vs=1'));
    const toggle = screen.getByRole('button', { name: 'VS resource optimizer' });
    expect(document.activeElement).toBe(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    change(screen.getByLabelText('Target Duel score'), '1234');
    fireEvent.click(toggle);
    expect(window.location.hash).toBe('#/event-guide');
    act(() => replaceHash('#/event-guide?vs=1'));
    expect((screen.getByLabelText('Target Duel score') as HTMLInputElement).value).toBe('1234');
  });

  it('keeps a cleared plan reserve and requires an informed preview of an explicit override', () => {
    const linked = new Map([['item:1', { owned: 20, reserve: 10 }]]);
    render(<VsOptimizer guide={guide} stock={linked} goalFor={() => 'Field Rations'} />);
    const alloy = material('Alloy');
    const keep = alloy.getByLabelText('Keep for later') as HTMLInputElement;
    expect(screen.getByText('Based on entered stock · 1 of 2 items')).toBeTruthy();
    expect(material('Plans').getByText('Not entered')).toBeTruthy();
    change(keep, '');
    expect(screen.getByText('At most 1,000 points. Still short by 800.')).toBeTruthy();
    expect(alloy.queryByText('Use 18')).toBeNull();
    fireEvent.blur(keep);
    expect(keep.value).toBe('10');
    change(keep, '0');
    expect(screen.getByRole('alert').textContent).toContain('8 Alloy');
    expect(screen.getByRole('alert').textContent).toContain('Field Rations');
    expect(alloy.queryByText('Use 18')).toBeNull();
    fireEvent.click(alloy.getByRole('button', { name: 'Preview anyway' }));
    expect(alloy.getByText('Use 18')).toBeTruthy();
    expect(material('Plans').queryByText('Use 0')).toBeNull();
    change(screen.getByLabelText('Target Duel score'), '1700');
    expect(alloy.queryByText('Use 17')).toBeNull();
    fireEvent.click(alloy.getByRole('button', { name: 'Restore plan reserve · 10' }));
    expect(keep.value).toBe('10');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('uses plan stock once, refreshes reserves and drops stale slot points', () => {
    const before = window.location.href;
    const { rerender } = render(<VsOptimizer guide={guide} stock={stock} />);
    expect(material('Alloy').getByText('Use 10')).toBeTruthy();
    expect(material('Plans').getByText('Use 2')).toBeTruthy();
    expect(screen.getByText(/Survival Preparedness \+200/)).toBeTruthy();
    vi.setSystemTime(new Date('2026-12-22T10:00:00Z'));
    rerender(<VsOptimizer guide={guide} stock={stock} />);
    expect(screen.queryByText(/Survival Preparedness/)).toBeNull();
    expect(material('Alloy').getByText('Use 10')).toBeTruthy();
    const updated = new Map(stock).set('item:1', { owned: 20, reserve: 21 });
    rerender(<VsOptimizer guide={guide} stock={updated} />);
    expect(screen.getByText('Reserve exceeds stock. None available.')).toBeTruthy();
    expect(screen.getByText('At most 800 points. Still short by 1,000.')).toBeTruthy();
    expect(window.location.href).toBe(before);
    expect(stock.get('item:1')).toEqual({ owned: 20, reserve: 10 });
  });

  it('does not invent a rate when the guide has no matching mapped score', () => {
    render(<VsOptimizer guide={{ ...guide, scores: [score('X', 1000)] }} stock={stock} />);
    expect(screen.getByText(/No confirmed item units/)).toBeTruthy();
    expect(screen.queryByLabelText('Target Duel score')).toBeNull();
  });

  it('does not use an old Duel on Sunday', () => {
    vi.setSystemTime(new Date('2026-12-27T09:00:00Z'));
    render(<VsOptimizer guide={guide} stock={stock} />);
    expect(screen.getByText('No Alliance Duel on Sunday.')).toBeTruthy();
  });
});
