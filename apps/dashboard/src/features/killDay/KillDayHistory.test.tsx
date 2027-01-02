import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routeFromHash } from '../../lib/route';
import { KillDayPage } from './KillDayPage';
import { type DayRecord, type History, byMember, observedAt, parseHistory } from './history';

const mock = vi.hoisted(() => ({ role: 'officer', rpc: vi.fn() }));
vi.mock('../../lib/useSession', () => ({
  useSession: () => ({ data: { role: mock.role, userId: 'u' } }),
}));
vi.mock('../../lib/supabase', () => ({ supabase: { rpc: mock.rpc } }));
vi.mock('../../lib/useMyAlliances', () => ({
  useActiveAlliance: () => ({ active: { alliance_id: 'a' } }),
}));

const first = '2026-12-26T02:05:00Z';
const row: DayRecord = {
  day: '2026-12-26',
  uid: '9340000000000101',
  name: 'Bee',
  first,
  last: first,
  open: null,
  single: first,
  attacked: first,
  attacks: 1,
  fires: [],
};
const report: History = {
  code: 'KDH',
  alliance: 'a',
  canLog: true,
  days: ['2026-12-26', '2026-12-19', '2026-12-12'],
  records: [
    row,
    {
      ...row,
      uid: '9340000000000102',
      name: 'Aria',
      last: '2026-12-26T02:42:00Z',
      open: first,
      fires: [
        { estimated: true, at: first, until: '2026-12-26T02:06:30Z', offline: true, mine: false },
      ],
    },
    {
      ...row,
      day: '2026-12-19',
      first: '2026-12-19T02:00:00Z',
      last: '2026-12-19T03:00:00Z',
      single: null,
      attacked: null,
      attacks: 0,
      fires: [
        {
          estimated: false,
          at: '2026-12-19T02:35:00Z',
          until: '2026-12-19T02:35:00Z',
          offline: null,
          mine: false,
        },
      ],
    },
  ],
};

function draw() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <KillDayPage history />
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  mock.role = 'officer';
  mock.rpc.mockReset().mockImplementation(async (name: string) => ({
    data: name === 'kill_day_history' ? report : true,
    error: null,
  }));
});
afterEach(cleanup);

describe('kill day history', () => {
  it('has its own radar address, gated even when entered directly', () => {
    expect(routeFromHash('#/kill-day/history')).toBe('killDay');
    for (const role of ['member', 'community', 'viewer']) {
      mock.role = role;
      const rendered = draw();
      expect(screen.getByText(/officers and admins/)).toBeTruthy();
      expect(mock.rpc).not.toHaveBeenCalled();
      rendered.unmount();
    }
  });
  it('keeps only actual evidence, not guessed losses or rounded user keys', () => {
    expect(() => parseHistory(report, 'wrong-team')).toThrow();
    expect(() => parseHistory({ ...report, records: [{ ...row, uid: 123 }] }, 'a')).toThrow();
    const members = byMember(report.records);
    expect(members).toHaveLength(2);
    expect(members.find((m) => m.name === 'Aria')).toMatchObject({
      signal: 1,
      fire: 0,
      possibleOffline: 1,
      offline: 0,
      first: 1,
      open: 1,
    });
    expect(members.find((m) => m.name === 'Bee')).toMatchObject({
      signal: 0,
      fire: 1,
      possibleOffline: 0,
      offline: 0,
      first: 0,
      open: 0,
      attacked: 1,
    });
  });
  it('switches between people and days and never hides the coverage of other dates', async () => {
    draw();
    await screen.findByText('Aria');
    expect(screen.getByText(/Map coverage · 2\/3/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Offline during possible fire/ }));
    expect(screen.queryByText('Bee')).toBeNull();
    fireEvent.click(screen.getByText('Aria'));
    expect(screen.getByText('00:05:00–00:06:30')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^All\s*2$/ }));
    const select = screen.getByRole('combobox');
    fireEvent.change(select, { target: { value: '2026-12-19' } });
    expect(screen.queryByText('Aria')).toBeNull();
    expect(screen.getByText('Presence unknown')).toBeTruthy();
    expect(within(select).getByRole('option', { name: '2026-12-26' })).toBeTruthy();
    fireEvent.change(select, { target: { value: '2026-12-12' } });
    expect(screen.getByText('No data')).toBeTruthy();
    expect(screen.getByText(/Map coverage · 0\/1/)).toBeTruthy();
  });
  it('leaves shield totals unknown when every member was scanned only once', async () => {
    mock.rpc.mockResolvedValue({ data: { ...report, records: [row] }, error: null });
    draw();
    await screen.findByText('Bee');
    fireEvent.change(screen.getByRole('combobox'), { target: { value: row.day } });
    expect(screen.getByText(/Map scans 1\/1 members · 00:05/)).toBeTruthy();
    const total = screen.getByRole('button', { name: /No shield during kill day/ });
    expect(total.hasAttribute('disabled')).toBe(true);
    expect(total.textContent).toContain('—');
    expect(screen.getByText(/Single unconfirmed scan/)).toBeTruthy();
  });
  it('records only the selected player and server day, and refetches', async () => {
    expect(observedAt('2026-12-26', '24:00')).toBeNull();
    expect(observedAt('2026-12-26', '00:00')).toBe('2026-12-26T02:00:00.000Z');
    draw();
    fireEvent.click(await screen.findByText('Aria'));
    const card = screen.getByText('Aria').closest('details') as HTMLElement;
    fireEvent.click(within(card).getByText('Report a fire you saw'));
    const input = within(card).getByLabelText('server time, UTC−2');
    fireEvent.change(input, { target: { value: '23:59:20' } });
    fireEvent.click(within(card).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(mock.rpc).toHaveBeenCalledWith('record_kill_day_fire', {
        p_alliance: 'a',
        p_game_uid: '9340000000000102',
        p_remove: false,
        p_seen_at: '2026-12-27T01:59:20.000Z',
      }),
    );
    await waitFor(() =>
      expect(mock.rpc.mock.calls.filter(([k]) => k === 'kill_day_history')).toHaveLength(2),
    );
  });
  it('treats a missing migration separately from an empty kill day', async () => {
    mock.rpc.mockResolvedValue({ error: { code: 'PGRST202' }, data: null });
    draw();
    expect(await screen.findByText('This page is not switched on yet.')).toBeTruthy();
  });
});
