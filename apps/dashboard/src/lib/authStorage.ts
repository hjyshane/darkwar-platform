/**
 * Where the sign-in is kept: chosen at the sign-in screen, for that sign-in.
 *
 * TWO COMPLAINTS, PULLING OPPOSITE WAYS.
 *
 * 2026-08-04 (`2523513a`): the client had no auth options, so the defaults
 * applied — localStorage with a self-renewing refresh token. Quitting the
 * browser came back signed in as admin, and one sign-in on a shared machine
 * was a permanent one. The fix moved the session to sessionStorage.
 *
 * 2026-12-04: "the login session is too short". sessionStorage is per TAB,
 * not per browser: closing the tab signs you out, and every tab that was not
 * duplicated from a signed-in one starts signed out — a typed address, a
 * bookmark, a link from Discord, a phone's home-screen icon. For a member on
 * their own phone that is a sign-in every visit.
 *
 * Both were right about their own machine, so the reader says which machine
 * this is: "Stay signed in" on the sign-in screen, ticked by default. Ticked
 * keeps the session in localStorage (survives closing the browser, shared by
 * every tab); unticked keeps the August behaviour exactly.
 *
 * THE CHOICE BELONGS TO ONE SIGN-IN, NOT TO THE DEVICE. A session stays in the
 * store it landed in until it ends. So a sign-in in another tab — or one whose
 * password was wrong — never moves this tab's session, and a tab signed in
 * before this shipped keeps the August rule until its own next sign-in. (The
 * first version read a device-wide choice at every write, and a failed attempt
 * in one tab would have moved another tab's session into localStorage.)
 *
 * How the choice reaches the write: `chooseStaySignedIn()` runs BEFORE the
 * sign-in call and leaves it in this tab's sessionStorage, where the session
 * write picks it up and clears it. That includes Discord/Google: the session
 * is written by the page the provider sends back to, in the same tab, long
 * after the button's handler has gone.
 */

/** The choice: in sessionStorage, this tab's sign-in in flight; in
 * localStorage, the device's last answer ('1' stay, '0' this tab only). */
export const CHOICE_KEY = 'dw:staySignedIn';

/** Set while localStorage holds a session somebody chose to keep there.
 * Without it, a session found there on load is a leftover (see below). */
export const KEPT_KEY = 'dw:sessionKept';

/** The shape of supabase-js's session key, including the local stack's,
 * whose key differs from the cloud one, and a chunked `.0` form. Its
 * `-code-verifier` and `-user` companions do not match. */
const SESSION_KEY = /^sb-.*-auth-token(\.\d+)?$/;

/** The secrets a PKCE sign-in in flight leaves behind, and their index. */
const VERIFIER_KEY = /^sb-.*-code-verifier$/;

/** What supabase-js asks of a storage. */
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface Stores {
  local: Storage | null;
  session: Storage | null;
}

// Storage can be missing (Node, under the tests), refuse every call (private
// mode, blocked site data) or refuse a write (quota). None of these may stop
// the app loading or the sign-in going through.
function read(store: Storage | null, key: string): string | null {
  try {
    return store?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

/** True only when the value is there to be read back. */
function write(store: Storage | null, key: string, value: string): boolean {
  if (store === null) {
    return false;
  }
  try {
    store.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function remove(store: Storage | null, key: string): void {
  try {
    store?.removeItem(key);
  } catch {
    // See above.
  }
}

/** Where a write of `key` belongs, in order of what is known:
 * 1. a sign-in from this tab is landing — what its checkbox said;
 * 2. this tab already has it — keep it in the tab;
 * 3. the device kept it — keep it there;
 * 4. a sign-in that never passed a checkbox in this tab (the confirmation
 *    link from a sign-up email opens a new one) — the device's last answer. */
function stays(stores: Stores, key: string, pending: string | null): boolean {
  if (pending !== null) {
    return pending === '1';
  }
  if (read(stores.session, key) !== null) {
    return false;
  }
  if (read(stores.local, key) !== null) {
    return true;
  }
  return read(stores.local, CHOICE_KEY) === '1';
}

/** The storage supabase-js is given.
 *
 * Reads this tab's own copy first, then the device's: a tab signed in for
 * itself keeps its own session even after another tab kept one.
 *
 * A write that localStorage refuses (quota) goes to the tab instead, and the
 * stale copy left in localStorage is removed: a session that ends with the
 * tab beats one lost at the next read, and a refresh token that has already
 * been rotated must not be left for a new tab to replay — reuse detection
 * would end the session everywhere.
 *
 * Signing out removes both, because supabase-js signs out globally: the
 * device's copy is revoked too, and leaving it would show this tab signed in
 * on a dead token until it expired. The same call follows a failed refresh,
 * so a tab whose own session died also clears one another tab kept — rare
 * (it needs two different sign-ins open at once in one browser), and it
 * costs a sign-in, never a wrong one.
 */
export function createAuthStorage(stores: () => Stores): Store {
  return {
    getItem(key) {
      const current = stores();
      return read(current.session, key) ?? read(current.local, key);
    },
    setItem(key, value) {
      const current = stores();
      if (VERIFIER_KEY.test(key)) {
        // Always the device's store, whatever the checkbox said: the
        // confirmation email opens in a new tab, which cannot read this one's.
        // It signs nobody in by itself and goes once the code is spent.
        if (write(current.local, key, value)) {
          remove(current.session, key);
        } else {
          write(current.session, key, value);
        }
        return;
      }
      const isSession = SESSION_KEY.test(key);
      const pending = isSession ? read(current.session, CHOICE_KEY) : null;
      if (stays(current, key, pending)) {
        if (write(current.local, key, value)) {
          remove(current.session, key);
          if (isSession) {
            write(current.local, KEPT_KEY, '1');
          }
        } else if (write(current.session, key, value)) {
          remove(current.local, key);
        }
      } else {
        // Never touches localStorage: what is there belongs to another tab.
        write(current.session, key, value);
      }
      if (pending !== null) {
        // Landed. From here the session stays where it is (rule 2 or 3).
        remove(current.session, CHOICE_KEY);
      }
    },
    removeItem(key) {
      const current = stores();
      remove(current.local, key);
      remove(current.session, key);
      if (SESSION_KEY.test(key)) {
        remove(current.local, KEPT_KEY);
      }
    },
  };
}

/** Record the checkbox for the sign-in about to start. Call it before
 * `signInWith…`/`signUp`, never after.
 *
 * For this tab's sign-in, and as the device's last answer — which only sets
 * the checkbox next time and decides a sign-in that arrives by email link. It
 * moves no session that already exists. */
export function chooseStaySignedIn(stores: Stores, stay: boolean): void {
  const value = stay ? '1' : '0';
  write(stores.session, CHOICE_KEY, value);
  write(stores.local, CHOICE_KEY, value);
}

/** What the checkbox starts as: ticked, unless this tab or device last said
 * no. The last answer rather than a fixed default, so a shared PC whose users
 * untick it stays unticked for the next one. */
export function prefersStaySignedIn(stores: Stores): boolean {
  return (read(stores.session, CHOICE_KEY) ?? read(stores.local, CHOICE_KEY)) !== '0';
}

/** Drop a session in localStorage that nobody chose to keep there.
 *
 * Before August every browser kept its session in localStorage, and from
 * August until this change every load removed it. A browser that last visited
 * before August still has one, and without this it would come back signed in
 * on a refresh token four months old — the exact thing August fixed. A
 * session kept by choice carries `KEPT_KEY` and is left alone.
 */
export function clearUnchosenSession(stores: Stores): void {
  const { local } = stores;
  if (local === null || read(local, KEPT_KEY) === '1') {
    return;
  }
  try {
    for (let i = local.length - 1; i >= 0; i -= 1) {
      const key = local.key(i);
      if (key !== null && SESSION_KEY.test(key)) {
        local.removeItem(key);
      }
    }
  } catch {
    // Failing to tidy up must not stop the app loading.
  }
}

/** The browser's own stores, or nulls where there are none (Node) or
 * touching them throws (blocked site data). */
export function browserStores(): Stores {
  return { local: tryStore('localStorage'), session: tryStore('sessionStorage') };
}

function tryStore(name: 'localStorage' | 'sessionStorage'): Storage | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    return window[name];
  } catch {
    return null;
  }
}
