// My steps as the page wires it: the reader's characters, the roster for
// "View as", and what the hidden editor still holds.
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { button, mocks, reset, show, tab } from './CapturePlanPage.kit';

beforeEach(reset);
afterEach(cleanup);

const openMine = () => fireEvent.click(tab('My steps'));
const UNSAVED = 'Your unsaved changes are not shown here.';
const day1 = () => screen.findByRole('heading', { name: /^Day 1, / });

describe('CapturePlanPage, My steps', () => {
  it("shows a member their characters' steps", async () => {
    mocks.role = 'member';
    mocks.mayPlan = false;
    show();
    expect(await day1()).toBeTruthy();
    expect(mocks.fetchMyPlayers).toHaveBeenCalledWith('u1');
    expect(screen.queryByLabelText('View as')).toBeNull();
  });

  it('does not ask for a link while the characters are loading', () => {
    mocks.fetchMyPlayers.mockReturnValue(new Promise(() => {}));
    show();
    openMine();
    expect(screen.getByText('Loading…')).toBeTruthy();
    expect(screen.queryByText(/Link your account/)).toBeNull();
  });

  it('shows characters that could not be read as a failure', async () => {
    mocks.fetchMyPlayers.mockRejectedValue(new Error('refused'));
    show();
    openMine();
    expect(await screen.findByText('Could not load your characters: refused')).toBeTruthy();
    expect(screen.queryByText(/Link your account/)).toBeNull();
  });

  it('offers planners View as', async () => {
    show();
    openMine();
    expect(await screen.findByLabelText('View as')).toBeTruthy();
  });

  it('hides only View as when the roster cannot be read', async () => {
    mocks.roster = { data: undefined, error: new Error('offline') };
    show();
    openMine();
    expect(await day1()).toBeTruthy();
    expect(screen.queryByLabelText('View as')).toBeNull();
  });

  it('says that unsaved edits are not in what it shows', async () => {
    show();
    openMine();
    expect(await day1()).toBeTruthy();
    expect(screen.queryByText(UNSAVED)).toBeNull();
    fireEvent.click(tab('Groups'));
    fireEvent.change(screen.getByLabelText('Group of Kim'), { target: { value: 'B' } });
    openMine();
    expect(screen.getByText(UNSAVED)).toBeTruthy();
    fireEvent.click(tab('Groups'));
    fireEvent.click(button('Undo'));
    openMine();
    expect(screen.queryByText(UNSAVED)).toBeNull();
  });
});
