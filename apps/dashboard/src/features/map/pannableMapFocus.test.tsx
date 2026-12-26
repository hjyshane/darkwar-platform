// A mark that takes keyboard focus outside the window is brought into it. The
// browser can only scroll to the right and down, so the view has to move.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PannableMap } from './PannableMap';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const box = (left: number, top: number, size: number) =>
  ({ left, top, right: left + size, bottom: top + size }) as DOMRect;

/** A 1000px square window at 130% (-150, -150) with one mark laid at `left`, `top`. */
function shown(left: number, top: number) {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(1000);
  const { container } = render(
    <PannableMap focus={null}>
      <button type="button">mark</button>
    </PannableMap>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
  const mark = screen.getByRole('button', { name: 'mark' });
  const frame = container.querySelector('.pan-map__window') as HTMLElement;
  const sheet = container.querySelector('.pan-map__sheet') as HTMLElement;
  frame.getBoundingClientRect = () => box(0, 0, 1000);
  mark.getBoundingClientRect = () => box(left, top, 30);
  const at = () => (sheet.style.transform.match(/-?[\d.]+/g) ?? []).map(Number);
  return { mark, at };
}

/** jsdom has no PointerEvent, so a pointer is a MouseEvent by its name. */
const pointer = (on: HTMLElement, type: string, clientX: number) =>
  fireEvent(on, new MouseEvent(type, { bubbles: true, clientX, clientY: 500 }));

/** Focus as the Tab key gives it. */
const tabTo = (mark: HTMLElement) => {
  fireEvent.keyDown(document.body, { key: 'Tab' });
  fireEvent.focus(mark);
};

describe('PannableMap when a mark takes focus', () => {
  it.each([
    ['left of', -50, 500, [-100, -150]],
    ['above', 500, -20, [-150, -130]],
    ['right of', 990, 500, [-170, -150]],
    ['below', 500, 980, [-150, -160]],
  ])('moves just far enough to show one %s the window', (_, left, top, expected) => {
    const { mark, at } = shown(left, top);
    tabTo(mark);
    expect(at()[0]).toBeCloseTo(expected[0] as number);
    expect(at()[1]).toBeCloseTo(expected[1] as number);
  });

  it('stays put for a mark already in view', () => {
    const { mark, at } = shown(500, 500);
    tabTo(mark);
    expect(at()).toEqual([-150, -150]);
  });

  it('stays put when the mouse gave the focus, so a press or a drag goes on as before', () => {
    const { mark, at } = shown(-20, 500);
    pointer(mark, 'pointerdown', 5);
    fireEvent.focus(mark);
    expect(at()).toEqual([-150, -150]);
    pointer(mark, 'pointermove', 45);
    expect(at()[0]).toBeCloseTo(-110);
  });
});
