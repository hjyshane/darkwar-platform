import { describe, expect, it, vi } from 'vitest';
import { checkPastedKey, pastedLoginFor } from './pastedKey';
import { STORE_ORIGINS, type Store } from './storeQr';

// Made-up values: no real login in this file.
const KEY = '00000000-0000-4000-8000-000000000001';
const MOVED = '00000000-0000-4000-8000-000000000002';
const MINE = { game_uid: 1100000000000001, name: 'Duck' };

const nobody = { code: -1, message: '' };
const loggedIn = (uid: number, uuid = KEY) => ({
  code: 0,
  result: { token: String(uid), uuid, name: 'Duck' },
});

/** Each store answering with a body, an HTTP status, or a dead connection. */
function stores(answers: Record<Store, unknown>) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const store = url.startsWith(STORE_ORIGINS.vn) ? 'vn' : 'global';
    const answer = answers[store];
    if (answer instanceof Error) throw answer;
    return typeof answer === 'number'
      ? new Response('', { status: answer })
      : new Response(typeof answer === 'string' ? answer : JSON.stringify(answer));
  });
}

describe('checkPastedKey', () => {
  it('says whose login a working key is, and asks no further', async () => {
    const fetcher = stores({ global: loggedIn(MINE.game_uid), vn: nobody });
    await expect(checkPastedKey(KEY, fetcher)).resolves.toEqual({
      state: 'ok',
      uid: MINE.game_uid,
      key: KEY,
      name: 'Duck',
      store: 'global',
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('finds a key of the VN store, which a paste does not name', async () => {
    const fetcher = stores({ global: nobody, vn: loggedIn(MINE.game_uid) });
    await expect(checkPastedKey(KEY, fetcher)).resolves.toMatchObject({ state: 'ok', store: 'vn' });
  });

  it('follows a hand-off to the other store', async () => {
    const fetcher = stores({
      global: { url: `${STORE_ORIGINS.vn}?uuid=${MOVED}` },
      vn: loggedIn(MINE.game_uid, MOVED),
    });
    await expect(checkPastedKey(KEY, fetcher)).resolves.toMatchObject({
      state: 'ok',
      key: MOVED,
      store: 'vn',
    });
  });

  it('says nobody is logged in only when every store said so', async () => {
    await expect(checkPastedKey(KEY, stores({ global: nobody, vn: nobody }))).resolves.toEqual({
      state: 'nobody',
    });
    for (const silent of [500, new Error('offline'), '<html>']) {
      await expect(checkPastedKey(KEY, stores({ global: nobody, vn: silent }))).resolves.toEqual({
        state: 'no-answer',
      });
    }
  });

  it('names a store this page does not know, and only its host', async () => {
    const fetcher = stores({
      global: { url: `https://store-xx.example/?uuid=${MOVED}` },
      vn: nobody,
    });
    await expect(checkPastedKey(KEY, fetcher)).resolves.toEqual({
      state: 'unreadable',
      problem: { why: 'other-store', host: 'store-xx.example' },
    });
  });
});

describe('pastedLoginFor', () => {
  const t = undefined;

  it('gives back the key and the store that knows it', async () => {
    const check = async () =>
      ({ state: 'ok', uid: MINE.game_uid, key: KEY, name: 'Duck', store: 'vn' }) as const;
    await expect(pastedLoginFor(MINE, KEY, t, check)).resolves.toEqual({ key: KEY, store: 'vn' });
  });

  it('refuses the login of another character', async () => {
    const check = async () =>
      ({ state: 'ok', uid: 1100000000000009, key: KEY, name: 'Goose', store: 'global' }) as const;
    await expect(pastedLoginFor(MINE, KEY, t, check)).rejects.toThrow(
      'this key logs in Goose (1100000000000009), not Duck.',
    );
  });

  it('refuses a key nobody is logged in with, or that could not be checked', async () => {
    await expect(pastedLoginFor(MINE, KEY, t, async () => ({ state: 'nobody' }))).rejects.toThrow(
      'nobody is logged in to the store with this key',
    );
    await expect(
      pastedLoginFor(MINE, KEY, t, async () => ({ state: 'no-answer' })),
    ).rejects.toThrow('the store did not answer');
  });
});
