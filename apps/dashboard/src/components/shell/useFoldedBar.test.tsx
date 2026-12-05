import { act, cleanup, render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { foldIfCrowded, useFoldedBar } from './useFoldedBar';

/** A bar whose controls need `needed` pixels on one row, in a bar `room`
 * wide. Folded, they need nothing: that is what folding is for. */
function bar(needed: number, room: { width: number }) {
  const element = document.createElement('header');
  Object.defineProperty(element, 'clientWidth', { get: () => room.width });
  Object.defineProperty(element, 'scrollWidth', {
    get: () => (element.hasAttribute('data-folded') ? room.width : Math.max(needed, room.width)),
  });
  return element;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('foldIfCrowded', () => {
  it('folds a bar whose controls run past it, and unfolds it once they fit', () => {
    const room = { width: 800 };
    const element = bar(900, room);
    expect(foldIfCrowded(element, false)).toBe(true);
    expect(element.hasAttribute('data-folded')).toBe(true);

    room.width = 1000;
    expect(foldIfCrowded(element, false)).toBe(false);
    expect(element.hasAttribute('data-folded')).toBe(false);
  });

  it('measures the bar unfolded, so a folded bar that fits does not unfold', () => {
    // Measured as it stands, a folded bar always fits, and it would flap open
    // and shut on every check.
    const element = bar(900, { width: 800 });
    element.setAttribute('data-folded', '');
    expect(foldIfCrowded(element, false)).toBe(true);
  });

  it('leaves a bar with a pixel of rounding to spare unfolded', () => {
    expect(foldIfCrowded(bar(801, { width: 800 }), false)).toBe(false);
  });

  it('always folds on a phone', () => {
    expect(foldIfCrowded(bar(100, { width: 800 }), true)).toBe(true);
  });
});

describe('useFoldedBar', () => {
  it('re-measures when the bar resizes and says when the controls come back', () => {
    const observed: { callback: () => void }[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          observed.push({ callback });
        }
        observe() {}
        disconnect() {}
      },
    );
    const room = { width: 800 };
    const element = bar(900, room);
    const onUnfold = vi.fn();
    function Bar() {
      const ref = useRef<HTMLElement>(element);
      useFoldedBar(ref, onUnfold);
      return null;
    }
    render(<Bar />);
    expect(element.hasAttribute('data-folded')).toBe(true);
    expect(onUnfold).not.toHaveBeenCalled();

    room.width = 1200;
    act(() => observed[0]?.callback());
    expect(element.hasAttribute('data-folded')).toBe(false);
    expect(onUnfold).toHaveBeenCalledTimes(1);

    // Still fitting: nothing came back, so nothing is said.
    act(() => observed[0]?.callback());
    expect(onUnfold).toHaveBeenCalledTimes(1);
  });
});
