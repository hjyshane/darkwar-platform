import { type RefObject, useEffect, useRef } from 'react';
import { PHONE_QUERY } from './useFoldedBar';

/** How far in from the left edge a finger may land and still mean the menu. */
export const EDGE_PX = 24;
/** How far it has to travel before the menu moves. */
export const TRAVEL_PX = 40;

/** A finger that went `dx`, `dy`: 1 for a swipe right, -1 for a swipe left, 0
 * for a tap, a short drag or a scroll. */
export function swipeOf(dx: number, dy: number): -1 | 0 | 1 {
  if (Math.abs(dx) < TRAVEL_PX || Math.abs(dx) < Math.abs(dy) * 1.5) return 0;
  return dx > 0 ? 1 : -1;
}

/** On a phone, a swipe in from the left edge opens the menu, and a swipe left
 * closes it again (owner, 2026-12-22).
 *
 * The left edge is also where an iPhone goes back a page, and it draws the page
 * it is going back to from a picture taken when that page was left, which is
 * with the menu open if the menu was how it was left. That is why going back
 * looked like the menu opening. Refusing the touch as it lands is what a page
 * can do about it; whether the phone honours that is the phone's decision, and
 * the bar has a Back button either way.
 *
 * A touch that lands on a control is left alone, or the control would not be
 * pressed. */
export function useEdgeSwipe(
  root: RefObject<HTMLElement | null>,
  open: boolean,
  setOpen: (open: boolean) => void,
): void {
  const latest = useRef({ open, setOpen });
  latest.current = { open, setOpen };

  useEffect(() => {
    const element = root.current;
    if (element === null) return;
    let from: { x: number; y: number } | null = null;

    const onStart = (event: TouchEvent) => {
      from = null;
      const touch = event.touches[0];
      if (event.touches.length !== 1 || touch === undefined) return;
      if (window.matchMedia?.(PHONE_QUERY).matches !== true) return;
      if (!latest.current.open) {
        if (touch.clientX > EDGE_PX) return;
        const on = event.target instanceof Element ? event.target : null;
        if (on?.closest('a, button, input, select, textarea, label, summary')) return;
        if (event.cancelable) event.preventDefault();
      }
      from = { x: touch.clientX, y: touch.clientY };
    };
    const onMove = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (from === null || touch === undefined) return;
      const way = swipeOf(touch.clientX - from.x, touch.clientY - from.y);
      if (way === (latest.current.open ? -1 : 1)) {
        latest.current.setOpen(!latest.current.open);
        from = null;
      }
    };
    const onEnd = () => {
      from = null;
    };

    // Not passive: React registers touchstart passively, and a passive listener
    // may not refuse the touch.
    element.addEventListener('touchstart', onStart, { passive: false });
    element.addEventListener('touchmove', onMove, { passive: true });
    element.addEventListener('touchend', onEnd);
    element.addEventListener('touchcancel', onEnd);
    return () => {
      element.removeEventListener('touchstart', onStart);
      element.removeEventListener('touchmove', onMove);
      element.removeEventListener('touchend', onEnd);
      element.removeEventListener('touchcancel', onEnd);
    };
  }, [root]);
}
