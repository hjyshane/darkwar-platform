// The page's two test files share this: what is mocked, the plans, and the ways
// into the page. Import it before anything that imports the page.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { CapturePlanPage } from './CapturePlanPage';
import type { CapturePlan, PlanDetail } from './data';

const mocks = vi.hoisted(() => ({
  role: 'officer',
  mayPlan: true,
  plans: { data: [] as unknown[], isPending: false, error: null as Error | null },
  detail: { data: undefined as unknown, isPending: false, error: null as Error | null },
  seasons: { data: [] as unknown[], isPending: false, error: null as Error | null },
  createPlan: vi.fn(),
  copyPlan: vi.fn(),
  makeLive: vi.fn(),
  deletePlan: vi.fn(),
  restorePlan: vi.fn(),
  savePlan: vi.fn(),
  fetchMyPlayers: vi.fn(),
  roster: { data: [] as unknown[] | undefined, error: null as Error | null },
}));

vi.mock('./ragnarokSites.json', async (original) =>
  (await import('./fewSites.kit')).fewSites(await original()),
);
vi.mock('./data', async (original) => ({
  ...(await original<typeof import('./data')>()),
  usePlans: () => mocks.plans,
  usePlanDetail: () => mocks.detail,
  createPlan: mocks.createPlan,
  copyPlan: mocks.copyPlan,
  makeLive: mocks.makeLive,
  deletePlan: mocks.deletePlan,
  restorePlan: mocks.restorePlan,
  savePlan: mocks.savePlan,
}));
vi.mock('../../lib/useSession', () => ({
  useSession: () => ({ data: { role: mocks.role, userId: 'u1' } }),
}));
vi.mock('../siegeSim/data', async (original) => ({
  ...(await original<typeof import('../siegeSim/data')>()),
  fetchMyPlayers: mocks.fetchMyPlayers,
}));
vi.mock('../../lib/permissions', () => ({
  usePermissions: () => ({ data: { grants: [] } }),
  isAllowed: () => mocks.mayPlan,
}));
vi.mock('../../lib/useMyAlliances', () => ({
  useActiveAlliance: () => ({ active: { alliance_id: 'a1' } }),
}));
vi.mock('../../lib/seasons', async (original) => ({
  ...(await original<typeof import('../../lib/seasons')>()),
  useSeasons: () => mocks.seasons,
}));
vi.mock('../hive/hiveFormations', () => ({ useAssignableMembers: () => mocks.roster }));

const DAY = 86_400_000;
export const season = (id: number, days: number) => ({
  id,
  name: `Season ${id}`,
  startsAt: new Date(Date.now() + days * DAY).toISOString(),
  endsAt: null,
  buildings: [],
});

export function plan(planId: string, name: string, over: Partial<CapturePlan> = {}): CapturePlan {
  return {
    planId,
    name,
    seasonId: 5,
    camp: 1,
    isLive: false,
    version: 1,
    editedAt: '2026-12-20T00:00:00Z',
    editedByName: 'Mira',
    deletedAt: null,
    ...over,
  };
}

export const DETAIL: PlanDetail = {
  version: 1,
  draft: {
    name: 'Opening',
    seasonId: 5,
    camp: 1,
    steps: [{ siteId: 7, day: 1, takenBy: 'us', groups: [], people: ['p1'] }],
    groupOf: new Map(),
  },
  names: new Map(),
};

/** The same plan, still naming somebody who is not on the roster. */
export const WITH_DEPARTED: PlanDetail = {
  ...DETAIL,
  draft: {
    ...DETAIL.draft,
    steps: [{ siteId: 7, day: 1, takenBy: 'us', groups: [], people: ['p1', 'gone'] }],
  },
};

export function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const page = () => (
    <QueryClientProvider client={client}>
      <CapturePlanPage />
    </QueryClientProvider>
  );
  const view = render(page());
  /** Renders again, as a refetch that changed what a hook returns would. */
  return { ...view, client, again: () => view.rerender(page()) };
}

/** The list the page reads from now on. */
export function listed(...data: CapturePlan[]) {
  mocks.plans = { data, isPending: false, error: null };
}

/** `data` appears only when the page re-reads the list, as after a write; the
 * read takes a moment, so the page renders before it lands. */
export function onReread(view: ReturnType<typeof show>, ...data: CapturePlan[]) {
  return vi.spyOn(view.client, 'invalidateQueries').mockImplementation(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
    listed(...data);
    act(view.again);
  });
}

export const openPlan = () => (screen.getByLabelText('Plan') as HTMLSelectElement).value;
export const choose = (planId: string) =>
  fireEvent.change(screen.getByLabelText('Plan'), { target: { value: planId } });

export const tab = (name: string) => screen.getByRole('tab', { name });
export const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;

/** Every test starts from here. */
export function reset() {
  mocks.role = 'officer';
  mocks.mayPlan = true;
  mocks.fetchMyPlayers.mockReset().mockResolvedValue([{ playerId: 'p1', gameUid: 1, name: 'Kim' }]);
  mocks.roster = {
    data: [{ playerId: 'p1', name: 'Kim', power: 1, hqLevel: 30, memberRank: 2 }],
    error: null,
  };
  mocks.plans = {
    data: [
      plan('one', 'Opening', { isLive: true }),
      plan('two', 'Fallback', { camp: 3 }),
      plan('old', 'Scrapped', { deletedAt: '2026-12-21T00:00:00Z' }),
    ],
    isPending: false,
    error: null,
  };
  mocks.detail = { data: DETAIL, isPending: false, error: null };
  mocks.seasons = { data: [season(4, -30), season(5, 60)], isPending: false, error: null };
  for (const write of [mocks.makeLive, mocks.deletePlan, mocks.restorePlan]) {
    write.mockReset().mockResolvedValue(undefined);
  }
  mocks.createPlan.mockReset().mockResolvedValue('new');
  mocks.savePlan.mockReset().mockResolvedValue(2);
  mocks.copyPlan.mockReset().mockResolvedValue('new');
}

export { mocks };
