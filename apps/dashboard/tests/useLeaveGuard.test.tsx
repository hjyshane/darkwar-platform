// Leaving an editor with unsaved words asks first, on in-app moves as well as
// on closing the tab (Codex on #738: the hash router fires no beforeunload, so
// the back link, the sidebar and Back dropped a draft without a word).
//
// The router's listeners are on `window` and were added long before any editor
// mounted, so the guard only works if its capture listeners run first. That
// ordering is pinned here with listeners added BEFORE the hook, the way the
// app's are. Back is popstate first and hashchange as a later task, and a
// render in between already reads the new address, so the router here listens
// to both: the question has to be asked on the first.
import { cleanup, fireEvent, render, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { replaceHash } from '../src/lib/useHash';
import { useLeaveGuard } from '../src/lib/useLeaveGuard';

const ASK = 'Leave without saving?';
const EDITOR = '#/guides/new';

let routed: string[] = [];
const router = () => routed.push(window.location.hash);
let heard: ((value: unknown) => void)[] = [];
const hear = () => {
  for (const tell of heard) tell(null);
  heard = [];
};

beforeEach(() => {
  window.history.replaceState(null, '', EDITOR);
  routed = [];
  window.addEventListener('popstate', hear, true);
  window.addEventListener('popstate', router);
  window.addEventListener('hashchange', router);
});

afterEach(() => {
  cleanup();
  window.removeEventListener('popstate', hear, true);
  window.removeEventListener('popstate', router);
  window.removeEventListener('hashchange', router);
  vi.restoreAllMocks();
});

/** Go back, and wait until the browser has: traversal is a task, and on a busy
 * machine no fixed pause is long enough. `hear` listens ahead of the guard, so
 * a refused move is heard too. */
async function goBack() {
  const arrived = new Promise((resolve) => heard.push(resolve));
  window.history.back();
  await arrived;
  // The hashchange of the same move is a task of its own, after the popstate.
  await new Promise((resolve) => setTimeout(resolve, 50));
}

/** A move as the browser reports it: the address changes, popstate fires, and
 * hashchange follows. Back, Forward, a palette jump. */
function move(hash: string) {
  const oldURL = window.location.href;
  window.history.pushState(null, '', hash);
  window.dispatchEvent(new PopStateEvent('popstate'));
  window.dispatchEvent(new HashChangeEvent('hashchange', { oldURL, newURL: window.location.href }));
}

test('nothing unsaved: moves go through without a question', () => {
  const confirm = vi.spyOn(window, 'confirm');
  renderHook(() => useLeaveGuard(false, ASK));
  move('#/guides');
  expect(confirm).not.toHaveBeenCalled();
  expect(routed).toEqual(['#/guides', '#/guides']);
});

test('a refused move never reaches the router, and the editor keeps its address', () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  renderHook(() => useLeaveGuard(true, ASK));
  move('#/guides');
  // Asked once, on the popstate; the hashchange after it is the same move.
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(confirm).toHaveBeenCalledWith(ASK);
  expect(routed).toEqual([]);
  expect(window.location.hash).toBe(EDITOR);
});

test('a refused Back keeps the entry it stepped onto, so Back again lands there', async () => {
  // Opened from the board: [board, editor], standing on the editor.
  window.history.replaceState(null, '', '#/guides');
  window.history.pushState(null, '', EDITOR);
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  renderHook(() => useLeaveGuard(true, ASK));
  const before = window.history.length;

  await goBack();
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(window.location.hash).toBe(EDITOR);
  expect(routed).toEqual([]);
  // The editor was pushed after the board, not written over it.
  expect(window.history.length).toBe(before);

  confirm.mockReturnValue(true);
  await goBack();
  expect(window.location.hash).toBe('#/guides');
});

test('an accepted move goes through, asked once', () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  renderHook(() => useLeaveGuard(true, ASK));
  move('#/guides');
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(routed).toEqual(['#/guides', '#/guides']);
});

test('a refused link click changes nothing; an accepted one asks once', () => {
  function Editor() {
    useLeaveGuard(true, ASK);
    return <a href="#/guides">All guides</a>;
  }
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const { getByText } = render(<Editor />);
  const refused = fireEvent.click(getByText('All guides'));
  expect(refused).toBe(false); // default prevented
  expect(window.location.hash).toBe(EDITOR);

  confirm.mockReturnValue(true);
  fireEvent.click(getByText('All guides'));
  // The click asked; the address change that follows it must not ask again.
  move('#/guides');
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(routed).toEqual(['#/guides', '#/guides']);
});

test("the page's own exits, once settled, need no question", () => {
  const confirm = vi.spyOn(window, 'confirm');
  const { result } = renderHook(() => useLeaveGuard(true, ASK));
  result.current('#/guides/abc');
  move('#/guides/abc');
  expect(confirm).not.toHaveBeenCalled();
  expect(routed).toEqual(['#/guides/abc', '#/guides/abc']);
});

test('a modified click opens another tab and is left alone', () => {
  function Editor() {
    useLeaveGuard(true, ASK);
    return <a href="#/guides">All guides</a>;
  }
  const confirm = vi.spyOn(window, 'confirm');
  const { getByText } = render(<Editor />);
  fireEvent.click(getByText('All guides'), { ctrlKey: true });
  expect(confirm).not.toHaveBeenCalled();
});

// Some pages move their own tabs by address and keep the editor mounted under
// them. Such a move loses nothing, so it is not asked about — and from then on
// the editor's address is the new one.
const TABS = (hash: string) => hash === EDITOR || hash === '#/guides/new/preview';

test('a move the editor stays open through asks nothing and reaches the router', () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  renderHook(() => useLeaveGuard(true, ASK, TABS));
  move('#/guides/new/preview');
  expect(confirm).not.toHaveBeenCalled();
  expect(routed).toEqual(['#/guides/new/preview', '#/guides/new/preview']);
});

test('a tab changed in place, with no popstate, reaches the router too', () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  renderHook(() => useLeaveGuard(true, ASK, TABS));
  replaceHash('#/guides/new/preview');
  replaceHash(EDITOR);
  expect(confirm).not.toHaveBeenCalled();
  expect(routed).toEqual(['#/guides/new/preview', EDITOR]);
});

test('a link to one of its own tabs asks nothing', () => {
  function Editor() {
    useLeaveGuard(true, ASK, TABS);
    return <a href="#/guides/new/preview">Preview</a>;
  }
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const { getByText } = render(<Editor />);
  fireEvent.click(getByText('Preview'));
  expect(confirm).not.toHaveBeenCalled();
});

test('a move refused from another tab puts back that tab, not the first one', () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  renderHook(() => useLeaveGuard(true, ASK, TABS));
  move('#/guides/new/preview');
  routed = [];
  move('#/guides');
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(window.location.hash).toBe('#/guides/new/preview');
  expect(routed).toEqual([]);
  // And its own tabs still work after the refusal.
  move(EDITOR);
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(routed).toEqual([EDITOR, EDITOR]);
});
