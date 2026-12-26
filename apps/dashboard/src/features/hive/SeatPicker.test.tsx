// The window a click on a base opens: what each press in it asks for.

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import type { AssignableMember } from '../../lib/hiveFormation';
import type { DraftSlot } from './FormationEditor';
import { SeatPicker } from './SeatPicker';

const person = (playerId: string, name: string): AssignableMember => ({
  playerId,
  name,
  power: 1_500_000,
  hqLevel: null,
  memberRank: 3,
});
const ada = person('ada', 'Ada');
const bo = person('bo', 'Bo');
const cy = person('cy', 'Cy');
const cysTile: DraftSlot = {
  dx: 3,
  dy: 0,
  spanX: 3,
  spanY: 3,
  ordinal: 7,
  label: '',
  kind: 'base',
  colour: null,
  slotId: 's7',
};

function open(occupant: AssignableMember | null) {
  const asked = {
    onChoose: vi.fn(),
    onEmpty: vi.fn(),
    onRemove: vi.fn(),
    onClose: vi.fn(),
  };
  render(
    <SeatPicker
      {...asked}
      leaveOut={new Set()}
      members={[ada, bo, cy]}
      number={4}
      numberOf={() => 7}
      occupant={occupant}
      placed={new Map([['cy', cysTile]])}
      sort="name"
    />,
  );
  return asked;
}

const button = (name: RegExp) => screen.getByRole('button', { name });

describe('SeatPicker', () => {
  test('choosing a name asks for that member, and nothing is removed', () => {
    const asked = open(null);
    fireEvent.click(button(/Bo/));
    expect(asked.onChoose).toHaveBeenCalledWith('bo');
    expect(asked.onRemove).not.toHaveBeenCalled();
  });

  test('a member who stands elsewhere says where they would move from', () => {
    open(null);
    expect(button(/Cy/).textContent).toContain('moves from #7');
  });

  test('Enter takes the top match, but only once something was typed', () => {
    const asked = open(null);
    const box = screen.getByRole('searchbox');
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(asked.onChoose).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: 'bo' } });
    // Still composing (a Korean name half typed): the Enter is the IME's.
    fireEvent.keyDown(box, { key: 'Enter', isComposing: true });
    expect(asked.onChoose).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(asked.onChoose).toHaveBeenCalledWith('bo');
  });

  test('the second click of a double-click chooses nobody', () => {
    const asked = open(null);
    fireEvent.click(button(/Ada/), { detail: 2 });
    expect(asked.onChoose).not.toHaveBeenCalled();
  });

  test('an empty base has nobody to take off, and can be removed', () => {
    const asked = open(null);
    expect((button(/Empty this base/) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(button(/Remove the base/));
    expect(asked.onRemove).toHaveBeenCalledOnce();
  });

  test('a taken base names who is on it and can be emptied', () => {
    const asked = open(ada);
    expect(screen.getByText('Ada is on it now.')).toBeTruthy();
    fireEvent.click(button(/Empty this base/));
    expect(asked.onEmpty).toHaveBeenCalledOnce();
    expect(asked.onRemove).not.toHaveBeenCalled();
  });
});
