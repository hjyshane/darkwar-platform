import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// Unsaved edits on the page: what keeps them, what asks before losing them.
import {
  button,
  choose,
  listed,
  mocks,
  openPlan,
  plan,
  reset,
  show,
  tab,
} from './CapturePlanPage.kit';

beforeEach(reset);
afterEach(cleanup);

const QUESTION = 'Leave without saving? What you changed here will be lost.';
const DELETED = 'Somebody else deleted this plan. Your edits are not saved.';
const planName = () => screen.getByLabelText('Plan name') as HTMLInputElement;
const rename = (name: string) => fireEvent.change(planName(), { target: { value: name } });

describe('CapturePlanPage with unsaved edits', () => {
  afterEach(() => {
    window.location.hash = '';
  });

  it('keeps the edit while My steps or Groups is shown', () => {
    show();
    rename('Edited');
    fireEvent.click(tab('My steps'));
    fireEvent.click(tab('Groups'));
    fireEvent.click(tab('Plan'));
    expect(planName().value).toBe('Edited');
  });

  it('asks before another plan is chosen', () => {
    show();
    rename('Edited');
    choose('two');
    expect(screen.getByText(QUESTION)).toBeTruthy();
    expect(openPlan()).toBe('one');
    fireEvent.click(button('Cancel'));
    expect(screen.queryByText(QUESTION)).toBeNull();
    expect(planName().value).toBe('Edited');
    choose('two');
    fireEvent.click(button('Discard changes'));
    expect(openPlan()).toBe('two');
  });

  it.each([
    ['Start a new plan', () => mocks.createPlan],
    ['Copy plan', () => mocks.copyPlan],
    ['Restore', () => mocks.restorePlan],
  ])('asks first on %s', async (action, write) => {
    show();
    rename('Edited');
    fireEvent.click(button(action));
    expect(screen.getByText(QUESTION)).toBeTruthy();
    expect(write()).not.toHaveBeenCalled();
    fireEvent.click(button('Discard changes'));
    await waitFor(() => expect(write()).toHaveBeenCalled());
  });

  it('does not ask when nothing was edited', () => {
    show();
    choose('two');
    expect(screen.queryByText(QUESTION)).toBeNull();
    expect(openPlan()).toBe('two');
  });

  it('holds the picker while a plan is being made', async () => {
    mocks.createPlan.mockReturnValue(new Promise(() => {}));
    show();
    fireEvent.click(button('Start a new plan'));
    await waitFor(() =>
      expect((screen.getByLabelText('Plan') as HTMLSelectElement).disabled).toBe(true),
    );
  });

  it('asks before the page is left', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    show();
    const link = document.createElement('a');
    link.href = '#/overview';
    document.body.append(link);
    fireEvent.click(link);
    expect(confirm).not.toHaveBeenCalled();
    window.location.hash = '';
    rename('Edited');
    fireEvent.click(link);
    expect(confirm).toHaveBeenCalledWith(QUESTION);
    link.remove();
    confirm.mockRestore();
  });

  it.each([
    ['is marked deleted', plan('one', 'Opening', { deletedAt: '2026-12-22T00:00:00Z' })],
    ['is gone from the list', null],
  ])('keeps the draft when the plan %s elsewhere, until discarded', (_, left) => {
    const view = show();
    rename('Edited');
    listed(...(left ? [left] : []), plan('two', 'Fallback'));
    view.again();
    expect(screen.getByText(DELETED)).toBeTruthy();
    expect(planName().value).toBe('Edited');
    expect(openPlan()).toBe('one');
    expect(button('Save').disabled).toBe(true);
    fireEvent.click(button('Discard changes'));
    expect(screen.queryByText(DELETED)).toBeNull();
    expect(openPlan()).toBe('two');
  });

  it('moves to the plan the officer picks instead', () => {
    const view = show();
    rename('Edited');
    listed(plan('two', 'Fallback'));
    view.again();
    choose('two');
    const question = screen.getByText(QUESTION).parentElement as HTMLElement;
    fireEvent.click(within(question).getByRole('button', { name: 'Discard changes' }));
    expect(openPlan()).toBe('two');
    expect(screen.queryByText(DELETED)).toBeNull();
  });

  it('does not blame somebody else for a delete made here', async () => {
    const view = show();
    rename('Edited');
    const gone = plan('one', 'Opening', { deletedAt: '2026-12-22T00:00:00Z' });
    const reread = vi.spyOn(view.client, 'invalidateQueries').mockImplementation(async () => {
      listed(gone, plan('two', 'Fallback'));
      act(view.again);
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    fireEvent.click(button('Delete plan'));
    fireEvent.click(button('Delete'));
    await waitFor(() => expect(reread).toHaveBeenCalled());
    expect(screen.queryByText(DELETED)).toBeNull();
    await waitFor(() => expect(openPlan()).toBe('two'));
  });
});
