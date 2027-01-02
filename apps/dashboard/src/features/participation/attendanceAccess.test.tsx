import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { renderWithQuery } from '../../../tests/renderWithQuery';
import { fetchEventBoard } from '../eventBoard/data';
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
  expect(fetchEventBoard).toHaveBeenCalledWith('capital_clash');
  await waitFor(() => expect(document.activeElement).toBe(picker()));
});
