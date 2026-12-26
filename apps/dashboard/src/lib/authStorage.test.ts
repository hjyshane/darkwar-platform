import { describe, expect, it } from 'vitest';
import {
  CHOICE_KEY,
  KEPT_KEY,
  type Stores,
  chooseStaySignedIn,
  clearUnchosenSession,
  createAuthStorage,
  prefersStaySignedIn,
} from './authStorage';

/** A Storage over a Map. `full` makes every write throw, as a quota would. */
function memory(seed: Record<string, string> = {}, options: { full?: boolean } = {}): Storage {
  const map = new Map(Object.entries(seed));
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key) => map.get(key) ?? null,
    key: (index) => [...map.keys()][index] ?? null,
    removeItem: (key) => {
      map.delete(key);
    },
    setItem: (key, value) => {
      if (options.full) {
        throw new DOMException('quota', 'QuotaExceededError');
      }
      map.set(key, value);
    },
  };
}

/** Throws on every call, like storage in a browser that blocks site data. */
const blocked: Storage = {
  get length(): number {
    throw new Error('blocked');
  },
  clear() {
    throw new Error('blocked');
  },
  getItem() {
    throw new Error('blocked');
  },
  key() {
    throw new Error('blocked');
  },
  removeItem() {
    throw new Error('blocked');
  },
  setItem() {
    throw new Error('blocked');
  },
};

const KEY = 'sb-abcdefghijklmnopqrst-auth-token';

/** One tab: its own sessionStorage over a localStorage it may share. */
function tab(local: Storage, session: Storage = memory()) {
  const stores: Stores = { local, session };
  return { stores, storage: createAuthStorage(() => stores) };
}

describe('the secret of a sign-in in flight', () => {
  const VERIFIER = `${KEY}-flow-f1-code-verifier`;

  it('can be read by the tab an email link opens, with the box unticked', () => {
    const local = memory();
    const asked = tab(local);
    chooseStaySignedIn(asked.stores, false);
    asked.storage.setItem(VERIFIER, 'secret');
    const opened = tab(local);
    expect(opened.storage.getItem(VERIFIER)).toBe('secret');
    opened.storage.removeItem(VERIFIER);
    expect(asked.storage.getItem(VERIFIER)).toBeNull();
  });

  it('leaves the checkbox for the session that follows', () => {
    const { stores, storage } = tab(memory());
    chooseStaySignedIn(stores, false);
    storage.setItem(VERIFIER, 'secret');
    storage.setItem(KEY, 'token');
    expect(stores.session?.getItem(KEY)).toBe('token');
    expect(stores.local?.getItem(KEY)).toBeNull();
  });

  it('stays in the tab when the device refuses it', () => {
    const { stores, storage } = tab(memory({}, { full: true }));
    storage.setItem(VERIFIER, 'secret');
    expect(stores.session?.getItem(VERIFIER)).toBe('secret');
  });
});

describe('a sign-in', () => {
  it('lands in localStorage when the box was ticked, and is marked as kept', () => {
    const { stores, storage } = tab(memory());
    chooseStaySignedIn(stores, true);
    storage.setItem(KEY, 'token');
    expect(stores.local?.getItem(KEY)).toBe('token');
    expect(stores.local?.getItem(KEPT_KEY)).toBe('1');
    expect(stores.session?.getItem(KEY)).toBeNull();
    expect(storage.getItem(KEY)).toBe('token');
  });

  it('lands in this tab only when it was not', () => {
    const { stores, storage } = tab(memory());
    chooseStaySignedIn(stores, false);
    storage.setItem(KEY, 'token');
    expect(stores.session?.getItem(KEY)).toBe('token');
    expect(stores.local?.getItem(KEY)).toBeNull();
    expect(stores.local?.getItem(KEPT_KEY)).toBeNull();
  });

  it('uses up the choice: the next write follows where the session is', () => {
    const { stores, storage } = tab(memory());
    chooseStaySignedIn(stores, false);
    storage.setItem(KEY, 'token');
    expect(stores.session?.getItem(CHOICE_KEY)).toBeNull();
    // Another tab ticking the box later changes the device's answer…
    stores.local?.setItem(CHOICE_KEY, '1');
    // …and this tab's refresh still stays in this tab.
    storage.setItem(KEY, 'refreshed');
    expect(stores.session?.getItem(KEY)).toBe('refreshed');
    expect(stores.local?.getItem(KEY)).toBeNull();
  });

  it('is not consumed by a companion key written before the session', () => {
    const { stores, storage } = tab(memory());
    chooseStaySignedIn(stores, true);
    storage.setItem(`${KEY}-code-verifier`, 'pkce');
    expect(stores.session?.getItem(CHOICE_KEY)).toBe('1');
    storage.setItem(KEY, 'token');
    expect(stores.local?.getItem(KEY)).toBe('token');
  });

  // The confirmation link from a sign-up email opens a new tab, which never
  // saw the checkbox. The sign-up tab recorded the answer for the device.
  it('arriving by email link follows the device’s last answer', () => {
    const local = memory();
    const signUpTab = tab(local);
    chooseStaySignedIn(signUpTab.stores, true);

    const linkTab = tab(local);
    linkTab.storage.setItem(KEY, 'token');
    expect(local.getItem(KEY)).toBe('token');
  });
});

describe('another tab', () => {
  // Codex review on #702: a failed attempt in tab B must not move tab A's
  // session — and the first version would have, at A's next refresh.
  it('cannot move an existing session by ticking the box, even on a failed attempt', () => {
    const local = memory();
    const a = tab(local, memory({ [KEY]: 'tab-only' }));
    const b = tab(local);
    chooseStaySignedIn(b.stores, true); // B's password is then rejected: nothing lands.
    a.storage.setItem(KEY, 'refreshed');
    expect(a.stores.session?.getItem(KEY)).toBe('refreshed');
    expect(local.getItem(KEY)).toBeNull();
  });

  // The day this shipped: every signed-in tab had its session in
  // sessionStorage and no choice on record.
  it('leaves a session from before this change in its tab', () => {
    const local = memory({ [CHOICE_KEY]: '1' });
    const old = tab(local, memory({ [KEY]: 'august' }));
    expect(old.storage.getItem(KEY)).toBe('august');
    old.storage.setItem(KEY, 'refreshed');
    expect(old.stores.session?.getItem(KEY)).toBe('refreshed');
    expect(local.getItem(KEY)).toBeNull();
  });

  it('a tab-only refresh does not touch the session another tab kept', () => {
    const local = memory({ [KEY]: 'kept', [KEPT_KEY]: '1' });
    const a = tab(local, memory({ [KEY]: 'tab-only' }));
    a.storage.setItem(KEY, 'refreshed');
    expect(local.getItem(KEY)).toBe('kept');
    expect(a.storage.getItem(KEY)).toBe('refreshed');
  });

  it('a new tab finds the kept session and keeps it kept', () => {
    const local = memory({ [KEY]: 'kept', [KEPT_KEY]: '1' });
    const fresh = tab(local);
    expect(fresh.storage.getItem(KEY)).toBe('kept');
    fresh.storage.setItem(KEY, 'refreshed');
    expect(local.getItem(KEY)).toBe('refreshed');
    expect(fresh.stores.session?.getItem(KEY)).toBeNull();
  });
});

describe('a full localStorage', () => {
  // Codex review on #702: the first version swallowed the failed write and
  // then removed the only other copy, losing the session.
  it('falls back to the tab rather than losing the session', () => {
    const { stores, storage } = tab(memory({}, { full: true }));
    chooseStaySignedIn(stores, true);
    storage.setItem(KEY, 'token');
    expect(stores.session?.getItem(KEY)).toBe('token');
    expect(storage.getItem(KEY)).toBe('token');
  });

  it('removes the stale copy it could not overwrite', () => {
    const local = memory({ [KEY]: 'rotated-away', [KEPT_KEY]: '1' }, { full: true });
    const { stores, storage } = tab(local);
    storage.setItem(KEY, 'refreshed');
    expect(local.getItem(KEY)).toBeNull();
    expect(stores.session?.getItem(KEY)).toBe('refreshed');
    expect(storage.getItem(KEY)).toBe('refreshed');
  });
});

describe('signing out', () => {
  it('clears both stores and the kept mark', () => {
    const { stores, storage } = tab(
      memory({ [KEY]: 'a', [KEPT_KEY]: '1' }),
      memory({ [KEY]: 'b' }),
    );
    storage.removeItem(KEY);
    expect(stores.local?.getItem(KEY)).toBeNull();
    expect(stores.session?.getItem(KEY)).toBeNull();
    expect(stores.local?.getItem(KEPT_KEY)).toBeNull();
  });
});

describe('storage that is missing or blocked', () => {
  it('never throws', () => {
    for (const stores of [
      { local: null, session: null },
      { local: blocked, session: blocked },
    ] satisfies Stores[]) {
      const storage = createAuthStorage(() => stores);
      expect(() => chooseStaySignedIn(stores, true)).not.toThrow();
      expect(() => storage.setItem(KEY, 'token')).not.toThrow();
      expect(storage.getItem(KEY)).toBeNull();
      expect(() => storage.removeItem(KEY)).not.toThrow();
      expect(() => clearUnchosenSession(stores)).not.toThrow();
      expect(prefersStaySignedIn(stores)).toBe(true);
    }
  });
});

describe('the checkbox', () => {
  it('starts ticked on a device that has never answered', () => {
    expect(prefersStaySignedIn(tab(memory()).stores)).toBe(true);
  });

  it('starts as the device last answered, in any tab', () => {
    const local = memory();
    chooseStaySignedIn(tab(local).stores, false);
    expect(prefersStaySignedIn(tab(local).stores)).toBe(false);
    chooseStaySignedIn(tab(local).stores, true);
    expect(prefersStaySignedIn(tab(local).stores)).toBe(true);
  });
});

describe('clearing a session nobody chose to keep', () => {
  it('removes every supabase session key, chunked or not, and nothing else', () => {
    const local = memory({
      [KEY]: 'cloud',
      'sb-127-auth-token': 'local stack',
      'sb-127-auth-token.0': 'chunk',
      [`${KEY}-code-verifier`]: 'pkce',
      'dw:theme': 'dark',
    });
    clearUnchosenSession({ local, session: null });
    expect(local.getItem(KEY)).toBeNull();
    expect(local.getItem('sb-127-auth-token')).toBeNull();
    expect(local.getItem('sb-127-auth-token.0')).toBeNull();
    expect(local.getItem(`${KEY}-code-verifier`)).toBe('pkce');
    expect(local.getItem('dw:theme')).toBe('dark');
  });

  // A device answer of "stay" is not enough: it is written before the
  // sign-in, which may then fail. Only a session that landed is marked.
  it('ignores the device answer and looks only for the kept mark', () => {
    const local = memory({ [KEY]: 'from-before-august', [CHOICE_KEY]: '1' });
    clearUnchosenSession({ local, session: null });
    expect(local.getItem(KEY)).toBeNull();
  });

  it('leaves a kept session alone', () => {
    const local = memory({ [KEY]: 'kept', [KEPT_KEY]: '1' });
    clearUnchosenSession({ local, session: null });
    expect(local.getItem(KEY)).toBe('kept');
  });
});
