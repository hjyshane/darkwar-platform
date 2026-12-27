// node --experimental-strip-types --test supabase/functions/game-login/*.test.ts
// The store and the database are stood in for; made-up IDs only.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_EMAIL_DOMAIN,
  type Deps,
  EMAIL_FORMAT,
  placeholderEmail,
  poll,
  start,
} from './login.ts';
import { readQrPoll, readQrToken } from './store.ts';

const SAMPLE_QR = '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a5b';
const VN_TOKEN = '11111111-2222-4333-8444-555555555555';
const UID = 1100000000000579;

function answer(body: unknown, status = 200): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
}

interface Fake {
  deps: Deps;
  calls: string[];
  deleted: string[];
}

function fake(opts: {
  store?: (url: string) => Response;
  rpc?: Record<string, { data?: unknown; error?: { message: string } }>;
  createFails?: boolean;
}): Fake {
  const calls: string[] = [];
  const deleted: string[] = [];
  const deps: Deps = {
    fetch: (async (input: string | URL | Request) => {
      const url = String(input);
      calls.push(`fetch ${url}`);
      return opts.store?.(url) ?? answer({ code: -1 });
    }) as typeof fetch,
    rpc: async (fn, args) => {
      calls.push(`rpc ${fn} ${JSON.stringify(args)}`);
      const r = opts.rpc?.[fn];
      return { data: r?.data ?? null, error: r?.error ?? null };
    },
    createUser: async ({ uid, name, store }) => {
      calls.push(`create ${uid} ${name} ${store}`);
      if (opts.createFails) throw new Error('Database error creating new user');
      return { id: 'new-user', email: `game-${uid}@game.test` };
    },
    deleteUser: async (id) => {
      deleted.push(id);
    },
    userEmail: async (id) => (id === 'old-user' ? 'old@test.invalid' : null),
    signInToken: async (email) => `hash-for-${email}`,
  };
  return { deps, calls, deleted };
}

describe('store answers', () => {
  it('reads the QR token', () => {
    assert.equal(readQrToken({ token: SAMPLE_QR.toUpperCase() }), SAMPLE_QR);
    assert.equal(readQrToken({ token: 'nope' }), null);
  });

  it('reads a scan, a wait, a refusal and a hand-off', () => {
    assert.deepEqual(readQrPoll({ code: -1 }, SAMPLE_QR), { state: 'waiting' });
    assert.deepEqual(readQrPoll({ code: 3 }, SAMPLE_QR), { state: 'refused', code: 3 });
    assert.deepEqual(
      readQrPoll({ code: 0, result: { token: String(UID), name: 'Duck' } }, SAMPLE_QR),
      {
        state: 'linked',
        uid: UID,
        key: SAMPLE_QR,
        name: 'Duck',
      },
    );
    assert.deepEqual(
      readQrPoll({ url: `https://store-vn.darkwar-survival.com/?uuid=${VN_TOKEN}` }, SAMPLE_QR),
      { state: 'moved', store: 'vn', token: VN_TOKEN },
    );
    assert.deepEqual(readQrPoll({ url: 'https://elsewhere.example/?uuid=x' }, SAMPLE_QR), {
      state: 'unreadable',
    });
  });
});

describe('start', () => {
  it('asks the store for a token and keeps it as a ticket', async () => {
    const f = fake({
      store: () => answer({ token: SAMPLE_QR }),
      rpc: { game_login_admit: { data: true } },
    });
    assert.deepEqual(await start('vn', f.deps, 'caller-hash'), {
      state: 'started',
      token: SAMPLE_QR,
      store: 'vn',
    });
    assert.equal(f.calls[0], 'rpc game_login_admit {"p_source":"caller-hash"}');
    assert.ok(f.calls[1]?.startsWith('fetch https://store-vn.darkwar-survival.com/getindex.php'));
    assert.equal(
      f.calls[2],
      `rpc game_login_issue {"p_token":"${SAMPLE_QR}","p_store":"vn","p_source":"caller-hash"}`,
    );
  });

  it('says so when the store will not', async () => {
    const f = fake({
      store: () => answer('', 502),
      rpc: { game_login_admit: { data: true } },
    });
    assert.deepEqual(await start('global', f.deps, null), {
      state: 'failed',
      problem: 'the store answered HTTP 502',
    });
  });

  it('does not ask the store for a caller over the limit, or when it cannot tell', async () => {
    for (const admit of [
      { data: false },
      { data: null },
      { error: { message: 'no such function' } },
    ]) {
      const f = fake({
        store: () => answer({ token: SAMPLE_QR }),
        rpc: { game_login_admit: admit },
      });
      assert.equal((await start('global', f.deps, 'caller-hash')).state, 'failed');
      assert.equal(f.calls.length, 1);
    }
  });
});

describe('poll', () => {
  it('does not ask the store about a token it never handed out', async () => {
    const f = fake({ rpc: { game_login_ticket: { data: null } } });
    assert.deepEqual(await poll(SAMPLE_QR, f.deps), { state: 'expired' });
    assert.equal(
      f.calls.some((c) => c.startsWith('fetch')),
      false,
    );
  });

  it('waits while nobody has scanned', async () => {
    const f = fake({ rpc: { game_login_ticket: { data: 'global' } } });
    assert.deepEqual(await poll(SAMPLE_QR, f.deps), { state: 'waiting' });
  });

  it('carries on at the other store when handed over', async () => {
    const f = fake({
      rpc: { game_login_ticket: { data: 'global' }, game_login_move: { data: true } },
      store: () => answer({ url: `https://store-vn.darkwar-survival.com/#/?uuid=${VN_TOKEN}` }),
    });
    assert.deepEqual(await poll(SAMPLE_QR, f.deps), {
      state: 'moved',
      token: VN_TOKEN,
      store: 'vn',
    });
  });

  const scanned = () => answer({ code: 0, result: { token: String(UID), name: 'Duck' } });

  it('signs in to the account the character signs in to', async () => {
    const f = fake({
      store: scanned,
      rpc: {
        game_login_ticket: { data: 'global' },
        game_login_resolve: { data: [{ outcome: 'existing', user_id: 'old-user' }] },
      },
    });
    assert.deepEqual(await poll(SAMPLE_QR, f.deps), {
      state: 'signed_in',
      tokenHash: 'hash-for-old@test.invalid',
      created: false,
    });
    assert.ok(
      f.calls.includes(
        `rpc game_login_resolve {"p_token":"${SAMPLE_QR}","p_game_uid":${UID},"p_key":"${SAMPLE_QR}"}`,
      ),
    );
  });

  it('refuses a character linked to an account that has not turned it on', async () => {
    const f = fake({
      store: scanned,
      rpc: {
        game_login_ticket: { data: 'global' },
        game_login_resolve: { data: [{ outcome: 'taken', user_id: null }] },
      },
    });
    assert.deepEqual(await poll(SAMPLE_QR, f.deps), { state: 'taken' });
    assert.equal(
      f.calls.some((c) => c.startsWith('create')),
      false,
    );
  });

  it('makes an account for a character that has none', async () => {
    const f = fake({
      store: scanned,
      rpc: {
        game_login_ticket: { data: 'vn' },
        game_login_resolve: { data: [{ outcome: 'new', user_id: null }] },
        game_login_attach: { data: [{ alliance_id: 'a', linked: true }] },
      },
    });
    assert.deepEqual(await poll(SAMPLE_QR, f.deps), {
      state: 'signed_in',
      tokenHash: `hash-for-game-${UID}@game.test`,
      created: true,
    });
    assert.ok(f.calls.includes(`create ${UID} Duck vn`));
  });

  it('removes the account it made when the database will not take it', async () => {
    const f = fake({
      store: scanned,
      rpc: {
        game_login_ticket: { data: 'global' },
        game_login_resolve: { data: [{ outcome: 'new', user_id: null }] },
        game_login_attach: { error: { message: 'not a fresh game sign-up' } },
      },
    });
    assert.deepEqual(await poll(SAMPLE_QR, f.deps), {
      state: 'failed',
      problem: 'not a fresh game sign-up',
    });
    assert.deepEqual(f.deleted, ['new-user']);
  });

  it('a spent ticket signs nobody in', async () => {
    const f = fake({
      store: scanned,
      rpc: {
        game_login_ticket: { data: 'global' },
        game_login_resolve: { data: [{ outcome: 'expired', user_id: null }] },
      },
    });
    assert.deepEqual(await poll(SAMPLE_QR, f.deps), { state: 'expired' });
  });
});

describe('add', () => {
  const scanned = () => answer({ code: 0, result: { token: String(UID), name: 'Duck' } });
  const adding = (outcome: string, name: string | null = 'Duck Two') =>
    fake({
      store: scanned,
      rpc: {
        game_login_ticket: { data: 'global' },
        game_login_add: { data: [{ outcome, name }] },
      },
    });

  it('joins the scanned character to the account that asked, and signs nobody in', async () => {
    const f = adding('added');
    assert.deepEqual(await poll(SAMPLE_QR, f.deps, 'old-user'), {
      state: 'added',
      name: 'Duck Two',
      already: false,
    });
    assert.ok(
      f.calls.includes(
        `rpc game_login_add {"p_token":"${SAMPLE_QR}","p_game_uid":${UID},"p_key":"${SAMPLE_QR}","p_user_id":"old-user"}`,
      ),
    );
    assert.equal(
      f.calls.some((c) => c.includes('game_login_resolve') || c.startsWith('create')),
      false,
    );
  });

  it('passes on what the database decided', async () => {
    const outcome = async (o: string) => poll(SAMPLE_QR, adding(o, null).deps, 'old-user');
    assert.deepEqual(await outcome('already'), { state: 'added', name: 'Duck', already: true });
    assert.deepEqual(await outcome('taken'), { state: 'taken' });
    assert.deepEqual(await outcome('not_on_roster'), { state: 'not_added', why: 'not_on_roster' });
    assert.deepEqual(await outcome('not_member'), { state: 'not_added', why: 'not_member' });
    assert.deepEqual(await outcome('expired'), { state: 'expired' });
  });
});

describe('placeholder address', () => {
  it('passes the only check Supabase Auth makes, for the longest game UID', () => {
    const email = placeholderEmail(9_007_199_254_740_991);
    assert.equal(email, `game-9007199254740991@${DEFAULT_EMAIL_DOMAIN}`);
    assert.ok(EMAIL_FORMAT.test(email));
    assert.ok(email.length <= 255);
    // Already lower case: Auth lowercases what it stores, and the sign-in link
    // is asked for by this same string.
    assert.equal(email, email.toLowerCase());
  });

  it('uses a configured domain, and falls back when it would not pass', () => {
    assert.equal(placeholderEmail(UID, ' Players.Example.Org '), `game-${UID}@players.example.org`);
    assert.equal(placeholderEmail(UID, 'not a domain'), `game-${UID}@${DEFAULT_EMAIL_DOMAIN}`);
    assert.equal(placeholderEmail(UID, ''), `game-${UID}@${DEFAULT_EMAIL_DOMAIN}`);
    assert.equal(placeholderEmail(UID, null), `game-${UID}@${DEFAULT_EMAIL_DOMAIN}`);
  });

  it('turns away what the format check turns away', () => {
    assert.equal(EMAIL_FORMAT.test('game-1@-bad.example'), false);
    assert.equal(EMAIL_FORMAT.test('game 1@example.org'), false);
  });
});
