import { useCallback, useEffect, useRef } from 'react';

/** The question of every editor that holds unsaved edits right now. */
const questions = new Set<() => boolean>();

/** Whether an editor holds unsaved edits, for a confirmation that is asked
 * anyway and should say so instead of asking twice. */
export function holdsEdits(): boolean {
  return questions.size > 0;
}

/** For a control that takes the page's data away without moving the address,
 * so that no event tells the guard: call it first, and do nothing on false.
 * True at once when nothing is unsaved. */
export function mayDropEdits(): boolean {
  return [...questions].every((ask) => ask());
}

/** Unsaved words survive every way out of an editor, not only closing the tab.
 *
 * The dashboard moves by hash, and a hash change fires no `beforeunload`: the
 * back link, the sidebar, the command palette and the browser's Back button all
 * dropped a half-written post without a word (Codex on #738). While `dirty`,
 * this asks first, four ways:
 *
 * - closing or reloading the tab: `beforeunload`, the browser's own prompt;
 * - clicking an in-app link: asked before the click lands, so a "no" changes
 *   nothing at all — not the address, not the history;
 * - any other move (Back, Forward, a palette jump, code setting the hash): the
 *   address has already changed by then, so a "no" keeps the event from the
 *   router and puts the editor's address back. Asked on `popstate`, not only
 *   `hashchange`: on Back the browser fires popstate at once but hashchange as
 *   a later task, and any render in between already reads the new address —
 *   in Chrome the editor was gone before hashchange arrived. Both listen in
 *   the capture phase, so they run before the router's listeners on `window`;
 * - switching the alliance in the header, or opening another plan within the
 *   same page, which move no address at all: `useActiveAlliance` and the plan
 *   pickers ask through `mayDropEdits`.
 *
 * One answer covers a move: the popstate and the hashchange of the same move,
 * or the click and the address change after it, ask once between them.
 *
 * `staysOpen` names the addresses the editor stays mounted under, for a page
 * whose own tabs have addresses: moving to one loses nothing and asks nothing.
 * Declare it outside the component, or every render sets the guard up again.
 *
 * Returns `settle(hash)`, for the page's own exits that need no question — it
 * just saved, or it already asked: a move to that hash goes through.
 */
export function useLeaveGuard(
  dirty: boolean,
  message: string,
  staysOpen?: (hash: string) => boolean,
): (hash: string) => void {
  const settled = useRef<string | null>(null);

  useEffect(() => {
    if (!dirty) return;
    // Where the editor is: a refused move puts the address back to this.
    let here = window.location.href;
    // How long the history was, to tell a refused move that ADDED an entry (a
    // link, a palette jump) from one that stepped along it (Back, Forward).
    let entries = window.history.length;
    let refused = false;
    const mayGo = (hash: string): boolean => {
      if (settled.current === hash) return true;
      if (window.confirm(message)) {
        settled.current = hash;
        return true;
      }
      return false;
    };
    const ask = () => window.confirm(message);
    const onUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    const onClick = (event: MouseEvent) => {
      // A modified or middle click opens another tab; this one keeps its words.
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (!(link instanceof HTMLAnchorElement) || link.target === '_blank') return;
      const href = link.getAttribute('href') ?? '';
      if (!href.startsWith('#') || href === window.location.hash) return;
      if (staysOpen?.(href)) return;
      if (!mayGo(href)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const onMove = (event: Event) => {
      // Back where it was: the tail of a refused move (its hashchange, after the
      // popstate put the address back). Nothing to ask, nothing for the router.
      // The tail of a move within the page looks the same, and is let through.
      if (window.location.href === here) {
        if (refused) event.stopImmediatePropagation();
        return;
      }
      if (staysOpen?.(window.location.hash)) {
        here = window.location.href;
        entries = window.history.length;
        refused = false;
        return;
      }
      if (mayGo(window.location.hash)) return;
      refused = true;
      event.stopImmediatePropagation();
      // Put back at once, before anything renders the new address. A move that
      // added an entry has it replaced, so the refusal leaves nothing behind.
      // Back or Forward stepped onto an entry that is someone else's — the
      // board the editor was opened from — so that one keeps its address and
      // the editor is pushed after it: Back again lands on the board.
      if (window.history.length > entries) {
        window.history.replaceState(null, '', here);
      } else {
        window.history.pushState(null, '', here);
      }
      entries = window.history.length;
    };
    questions.add(ask);
    window.addEventListener('beforeunload', onUnload);
    document.addEventListener('click', onClick, true);
    window.addEventListener('popstate', onMove, true);
    window.addEventListener('hashchange', onMove, true);
    return () => {
      questions.delete(ask);
      window.removeEventListener('beforeunload', onUnload);
      document.removeEventListener('click', onClick, true);
      window.removeEventListener('popstate', onMove, true);
      window.removeEventListener('hashchange', onMove, true);
      // Nothing is guarded any more, so nothing is waiting to be let through.
      settled.current = null;
    };
  }, [dirty, message, staysOpen]);

  return useCallback((hash: string) => {
    settled.current = hash;
  }, []);
}
