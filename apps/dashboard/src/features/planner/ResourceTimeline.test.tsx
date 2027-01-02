import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FIXTURES, SESSION } from '../../dev/fixtures';
import { PlannerPage } from './PlannerPage';
import { type SavedPlan, fetchPlans, savePlan } from './plans';

vi.mock('./plans', async (original) => ({
  ...(await original<typeof import('./plans')>()),
  savePlan: vi.fn(),
  fetchPlans: vi.fn(),
}));

const id = '11111111-1111-4111-8111-111111113411';
const address = `#/planner?plan=${id}`;

function open(hidden = false, location = address) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { staleTime: Number.POSITIVE_INFINITY, retry: false, refetchOnMount: false },
    },
  });
  for (const [key, value] of FIXTURES) client.setQueryData(key, value);
  client.setQueryData(['session'], { ...SESSION, role: 'member' });
  client.setQueryData(['tab-visibility'], new Map([['eventGuide|member', !hidden]]));
  window.history.replaceState(null, '', location);
  render(
    <QueryClientProvider client={client}>
      <PlannerPage />
    </QueryClientProvider>,
  );
  return client;
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-01-01T14:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  window.history.replaceState(null, '', '#/');
  vi.useRealTimers();
});

describe('saved plan to VS', () => {
  it('reorders two goals without losing income and passes only one balance for the shared material', async () => {
    open();
    const timeline = within(await screen.findByRole('region', { name: 'Resource timeline' }));
    const income = timeline.getByLabelText('Precision Part · Daily income');
    expect(timeline.getByText('174')).toBeTruthy();
    fireEvent.change(income, { target: { value: '100' } });
    expect(timeline.getByText('All materials ready').textContent).toContain('2027-01-03 · 2 d');
    expect(timeline.getByText('Last goal complete').textContent).toContain('2027-01-18 21:49');
    fireEvent.click(timeline.getByRole('button', { name: /Move up · Field Rations/ }));
    expect(timeline.getAllByRole('listitem')[0]?.textContent).toContain('Field Rations');
    expect(timeline.getByText('All materials ready').textContent).toContain('2027-01-03 · 2 d');
    expect(timeline.getByText('Last goal complete').textContent).toContain('2027-01-20 09:27');
    expect(timeline.getByText('Compared with previous order · +35 h 38 min')).toBeTruthy();
    expect(
      (timeline.getByLabelText('Precision Part · Daily income') as HTMLInputElement).value,
    ).toBe('100');
    fireEvent.click(timeline.getByRole('button', { name: /Plan VS spending/ }));
    const stock = within(await timeline.findByRole('group', { name: 'Titanium Alloy' }));
    expect((stock.getByLabelText('Have') as HTMLInputElement).value).toBe('20');
    expect((stock.getByLabelText('Keep for later') as HTMLInputElement).value).toBe('10');
    expect(window.location.hash).toBe(address);
    fireEvent.change(stock.getByLabelText('Keep for later'), { target: { value: '0' } });
    expect(timeline.getByRole('alert').textContent).toContain('Field Rations');
    fireEvent.change(stock.getByLabelText('Keep for later'), { target: { value: '10' } });
    fireEvent.change(timeline.getByLabelText('Current Duel score'), { target: { value: '700' } });
    fireEvent.change(timeline.getByLabelText('Target Duel score'), { target: { value: '1300' } });
    fireEvent.change(stock.getByLabelText('Alliance Duel · Points per 1'), {
      target: { value: '200' },
    });
    expect(stock.getByText('Use 3')).toBeTruthy();
    fireEvent.click(timeline.getByRole('button', { name: /Plan VS spending/ }));
    expect(timeline.queryByRole('group', { name: 'Titanium Alloy' })).toBeNull();
    fireEvent.click(timeline.getByRole('button', { name: /Plan VS spending/ }));
    expect(stock.getByText('Use 3')).toBeTruthy();
    fireEvent.change(income, { target: { value: '1.5' } });
    expect(timeline.getByRole('alert').textContent).toContain('whole amount');
    expect(
      (screen.getByRole('button', { name: 'Save changes' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(timeline.queryByRole('group', { name: 'Titanium Alloy' })).toBeNull();
    fireEvent.change(income, { target: { value: '100' } });
    expect(timeline.getByRole('group', { name: 'Titanium Alloy' }).textContent).toContain('Use 3');
    expect((timeline.getByLabelText('Current Duel score') as HTMLInputElement).value).toBe('700');
  });
  it('saves near the income inputs, marks changed choices and protects navigation until reverted', async () => {
    const client = open();
    const saved = client.getQueryData<SavedPlan[]>(['planner-plans'])?.[0];
    if (!saved) throw new Error('Missing test plan');
    const timeline = within(await screen.findByRole('region', { name: 'Resource timeline' }));
    const income = timeline.getByLabelText('Precision Part · Daily income');
    const asks = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    expect(asks()).toBe(false);
    fireEvent.change(income, { target: { value: '100' } });
    expect(asks()).toBe(true);
    const updated = { ...saved, income: { 'item:253042': '100' } };
    vi.mocked(savePlan).mockResolvedValue(updated);
    vi.mocked(fetchPlans).mockResolvedValue([updated]);
    fireEvent.click(timeline.getByRole('button', { name: /Save changes to/ }));
    await waitFor(() => expect(timeline.getByText('Saved')).toBeTruthy());
    expect(asks()).toBe(false);
    fireEvent.change(income, { target: { value: '55' } });
    expect(timeline.getByText('Unsaved changes')).toBeTruthy();
    expect(screen.queryByText(/Saved. It is under/)).toBeNull();
    expect(asks()).toBe(true);
    fireEvent.change(income, { target: { value: '100' } });
    expect(timeline.getByText('Saved')).toBeTruthy();
    expect(asks()).toBe(false);
    fireEvent.click(timeline.getByRole('button', { name: /Move up · Field Rations/ }));
    expect(asks()).toBe(true);
  });
  it('compares the saved payload with edits made while the request was pending', async () => {
    const client = open();
    const saved = client.getQueryData<SavedPlan[]>(['planner-plans'])?.[0];
    if (!saved) throw new Error('Missing test plan');
    const timeline = within(await screen.findByRole('region', { name: 'Resource timeline' }));
    const income = timeline.getByLabelText('Precision Part · Daily income') as HTMLInputElement;
    const saved100 = { ...saved, income: { 'item:253042': '100' } };
    let finish!: (result: SavedPlan) => void;
    vi.mocked(savePlan).mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    vi.mocked(fetchPlans).mockResolvedValue([saved100]);
    fireEvent.change(income, { target: { value: '100' } });
    fireEvent.click(timeline.getByRole('button', { name: /Save changes to/ }));
    await waitFor(() => expect(savePlan).toHaveBeenCalledOnce());
    fireEvent.change(income, { target: { value: '55' } });
    finish(saved100);
    await waitFor(() => expect(timeline.getByText('Unsaved changes')).toBeTruthy());
    expect(income.value).toBe('55');
    expect(timeline.getByText('All materials ready').textContent).toContain('2027-01-05');
    expect(screen.queryByText(/Saved. It is under/)).toBeNull();
  });
  it('opens a new timeline search on the target picker and offers saved plans', async () => {
    open(false, '#/planner?timeline=1');
    expect(await screen.findByText(/Choose a target below/)).toBeTruthy();
    expect(screen.getByRole('link', { name: /My account/ })).toBeTruthy();
  });
  it('honours the role’s hidden guide tab in the planner too', async () => {
    open(true);
    const timeline = within(await screen.findByRole('region', { name: 'Resource timeline' }));
    expect(timeline.queryByRole('button', { name: /Plan VS spending/ })).toBeNull();
  });
});
