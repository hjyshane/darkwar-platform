// The season screen with its data layer mocked: which server's ranking it asks
// for, and what it says when that server has none. The two rankings used to
// show whichever account opened them last, anywhere — an ACE (579) reader got
// another group's Soul Stone board beside 580's influence board.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  serverId: 579,
  community: false,
  allianceBoard: vi.fn(),
  playerBoard: vi.fn(),
}));

vi.mock('../../lib/supabase', () => ({ supabase: {} }));
vi.mock('../../lib/useSession', () => ({
  useSession: () => ({ data: { role: mock.community ? 'community' : 'member' } }),
}));
vi.mock('../../lib/useMyAlliances', () => ({
  useActiveAlliance: () => ({
    active: mock.community
      ? null
      : {
          alliance_id: `a-${mock.serverId}`,
          name: 'Ace',
          code: 'ACE',
          server_id: mock.serverId,
          role: 'member',
        },
    alliances: [],
    switchTo: () => undefined,
  }),
}));
vi.mock('../../lib/seasons', async (original) => ({
  ...(await original<typeof import('../../lib/seasons')>()),
  useSeasons: () => ({ data: undefined }),
}));
vi.mock('../../lib/seasonBuildingAlert', async (original) => ({
  ...(await original<typeof import('../../lib/seasonBuildingAlert')>()),
  useSeasonBuildingAlert: () => ({ data: undefined }),
}));
vi.mock('./buildings', async (original) => ({
  ...(await original<typeof import('./buildings')>()),
  fetchBuildingGrid: () => new Promise(() => undefined),
}));
vi.mock('./boards', async (original) => ({
  ...(await original<typeof import('./boards')>()),
  fetchAllianceScoreBoard: mock.allianceBoard,
  fetchPlayerForceBoard: mock.playerBoard,
}));

import { SeasonPanel } from './SeasonPanel';

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <SeasonPanel />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mock.serverId = 579;
  mock.community = false;
  mock.allianceBoard.mockReset().mockResolvedValue([]);
  mock.playerBoard.mockReset().mockResolvedValue([]);
});

describe('the season for a community account', () => {
  it("opens on server 580's ranking and leaves out our members' buildings", async () => {
    mock.community = true;
    show();
    await waitFor(() => expect(mock.allianceBoard).toHaveBeenCalledWith(580));
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Soul Stone',
      'Influence',
    ]);
  });
});

describe('the season rankings', () => {
  it("asks for the Soul Stone board from the viewed alliance's server", async () => {
    show();
    fireEvent.click(screen.getByRole('tab', { name: 'Soul Stone' }));
    await waitFor(() => expect(mock.allianceBoard).toHaveBeenCalledWith(579));
  });

  it("asks for the influence board from the viewed alliance's server", async () => {
    mock.serverId = 580;
    show();
    fireEvent.click(screen.getByRole('tab', { name: 'Influence' }));
    await waitFor(() => expect(mock.playerBoard).toHaveBeenCalledWith(580));
  });

  it("says the server has no capture rather than showing another server's board", async () => {
    show();
    fireEvent.click(screen.getByRole('tab', { name: 'Influence' }));
    expect(
      await screen.findByText(
        'This ranking has not been captured on server 579 yet. Open it in the game on an account there and it appears here.',
      ),
    ).toBeTruthy();
    // Not the "captured last season" message: there is no capture at all.
    expect(screen.queryByText(/the season before/)).toBeNull();
  });
});
