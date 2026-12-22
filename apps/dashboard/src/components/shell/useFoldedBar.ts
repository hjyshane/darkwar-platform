import { type RefObject, useLayoutEffect, useRef } from 'react';

/** Phone width, where the controls are always behind ⋯ (shell.css's narrow
 * block). Kept equal to that media query. */
// A phone turned on its side counts too: the larger ones are wider than 56rem
// that way, and were given the desktop's sidebar in 400px of height. Written
// the same in every phone block of shell.css and index.css.
export const PHONE_QUERY = '(max-width: 56rem), (max-height: 32rem) and (pointer: coarse)';

/** Whether the bar's controls belong behind ⋯: always on a phone, and on a
 * wider screen whenever the bar laid out with them in it would run past its
 * own width. Lays the bar out unfolded to find out, so call it between frames
 * (a layout effect or an observer); the attribute is set again before paint.
 *
 * Writes `data-folded` on the bar and returns what it wrote. */
export function foldIfCrowded(bar: HTMLElement, phone: boolean): boolean {
  bar.removeAttribute('data-folded');
  // One pixel of slack: widths are fractional and scrollWidth rounds.
  const folded = phone || bar.scrollWidth > bar.clientWidth + 1;
  if (folded) bar.setAttribute('data-folded', '');
  return folded;
}

/** Keeps the top bar to one row at every width.
 *
 * WHY. Between a phone and a wide screen the bar's right end used to take a
 * row of its own (56-72rem, from #705), and above 72rem it wrapped anyway
 * whenever the controls were longer than the room: an admin with two
 * alliances in English at 1,000px saw two rows, and German labels are longer
 * still (reported 2026-12-04). No breakpoint can know the labels' widths, so
 * the bar measures itself: the controls stay in it while they fit and go
 * behind the ⋯ button, as on a phone, once they do not.
 *
 * Re-measured when the bar changes width (window, sidebar collapse) and when
 * its text changes (language, "Refreshing…", edit mode), which changes what
 * fits without changing the bar's size. `onUnfold` runs when the controls come
 * back into the bar, so an open panel does not linger as a stray state.
 *
 * The attribute is written straight onto the element rather than through
 * React state: finding out whether the controls fit means laying the bar out
 * without the attribute, and a state round trip could paint that frame. */
export function useFoldedBar(bar: RefObject<HTMLElement | null>, onUnfold: () => void): void {
  const unfold = useRef(onUnfold);
  unfold.current = onUnfold;

  useLayoutEffect(() => {
    const element = bar.current;
    if (element === null) return;
    const phone = typeof window.matchMedia === 'function' ? window.matchMedia(PHONE_QUERY) : null;
    const check = () => {
      const was = element.hasAttribute('data-folded');
      const folded = foldIfCrowded(element, phone?.matches === true);
      if (was && !folded) unfold.current();
    };
    check();

    const resized = typeof ResizeObserver === 'function' ? new ResizeObserver(check) : null;
    resized?.observe(element);
    // Attributes are not watched: this writes one, and the panel's open class
    // changes nothing about what fits.
    const changed = typeof MutationObserver === 'function' ? new MutationObserver(check) : null;
    changed?.observe(element, { characterData: true, childList: true, subtree: true });
    phone?.addEventListener('change', check);
    // A web font arriving late changes every label's width.
    void document.fonts?.ready.then(check);
    return () => {
      resized?.disconnect();
      changed?.disconnect();
      phone?.removeEventListener('change', check);
    };
  }, [bar]);
}
