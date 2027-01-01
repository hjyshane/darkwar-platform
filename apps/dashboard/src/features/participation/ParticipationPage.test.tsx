import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { downloadCsv } from '../../lib/csv';
import { ParticipationPage } from './ParticipationPage';
import { fetchParticipation } from './data';

vi.mock('../../lib/useSession', () => ({ useSession: () => ({ data: { role: 'member' } }) }));
vi.mock('../../lib/permissions', () => ({ usePermissions: () => ({}), isAllowed: () => false }));
vi.mock('../../lib/memberLevels', () => ({ useMemberLevels: () => ({ error: null }) }));
vi.mock('../../lib/seasons', async (original) => ({
  ...(await original<typeof import('../../lib/seasons')>()),
  useSeasons: () => ({}),
}));
vi.mock('../../lib/csv', async (original) => ({
  ...(await original<typeof import('../../lib/csv')>()),
  downloadCsv: vi.fn(),
}));
vi.mock('./EventDetailPanel', () => ({ EventDetailPanel: () => null }));
vi.mock('./data', async (original) => ({
  ...(await original<typeof import('./data')>()),
  fetchBars: async () => ({ duel: null, donation: null }),
  fetchParticipation: vi.fn(),
  fetchEventKinds: async () => [
    { kind: 'frankie', label: 'Frankie', captured: true, board: 'event' },
  ],
  useLowShare: () => 0.8,
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(fetchParticipation).mockResolvedValue([
    {
      player_id: 'alpha',
      current_name: 'Alpha',
      game_uid: 1,
      member_rank: 4,
      duel_days_on_board: 0,
      duel_days_scored: 0,
      duel_days_over: null,
      duel_weeks_read: 0,
      duel_weeks_on_board: 0,
      duel_weeks_scored: 0,
      donation_days_on_board: 0,
      donation_days_scored: 0,
      donation_days_over: null,
      donation_weeks_read: 0,
      donation_weeks_on_board: 0,
      donation_weeks_scored: 0,
      season_levels_gained: null,
      watchtower_level: null,
      watchtower_gained: null,
      black_gold_starter_missed: 0,
      duel_total: null,
      duel_days_read: 0,
      donation_total: null,
      donation_days_read: 0,
      black_gold_listed: 0,
      black_gold_played: 0,
      black_gold_substitute_missed: 0,
      typed_events: { frankie: { held: 4, attended: 3, missed: 0, score: 230 } },
    },
  ]);
});

function openReport() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ParticipationPage />
    </QueryClientProvider>,
  );
  return screen.findByRole('button', { name: 'Export CSV' });
}

describe('participation report', () => {
  it('shows 3/3 for the Alpha fixture without an 80% warning for the unknown day', async () => {
    await openReport();
    fireEvent.click(screen.getByRole('tab', { name: 'Events' }));
    const cell = screen.getByText('3/3').closest('td');
    expect(cell?.textContent).toContain('?1');
    expect(cell?.classList.contains('growth-down')).toBe(false);
  });

  it('withholds the report and CSV until both dates are valid, even with season data cached', async () => {
    await openReport();
    fireEvent.click(screen.getByRole('tab', { name: 'Custom' }));
    const from = screen.getByLabelText('From');
    const to = screen.getByLabelText('To');
    fireEvent.change(to, { target: { value: '' } });
    vi.mocked(fetchParticipation).mockClear();
    fireEvent.change(from, { target: { value: '2026-09-30' } });
    fireEvent.change(to, { target: { value: '2026-09-29' } });
    expect(screen.getByRole('alert').textContent).toContain('Pick a start');
    expect(screen.queryByRole('button', { name: 'Export CSV' })).toBeNull();
    expect(screen.queryByText('Alpha')).toBeNull();
    expect(fetchParticipation).not.toHaveBeenCalled();
    fireEvent.change(from, { target: { value: '2026-09-28' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Export CSV' }));
    expect(fetchParticipation).toHaveBeenLastCalledWith(
      '2026-09-28T02:00:00.000Z',
      '2026-09-30T02:00:00.000Z',
      expect.anything(),
    );
    expect(downloadCsv).toHaveBeenCalledWith(
      expect.stringContaining('participation-2026-09-28_2026-09-29-'),
      expect.stringContaining('Alpha'),
    );
  });
});
