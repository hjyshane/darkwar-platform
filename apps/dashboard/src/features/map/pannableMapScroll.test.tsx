// The window hides what is outside it, but the browser still scrolls it to show
// a focused mark. That scroll has to become part of the view.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PannableMap } from './PannableMap';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** A 1000px square window, zoomed once about its middle to 130% at -150, -150. */
function zoomed() {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(1000);
  const { container } = render(
    <PannableMap focus={null}>
      <span>map</span>
    </PannableMap>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
  const frame = container.querySelector('.pan-map__window') as HTMLElement;
  const sheet = container.querySelector('.pan-map__sheet') as HTMLElement;
  /** jsdom lays nothing out, so it keeps no scroll offsets of its own. */
  const scroll = (left: number, top: number) => {
    Object.defineProperties(frame, {
      scrollLeft: { configurable: true, writable: true, value: left },
      scrollTop: { configurable: true, writable: true, value: top },
    });
    fireEvent.scroll(frame);
  };
  return { frame, sheet, scroll };
}

describe('PannableMap when the browser scrolls its window', () => {
  it('moves the picture by the scroll instead, stopping at the edge', () => {
    const { frame, sheet, scroll } = zoomed();
    expect(sheet.style.transform).toBe('translate(-150px, -150px)');

    scroll(100, 500);

    expect([frame.scrollLeft, frame.scrollTop]).toEqual([0, 0]);
    // The edge is 1000 * (1 - 1.3), which is not quite -300 in floating point.
    const [x, y] = (sheet.style.transform.match(/-?[\d.]+/g) ?? []).map(Number);
    expect(x).toBeCloseTo(-250);
    expect(y).toBeCloseTo(-300);
  });

  it('leaves the picture alone when there is nothing to undo', () => {
    const { sheet, scroll } = zoomed();
    scroll(0, 0);
    expect(sheet.style.transform).toBe('translate(-150px, -150px)');
  });
});
