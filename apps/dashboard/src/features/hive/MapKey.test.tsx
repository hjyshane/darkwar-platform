// The map's key: one button until somebody asks what the colours mean.

import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, test } from 'vitest';
import { MapKey } from './MapControls';

const tally = { ranks: [{ key: 'r5', label: 'R5', count: 1 }], vacant: 2 };
const key = () => screen.getByRole('button', { name: 'Key' });
const shown = () => screen.queryByText('R5') !== null;

/** jsdom has no PointerEvent, so the kind of pointer is set by hand. */
function pointer(type: 'pointerover' | 'pointerout', pointerType: string) {
  const event = new MouseEvent(type, { bubbles: true });
  Object.defineProperty(event, 'pointerType', { value: pointerType });
  fireEvent(key(), event);
}

describe('MapKey', () => {
  beforeEach(() => {
    render(<MapKey colourBy="rank" levels tally={tally} />);
  });

  test('is one button until asked', () => {
    expect(shown()).toBe(false);
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });

  test('a mouse over it opens it, and leaving closes it', () => {
    pointer('pointerover', 'mouse');
    expect(shown()).toBe(true);
    pointer('pointerout', 'mouse');
    expect(shown()).toBe(false);
  });

  test('a click keeps it open once the mouse has left, and the next closes it', () => {
    pointer('pointerover', 'mouse');
    fireEvent.click(key());
    pointer('pointerout', 'mouse');
    expect(shown()).toBe(true);
    fireEvent.click(key());
    expect(shown()).toBe(false);
  });

  test('a tap opens it: the touch is not taken for a hover', () => {
    pointer('pointerover', 'touch');
    expect(shown()).toBe(false);
    fireEvent.click(key());
    expect(shown()).toBe(true);
  });
});
