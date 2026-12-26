// The Merchant builder with unsaved edits: leaving asks first.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({ mayPlan: true }));

vi.mock('../../lib/useSession', () => ({
  useSession: () => ({ data: { role: 'officer', email: null, userId: 'u-1', playerId: null } }),
}));
vi.mock('../../lib/permissions', async (original) => ({
  ...(await original<typeof import('../../lib/permissions')>()),
  usePermissions: () => ({ data: { capabilities: [], grants: [] } }),
  isAllowed: () => mock.mayPlan,
}));
vi.mock('../../lib/useMyAlliances', () => ({
  useActiveAlliance: () => ({ active: { alliance_id: 'a1', server_id: 580 } }),
}));
vi.mock('../siegeSim/data', async (original) => ({
  ...(await original<typeof import('../siegeSim/data')>()),
  fetchMyPlayers: async () => [],
}));
vi.mock('./data', async (original) => {
  const read = <T,>(data: T) => ({ data, isPending: false, error: null });
  const plan = {
    planId: 'plan-1',
    level: 1,
    name: 'Tuesday',
    note: '',
    isLive: true,
    version: 3,
    editedAt: '2026-12-20T00:00:00Z',
    editedByName: null,
    deletedAt: null,
  };
  const detail = read({ version: 3, draft: { teams: [], seats: [] }, names: new Map() });
  return {
    ...(await original<typeof import('./data')>()),
    usePlans: () => read([plan]),
    usePlanDetail: () => detail,
    useCandidates: () => read([]),
    useAbsences: () => read([]),
  };
});

import { TradeShopPage } from './TradeShopPage';

afterEach(cleanup);

/** Whether closing the tab, leaving the page or switching the alliance asks. */
const leavingAsks = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

it('asks before unsaved teams are left, and not before there are any', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <TradeShopPage />
    </QueryClientProvider>,
  );
  const add = await screen.findByRole('button', { name: 'Add a team' });
  expect(leavingAsks()).toBe(false);
  fireEvent.click(add);
  expect(leavingAsks()).toBe(true);
});
