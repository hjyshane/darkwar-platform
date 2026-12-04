import { describe, expect, it } from 'vitest';
import {
  CHOICE_KEY,
  type Stores,
  chooseStaySignedIn,
  clearUnchosenSession,
  createAuthStorage,
  prefersStaySignedIn,
} from './authStorage';

/** A Storage over a Map, enough for these functions. */
function memory(seed: Record<string, string> = {}): Storage {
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

function setup(seed: { local?: Record<string, string>; session?: Record<string, string> } = {}) {
  const stores: Stores = { local: memory(seed.local), session: memory(seed.session) };
  return { stores, storage: createAuthStorage(() => stores) };
}

describe('the sign-in storage', () => {
  it('keeps a session in localStorage when the reader chose to stay signed in', () => {
    const { stores, storage } = setup();
    chooseStaySignedIn(stores, true);
    storage.setItem(KEY, 'token');
    expect(stores.local?.getItem(KEY)).toBe('token');
    expect(stores.session?.getItem(KEY)).toBeNull();
    expect(storage.getItem(KEY)).toBe('token');
  });

  it('keeps it in this tab only when they did not', () => {
    const { stores, storage } = setup();
    chooseStaySignedIn(stores, false);
    storage.setItem(KEY, 'token');
    expect(stores.session?.getItem(KEY)).toBe('token');
    expect(stores.local?.getItem(KEY)).toBeNull();
  });

  // The day this shipped, every signed-in tab had its session in
  // sessionStorage and no choice on record. It stays where it was until the
  // next sign-in; nobody is upgraded to a persistent session they never chose.
  it('treats no choice on record as this tab only', () => {
    const { stores, storage } = setup({ session: { [KEY]: 'august' } });
    expect(storage.getItem(KEY)).toBe('august');
    storage.setItem(KEY, 'refreshed');
    expect(stores.session?.getItem(KEY)).toBe('refreshed');
    expect(stores.local?.getItem(KEY)).toBeNull();
  });

  it('never leaves a copy in the other store', () => {
    const { stores, storage } = setup({ local: { [KEY]: 'old' } });
    chooseStaySignedIn(stores, false);
    storage.setItem(KEY, 'new');
    expect(stores.local?.getItem(KEY)).toBeNull();

    chooseStaySignedIn(stores, true);
    storage.setItem(KEY, 'newer');
    expect(stores.session?.getItem(KEY)).toBeNull();
    expect(stores.local?.getItem(KEY)).toBe('newer');
  });

  it('does not read a localStorage session the device did not choose to keep', () => {
    const { storage } = setup({ local: { [KEY]: 'from-before-august' } });
    expect(storage.getItem(KEY)).toBeNull();
  });

  // A tab signed in under the old rule, after another tab ticked the box.
  it('falls back to the tab copy when staying but nothing is kept yet', () => {
    const { stores, storage } = setup({ session: { [KEY]: 'tab' } });
    chooseStaySignedIn(stores, true);
    expect(storage.getItem(KEY)).toBe('tab');
  });

  it('signs out of both stores', () => {
    const { stores, storage } = setup({ local: { [KEY]: 'a' }, session: { [KEY]: 'b' } });
    storage.removeItem(KEY);
    expect(stores.local?.getItem(KEY)).toBeNull();
    expect(stores.session?.getItem(KEY)).toBeNull();
  });

  it('survives storage that is missing or blocked', () => {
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
    expect(prefersStaySignedIn(setup().stores)).toBe(true);
  });

  it('starts as the device last answered', () => {
    const { stores } = setup();
    chooseStaySignedIn(stores, false);
    expect(prefersStaySignedIn(stores)).toBe(false);
    chooseStaySignedIn(stores, true);
    expect(prefersStaySignedIn(stores)).toBe(true);
  });
});

describe('clearing a session nobody chose to keep', () => {
  it('removes every supabase session key, chunked or not, and nothing else', () => {
    const { stores } = setup({
      local: {
        [KEY]: 'cloud',
        'sb-127-auth-token': 'local stack',
        'sb-127-auth-token.0': 'chunk',
        [`${KEY}-code-verifier`]: 'pkce',
        'dw:theme': 'dark',
      },
    });
    clearUnchosenSession(stores);
    expect(stores.local?.getItem(KEY)).toBeNull();
    expect(stores.local?.getItem('sb-127-auth-token')).toBeNull();
    expect(stores.local?.getItem('sb-127-auth-token.0')).toBeNull();
    expect(stores.local?.getItem(`${KEY}-code-verifier`)).toBe('pkce');
    expect(stores.local?.getItem('dw:theme')).toBe('dark');
  });

  it('leaves the session alone when the device chose to stay', () => {
    const { stores } = setup({ local: { [KEY]: 'kept', [CHOICE_KEY]: '1' } });
    clearUnchosenSession(stores);
    expect(stores.local?.getItem(KEY)).toBe('kept');
  });

  it('clears it when the device chose not to', () => {
    const { stores } = setup({ local: { [KEY]: 'left', [CHOICE_KEY]: '0' } });
    clearUnchosenSession(stores);
    expect(stores.local?.getItem(KEY)).toBeNull();
  });
});
