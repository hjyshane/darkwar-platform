// The editor's test files share this: what is mocked, the plans, and the ways
// into the editor. Import it before anything that imports the editor.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { vi } from 'vitest';
import type { AssignableMember } from '../../lib/hiveFormation';
import { PlanEditor } from './PlanEditor';
import type { Step } from './checks';
import type { CapturePlan, PlanDetail } from './data';

const mocks = vi.hoisted(() => ({
  detail: { data: undefined as unknown, isPending: false, error: null as Error | null },
  roster: {
    data: [] as AssignableMember[] | undefined,
    error: null as Error | null,
  },
  savePlan: vi.fn(),
  copyText: vi.fn(),
}));

vi.mock('./ragnarokSites.json', async (original) =>
  (await import('./fewSites.kit')).fewSites(await original()),
);
vi.mock('./data', async (original) => ({
  ...(await original<typeof import('./data')>()),
  usePlanDetail: () => mocks.detail,
  savePlan: mocks.savePlan,
}));
vi.mock('../hive/hiveFormations', () => ({ useAssignableMembers: () => mocks.roster }));

/** Two Lv.1 outposts of camp 1's base, next to each other. */
export const FIRST = 1046;
export const SECOND = 1047;
export const UNKNOWN = 7;

export const season = (id: number, startsAt: string | null, endsAt: string | null = null) => ({
  id,
  name: `Season ${id}`,
  startsAt,
  endsAt,
  buildings: [],
});
export const SEASONS = [
  season(3, '2020-01-06T02:00:00Z', '2020-03-09T02:00:00Z'),
  season(4, '2021-01-04T02:00:00Z', '2021-03-08T02:00:00Z'),
  season(5, '2099-04-06T02:00:00Z'),
];

export const PLAN: CapturePlan = {
  planId: 'one',
  name: 'Opening',
  seasonId: 5,
  camp: 1,
  isLive: false,
  version: 1,
  editedAt: '2026-12-20T00:00:00Z',
  editedByName: 'Mira',
  deletedAt: null,
};

export const step = (siteId: number, over: Partial<Step> = {}): Step => ({
  siteId,
  day: 1,
  takenBy: 'us',
  groups: [],
  people: [],
  ...over,
});

export function detailOf(steps: readonly Step[], version = 1, seasonId = 5): PlanDetail {
  return {
    version,
    draft: { name: 'Opening', seasonId, camp: 1, steps, groupOf: new Map() },
    names: new Map([['gone', 'Old Hand']]),
  };
}

export function loaded(data: PlanDetail) {
  mocks.detail = { data, isPending: false, error: null };
}

export function show(first: Partial<ComponentProps<typeof PlanEditor>> = {}) {
  let props = first;
  const client = new QueryClient();
  const onUnsaved = vi.fn();
  const editor = () => (
    <QueryClientProvider client={client}>
      <PlanEditor
        onUnsaved={onUnsaved}
        plan={PLAN}
        readOnly={false}
        seasons={SEASONS}
        tab="plan"
        {...props}
      />
    </QueryClientProvider>
  );
  const view = render(editor());
  /** Renders again, with any props that changed since. */
  const again = (more: Partial<ComponentProps<typeof PlanEditor>> = {}) => {
    props = { ...props, ...more };
    view.rerender(editor());
  };
  return { ...view, client, onUnsaved, again };
}

export const tap = (view: ReturnType<typeof show>, siteId: number) => {
  const mark = view.container.querySelector(`[data-site="${siteId}"]`);
  if (!mark) throw new Error(`no mark for ${siteId}`);
  fireEvent.click(mark);
};
export const button = (name: string | RegExp) =>
  screen.getByRole('button', { name }) as HTMLButtonElement;
export const rows = () =>
  within(screen.getByRole('list', { name: 'Capture order' }))
    .queryAllByRole('listitem')
    .map((item) => item.querySelector('.capture-step')?.textContent);
export const press = (name: string | RegExp) => fireEvent.click(button(name));
export const unsavedNow = (view: ReturnType<typeof show>) => view.onUnsaved.mock.lastCall?.[0];

/** Every test starts from here. */
export function reset() {
  loaded(detailOf([]));
  mocks.roster = {
    data: [
      { playerId: 'p1', name: 'Juno', power: 2, hqLevel: 30, memberRank: 2 },
      { playerId: 'p2', name: 'Kim', power: 1, hqLevel: 30, memberRank: 2 },
    ],
    error: null,
  };
  mocks.savePlan.mockReset().mockResolvedValue(2);
  mocks.copyText.mockReset().mockResolvedValue(undefined);
  Object.assign(navigator, { clipboard: { writeText: mocks.copyText } });
}

export { mocks };
