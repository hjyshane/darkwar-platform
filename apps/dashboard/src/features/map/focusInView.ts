/** Bringing a mark that takes keyboard focus into the map's window. The browser
 * can scroll to what lies right of or below it, never to what lies left or above.
 */
import { useCallback, useEffect, useMemo, useRef } from 'react';

/** How far the picture has to move along one axis to show `from`..`to`. */
function along(from: number, to: number, start: number, end: number): number {
  if (from < start) return start - from;
  // Something longer than the window shows its beginning.
  return to > end ? Math.max(end - to, start - from) : 0;
}

/** The move that shows `target` whole in `window_`; null when it needs none or
 * is not part of the picture. */
export function shiftToShow(target: Element, window_: Element): { x: number; y: number } | null {
  if (target === window_ || !window_.contains(target)) return null;
  const mark = target.getBoundingClientRect();
  const view = window_.getBoundingClientRect();
  const x = along(mark.left, mark.right, view.left, view.right);
  const y = along(mark.top, mark.bottom, view.top, view.bottom);
  return x === 0 && y === 0 ? null : { x, y };
}

/** Whether focus came from a press of the mouse or a finger rather than a key:
 * a press must not move the map from under the pointer. */
export function useKeyboardFocus() {
  const press = useRef(false);
  useEffect(() => {
    const onKey = () => {
      press.current = false;
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, []);
  const pressed = useCallback(() => {
    press.current = true;
  }, []);
  const byPress = useCallback(() => press.current, []);
  return useMemo(() => ({ pressed, byPress }), [pressed, byPress]);
}
