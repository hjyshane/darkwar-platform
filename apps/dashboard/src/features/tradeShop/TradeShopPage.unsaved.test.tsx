// The Merchant builder with unsaved edits: leaving asks first, and so does
// choosing another plan or shop level.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  mayPlan: true,
  plans: [] as unknown[],
  plansError: null as Error | null,
  detail: null as unknown,
  detailError: null as Error | null,
  deletePlan: vi.fn(),
  createPlan: vi.fn(),
  restorePlan: vi.fn(),
  savePlan: vi.fn(),
}));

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
  return {
    ...(await original<typeof import('./data')>()),
    usePlans: () => ({ ...read(mock.plans), error: mock.plansError }),
    usePlanDetail: () => ({ ...read(mock.detail), error: mock.detailError }),
    useCandidates: () => read([]),
    useAbsences: () => read([]),
    createPlan: mock.createPlan,
    restorePlan: mock.restorePlan,
    deletePlan: mock.deletePlan,
    savePlan: mock.savePlan,
  };
});

import { TradeShopPage } from './TradeShopPage';

const plan = {
  planId: 'plan-1',
  level: 1,
  name: 'Tuesday',
  note: '',
  isLive: true,
  version: 3,
  editedAt: '2026-12-20T00:00:00Z',
  editedByName: null,
  deletedAt: null as string | null,
};
const spare = { ...plan, planId: 'plan-2', name: 'Spare', isLive: false };
const old = { ...spare, planId: 'plan-3', name: 'Old', deletedAt: '2026-12-21T00:00:00Z' };

beforeEach(() => {
  mock.plans = [plan, spare, old];
  mock.detail = { version: 3, draft: { teams: [], seats: [] }, names: new Map() };
  mock.detailError = null;
  mock.deletePlan.mockReset().mockResolvedValue(undefined);
  mock.plansError = null;
  mock.savePlan.mockReset().mockResolvedValue(4);
  mock.createPlan.mockReset().mockResolvedValue('plan-4');
  mock.restorePlan.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** A mutation starts a moment after its click: wait before saying it did not. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

/** Whether closing the tab, leaving the page or switching the alliance asks. */
const leavingAsks = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = () => (
    <QueryClientProvider client={client}>
      <TradeShopPage />
    </QueryClientProvider>
  );
  const view = render(tree());
  return { client, again: () => view.rerender(tree()) };
}

const picker = () => screen.getByRole('combobox', { name: 'Plan' }) as HTMLSelectElement;
const levels = () => within(screen.getByRole('tablist', { name: 'Shop level' }));
const openLevel = () => levels().getByRole('tab', { selected: true });
const otherLevel = () => levels().getAllByRole('tab', { selected: false })[0] as HTMLElement;

it('asks before unsaved teams are left, and not before there are any', async () => {
  show();
  const add = await screen.findByRole('button', { name: 'Add a team' });
  expect(leavingAsks()).toBe(false);
  fireEvent.click(add);
  expect(leavingAsks()).toBe(true);
});

it('keeps the plan, the level and the edits when the answer is no', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Add a team' }));
  const level = openLevel().textContent;

  fireEvent.change(picker(), { target: { value: 'plan-2' } });
  fireEvent.click(otherLevel());
  fireEvent.click(screen.getByRole('button', { name: 'Start a new plan' }));
  fireEvent.click(screen.getByRole('button', { name: 'Restore' }));
  await settle();

  expect(confirm).toHaveBeenCalledTimes(4);
  expect(picker().value).toBe('plan-1');
  expect(openLevel().textContent).toBe(level);
  expect(mock.createPlan).not.toHaveBeenCalled();
  expect(mock.restorePlan).not.toHaveBeenCalled();
  expect(leavingAsks()).toBe(true);

  // The level already open drops nothing.
  fireEvent.click(openLevel());
  expect(confirm).toHaveBeenCalledTimes(4);
});

it('opens the other plan on a yes', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Add a team' }));
  fireEvent.change(picker(), { target: { value: 'plan-2' } });
  expect(picker().value).toBe('plan-2');
  expect(leavingAsks()).toBe(false);
});

it('asks nothing between plans and levels when nothing was changed', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  show();
  await screen.findByRole('button', { name: 'Add a team' });
  fireEvent.change(picker(), { target: { value: 'plan-2' } });
  expect(picker().value).toBe('plan-2');
  const next = otherLevel();
  fireEvent.click(next);
  expect(next.getAttribute('aria-selected')).toBe('true');
  expect(confirm).not.toHaveBeenCalled();
});

it('keeps the edits when a later read of the plan list fails', async () => {
  const { again } = show();
  fireEvent.click(await screen.findByRole('button', { name: 'Add a team' }));
  mock.plansError = new Error('offline');
  mock.detailError = new Error('gone dark');
  again();
  expect(leavingAsks()).toBe(true);
  // Kept, and said: the list may be missing what was just made.
  expect(screen.getByText('Could not load plans: offline')).toBeTruthy();
  expect(screen.getByText('Could not load the plan: gone dark')).toBeTruthy();
});

it('opens the other level on a yes', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Add a team' }));
  const next = otherLevel();
  fireEvent.click(next);
  expect(next.getAttribute('aria-selected')).toBe('true');
  expect(leavingAsks()).toBe(false);
});

it.each([
  ['Start a new plan', mock.createPlan, 'plan-4'],
  ['Restore', mock.restorePlan, 'plan-3'],
] as const)('%s opens that plan on a yes', async (button, write, planId) => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  write.mockImplementation(async () => {
    mock.plans = [plan, spare, { ...spare, planId, name: 'Arrived' }];
    return planId;
  });
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Add a team' }));
  fireEvent.click(screen.getByRole('button', { name: button }));
  await waitFor(() => expect(picker().value).toBe(planId));
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(leavingAsks()).toBe(false);
});

it('says that a delete takes the unsaved edits too', async () => {
  show();
  const add = await screen.findByRole('button', { name: 'Add a team' });
  fireEvent.click(screen.getByRole('button', { name: 'Delete plan' }));
  expect(screen.queryByText('Your unsaved edits will be lost.')).toBeNull();
  fireEvent.click(add);
  expect(screen.getByText('Your unsaved edits will be lost.')).toBeTruthy();
});

it('asks before taking the version somebody else saved', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const { again, client } = show();
  fireEvent.click(await screen.findByRole('button', { name: 'Add a team' }));
  mock.detail = { version: 4, draft: { teams: [], seats: [] }, names: new Map() };
  client.setQueryData(['tradeWar', 'detail', 'plan-1'], mock.detail);
  again();
  fireEvent.click(screen.getByRole('button', { name: 'Load their version' }));
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(leavingAsks()).toBe(true);
  confirm.mockReturnValue(true);
  fireEvent.click(screen.getByRole('button', { name: 'Load their version' }));
  expect(leavingAsks()).toBe(false);
});

it('stays on the plan opened after a delete when another one is made live', async () => {
  const { again } = show();
  fireEvent.click(await screen.findByRole('button', { name: 'Delete plan' }));
  fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
  await settle();
  // The list is read again only after the delete.
  mock.plans = [spare, { ...spare, planId: 'plan-5', name: 'Third' }];
  again();
  expect(picker().value).toBe('plan-2');
  fireEvent.click(screen.getByRole('button', { name: 'Add a team' }));
  mock.plans = [spare, { ...spare, planId: 'plan-5', name: 'Third', isLive: true }];
  again();
  expect(picker().value).toBe('plan-2');
  expect(leavingAsks()).toBe(true);
});

/** Whether the plan on screen can be edited at the moment. */
const locked = () =>
  screen.getByRole('button', { name: 'Add a team', hidden: true }).closest('[inert]') !== null;

it('keeps the edits when somebody else deletes the plan, and saves them once it is back', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const { again } = show();
  fireEvent.click(await screen.findByRole('button', { name: 'Add a team' }));
  mock.plans = [{ ...plan, isLive: false, deletedAt: '2026-12-26T00:00:00Z' }, spare];
  mock.detail = null;
  again();

  expect(picker().value).toBe('plan-1');
  expect(leavingAsks()).toBe(true);
  expect(screen.getByText(/Nothing on it can be saved until it is restored/)).toBeTruthy();
  const save = () => screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
  expect(save().disabled).toBe(true);
  expect((screen.getByRole('button', { name: 'Delete plan' }) as HTMLButtonElement).disabled).toBe(
    true,
  );

  // It comes back under the draft, so nothing is dropped and nothing asks.
  mock.restorePlan.mockImplementation(async () => {
    mock.plans = [{ ...plan, isLive: false }, spare];
  });
  fireEvent.click(screen.getByRole('button', { name: 'Restore it' }));
  await settle();
  again();
  expect(mock.restorePlan.mock.calls[0]?.[0]).toBe('plan-1');
  expect(confirm).not.toHaveBeenCalled();
  expect(screen.queryByText(/Nothing on it can be saved/)).toBeNull();
  expect(leavingAsks()).toBe(true);
  expect(save().disabled).toBe(false);
});

it('moves on from a plan deleted here, though the list still has it for a moment', async () => {
  const { again } = show();
  fireEvent.click(await screen.findByRole('button', { name: 'Delete plan' }));
  fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
  await settle();
  expect(picker().value).toBe('plan-2');
  mock.plans = [{ ...plan, isLive: false, deletedAt: '2026-12-26T00:00:00Z' }, spare];
  again();
  expect(picker().value).toBe('plan-2');
  expect(screen.queryByText(/Nothing on it can be saved/)).toBeNull();
});

it.each([
  ['Start a new plan', mock.createPlan],
  ['Restore', mock.restorePlan],
  ['Save', mock.savePlan],
] as const)(
  'takes no edits while "%s" is on its way, which would lose them',
  async (name, write) => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    let fail: (error: Error) => void = () => undefined;
    write.mockImplementation(
      () =>
        new Promise((_, reject) => {
          fail = reject;
        }),
    );
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Add a team' }));
    // A team needs a server to be saved; it is given the alliance's own.
    expect(locked()).toBe(false);
    fireEvent.click(screen.getByRole('button', { name }));
    await settle();
    expect(write).toHaveBeenCalledTimes(1);
    expect(locked()).toBe(true);
    await act(async () => fail(new Error('offline')));
    await settle();
    expect(locked()).toBe(false);
    expect(leavingAsks()).toBe(true);
  },
);

it('says a failed restore beside the plan it was for', async () => {
  mock.restorePlan.mockRejectedValue(new Error('offline'));
  const { again } = show();
  fireEvent.click(await screen.findByRole('button', { name: 'Restore' }));
  await screen.findByText('offline');
  mock.plans = [{ ...plan, isLive: false, deletedAt: '2026-12-26T00:00:00Z' }, spare, old];
  again();
  const notice = screen.getByText(/Nothing on it can be saved/).closest('[role="alert"]');
  expect(notice?.textContent).not.toContain('offline');
  expect(screen.getByText('offline')).toBeTruthy();
});
