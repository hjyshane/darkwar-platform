/**
 * Where the sign-in is kept: chosen at the sign-in screen, per device.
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
 * THE CHOICE IS READ AT EVERY WRITE, so it has to be recorded BEFORE the
 * sign-in call — `chooseStaySignedIn()` first, then `signInWith…`. That
 * includes Discord/Google, whose session is written by the page the provider
 * redirects back to, long after the button's handler has gone.
 *
 * NO CHOICE ON RECORD MEANS SESSIONSTORAGE. That is the state of every
 * browser on the day this shipped: a tab signed in under the August rule
 * keeps the August rule until its next sign-in, rather than being quietly
 * upgraded to something nobody chose. The checkbox's DEFAULT (ticked) is a
 * separate matter — `prefersStaySignedIn()`.
 */

/** The localStorage key holding the choice: '1' stay, '0' this tab only. */
export const CHOICE_KEY = 'dw:staySignedIn';

/** The shape of supabase-js's session key, including the local stack's,
 * whose key differs from the cloud one, and a chunked `.0` form. */
const SESSION_KEY = /^sb-.*-auth-token(\.\d+)?$/;

/** What supabase-js asks of a storage. */
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface Stores {
  local: Storage | null;
  session: Storage | null;
}

// Storage can be missing (Node, under the tests) or refuse every call
// (private mode, blocked site data). Neither may stop the app loading or the
// sign-in going through: the worst case is a session that does not outlive the
// page, which is what such a browser asked for.
function read(store: Storage | null, key: string): string | null {
  try {
    return store?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function write(store: Storage | null, key: string, value: string): void {
  try {
    store?.setItem(key, value);
  } catch {
    // See above.
  }
}

function remove(store: Storage | null, key: string): void {
  try {
    store?.removeItem(key);
  } catch {
    // See above.
  }
}

function stays(stores: Stores): boolean {
  return read(stores.local, CHOICE_KEY) === '1';
}

/** The storage supabase-js is given.
 *
 * Reads the choice on every call rather than once, because the choice is made
 * on a page that is already running — the client was created long before the
 * checkbox was ticked.
 *
 * A write goes to one store and is REMOVED from the other, so a session never
 * sits in both and the unticked case never leaves a refresh token in
 * localStorage. A read prefers localStorage when the choice says stay, and
 * falls back to the tab's own copy: a tab signed in before the choice was
 * recorded still finds its session until it writes the next one.
 */
export function createAuthStorage(stores: () => Stores): Store {
  return {
    getItem(key) {
      const current = stores();
      return (stays(current) ? read(current.local, key) : null) ?? read(current.session, key);
    },
    setItem(key, value) {
      const current = stores();
      const [keep, drop] = stays(current)
        ? [current.local, current.session]
        : [current.session, current.local];
      write(keep, key, value);
      remove(drop, key);
    },
    removeItem(key) {
      const current = stores();
      remove(current.local, key);
      remove(current.session, key);
    },
  };
}

/** Record the choice. Call it before the sign-in, never after. */
export function chooseStaySignedIn(stores: Stores, stay: boolean): void {
  write(stores.local, CHOICE_KEY, stay ? '1' : '0');
}

/** What the checkbox starts as: ticked, unless this device last said no.
 *
 * The device's last answer rather than a fixed default, so a shared PC whose
 * users untick it stays unticked for the next one. */
export function prefersStaySignedIn(stores: Stores): boolean {
  return read(stores.local, CHOICE_KEY) !== '0';
}

/** Drop a session left in localStorage that nobody chose to keep there.
 *
 * Before August every browser kept its session in localStorage, and before
 * today every one since has had it removed on load. Without this, a browser
 * that last visited before August would come back signed in on a refresh
 * token four months old — the exact thing August fixed. Only when the device
 * has NOT chosen to stay; when it has, that entry is the session.
 */
export function clearUnchosenSession(stores: Stores): void {
  const { local } = stores;
  if (local === null || stays(stores)) {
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
