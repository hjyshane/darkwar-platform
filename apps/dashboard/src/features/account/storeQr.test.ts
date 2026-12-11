import { describe, expect, it, vi } from 'vitest';
import {
  STORE_ORIGIN,
  gameLoginLink,
  parseBody,
  pollQrLogin,
  readQrPoll,
  readQrToken,
  readResume,
  readStoreHandOff,
  requestQrToken,
  withResume,
  withoutResume,
} from './storeQr';

// Made-up values: no real login token or player is in this file.
const SAMPLE_QR = '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a5b';
// Game UIDs fit a JS number (the dashboard keeps them as numbers throughout).
const UID = '58012345678';

function answer(text: string, status = 200): Response {
  return new Response(text, { status });
}

describe('readQrToken', () => {
  it('takes the token the store hands out', () => {
    expect(readQrToken({ token: SAMPLE_QR.toUpperCase() })).toBe(SAMPLE_QR);
  });

  it('refuses an answer without one, or one that cannot be a key', () => {
    expect(readQrToken({})).toBeNull();
    expect(readQrToken({ token: 'abc' })).toBeNull();
    expect(readQrToken(null)).toBeNull();
    expect(readQrToken([SAMPLE_QR])).toBeNull();
  });
});

describe('readStoreHandOff', () => {
  it('reads the store and token from a link into the VN store, query or hash', () => {
    expect(
      readStoreHandOff(`https://store-vn.darkwar-survival.com/#/?uuid=${SAMPLE_QR}&lang=vi`),
    ).toEqual({ store: 'vn', token: SAMPLE_QR });
    expect(
      readStoreHandOff(`https://store-vn.darkwar-survival.com/?uuid=${SAMPLE_QR.toUpperCase()}`),
    ).toEqual({ store: 'vn', token: SAMPLE_QR });
  });

  it('refuses a link anywhere else, or one without a usable token', () => {
    expect(readStoreHandOff(`https://example.com/?uuid=${SAMPLE_QR}`)).toBeNull();
    expect(
      readStoreHandOff(`https://evil.darkwar-survival.com.example/?uuid=${SAMPLE_QR}`),
    ).toBeNull();
    expect(readStoreHandOff('https://store-vn.darkwar-survival.com/#/?uuid=nope')).toBeNull();
    expect(readStoreHandOff('not a link')).toBeNull();
  });
});

describe('readQrPoll', () => {
  it('follows a hand-off to the store the account belongs to', () => {
    expect(
      readQrPoll({ url: `https://store-vn.darkwar-survival.com/#/?uuid=${SAMPLE_QR}` }, SAMPLE_QR),
    ).toEqual({ state: 'moved', store: 'vn', token: SAMPLE_QR });
  });

  it('names a store it does not know by its host, and keeps nothing else of the link', () => {
    // What an Australian account most likely got (2026-12-10): a hand-off to a
    // store this page has not been taught. The token rides in the link; only
    // the host may come out.
    const poll = readQrPoll(
      { url: `https://store-xx.darkwar-survival.com/#/?uuid=${SAMPLE_QR}&lang=en` },
      SAMPLE_QR,
    );
    expect(poll).toEqual({
      state: 'unreadable',
      problem: { why: 'other-store', host: 'store-xx.darkwar-survival.com' },
    });
    expect(JSON.stringify(poll)).not.toContain(SAMPLE_QR);
    expect(
      readQrPoll({ url: `https://user:${SAMPLE_QR}@example.com:8443/p?uuid=x` }, SAMPLE_QR),
    ).toEqual({ state: 'unreadable', problem: { why: 'other-store', host: 'example.com:8443' } });
  });

  it('tells a link into our own store it cannot follow from a store it does not know', () => {
    expect(
      readQrPoll({ url: 'https://store-vn.darkwar-survival.com/#/?lang=vi' }, SAMPLE_QR),
    ).toEqual({
      state: 'unreadable',
      problem: { why: 'not-followed', host: 'store-vn.darkwar-survival.com' },
    });
  });

  it('does not name anything for a link that is not one', () => {
    for (const url of ['not a link', `javascript:alert('${SAMPLE_QR}')`]) {
      expect(readQrPoll({ url }, SAMPLE_QR)).toEqual({
        state: 'unreadable',
        problem: { why: 'answer' },
      });
    }
  });

  it('keeps waiting while nobody has scanned', () => {
    expect(readQrPoll({ code: -1 }, SAMPLE_QR)).toEqual({ state: 'waiting' });
    expect(readQrPoll({ code: '-2' }, SAMPLE_QR)).toEqual({ state: 'waiting' });
  });

  it('reads the player once the game has scanned it', () => {
    expect(
      readQrPoll(
        { code: 0, result: { token: UID, uuid: SAMPLE_QR, name: 'Duck', level: 30 } },
        SAMPLE_QR,
      ),
    ).toEqual({ state: 'linked', uid: Number(UID), key: SAMPLE_QR, name: 'Duck' });
  });

  it('falls back to the QR token when the answer carries no uuid', () => {
    expect(readQrPoll({ code: 0, result: { token: Number(UID) } }, SAMPLE_QR)).toEqual({
      state: 'linked',
      uid: Number(UID),
      key: SAMPLE_QR,
      name: '',
    });
  });

  it('says the QR was refused when the store says no', () => {
    expect(readQrPoll({ code: 10002001 }, SAMPLE_QR)).toEqual({ state: 'refused', code: 10002001 });
  });

  it('does not guess at an answer it cannot read', () => {
    const answer = { state: 'unreadable', problem: { why: 'answer' } };
    expect(readQrPoll(null, SAMPLE_QR)).toEqual(answer);
    expect(readQrPoll({ message: 'hi' }, SAMPLE_QR)).toEqual(answer);
    expect(readQrPoll({ code: 'zero' }, SAMPLE_QR)).toEqual(answer);
  });

  it('does not guess at a login it cannot use', () => {
    const login = { state: 'unreadable', problem: { why: 'login' } };
    expect(readQrPoll({ code: 0 }, SAMPLE_QR)).toEqual(login);
    expect(readQrPoll({ code: 0, result: { token: '123' } }, SAMPLE_QR)).toEqual(login);
    expect(readQrPoll({ code: 0, result: { token: UID, uuid: 'not-a-key' } }, SAMPLE_QR)).toEqual(
      login,
    );
    // A UID a JS number cannot hold exactly would save the key against the
    // wrong digits: refused rather than rounded.
    expect(readQrPoll({ code: 0, result: { token: '9580000000000001' } }, SAMPLE_QR)).toEqual(
      login,
    );
  });
});

describe('parseBody', () => {
  it('reads JSON with whitespace around it, and nothing else', () => {
    expect(parseBody(`\n{"token":"${SAMPLE_QR}"}\n`)).toEqual({ token: SAMPLE_QR });
    expect(parseBody('<html>')).toBeNull();
    expect(parseBody('')).toBeNull();
  });
});

describe('the requests', () => {
  it('asks the store for a QR the way its own page does', async () => {
    const fetcher = vi.fn(async () => answer(JSON.stringify({ token: SAMPLE_QR })));
    await expect(requestQrToken(fetcher)).resolves.toBe(SAMPLE_QR);
    expect(fetcher).toHaveBeenCalledWith(`${STORE_ORIGIN}getindex.php`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
  });

  it('says so when the store gives no QR', async () => {
    await expect(requestQrToken(async () => answer('', 200))).rejects.toThrow('did not send');
    await expect(requestQrToken(async () => answer('', 502))).rejects.toThrow('HTTP 502');
  });

  it('polls with the token and treats a failed request as still waiting', async () => {
    const fetcher = vi.fn(async () => answer('{"code":-1}'));
    await expect(pollQrLogin(SAMPLE_QR, fetcher)).resolves.toEqual({ state: 'waiting' });
    expect(fetcher).toHaveBeenCalledWith(`${STORE_ORIGIN}getuser.php?uuid=${SAMPLE_QR}`, {
      method: 'GET',
    });
    await expect(pollQrLogin(SAMPLE_QR, async () => answer('', 500))).resolves.toEqual({
      state: 'waiting',
    });
  });
});

describe('opening the game on a phone', () => {
  const page = 'https://cbfw.us/#/gift-invite/abc';

  it('builds the link the store page uses, with the page to come back to', () => {
    expect(gameLoginLink(SAMPLE_QR, page)).toBe(
      `darkwarapp://login?token=${SAMPLE_QR}&url=${encodeURIComponent(page)}`,
    );
  });

  it('carries the token on the way back, and picks it up again', () => {
    const back = withResume(page, SAMPLE_QR, 'vn');
    expect(back).toBe(`https://cbfw.us/#/gift-invite/abc?qr=${SAMPLE_QR}&qrstore=vn`);
    expect(readResume(back)).toEqual({ token: SAMPLE_QR, store: 'vn' });
    expect(readResume(withResume(page, SAMPLE_QR, 'global'))).toEqual({
      token: SAMPLE_QR,
      store: 'global',
    });
  });

  it('keeps the rest of the address, and drops only the token once picked up', () => {
    const back = withResume('https://cbfw.us/#/account/gift-key?x=1', SAMPLE_QR, 'global');
    expect(withoutResume(back)).toBe('https://cbfw.us/#/account/gift-key?x=1');
    expect(withoutResume(withResume(page, SAMPLE_QR, 'vn'))).toBe(page);
  });

  it('ignores an address without a usable token', () => {
    expect(readResume(page)).toBeNull();
    expect(readResume('https://cbfw.us/#/x?qr=nope')).toBeNull();
  });
});
