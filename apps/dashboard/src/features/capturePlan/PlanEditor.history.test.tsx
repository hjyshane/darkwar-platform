import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PlanDeletedError, StaleSaveError } from '../hive/hiveSafety';
// What the editor remembers and forgets: undo steps, save errors, seasons, what
// was copied, and a roster that arrives late.
import {
  FIRST,
  PLAN,
  SECOND,
  button,
  detailOf,
  loaded,
  mocks,
  press,
  reset,
  rows,
  show,
  step,
  tap,
  unsavedNow,
} from './PlanEditor.kit';

beforeEach(reset);
afterEach(cleanup);

const planName = () => screen.getByLabelText('Plan name') as HTMLInputElement;
/** One letter at a time, as a person types. */
const type = (text: string) => {
  for (const letter of text) {
    fireEvent.change(planName(), { target: { value: planName().value + letter } });
  }
};

describe('PlanEditor undo and the plan name', () => {
  it('takes a whole stretch of typing back in one step, keeping earlier steps', () => {
    const view = show();
    tap(view, FIRST);
    type('x'.repeat(70));
    press('Undo');
    expect(planName().value).toBe('Opening');
    expect(rows()).toHaveLength(1);
    press('Undo');
    expect(rows()).toHaveLength(0);
    // Each letter draws the whole editor, map and all.
  }, 30_000);

  it.each([
    ['the field is left', () => fireEvent.blur(planName())],
    ['another edit is made', () => press('Group A')],
  ])('starts a new step after %s', (_, end) => {
    const view = show();
    tap(view, FIRST);
    type(' one');
    end();
    type(' two');
    press('Undo');
    expect(planName().value).toBe('Opening one');
  });

  it('starts a new step after an undo', () => {
    show();
    type(' one');
    press('Undo');
    type(' two');
    press('Undo');
    expect(planName().value).toBe('Opening');
    expect(button('Undo').disabled).toBe(true);
  });
});

describe('PlanEditor seasons and errors', () => {
  const offered = () =>
    within(screen.getByLabelText('Season'))
      .getAllByRole('option')
      .map((o) => o.textContent);

  it('still offers the saved season after the draft has left it', () => {
    loaded(detailOf([], 1, 4));
    show({ plan: { ...PLAN, seasonId: 4 } });
    fireEvent.change(screen.getByLabelText('Season'), { target: { value: '5' } });
    expect(offered()).toEqual(['Season 4', 'Season 5']);
  });

  const STALE = 'Somebody else saved this plan while you were editing it.';
  const DELETED = 'Somebody else deleted this plan. Your edits are not saved.';

  it('forgets a stale save once their version is taken', async () => {
    mocks.savePlan.mockRejectedValue(new StaleSaveError('version', 'stale'));
    const view = show();
    tap(view, FIRST);
    press('Save');
    await screen.findByText(STALE);
    loaded(detailOf([step(SECOND)], 2));
    view.again();
    press('Undo');
    await waitFor(() => expect(screen.queryByText(STALE)).toBeNull());
    expect(rows()?.[0]).toContain('126:976');
  });

  it('forgets a refused save once the plan is restored', async () => {
    mocks.savePlan.mockRejectedValue(new PlanDeletedError('deleted'));
    const view = show();
    tap(view, FIRST);
    press('Save');
    await screen.findByText(DELETED);
    view.again({ deleted: true });
    loaded(detailOf([step(SECOND)], 2));
    view.again({ deleted: false });
    await waitFor(() => expect(screen.queryByText(DELETED)).toBeNull());
    expect(button('Load their version')).toBeTruthy();
  });
});

describe('PlanEditor copy and roster', () => {
  it('says Copied only for the day that was copied', async () => {
    show();
    press('Copy Day 1 for chat');
    await screen.findByText('Copied');
    press(/^Tue 2/);
    expect(screen.queryByText('Copied')).toBeNull();
  });

  it('drops people who left when the roster arrives after an edit, keeping it', () => {
    mocks.roster = { data: undefined, error: null };
    loaded(detailOf([step(FIRST, { people: ['gone'] })]));
    const view = show();
    tap(view, SECOND);
    mocks.roster = {
      data: [{ playerId: 'p1', name: 'Juno', power: 2, hqLevel: 30, memberRank: 2 }],
      error: null,
    };
    view.again();
    expect(screen.getByText(/they are taken off when you save: Old Hand/)).toBeTruthy();
    expect(rows()).toHaveLength(2);
    expect(rows()?.[0]).toContain('Nobody yet');
    expect(unsavedNow(view)).toBe(true);
  });
});
