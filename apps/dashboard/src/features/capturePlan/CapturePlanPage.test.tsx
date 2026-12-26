import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// The page shell and the plan bar: what each reader sees, and that the buttons
// reach the right write. The writes themselves are pinned in data.test.ts.
import {
  WITH_DEPARTED,
  button,
  choose,
  listed,
  mocks,
  onReread,
  openPlan,
  plan,
  reset,
  season,
  show,
  tab,
} from './CapturePlanPage.kit';

beforeEach(reset);
afterEach(cleanup);

describe('CapturePlanPage for a member', () => {
  beforeEach(() => {
    mocks.role = 'member';
    mocks.mayPlan = false;
  });

  it('says when nothing is live, with no plan picker', () => {
    mocks.plans.data = [];
    show();
    expect(
      screen.getByText(
        'No capture plan is live yet. Your steps will appear here when officers make one live.',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('opens on My steps and shows the live plan in one line', () => {
    show();
    expect(tab('My steps').getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText('Opening · Season 5 · Camp 1 (top left) · Steps: 1')).toBeTruthy();
    expect(screen.queryByRole('combobox')).toBeNull();
  });
});

describe('CapturePlanPage reads', () => {
  it('does not call a loading list an empty one', () => {
    mocks.plans = { data: undefined as unknown as unknown[], isPending: true, error: null };
    show();
    expect(screen.getByText('Loading…')).toBeTruthy();
    expect(screen.queryByText(/No capture plan/)).toBeNull();
  });

  it('shows a failed read as a failure', () => {
    mocks.plans = {
      data: undefined as unknown as unknown[],
      isPending: false,
      error: new Error('offline'),
    };
    show();
    expect(screen.getByText('Could not load plans: offline')).toBeTruthy();
    expect(screen.queryByText(/No capture plan/)).toBeNull();
  });

  it('shows a plan that could not be read as a failure', () => {
    mocks.detail = { data: undefined, isPending: false, error: new Error('refused') };
    show();
    expect(screen.getByText('Could not load the plan: refused')).toBeTruthy();
  });
});

describe('CapturePlanPage for a planner', () => {
  it('opens on Plan, and lists the kept plans with the live one marked', () => {
    show();
    expect(tab('Plan').getAttribute('aria-selected')).toBe('true');
    const options = within(screen.getByLabelText('Plan')).getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['Opening · live', 'Fallback']);
  });

  it('keeps the plan on screen when another one is made live elsewhere', () => {
    const view = show();
    listed(plan('one', 'Opening'), plan('two', 'Fallback', { isLive: true }));
    view.again();
    expect(openPlan()).toBe('one');
  });

  it('names where each camp is', () => {
    show();
    const options = within(screen.getByLabelText('Camp')).getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual([
      'Camp 1 (top left)',
      'Camp 2 (top middle)',
      'Camp 3 (right upper)',
      'Camp 4 (right lower)',
      'Camp 5 (bottom right)',
      'Camp 6 (bottom middle)',
      'Camp 7 (left lower)',
      'Camp 8 (left upper)',
    ]);
  });

  it('creates a plan for the offered season and the chosen camp', async () => {
    show();
    fireEvent.change(screen.getByLabelText('New plan'), { target: { value: 'April' } });
    fireEvent.change(screen.getByLabelText('Camp'), { target: { value: '6' } });
    fireEvent.click(button('Start a new plan'));
    await waitFor(() =>
      expect(mocks.createPlan).toHaveBeenCalledWith({ name: 'April', seasonId: 5, camp: 6 }),
    );
  });

  it('asks for the next season when there is none to plan for', () => {
    mocks.plans.data = [];
    mocks.seasons.data = [season(4, -30)];
    show();
    expect(
      screen.getByText('Add the next season with its start date in Settings first.'),
    ).toBeTruthy();
    expect(button('Start a new plan').disabled).toBe(true);
  });

  it('copies the plan without the people who left', async () => {
    mocks.detail.data = WITH_DEPARTED;
    show();
    fireEvent.click(button('Copy plan'));
    // Dropping them is an edit of the open plan, so it asks first.
    fireEvent.click(button('Discard changes'));
    await waitFor(() => expect(mocks.copyPlan).toHaveBeenCalled());
    const [source, name] = mocks.copyPlan.mock.calls[0] ?? [];
    expect(source.steps[0].people).toEqual(['p1']);
    expect(name).toBe('Opening (copy)');
  });

  it('re-reads the roster when a copy is refused', async () => {
    mocks.copyPlan.mockRejectedValue(new Error('only a member on the roster now can be placed'));
    const view = show();
    const reread = vi.spyOn(view.client, 'invalidateQueries');
    fireEvent.click(button('Copy plan'));
    await waitFor(() => expect(reread).toHaveBeenCalledWith({ queryKey: ['hive', 'members'] }));
  });

  it('will not make a plan live over unsaved edits, and says why', () => {
    const why = 'Save first to make this plan live.';
    show();
    fireEvent.change(screen.getByLabelText('Plan'), { target: { value: 'two' } });
    expect(screen.queryByText(why)).toBeNull();
    expect(button('Make live').getAttribute('aria-describedby')).toBeNull();
    fireEvent.change(screen.getByLabelText('Plan name'), { target: { value: 'Edited' } });
    expect(button('Make live').disabled).toBe(true);
    const described = button('Make live').getAttribute('aria-describedby') ?? '';
    expect(document.getElementById(described)?.textContent).toBe(why);
    fireEvent.click(button('Undo'));
    expect(button('Make live').disabled).toBe(false);
    expect(screen.queryByText(why)).toBeNull();
  });

  it('makes the chosen plan live, and not the one that already is', async () => {
    show();
    expect(button('Make live').disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Plan'), { target: { value: 'two' } });
    fireEvent.click(button('Make live'));
    await waitFor(() => expect(mocks.makeLive.mock.calls[0]?.[0]).toBe('two'));
  });

  it('asks before deleting', async () => {
    show();
    fireEvent.click(button('Delete plan'));
    expect(screen.getByText('Delete this plan? It can be restored for 30 days.')).toBeTruthy();
    expect(mocks.deletePlan).not.toHaveBeenCalled();
    fireEvent.click(button('Delete'));
    await waitFor(() => expect(mocks.deletePlan.mock.calls[0]?.[0]).toBe('one'));
  });

  it('restores a deleted plan from Recently deleted', async () => {
    show();
    expect(screen.getByText('Recently deleted (1)')).toBeTruthy();
    fireEvent.click(button('Restore'));
    await waitFor(() => expect(mocks.restorePlan.mock.calls[0]?.[0]).toBe('old'));
  });

  it('shows why an action failed', async () => {
    mocks.createPlan.mockRejectedValue(new Error('not allowed'));
    show();
    fireEvent.click(button('Start a new plan'));
    expect(await screen.findByText('not allowed')).toBeTruthy();
  });
});

describe('CapturePlanPage keeps a plan open', () => {
  it('stays on the plan it moved to after the open one was deleted elsewhere', () => {
    const view = show();
    choose('two');
    listed(plan('one', 'Opening', { isLive: true }), plan('three', 'Third'));
    view.again();
    expect(openPlan()).toBe('one');
    listed(plan('one', 'Opening'), plan('three', 'Third', { isLive: true }));
    view.again();
    expect(openPlan()).toBe('one');
  });

  const opening = plan('one', 'Opening', { isLive: true });
  const fallback = plan('two', 'Fallback');

  it.each([
    ['created', 'Start a new plan'],
    ['copied', 'Copy plan'],
    ['restored', 'Restore'],
  ])('opens the %s plan once the list has it, though another is live', async (_, action) => {
    const view = show();
    const id = action === 'Restore' ? 'old' : 'new';
    const reread = onReread(view, opening, fallback, plan(id, 'Arrived'));
    fireEvent.click(button(action));
    await waitFor(() => expect(reread).toHaveBeenCalled());
    await screen.findByRole('option', { name: /Arrived/ });
    await waitFor(() => expect(openPlan()).toBe(id));
  });

  it.each([
    ['the live plan', true, 'two'],
    ['the first kept plan when none is live', false, 'one'],
  ])('opens %s after a delete here', async (_, hasLive, next) => {
    const one = plan('one', 'Opening');
    const two = plan('two', 'Fallback', { isLive: hasLive });
    const three = plan('three', 'Third');
    listed(one, two, three);
    const view = show();
    choose('three');
    const gone = { ...three, deletedAt: '2026-12-22T00:00:00Z' };
    onReread(view, one, two, gone);
    fireEvent.click(button('Delete plan'));
    fireEvent.click(button('Delete'));
    await waitFor(() => expect(openPlan()).toBe(next));
  });
});

describe('CapturePlanPage when a refetch fails', () => {
  const summary = '0 outposts, 0 fortresses planned · 1 to fix';
  const failed = new Error('offline');

  it.each([
    ['plans', 'Could not load plans: offline'],
    ['seasons', 'Could not load the seasons: offline'],
    ['detail', 'Could not load the plan: offline'],
  ] as const)('keeps the screen and says so when %s fail', (read, message) => {
    const view = show();
    const before = screen.getByText(summary);
    Object.assign(mocks[read], { error: failed });
    view.again();
    expect(screen.getByText(message)).toBeTruthy();
    expect(tab('Plan')).toBeTruthy();
    // The same node: nothing below was unmounted.
    expect(screen.getByText(summary)).toBe(before);
    Object.assign(mocks[read], { error: null });
    view.again();
    expect(screen.queryByText(message)).toBeNull();
    expect(screen.getByText(summary)).toBe(before);
  });

  it('shows only the error when the seasons were never read', () => {
    mocks.seasons = { data: undefined as unknown as unknown[], isPending: false, error: failed };
    show();
    expect(screen.getByText('Could not load the seasons: offline')).toBeTruthy();
    expect(screen.queryByRole('tab')).toBeNull();
  });
});
