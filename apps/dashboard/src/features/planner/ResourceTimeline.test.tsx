import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FIXTURES, SESSION } from '../../dev/fixtures';
import { PlannerPage } from './PlannerPage';

const id = '11111111-1111-4111-8111-111111113411';
const address = `#/planner?plan=${id}`;

function open(hidden = false) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { staleTime: Number.POSITIVE_INFINITY, retry: false, refetchOnMount: false },
    },
  });
  for (const [key, value] of FIXTURES) client.setQueryData(key, value);
  client.setQueryData(['session'], { ...SESSION, role: 'member' });
  client.setQueryData(['tab-visibility'], new Map([['eventGuide|member', !hidden]]));
  window.history.replaceState(null, '', address);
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
    expect(timeline.getByText('All goals · 2027-01-03 · 2 d')).toBeTruthy();
    fireEvent.click(timeline.getByRole('button', { name: /Move up · Field Rations/ }));
    expect(timeline.getAllByRole('listitem')[0]?.textContent).toContain('Field Rations');
    expect(
      (timeline.getByLabelText('Precision Part · Daily income') as HTMLInputElement).value,
    ).toBe('100');
    fireEvent.click(timeline.getByRole('button', { name: /Plan VS spending/ }));
    const stock = within(await timeline.findByRole('group', { name: 'Titanium Alloy' }));
    expect((stock.getByLabelText('Have') as HTMLInputElement).value).toBe('20');
    expect((stock.getByLabelText('Keep for later') as HTMLInputElement).value).toBe('10');
    expect(window.location.hash).toBe(address);
    fireEvent.change(income, { target: { value: '1.5' } });
    expect(timeline.getByRole('alert').textContent).toContain('whole amount');
    expect(
      (screen.getByRole('button', { name: 'Save changes' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(timeline.queryByText('VS resource optimizer')).toBeNull();
  });
  it('honours the role’s hidden guide tab in the planner too', async () => {
    open(true);
    const timeline = within(await screen.findByRole('region', { name: 'Resource timeline' }));
    expect(timeline.queryByRole('button', { name: /Plan VS spending/ })).toBeNull();
  });
});
