import { describe, expect, it, vi } from 'vitest';
import {
  STORE_ORIGIN,
  parseBody,
  pollQrLogin,
  readQrPoll,
  readQrToken,
  requestQrToken,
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

describe('readQrPoll', () => {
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
    expect(readQrPoll(null, SAMPLE_QR)).toEqual({ state: 'unreadable' });
    expect(readQrPoll({ message: 'hi' }, SAMPLE_QR)).toEqual({ state: 'unreadable' });
    expect(readQrPoll({ code: 0 }, SAMPLE_QR)).toEqual({ state: 'unreadable' });
    expect(readQrPoll({ code: 0, result: { token: '123' } }, SAMPLE_QR)).toEqual({
      state: 'unreadable',
    });
    expect(readQrPoll({ code: 0, result: { token: UID, uuid: 'not-a-key' } }, SAMPLE_QR)).toEqual({
      state: 'unreadable',
    });
    // A UID a JS number cannot hold exactly would save the key against the
    // wrong digits: refused rather than rounded.
    expect(readQrPoll({ code: 0, result: { token: '9580000000000001' } }, SAMPLE_QR)).toEqual({
      state: 'unreadable',
    });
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
