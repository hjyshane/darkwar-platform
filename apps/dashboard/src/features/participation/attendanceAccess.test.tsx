import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { renderWithQuery } from '../../../tests/renderWithQuery';
import { type BoardCell, fetchEventBoard } from '../eventBoard/data';
import { EventDetailPanel } from './EventDetailPanel';
import { ParticipationPage } from './ParticipationPage';

vi.mock('../../lib/useSession', () => ({ useSession: () => ({ data: { role: 'member' } }) }));
vi.mock('../../lib/permissions', () => ({ usePermissions: () => ({}), isAllowed: () => false }));
vi.mock('../../lib/memberLevels', () => ({ useMemberLevels: () => ({ error: null }) }));
vi.mock('../../lib/seasons', async (original) => ({
  ...(await original<typeof import('../../lib/seasons')>()),
  useSeasons: () => ({}),
}));
vi.mock('../eventBoard/data', async (original) => ({
  ...(await original<typeof import('../eventBoard/data')>()),
  fetchEventBoard: vi.fn(async () => []),
}));
vi.mock('./data', async (original) => ({
  ...(await original<typeof import('./data')>()),
  fetchBars: async () => ({ duel: null, donation: null }),
  fetchParticipation: async () => [
    {
      player_id: 'alpha',
      current_name: 'Alpha',
      member_rank: 4,
      duel_days_read: 0,
      duel_weeks_read: 0,
      duel_total: null,
      donation_days_read: 0,
      donation_weeks_read: 0,
      donation_total: null,
      black_gold_listed: 0,
      black_gold_substitute_missed: 0,
      black_gold_played: 0,
      typed_events: { capital_clash: { held: 3, attended: 1, missed: 1, score: null } },
    },
  ],
  fetchEventKinds: async () => [
    { kind: 'frankie', label: 'Frankie', captured: true, board: 'event' },
    { kind: 'capital_clash', label: 'Capital Clash', captured: true, board: 'event' },
  ],
  useLowShare: () => 0.6,
}));

it('opens a tally without hover, reports the configured threshold and focuses the matching event', async () => {
  renderWithQuery(<ParticipationPage />);
  fireEvent.click(await screen.findByRole('tab', { name: 'Events' }));
  const picker = () => screen.getByRole('combobox', { name: 'Event' });
  expect(picker().textContent).toBe('Frankie');
  const button = screen.getByRole('button', { name: /Alpha · Capital Clash.*Below 60%/ });
  expect(button.getAttribute('aria-haspopup')).toBe('dialog');
  expect(button.tabIndex).toBe(0);
  button.focus();
  fireEvent.click(button);
  const dialog = screen.getByRole('dialog', { name: 'Alpha · Capital Clash' });
  expect(dialog.textContent).toContain('present 1, absent 1, not recorded 1');
  expect(dialog.textContent).toContain('Below 60%');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(button);
  fireEvent.click(screen.getByRole('button', { name: 'Event detail' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(picker().textContent).toBe('Capital Clash');
  expect(fetchEventBoard).toHaveBeenCalledWith(
    'capital_clash',
    expect.objectContaining({ first: expect.any(String), last: expect.any(String) }),
    expect.any(AbortSignal),
  );
  await waitFor(() => expect(document.activeElement).toBe(picker()));
});

it('shows when a filter hides the selected member and restores the row by ID', async () => {
  const base: BoardCell = {
    current_name: 'Alpha',
    member_rank: 4,
    player_id: 'a',
    event_day: '2026-12-28',
    round: 0,
    attended: true,
    damage: null,
    score: null,
    game_uid: 1,
  };
  vi.mocked(fetchEventBoard).mockResolvedValueOnce([
    base,
    { ...base, player_id: 'b', game_uid: 2, current_name: 'Beta', member_rank: 3 },
  ]);
  renderWithQuery(
    <EventDetailPanel
      choice={{ kind: 'capital_clash', day: null, playerId: 'b' }}
      kinds={[
        {
          kind: 'capital_clash',
          label: 'Capital Clash',
          captured: true,
          board: 'event',
          sort_order: 1,
          archived: false,
        },
      ]}
      onChoose={vi.fn()}
      period={{
        from: '2026-12-28T02:00:00.000Z',
        to: '2026-12-29T02:00:00.000Z',
        kind: 'custom',
        label: 'test',
      }}
    />,
  );
  const row = await screen.findByRole('rowheader', { name: 'Beta' });
  expect(row.closest('tr')?.hasAttribute('data-selected-member')).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: /R4/ }));
  expect(screen.getByText('Hidden by the current filters.')).toBeTruthy();
  expect(screen.queryByRole('rowheader', { name: 'Beta' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
  fireEvent.click(screen.getByRole('button', { name: 'Show member' }));
  expect(document.activeElement).toBe(
    screen.getByRole('rowheader', { name: 'Beta' }).closest('tr'),
  );
  expect(fetchEventBoard).toHaveBeenCalledWith(
    'capital_clash',
    { first: '2026-12-28', last: '2026-12-28' },
    expect.any(AbortSignal),
  );
});
