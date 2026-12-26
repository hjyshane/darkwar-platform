// The editor: what a planner's taps and buttons do to the draft, and what
// reaches savePlan. The draft edits and checks have their own tests.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlanDeletedError, StaleSaveError } from '../hive/hiveSafety';
import { PlanEditor } from './PlanEditor';
import type { Step } from './checks';
import type { CapturePlan, PlanDetail } from './data';

const mocks = vi.hoisted(() => ({
  detail: { data: undefined as unknown, isPending: false, error: null as Error | null },
  roster: { data: [] as { playerId: string; name: string }[], error: null },
  savePlan: vi.fn(),
  copyText: vi.fn(),
}));

vi.mock('./data', async (original) => ({
  ...(await original<typeof import('./data')>()),
  usePlanDetail: () => mocks.detail,
  savePlan: mocks.savePlan,
}));
vi.mock('../hive/hiveFormations', () => ({ useAssignableMembers: () => mocks.roster }));

/** Two Lv.1 outposts of camp 1's base, next to each other. */
const FIRST = 1046;
const SECOND = 1047;
const UNKNOWN = 7;

const season = (id: number, startsAt: string | null, endsAt: string | null = null) => ({
  id,
  name: `Season ${id}`,
  startsAt,
  endsAt,
  buildings: [],
});
const SEASONS = [
  season(3, '2020-01-06T02:00:00Z', '2020-03-09T02:00:00Z'),
  season(4, '2021-01-04T02:00:00Z', '2021-03-08T02:00:00Z'),
  season(5, '2099-04-06T02:00:00Z'),
];

const PLAN: CapturePlan = {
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

const step = (siteId: number, over: Partial<Step> = {}): Step => ({
  siteId,
  day: 1,
  takenBy: 'us',
  groups: [],
  people: [],
  ...over,
});

function detailOf(steps: readonly Step[], version = 1, seasonId = 5): PlanDetail {
  return {
    version,
    draft: { name: 'Opening', seasonId, camp: 1, steps, groupOf: new Map() },
    names: new Map([['gone', 'Old Hand']]),
  };
}

function loaded(data: PlanDetail) {
  mocks.detail = { data, isPending: false, error: null };
}

function show(props: Partial<ComponentProps<typeof PlanEditor>> = {}) {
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
  return { ...view, onUnsaved, again: () => view.rerender(editor()) };
}

const tap = (view: ReturnType<typeof show>, siteId: number) => {
  const mark = view.container.querySelector(`[data-site="${siteId}"]`);
  if (!mark) throw new Error(`no mark for ${siteId}`);
  fireEvent.click(mark);
};
const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;
const rows = () =>
  within(screen.getByRole('list', { name: 'Capture order' }))
    .queryAllByRole('listitem')
    .map((item) => item.querySelector('.capture-step')?.textContent);
const press = (name: string | RegExp) => fireEvent.click(button(name));
const unsavedNow = (view: ReturnType<typeof show>) => view.onUnsaved.mock.lastCall?.[0];

beforeEach(() => {
  loaded(detailOf([]));
  mocks.roster = {
    data: [
      { playerId: 'p1', name: 'Juno' },
      { playerId: 'p2', name: 'Kim' },
    ],
    error: null,
  };
  mocks.savePlan.mockReset().mockResolvedValue(2);
  mocks.copyText.mockReset().mockResolvedValue(undefined);
  Object.assign(navigator, { clipboard: { writeText: mocks.copyText } });
});
afterEach(cleanup);

describe('PlanEditor edits and saves', () => {
  it('saves a tapped site with a group and a member, against the loaded version', async () => {
    const view = show();
    tap(view, FIRST);
    press('Group A');
    fireEvent.change(screen.getByLabelText('Add a member'), { target: { value: 'p1' } });
    // Nobody is offered twice for one step.
    const offered = within(screen.getByLabelText('Add a member')).getAllByRole('option');
    expect(offered.map((o) => o.textContent)).toEqual(['Add a member', 'Kim']);
    press('Save');
    await waitFor(() => expect(mocks.savePlan).toHaveBeenCalled());
    const [planId, version, draft] = mocks.savePlan.mock.calls[0] ?? [];
    expect([planId, version]).toEqual(['one', 1]);
    expect(draft.steps).toEqual([step(FIRST, { groups: ['A'], people: ['p1'] })]);
  });

  it('takes a tap back with Undo, and has nothing to undo after a save', async () => {
    const view = show();
    expect(button('Undo').disabled).toBe(true);
    tap(view, FIRST);
    expect(rows()).toHaveLength(1);
    press('Undo');
    expect(rows()).toHaveLength(0);
    expect(unsavedNow(view)).toBe(false);
    tap(view, FIRST);
    press('Save');
    await waitFor(() => expect(unsavedNow(view)).toBe(false));
    expect(button('Undo').disabled).toBe(true);
    expect(button('Save').disabled).toBe(true);
  });

  it('keeps what was edited while the save was on its way', async () => {
    let land: (version: number) => void = () => {};
    mocks.savePlan.mockReturnValue(
      new Promise((resolve) => {
        land = resolve;
      }),
    );
    const view = show();
    tap(view, FIRST);
    press('Save');
    await screen.findByRole('button', { name: 'Saving…' });
    tap(view, SECOND);
    await act(async () => land(2));
    await waitFor(() => expect(button('Save').disabled).toBe(false));
    expect(rows()).toHaveLength(2);
    expect(unsavedNow(view)).toBe(true);
  });

  it('keeps the draft and the undo stack after a failed save, and says why', async () => {
    mocks.savePlan.mockRejectedValue(new Error('offline'));
    const view = show();
    tap(view, FIRST);
    press('Save');
    expect(await screen.findByText('offline')).toBeTruthy();
    expect(rows()).toHaveLength(1);
    expect(button('Undo').disabled).toBe(false);
  });

  it('says when somebody else saved first, and keeps the step', async () => {
    mocks.savePlan.mockRejectedValue(new StaleSaveError('version', 'stale'));
    const view = show();
    tap(view, FIRST);
    press('Save');
    expect(
      await screen.findByText('Somebody else saved this plan while you were editing it.'),
    ).toBeTruthy();
    expect(rows()).toHaveLength(1);
  });

  it('keeps the draft when a newer version arrives, until it is asked to load it', () => {
    const view = show();
    tap(view, FIRST);
    loaded(detailOf([step(SECOND)], 2));
    view.again();
    expect(
      screen.getByText('Somebody else saved this plan while you were editing it.'),
    ).toBeTruthy();
    expect(rows()?.[0]).toContain('76:976');
    press('Load their version');
    expect(rows()?.[0]).toContain('126:976');
    expect(unsavedNow(view)).toBe(false);
  });

  it('takes a newer version quietly when nothing was edited', () => {
    const view = show();
    loaded(detailOf([step(SECOND)], 2));
    view.again();
    expect(rows()?.[0]).toContain('126:976');
    expect(screen.queryByText(/Somebody else/)).toBeNull();
  });

  it('says the plan was deleted when the save finds it gone', async () => {
    mocks.savePlan.mockRejectedValue(new PlanDeletedError('deleted'));
    const view = show();
    tap(view, FIRST);
    press('Save');
    expect(
      await screen.findByText('Somebody else deleted this plan. Your edits are not saved.'),
    ).toBeTruthy();
  });

  it('keeps Save enabled while a step needs fixing', () => {
    const view = show();
    tap(view, SECOND);
    press('Ally takes it');
    tap(view, FIRST);
    press('We take it');
    // A fortress nowhere near the two sites held.
    tap(view, 1012);
    expect(screen.getByText(/· 1 to fix/)).toBeTruthy();
    expect(button('Save').disabled).toBe(false);
  });

  it('keeps every step when the camp is changed', () => {
    loaded(detailOf([step(FIRST), step(SECOND, { day: 2 })]));
    show();
    expect(screen.getByText('2 outposts, 0 fortresses planned · 0 to fix')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Our camp'), { target: { value: '5' } });
    expect(screen.getByText('2 outposts, 0 fortresses planned · 2 to fix')).toBeTruthy();
    expect(button('Save').disabled).toBe(false);
  });

  it('lists a site that is not on the map, and lets it be removed', () => {
    loaded(detailOf([step(UNKNOWN)]));
    show();
    press(/No longer on the map/);
    press('Remove');
    expect(rows()).toHaveLength(0);
  });

  it('moves a step a day later and follows it', () => {
    loaded(detailOf([step(FIRST)]));
    const view = show();
    fireEvent.click(within(view.getByRole('list', { name: 'Capture order' })).getByRole('button'));
    press('Move a day later');
    expect(screen.getByRole('heading', { name: /^Day 2, Tue Apr 7/ })).toBeTruthy();
    expect(rows()).toHaveLength(1);
  });

  it('offers the running and coming seasons, and the plan’s own though it is over', () => {
    loaded(detailOf([], 1, 4));
    show({ plan: { ...PLAN, seasonId: 4 } });
    const offered = within(screen.getByLabelText('Season')).getAllByRole('option');
    expect(offered.map((o) => o.textContent)).toEqual(['Season 4', 'Season 5']);
  });
});

describe('PlanEditor days', () => {
  it('shows day numbers and no dates for a season without a start', () => {
    show({ seasons: [season(5, null)] });
    const strip = screen.getByRole('group', { name: 'Week 1' });
    expect(within(strip).getAllByRole('button')[0]?.textContent).toBe('Day 1–');
    expect(screen.getByRole('heading', { name: 'Day 1' })).toBeTruthy();
  });

  it('dates each day and moves between weeks', () => {
    show();
    expect(button(/^Mon 1\s*Apr 6/)).toBeTruthy();
    expect(button('Previous week').disabled).toBe(true);
    press('Next week');
    expect(screen.getByRole('heading', { name: 'Day 8, Mon Apr 13' })).toBeTruthy();
  });

  it('copies the day for the chat, and says when it cannot', async () => {
    loaded(detailOf([step(FIRST, { people: ['p1'] })]));
    show();
    press('Copy Day 1 for chat');
    expect(await screen.findByText('Copied')).toBeTruthy();
    expect(mocks.copyText).toHaveBeenCalledWith(
      'Day 1, Mon Apr 6, 12:00 server\n1. Outpost Lv.1 76:976: Juno',
    );
    mocks.copyText.mockRejectedValue(new Error('denied'));
    press('Copy Day 1 for chat');
    expect(await screen.findByText('Could not copy')).toBeTruthy();
  });
});

describe('PlanEditor and people who left', () => {
  const departed = 'No longer in the alliance, so they are taken off when you save: Old Hand';

  it('drops them, names them once and counts as unsaved', () => {
    loaded(detailOf([step(FIRST, { people: ['gone'] }), step(SECOND, { people: ['gone'] })]));
    const view = show();
    expect(screen.getByText(departed)).toBeTruthy();
    expect(unsavedNow(view)).toBe(true);
    expect(rows()?.[0]).toContain('Nobody yet');
  });

  it.each([
    ['an empty roster', false],
    ['a reader who cannot edit', true],
  ])('drops nobody for %s', (_, readOnly) => {
    if (!readOnly) mocks.roster = { data: [], error: null };
    loaded(detailOf([step(FIRST, { people: ['gone'] })]));
    const view = show({ readOnly });
    expect(screen.queryByText(departed)).toBeNull();
    expect(unsavedNow(view)).toBe(false);
    expect(rows()?.[0]).toContain('Old Hand');
  });
});

describe('PlanEditor read-only and Look', () => {
  it('has no brushes, controls or Save, and a tap only opens the step', () => {
    loaded(detailOf([step(FIRST, { day: 9 })]));
    const view = show({ readOnly: true });
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'We take it' })).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
    tap(view, SECOND);
    tap(view, FIRST);
    // The step's own day is shown, and the site is the selected one.
    expect(rows()).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
    expect(view.container.querySelector('.capture-site--selected')?.getAttribute('data-site')).toBe(
      String(FIRST),
    );
    expect(unsavedNow(view)).toBe(false);
  });

  it('changes nothing with Look', () => {
    loaded(detailOf([step(FIRST)]));
    const view = show();
    press('Look');
    tap(view, SECOND);
    tap(view, FIRST);
    expect(rows()).toHaveLength(1);
    expect(unsavedNow(view)).toBe(false);
  });

  it('explains the map’s colours', () => {
    show();
    for (const entry of ['We take it (day)', 'Can attack this day', 'Pass open', 'Pass closed']) {
      expect(screen.getByText(entry)).toBeTruthy();
    }
  });
});
