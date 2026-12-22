import { fireEvent, render } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { swipeOf, useEdgeSwipe } from './useEdgeSwipe';

function Frame() {
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useEdgeSwipe(root, open, setOpen);
  return (
    <div data-open={open} data-testid="frame" ref={root}>
      <p>text</p>
      <button type="button">press</button>
    </div>
  );
}

const at = (clientX: number, clientY = 100) => ({ touches: [{ clientX, clientY }] });

describe('the swipe that opens the menu', () => {
  beforeEach(() => vi.stubGlobal('matchMedia', () => ({ matches: true })));
  afterEach(() => vi.unstubAllGlobals());

  it('tells a swipe from a tap and from a scroll', () => {
    expect(swipeOf(60, 5)).toBe(1);
    expect(swipeOf(-60, 5)).toBe(-1);
    expect(swipeOf(10, 0)).toBe(0);
    expect(swipeOf(60, 90)).toBe(0);
  });

  it('opens from the left edge, refusing the touch, and closes on a swipe left', () => {
    const { getByTestId, getByText } = render(<Frame />);
    // fireEvent returns false when the event was refused.
    expect(fireEvent.touchStart(getByText('text'), at(5))).toBe(false);
    fireEvent.touchMove(getByText('text'), at(80));
    expect(getByTestId('frame').dataset.open).toBe('true');
    fireEvent.touchStart(getByText('text'), at(200));
    fireEvent.touchMove(getByText('text'), at(120));
    expect(getByTestId('frame').dataset.open).toBe('false');
  });

  it('leaves a touch elsewhere, and one on a button, alone', () => {
    const { getByTestId, getByText } = render(<Frame />);
    for (const [element, x] of [
      [getByText('text'), 120],
      [getByText('press'), 5],
    ] as const) {
      expect(fireEvent.touchStart(element, at(x))).toBe(true);
      fireEvent.touchMove(element, at(x + 90));
      expect(getByTestId('frame').dataset.open).toBe('false');
    }
  });
});
