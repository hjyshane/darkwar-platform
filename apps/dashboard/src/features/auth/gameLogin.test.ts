import { describe, expect, it, vi } from 'vitest';
import { english } from '../../lib/i18n/core';
import { accountLabel, gameAccount } from '../../lib/useSession';
import { type GameAnswer, gameSource, readGameAnswer } from './gameLogin';

// Made-up token and IDs.
const SAMPLE_QR = '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a5b';

describe('readGameAnswer', () => {
  it('keeps waiting, follows a hand-off, and offers a new QR when the ticket is spent', () => {
    expect(readGameAnswer({ state: 'waiting' }, english)).toEqual({ state: 'waiting' });
    expect(readGameAnswer({ state: 'moved', token: SAMPLE_QR, store: 'vn' }, english)).toEqual({
      state: 'moved',
      token: SAMPLE_QR,
      store: 'vn',
    });
    expect(readGameAnswer({ state: 'expired' }, english)).toEqual({ state: 'refused' });
  });

  it('says where to turn it on when the character already has an account', () => {
    const answer = readGameAnswer({ state: 'taken' }, english);
    expect(answer.state).toBe('stopped');
    expect(answer.state === 'stopped' && answer.message).toContain(
      'turn on "Sign in with the game"',
    );
  });

  it('says who new accounts are for when the character is on another server', () => {
    const answer = readGameAnswer({ state: 'other_server' }, english);
    expect(answer.state === 'stopped' && answer.message).toContain('players of server 580');
  });

  it('hands back the one-time sign-in', () => {
    expect(
      readGameAnswer({ state: 'signed_in', tokenHash: 'hash', created: true }, english),
    ).toEqual({ state: 'done', value: { tokenHash: 'hash', created: true } });
  });

  it('says what failed, as the server put it', () => {
    expect(readGameAnswer({ state: 'failed', problem: 'the store is down' }, english)).toEqual({
      state: 'stopped',
      message: 'Signing in with the game failed: the store is down',
    });
  });
});

describe('gameSource', () => {
  it('asks the function for the QR and about it, never the store', async () => {
    const invoke = vi.fn(
      async (body: Record<string, unknown>): Promise<GameAnswer> =>
        body.action === 'start'
          ? { state: 'started', token: SAMPLE_QR, store: 'global' }
          : { state: 'waiting' },
    );
    const source = gameSource(english, invoke);
    expect(await source.request('vn')).toBe(SAMPLE_QR);
    expect(await source.poll(SAMPLE_QR, 'global')).toEqual({ state: 'waiting' });
    expect(invoke.mock.calls.map(([body]) => body)).toEqual([
      { action: 'start', store: 'vn' },
      { action: 'poll', token: SAMPLE_QR },
    ]);
  });

  it("throws the server's reason when no QR comes back", async () => {
    const source = gameSource(english, async () => ({ state: 'failed', problem: 'too many' }));
    await expect(source.request('global')).rejects.toThrow('too many');
  });
});

describe('gameAccount', () => {
  it('names an account the game made by its character', () => {
    const made = gameAccount({
      app_metadata: { made_by_game: true, game_uid: '1100000000000579' },
      user_metadata: { name: ' Duck ' },
    });
    expect(made).toEqual({ madeByGame: true, gameName: 'Duck', gameUid: '1100000000000579' });
    expect(accountLabel({ email: 'game-1100000000000579@game.test', ...made })).toBe('Duck');
  });

  it('leaves every other account as its address', () => {
    // user_metadata is the user's own to write: it does not make an account a game one.
    const other = gameAccount({ app_metadata: {}, user_metadata: { name: 'Duck' } });
    expect(other).toEqual({ madeByGame: false, gameName: null, gameUid: null });
    expect(accountLabel({ email: 'a@test.invalid', ...other })).toBe('a@test.invalid');
    expect(gameAccount(null).madeByGame).toBe(false);
  });
});
