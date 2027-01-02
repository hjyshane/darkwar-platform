// The battle plan panel with its data layer mocked: what a member is told,
// and what an officer's save sends. Whether PostgREST answers is pgTAP's job
// (supabase/tests/331_bgb_plans_test.sql).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  role: 'member' as string,
  playerId: 'p1' as string | null,
  plans: [] as unknown[],
  team: 1,
  detail: null as unknown,
  savePlan: vi.fn(),
  createPlan: vi.fn(),
  restorePlan: vi.fn(),
  deletePlan: vi.fn(),
  detailError: null as Error | null,
  starters: [] as unknown[],
  /** What the latest read of each failed with; what was read before stays. */
  plansError: null as Error | null,
  startersError: null as Error | null,
}));

vi.mock('../../lib/supabase', () => ({ supabase: {} }));
vi.mock('../../lib/useSession', () => ({
  useSession: () => ({
    data: { role: mock.role, email: null, userId: 'u-1', playerId: mock.playerId },
  }),
}));
vi.mock('../../lib/permissions', async (original) => ({
  ...(await original<typeof import('../../lib/permissions')>()),
  usePermissions: () => ({
    data: {
      capabilities: [],
      grants: [{ role: 'officer', capability: 'hive.plan', allowed: true }],
    },
  }),
}));
vi.mock('../../lib/useMyAlliances', () => ({
  useActiveAlliance: () => ({
    active: { alliance_id: 'a1', name: 'A', code: 'A', server_id: 580, role: 'officer' },
    alliances: [],
    switchTo: () => undefined,
  }),
}));
vi.mock('../home/homeData', () => ({
  useMyBlackGold: () => ({ data: { row: { team_index: mock.team, state: 1 } } }),
}));
vi.mock('./bgbPlanData', () => ({
  usePlans: () => ({ data: mock.plans, isPending: false, error: mock.plansError }),
  usePlanDetail: () => ({
    data: mock.detail,
    isPending: mock.detail === undefined,
    error: mock.detailError,
  }),
  useStarters: () => ({
    data: {
      readAt: '2026-11-16T13:00:00Z',
      starters: mock.starters,
    },
    isPending: false,
    error: mock.startersError,
  }),
  createPlan: mock.createPlan,
  savePlan: mock.savePlan,
  makeLive: vi.fn(),
  deletePlan: mock.deletePlan,
  restorePlan: mock.restorePlan,
}));

import { BgbPlanPanel } from './BgbPlanPanel';

const livePlan = {
  planId: 'plan-1',
  teamIndex: 1,
  name: 'Sunday A',
  note: '',
  isLive: true,
  version: 3,
  editedAt: '2026-11-17T00:00:00Z',
  editedByName: 'Officer',
  deletedAt: null,
};

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = () => (
    <QueryClientProvider client={client}>
      <BgbPlanPanel />
    </QueryClientProvider>
  );
  const view = render(tree());
  return { ...view, again: () => view.rerender(tree()) };
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  mock.team = 1;
  mock.role = 'member';
  mock.playerId = 'p1';
  mock.plans = [livePlan];
  mock.plansError = null;
  mock.detailError = null;
  mock.startersError = null;
  mock.starters = [
    { playerId: 'p1', name: 'Ann', power: 9 },
    { playerId: 'p2', name: 'Ben', power: 8 },
  ];
  mock.detail = {
    version: 3,
    assignments: [
      { playerId: 'p1', playerName: 'Ann', objectiveKey: 'mil-a', role: 'hold', ordinal: 0 },
      { playerId: 'p2', playerName: 'Ben', objectiveKey: 'factory', role: '', ordinal: 1 },
    ],
  };
});

describe('BgbPlanPanel', () => {
  it('tells a member their own objective first', () => {
    show();
    expect(screen.getByText(/Your objective: Military Base A — hold/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Save plan|Saved/ })).toBeNull();
  });

  it('follows a member’s signup until they select another team', () => {
    const { again } = show();
    mock.team = 2;
    again();
    const tab = screen.getByRole('tab', { name: 'Team B' });
    expect(tab.getAttribute('aria-selected')).toBe('true');
    fireEvent.click(screen.getByRole('tab', { name: 'Team A' }));
    again();
    expect(tab.getAttribute('aria-selected')).toBe('false');
  });

  it('only calls a member unassigned after a successful detail read', () => {
    mock.detail = undefined;
    const { again } = show();
    expect(screen.getByText('Loading…')).toBeTruthy();
    expect(screen.queryByText(/no objective/)).toBeNull();
    mock.detailError = new Error('offline');
    mock.detail = null;
    again();
    expect(screen.getByRole('alert').textContent).toContain('offline');
    expect(screen.queryByText(/no objective/)).toBeNull();
    mock.detailError = null;
    again();
    expect(screen.getByText('This plan is no longer there.')).toBeTruthy();
    mock.detail = { version: 3, assignments: [] };
    again();
    expect(screen.getByText(/no objective/)).toBeTruthy();
  });

  it('labels live handouts, waits for the clipboard, and offers unsaved drafts for manual copy', async () => {
    mock.role = 'officer';
    let finish = () => {};
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const writeText = vi
      .fn()
      .mockReturnValueOnce(pending)
      .mockRejectedValueOnce(new Error('denied'));
    const descriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    try {
      show();
      const copy = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
      copy('Copy live plan v3');
      expect(writeText.mock.calls[0]?.[0]).toMatch(/^Team A · Live v3 · Sunday A/);
      expect(screen.queryByText('Copied')).toBeNull();
      await act(async () => {
        finish();
        await pending;
      });
      expect(screen.getByText('Copied')).toBeTruthy();
      fireEvent.change(screen.getByLabelText('Objective for Ben'), { target: { value: 'oil-2' } });
      expect(screen.getByText('Members see the live plan v3.')).toBeTruthy();
      expect(screen.getByText('Unsaved changes')).toBeTruthy();
      expect(screen.queryByText(/Live — members are reading this plan/)).toBeNull();
      copy('Copy draft');
      const text = (await screen.findByLabelText('Could not copy')) as HTMLTextAreaElement;
      expect(text.value).toMatch(/^Team A · Draft · Sunday A/);
      expect(text.value).toBe(writeText.mock.calls[1]?.[0]);
      await act(async () => copy('Copy live plan v3'));
      expect(writeText.mock.calls[2]?.[0]).toBe(writeText.mock.calls[0]?.[0]);
    } finally {
      if (descriptor) Object.defineProperty(navigator, 'clipboard', descriptor);
      else Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  it('says so when no plan is live', () => {
    mock.plans = [{ ...livePlan, isLive: false }];
    show();
    expect(screen.getByText(/No plan is live for this team yet/)).toBeTruthy();
  });

  it('lets an officer move a starter and saves against the version it was built from', async () => {
    mock.role = 'officer';
    mock.savePlan.mockResolvedValue(4);
    show();
    const save = screen.getByRole('button', { name: 'Saved' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText('Objective for Ben'), { target: { value: 'oil-2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }));

    await waitFor(() => expect(mock.savePlan).toHaveBeenCalledTimes(1));
    expect(mock.savePlan.mock.calls[0]?.[0]).toMatchObject({
      planId: 'plan-1',
      version: 3,
      assignments: [
        { objective_key: 'mil-a', player_id: 'p1', role: 'hold', ordinal: 0 },
        { objective_key: 'oil-2', player_id: 'p2', role: '', ordinal: 1 },
      ],
    });
  });
});

describe('BgbPlanPanel with unsaved edits', () => {
  /** A mutation starts a moment after its click: wait before saying it did not. */
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

  /** Whether closing the tab, leaving the page or switching the alliance asks. */
  const leavingAsks = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

  it('asks before they are left, and not before there are any', () => {
    mock.role = 'officer';
    show();
    expect(leavingAsks()).toBe(false);
    fireEvent.change(screen.getByLabelText('Objective for Ben'), { target: { value: 'oil-2' } });
    expect(leavingAsks()).toBe(true);
    fireEvent.change(screen.getByLabelText('Objective for Ben'), { target: { value: 'factory' } });
    expect(leavingAsks()).toBe(false);
  });

  it('does not ask over somebody who only dropped off the signup list', () => {
    mock.role = 'officer';
    mock.detail = {
      version: 3,
      assignments: [
        { playerId: 'gone', playerName: 'Cid', objectiveKey: 'oil-2', role: '', ordinal: 0 },
      ],
    };
    show();
    expect(screen.getByRole('button', { name: 'Save plan' })).toBeTruthy();
    expect(leavingAsks()).toBe(false);
  });

  it('does not ask over a starter who drops off while the untouched plan is open', () => {
    mock.role = 'officer';
    const { again } = show();
    mock.starters = mock.starters.slice(0, 1);
    again();
    expect(leavingAsks()).toBe(false);
  });

  const other = { ...livePlan, planId: 'plan-2', name: 'Spare', isLive: false };
  const gone = {
    ...other,
    planId: 'plan-3',
    name: 'Old',
    deletedAt: '2026-11-18T00:00:00Z',
  };
  const picker = () => screen.getByRole('combobox', { name: 'Plan' }) as HTMLSelectElement;
  const moveBen = () =>
    fireEvent.change(screen.getByLabelText('Objective for Ben'), { target: { value: 'oil-2' } });

  it('keeps the plan, the team and the edits when the answer is no', async () => {
    mock.role = 'officer';
    mock.plans = [livePlan, other, gone];
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    show();
    moveBen();

    fireEvent.change(picker(), { target: { value: 'plan-2' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Team B' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start a new plan' }));
    fireEvent.click(screen.getByRole('button', { name: 'Restore' }));
    await settle();

    expect(confirm).toHaveBeenCalledTimes(4);
    expect(picker().value).toBe('plan-1');
    expect(screen.getByRole('tab', { name: 'Team A' }).getAttribute('aria-selected')).toBe('true');
    expect(mock.createPlan).not.toHaveBeenCalled();
    expect(mock.restorePlan).not.toHaveBeenCalled();
    expect(leavingAsks()).toBe(true);

    // The team already open drops nothing.
    fireEvent.click(screen.getByRole('tab', { name: 'Team A' }));
    expect(confirm).toHaveBeenCalledTimes(4);
  });

  it('opens the other plan on a yes, and without a question when nothing was changed', () => {
    mock.role = 'officer';
    mock.plans = [livePlan, other];
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    show();
    fireEvent.change(picker(), { target: { value: 'plan-2' } });
    expect(picker().value).toBe('plan-2');
    expect(confirm).not.toHaveBeenCalled();
    moveBen();
    fireEvent.change(picker(), { target: { value: 'plan-1' } });
    expect(picker().value).toBe('plan-1');
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(leavingAsks()).toBe(false);
  });

  it('stays on the plan being edited when somebody makes another one live', () => {
    mock.role = 'officer';
    mock.plans = [livePlan, other];
    const { again } = show();
    moveBen();
    mock.plans = [
      { ...livePlan, isLive: false },
      { ...other, isLive: true },
    ];
    again();
    expect(picker().value).toBe('plan-1');
    expect(leavingAsks()).toBe(true);
  });

  it('keeps the edits when a later read of the plans or the signup list fails', () => {
    mock.role = 'officer';
    const { again } = show();
    moveBen();
    mock.plansError = new Error('offline');
    mock.startersError = new Error('no list');
    mock.detailError = new Error('gone dark');
    again();
    expect(leavingAsks()).toBe(true);
    // Kept, and said: the list may be missing what was just made.
    expect(screen.getByText('Could not load plans: offline')).toBeTruthy();
    expect(screen.getByText('Could not load the signup list: no list')).toBeTruthy();
    expect(screen.getByText('Could not load the plan: gone dark')).toBeTruthy();
  });

  it('opens the other team on a yes', () => {
    mock.role = 'officer';
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    show();
    moveBen();
    const teamB = screen.getByRole('tab', { name: 'Team B' });
    fireEvent.click(teamB);
    expect(teamB.getAttribute('aria-selected')).toBe('true');
    expect(leavingAsks()).toBe(false);
  });

  it.each([
    ['Start a new plan', mock.createPlan, 'plan-4'],
    ['Restore', mock.restorePlan, 'plan-3'],
  ] as const)('%s opens that plan on a yes', async (button, write, planId) => {
    mock.role = 'officer';
    mock.plans = [livePlan, other, gone];
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    write.mockImplementation(async () => {
      mock.plans = [livePlan, other, { ...other, planId, name: 'Arrived' }];
      return planId;
    });
    show();
    moveBen();
    fireEvent.click(screen.getByRole('button', { name: button }));
    await waitFor(() => expect(picker().value).toBe(planId));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(leavingAsks()).toBe(false);
  });

  it('says that a delete takes the unsaved edits too', () => {
    mock.role = 'officer';
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Delete this plan' }));
    expect(screen.queryByText('Your unsaved edits will be lost.')).toBeNull();
    moveBen();
    expect(screen.getByText('Your unsaved edits will be lost.')).toBeTruthy();
  });

  it('stays on the plan opened after a delete when another one is made live', async () => {
    mock.role = 'officer';
    mock.plans = [livePlan, other];
    const third = { ...other, planId: 'plan-5', name: 'Third' };
    const { again } = show();
    fireEvent.click(screen.getByRole('button', { name: 'Delete this plan' }));
    fireEvent.click(screen.getByRole('button', { name: /^Delete Sunday A/ }));
    await settle();
    // The list is read again only after the delete.
    mock.plans = [other, third];
    again();
    expect(picker().value).toBe('plan-2');
    moveBen();
    mock.plans = [other, { ...third, isLive: true }];
    again();
    expect(picker().value).toBe('plan-2');
    expect(leavingAsks()).toBe(true);
  });

  const locked = () => screen.getByLabelText('Objective for Ben').closest('[inert]') !== null;

  it('keeps the edits when somebody else deletes the plan, and saves them once it is back', async () => {
    mock.role = 'officer';
    mock.plans = [livePlan, other];
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { again } = show();
    moveBen();
    mock.plans = [{ ...livePlan, isLive: false, deletedAt: '2026-12-26T00:00:00Z' }, other];
    mock.detail = null;
    again();

    expect(picker().value).toBe('plan-1');
    expect(leavingAsks()).toBe(true);
    expect(screen.getByText(/Nothing on it can be saved until it is restored/)).toBeTruthy();
    const save = () => screen.getByRole('button', { name: 'Save plan' }) as HTMLButtonElement;
    expect(save().disabled).toBe(true);

    mock.restorePlan.mockImplementation(async () => {
      mock.plans = [{ ...livePlan, isLive: false }, other];
    });
    fireEvent.click(screen.getByRole('button', { name: 'Restore it' }));
    await settle();
    again();
    expect(mock.restorePlan.mock.calls[0]?.[0]).toBe('plan-1');
    expect(confirm).not.toHaveBeenCalled();
    expect(leavingAsks()).toBe(true);
    expect(save().disabled).toBe(false);
  });

  it('moves on from a plan deleted here, though the list still has it for a moment', async () => {
    mock.role = 'officer';
    mock.plans = [livePlan, other];
    const { again } = show();
    fireEvent.click(screen.getByRole('button', { name: 'Delete this plan' }));
    fireEvent.click(screen.getByRole('button', { name: /^Delete Sunday A/ }));
    await settle();
    expect(picker().value).toBe('plan-2');
    mock.plans = [{ ...livePlan, isLive: false, deletedAt: '2026-12-26T00:00:00Z' }, other];
    again();
    expect(picker().value).toBe('plan-2');
    expect(screen.queryByText(/Nothing on it can be saved/)).toBeNull();
  });

  it.each([
    ['Start a new plan', mock.createPlan],
    ['Restore', mock.restorePlan],
    ['Save plan', mock.savePlan],
  ] as const)(
    'takes no edits while "%s" is on its way, which would lose them',
    async (name, write) => {
      mock.role = 'officer';
      mock.plans = [livePlan, other, gone];
      vi.spyOn(window, 'confirm').mockReturnValue(true);
      let fail: (error: Error) => void = () => undefined;
      write.mockImplementation(
        () =>
          new Promise((_, reject) => {
            fail = reject;
          }),
      );
      show();
      moveBen();
      expect(locked()).toBe(false);
      fireEvent.click(screen.getByRole('button', { name }));
      await settle();
      expect(locked()).toBe(true);
      await act(async () => fail(new Error('offline')));
      await settle();
      expect(locked()).toBe(false);
      expect(leavingAsks()).toBe(true);
    },
  );

  it('says why a plan could not be read at all', () => {
    mock.role = 'officer';
    mock.detail = undefined;
    mock.detailError = new Error('gone dark');
    show();
    expect(screen.getByText('Could not load the plan: gone dark')).toBeTruthy();
  });

  it('says a failed restore beside the plan it was for', async () => {
    mock.role = 'officer';
    mock.plans = [livePlan, other, gone];
    mock.restorePlan.mockRejectedValue(new Error('offline'));
    const { again } = show();
    fireEvent.click(screen.getByRole('button', { name: 'Restore' }));
    await screen.findByText('offline');
    mock.plans = [{ ...livePlan, isLive: false, deletedAt: '2026-12-26T00:00:00Z' }, other, gone];
    again();
    const notice = screen.getByText(/Nothing on it can be saved/).closest('[role="alert"]');
    expect(notice?.textContent).not.toContain('offline');
    expect(screen.getByText('offline')).toBeTruthy();
  });
});
