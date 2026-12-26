import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlanDeletedError, StaleSaveError } from '../hive/hiveSafety';
// The editor: what a planner's taps and buttons do to the draft, and what
// reaches savePlan. The draft edits and checks have their own tests.
import {
  FIRST,
  PLAN,
  SECOND,
  UNKNOWN,
  button,
  detailOf,
  loaded,
  mocks,
  press,
  reset,
  rows,
  season,
  show,
  step,
  tap,
  unsavedNow,
} from './PlanEditor.kit';
import { type Draft, payloadOf } from './draft';
import { FAR_FORTRESS } from './fewSites.kit';

beforeEach(reset);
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
    tap(view, FAR_FORTRESS);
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

describe('PlanEditor when somebody leaves mid-edit', () => {
  /** As the server and the roster query do: the next re-read is without Kim. */
  function kimLeaves(view: ReturnType<typeof show>) {
    mocks.savePlan.mockRejectedValueOnce(
      new Error('only a member on the roster now can be placed (player p2)'),
    );
    vi.spyOn(view.client, 'invalidateQueries').mockImplementation(async (filters) => {
      if (filters?.queryKey?.[0] !== 'hive') return;
      mocks.roster = {
        data: mocks.roster.data?.filter((m) => m.playerId !== 'p2'),
        error: null,
      };
      view.again();
    });
  }
  const left = 'No longer in the alliance, so they are taken off when you save: Kim';
  const sent = (call: number) => payloadOf(mocks.savePlan.mock.calls[call]?.[2] as Draft);

  it.each([
    ['was already on a step', ['p2'], false],
    ['was put in a group in this edit', [], true],
  ])('names a member who %s, and saves the rest', async (_, people, grouped) => {
    loaded(detailOf([step(FIRST, { people })]));
    const view = show({ tab: 'groups' });
    kimLeaves(view);
    if (grouped) {
      fireEvent.change(screen.getByLabelText('Group of Kim'), { target: { value: 'A' } });
    }
    fireEvent.change(screen.getByLabelText('Plan name'), { target: { value: 'Edited' } });
    press('Save');
    expect(await screen.findByText(left)).toBeTruthy();
    await waitFor(() => expect(button('Save').disabled).toBe(false));
    press('Save');
    await waitFor(() => expect(mocks.savePlan).toHaveBeenCalledTimes(2));
    expect(mocks.savePlan.mock.calls[1]?.[2].name).toBe('Edited');
    expect(sent(1).steps.map((s) => [s.site_id, s.people])).toEqual([[FIRST, []]]);
    expect(sent(1).members).toEqual([]);
    // Nobody is left to take off once it has landed.
    await waitFor(() => expect(screen.queryByText(left)).toBeNull());
  });
});

describe('PlanEditor and a newer version, with somebody gone from the plan', () => {
  const theirs = 'Somebody else saved this plan while you were editing it.';

  it.each([
    ['nothing was done', false],
    ['the drop was saved', true],
  ])('takes it without a word when %s', async (_, saving) => {
    loaded(detailOf([step(FIRST, { people: ['gone'] })]));
    const view = show();
    if (saving) {
      press('Save');
      await waitFor(() => expect(unsavedNow(view)).toBe(false));
    }
    loaded(detailOf([step(FIRST), step(SECOND)], 3));
    view.again();
    expect(screen.queryByText(theirs)).toBeNull();
    expect(rows()).toHaveLength(2);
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
