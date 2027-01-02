import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routeFromHash } from '../../lib/route';
import { KillDayPage } from './KillDayPage';
import {
  type DayRecord,
  type History,
  type Opening,
  WINDOWS,
  membersOnDay,
  observedAt,
  parseHistory,
} from './history';

const mock = vi.hoisted(() => ({
  role: 'officer',
  allianceRole: 'officer',
  server: 580,
  rpc: vi.fn(),
}));
vi.mock('../../lib/useSession', () => ({
  useSession: () => ({ data: { role: mock.role, userId: 'u' } }),
}));
vi.mock('../../lib/supabase', () => ({ supabase: { rpc: mock.rpc } }));
vi.mock('../../lib/useMyAlliances', () => ({
  useActiveAlliance: () => ({
    active: { alliance_id: 'a', role: mock.allianceRole, server_id: mock.server },
  }),
}));

const first = '2026-12-26T02:05:00Z';
const unknown: Opening[] = WINDOWS.map((minutes) => ({
  minutes,
  status: 'unknown',
  at: null,
  hit: null,
  later: null,
}));
const row: DayRecord = {
  opening: unknown,
  day: '2026-12-26',
  uid: '9340000000000101',
  name: 'Bee',
  first,
  last: first,
  open: null,
  single: first,
  attacked: first,
  attacks: 1,
  alerts: [],
  shieldAlert: null,
  offlineAttacks: 0,
  firstOfflineAttack: null,
  fires: [],
};
const days = ['2026-12-26', '2026-12-19', '2026-12-12'];
const report: History = {
  server: 580,
  alerts: days.map((day) => ({
    day,
    attack: 0,
    shield: 0,
    unmatched: 0,
    first: null,
    last: null,
    viewports: 0,
    viewportFirst: null,
    viewportLast: null,
  })),
  code: 'KDH',
  alliance: 'a',
  canLog: true,
  days,
  records: [
    row,
    {
      ...row,
      uid: '9340000000000102',
      name: 'Aria',
      opening: WINDOWS.map((minutes) => ({
        minutes,
        status: 'down',
        at: '2026-12-26T02:03:20Z',
        hit: minutes > 5 ? first : null,
        later: minutes === 5 ? first : null,
      })),
      first: '2026-12-26T02:03:20Z',
      single: '2026-12-26T02:03:20Z',
      last: '2026-12-26T02:42:00Z',
      open: '2026-12-26T02:03:20Z',
      fires: [
        { estimated: true, at: first, until: '2026-12-26T02:06:30Z', offline: true, mine: false },
      ],
    },
    {
      ...row,
      day: '2026-12-19',
      opening: WINDOWS.map((minutes) => ({
        minutes,
        status: 'up',
        at: '2026-12-19T02:00:00Z',
        hit: null,
        later: null,
      })),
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
  mock.allianceRole = 'officer';
  mock.server = 580;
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
  it('checks server and the role of the currently selected alliance before loading data', () => {
    mock.server = 579;
    const rendered = draw();
    expect(screen.getByText(/server 580 only/)).toBeTruthy();
    rendered.unmount();
    mock.server = 580;
    mock.allianceRole = 'member';
    draw();
    expect(screen.getByText(/officers and admins/)).toBeTruthy();
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it('keeps only actual evidence, not guessed losses or rounded user keys', () => {
    expect(() => parseHistory(report, 'wrong-team')).toThrow();
    expect(() => parseHistory({ ...report, server: 579 }, 'a')).toThrow();
    expect(() => parseHistory({ ...report, alerts: report.alerts.slice(1) }, 'a')).toThrow();
    expect(() =>
      parseHistory({ ...report, records: [{ ...row, offlineAttacks: 2 }] }, 'a'),
    ).toThrow();
    expect(() => parseHistory({ ...report, records: [{ ...row, uid: 123 }] }, 'a')).toThrow();
    expect(() => parseHistory({ ...report, records: [row, row] }, 'a')).toThrow();
    expect(() =>
      parseHistory({ ...report, records: [{ ...row, opening: unknown.slice(1) }] }, 'a'),
    ).toThrow();
    expect(() =>
      parseHistory(
        { ...report, records: [{ ...row, opening: unknown.map((o) => ({ ...o, hit: first })) }] },
        'a',
      ),
    ).toThrow();
    const members = membersOnDay(report.records, row.day, 5);
    expect(members).toHaveLength(2);
    expect(members[0]).toMatchObject({
      name: 'Aria',
      filters: { downAttacked: true, down: true, attacked: true },
    });
    expect(members[1]).toMatchObject({
      name: 'Bee',
      filters: { downAttacked: false, unknown: true, attacked: true },
    });
  });
  it('defaults to the latest day and five minutes, and resets filters when changing days', async () => {
    draw();
    await screen.findByText('Aria');
    const select = screen.getByRole('combobox') as HTMLSelectElement;
    expect(select.value).toBe(row.day);
    expect(screen.getByRole('button', { name: '5 min' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Shield down 1' }));
    expect(screen.queryByText('Bee')).toBeNull();
    fireEvent.click(screen.getByText('Aria'));
    expect(screen.getByText('00:05:00–00:06:30')).toBeTruthy();
    expect(screen.getByText(/After the first 5 min/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '10 min' }));
    expect(screen.getByText(/Within 10 min of reset/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '15 min' }));
    expect(screen.getByText(/Within 15 min of reset/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'All 2' }));
    expect(screen.getByText('Bee')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Attacked members 2' }));
    fireEvent.change(select, { target: { value: '2026-12-19' } });
    expect(screen.queryByText('Aria')).toBeNull();
    expect(screen.getByRole('button', { name: 'Shield up 1' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'No attack recorded 1' })).toBeTruthy();
    expect(screen.getByText('Presence unknown')).toBeTruthy();
    fireEvent.change(select, { target: { value: '2026-12-12' } });
    expect(screen.getByText('No data')).toBeTruthy();
    expect(screen.getByText('No member base records')).toBeTruthy();
  });
  it('uses direct attack evidence only inside each half-open window on the selected game day', () => {
    const examples = [
      ['2026-12-26T01:59:59.999Z', false, false, false],
      ['2026-12-26T02:00:00Z', true, true, true],
      ['2026-12-26T02:04:59.999999Z', true, true, true],
      ['2026-12-26T02:05:00Z', false, true, true],
      ['2026-12-26T02:10:00Z', false, false, true],
      ['2026-12-26T02:15:00Z', false, false, false],
      ['2026-12-27T02:00:00Z', false, false, false],
    ] as const;
    for (const [attacked, ...expected] of examples) {
      const member = { ...row, attacked, first: null, last: null, single: null };
      expect(
        WINDOWS.map((minutes) => membersOnDay([member], row.day, minutes)[0]?.filters.down),
      ).toEqual(expected);
      expect(member.opening).toEqual(unknown);
    }
  });
  it('shows the first attack as shield down even if a shield was seen later, preserving both times', async () => {
    const at = '2026-12-26T02:01:43Z';
    const shielded = {
      ...row,
      attacked: '2026-12-26T02:00:04Z',
      opening: unknown.map((o) => ({ ...o, status: 'up' as const, at })),
      first: at,
      single: null,
    };
    const protectedFirst = {
      ...shielded,
      name: 'Early',
      uid: '12',
      attacked: '2026-12-26T02:03:00Z',
    };
    const noScan = {
      ...row,
      name: 'No tiles',
      uid: '13',
      first: null,
      last: null,
      single: null,
      attacked: '2026-12-26T02:00:02Z',
    };
    mock.rpc.mockResolvedValue({
      data: { ...report, records: [shielded, protectedFirst, noScan] },
      error: null,
    });
    draw();
    await screen.findByText('Bee');
    expect(screen.getByRole('button', { name: 'Shield up 1' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Shield down 2' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Shield unknown 0' })).toBeTruthy();
    expect(screen.getByText(/Map coverage in the first 5 min/).textContent).toContain('2/3');
    fireEvent.click(screen.getByRole('button', { name: 'Attacked among unshielded members 2' }));
    expect(screen.queryByText('Early')).toBeNull();
    expect(screen.getByText('No tiles')).toBeTruthy();
    expect(screen.getAllByText('Based on direct attack')).toHaveLength(2);
    const member = within(screen.getByText('Bee').closest('details') as HTMLElement);
    expect(member.getByText(/No shield at first attack/).textContent).toContain('00:00:04');
    expect(member.getByText(/Shield up on map/).textContent).toContain('00:01:43');
    expect(member.queryByText('No attack recorded')).toBeNull();
    expect(member.queryByText('Attacked after shield down')).toBeNull();
  });
  it('keeps earlier attacks in the unshielded intersection without labelling them as later hits', async () => {
    const at = '2026-12-26T02:07:00Z';
    const prior: DayRecord = {
      ...row,
      uid: '9000000000000189',
      name: 'Coral',
      first: at,
      single: at,
      open: at,
      last: '2026-12-26T02:08:00Z',
      opening: unknown.map((o) => (o.minutes === 5 ? o : { ...o, status: 'down', at })),
    };
    const shielded: DayRecord = {
      ...row,
      uid: '9000000000000190',
      name: 'Chris',
      attacks: 4,
      attacked: '2026-12-26T02:06:00Z',
      opening: unknown.map((o) => (o.minutes === 5 ? o : { ...o, status: 'up', at: first })),
    };
    const both: DayRecord = {
      ...prior,
      uid: '9000000000000191',
      name: 'Dee',
      attacks: 2,
      attacked: '2026-12-26T02:07:15Z',
      opening: prior.opening.map((o) =>
        o.minutes === 5 ? o : { ...o, hit: '2026-12-26T02:07:15Z', later: '2026-12-26T03:12:00Z' },
      ),
    };
    mock.rpc.mockResolvedValue({
      data: { ...report, records: [...report.records, prior, shielded, both] },
      error: null,
    });
    draw();
    await screen.findByText('Coral');
    expect(
      screen.getByRole('button', { name: 'Attacked among unshielded members 1' }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '10 min' }));
    expect(screen.getByRole('button', { name: 'Attacked members 5' })).toBeTruthy();
    expect(screen.getByText('9', { selector: '.kd-total b' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Shield up 1' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Shield unknown 0' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Shield down 4' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Attacked among unshielded members 4' }));
    expect(screen.queryByText('Chris')).toBeNull();
    expect(screen.getByText('Bee')).toBeTruthy();
    expect(screen.getByText('Aria')).toBeTruthy();
    const card = screen.getByText('Coral').closest('details') as HTMLElement;
    expect(within(card).getByText('Based on direct attack')).toBeTruthy();
    expect(within(card).queryByText('No attack recorded')).toBeNull();
    expect(within(card).queryByText(/Within 10 min of reset/)).toBeNull();
    const dee = screen.getByText('Dee').closest('details') as HTMLElement;
    expect(within(dee).getByText(/Within 10 min of reset/).textContent).toContain('00:07:15');
    expect(within(dee).getByText(/After the first 10 min/).textContent).toContain('01:12:00');
    fireEvent.click(screen.getByRole('button', { name: 'Attacked members 5' }));
    expect(screen.getByText('Chris')).toBeTruthy();
    expect(screen.getByText('Bee')).toBeTruthy();
  });
  it('separates sent alerts, server reads and verified member activity without retained bases', async () => {
    const day = '2026-12-12';
    const at = '2026-12-12T02:00:04Z';
    const shield = {
      kind: 'shield' as const,
      sent: at,
      at,
      beforeReset: false,
      attacks: 0,
      scouts: 0,
      rallies: 0,
    };
    const attack = {
      ...shield,
      kind: 'attack' as const,
      sent: '2026-12-12T02:04:09Z',
      at: '2026-12-12T02:04:00Z',
      attacks: 1,
      scouts: 2,
      rallies: 1,
    };
    const direct = {
      ...row,
      day,
      first: null,
      last: null,
      open: null,
      single: null,
      opening: unknown.map((o) => ({ ...o, status: 'down' as const, at, hit: attack.at })),
      attacked: attack.at,
      offlineAttacks: 1,
      firstOfflineAttack: attack.at,
      alerts: [shield, attack],
      shieldAlert: at,
    };
    const before = {
      ...direct,
      uid: '9000000000000009',
      name: 'Coral',
      opening: unknown,
      shieldAlert: null,
      attacked: null,
      attacks: 0,
      offlineAttacks: 0,
      firstOfflineAttack: null,
      alerts: [
        { ...shield, beforeReset: true, at: '2026-12-12T01:59:45Z' },
        { ...attack, attacks: 0, at: null },
      ],
    };
    const data: History = {
      ...report,
      records: [...report.records, direct, before],
      alerts: report.alerts.map((a) =>
        a.day === day
          ? {
              ...a,
              shield: 2,
              attack: 3,
              unmatched: 1,
              first: at,
              last: attack.sent,
              viewports: 11234,
              viewportFirst: '2026-12-12T02:01:53Z',
              viewportLast: '2026-12-13T01:56:48Z',
            }
          : a,
      ),
    };
    mock.rpc.mockResolvedValue({ data, error: null });
    draw();
    const select = await screen.findByRole('combobox');
    fireEvent.change(select, { target: { value: day } });
    expect(screen.getByText(/#580 · KDH/)).toBeTruthy();
    const summary = screen.getByText('Data coverage');
    fireEvent.click(summary);
    const details = summary.closest('details') as HTMLElement;
    expect(details.textContent).toContain('Discord alerts 5');
    expect(details.textContent).toContain('Unmatched alerts 1');
    expect(details.textContent).toContain('First alert 00:00:04');
    expect(details.textContent).toContain('00:01:53–23:56:48');
    expect(screen.getByText(/No member base records/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Shield down 1' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Shield unknown 1' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Attacked members 1' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'No attack recorded 1' })).toBeTruthy();
    expect(screen.queryByText('Possible fire')).toBeNull();
    expect(screen.queryByText('Reported fire')).toBeNull();
    fireEvent.click(screen.getByText('Coral'));
    const card = screen.getByText('Coral').closest('details') as HTMLElement;
    fireEvent.click(within(card).getByText('Discord alerts · 2'));
    expect(within(card).getByText('Before reset')).toBeTruthy();
    expect(within(card).getByText('Scouts 2')).toBeTruthy();
    expect(within(card).getByText('Rallies 1')).toBeTruthy();
    expect(within(card).queryByText(/Shield loss alert/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Attacked members 1' }));
    expect(screen.queryByText('Coral')).toBeNull();
    expect(screen.getByText(/Shield loss alert/)).toBeTruthy();
    expect(screen.getByText(/Offline at direct attack × 1/)).toBeTruthy();
    expect(screen.queryByText('No shield on map')).toBeNull();
  });
  it('keeps later evidence out of the first five minutes and shows the late scan', async () => {
    mock.rpc.mockResolvedValue({ data: { ...report, records: [row] }, error: null });
    draw();
    await screen.findByText('Bee');
    fireEvent.change(screen.getByRole('combobox'), { target: { value: row.day } });
    expect(screen.getByText(/Map scans 1\/1 members · 00:05/)).toBeTruthy();
    expect(screen.getByText('No reliable shield observations during this window.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Shield unknown 1' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Attacked members 1' })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Attacked among unshielded members 0' }),
    ).toBeTruthy();
    expect(screen.getByText(/Single unconfirmed scan/)).toBeTruthy();
    expect(screen.getByText(/First map scan/).textContent).toContain('00:05:00');
    fireEvent.click(screen.getByRole('button', { name: '10 min' }));
    expect(screen.getByRole('button', { name: 'Shield down 1' })).toBeTruthy();
    expect(screen.getByText('Based on direct attack')).toBeTruthy();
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
