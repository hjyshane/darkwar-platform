// Password and address of accounts the game made (0461). Made-up IDs only.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  type AccountDeps,
  type Caller,
  REFUSAL_MS,
  confirmEmail,
  passwordSignIn,
  randomCode,
  startEmail,
} from './account.ts';

const UID = '1100000000000580';
const DOMAINS = ['game.cbfw.us'];
const CALLER: Caller = {
  id: 'user-1',
  email: `game-${UID}-5d1c0a7e@game.cbfw.us`,
  madeByGame: true,
  gameUid: UID,
};

function fake(over: {
  rpc?: Record<string, { data?: unknown; error?: { message: string } }>;
  password?: string;
  mail?: 'none' | 'fails';
  taken?: boolean;
}) {
  const calls: string[] = [];
  const slept: number[] = [];
  const deps: AccountDeps = {
    rpc: async (fn, args) => {
      calls.push(`rpc ${fn} ${JSON.stringify(args)}`);
      const r = over.rpc?.[fn];
      return { data: r?.data ?? null, error: r?.error ?? null };
    },
    userEmail: async () => 'secret@test.invalid',
    passwordSession: async (email, password) => {
      calls.push(`password ${email}`);
      return password === over.password ? { accessToken: 'a', refreshToken: 'r' } : null;
    },
    sendMail:
      over.mail === 'none'
        ? null
        : async (to, subject, text) => {
            if (over.mail === 'fails') throw new Error('no');
            calls.push(`mail ${to} ${subject} ${text}`);
          },
    setEmail: async (id, email) => {
      calls.push(`set ${id} ${email}`);
      return over.taken ? 'taken' : 'set';
    },
    hash: async (text) => `hash(${text})`,
    newCode: () => '01234567',
    sleep: async (ms) => {
      slept.push(ms);
    },
  };
  return { deps, calls, slept };
}

const account = (user_id: string | null, admitted = true) => ({
  game_login_password_account: { data: [{ admitted, user_id }] },
});

describe('game UID and password', () => {
  it('gives a session, and never the address', async () => {
    const f = fake({ rpc: account('user-1'), password: 'right horse' });
    const answer = await passwordSignIn(UID, 'right horse', 'caller', f.deps);
    assert.deepEqual(answer, { state: 'session', accessToken: 'a', refreshToken: 'r' });
    assert.equal(
      f.calls[0],
      `rpc game_login_password_account {"p_game_uid":${UID},"p_source":"caller"}`,
    );
  });

  it('answers a wrong password, an unknown UID and a failure alike, no sooner', async () => {
    for (const rpc of [
      account('user-1'),
      account(null),
      { game_login_password_account: { error: { message: 'secret@test.invalid' } } },
    ]) {
      const f = fake({ rpc, password: 'right horse' });
      assert.deepEqual(await passwordSignIn(UID, 'wrong', null, f.deps), { state: 'refused' });
      assert.deepEqual(f.slept, [REFUSAL_MS]);
    }
  });

  it('tries no password over the limit', async () => {
    const f = fake({ rpc: account(null, false), password: 'right horse' });
    assert.deepEqual(await passwordSignIn(UID, 'right horse', null, f.deps), { state: 'busy' });
    assert.equal(f.calls.length, 1);
  });

  it('asks nothing about something that is no UID or password', async () => {
    const f = fake({ rpc: account('user-1') });
    for (const [uid, password] of [
      ['me@test.invalid', 'x'],
      [Number(UID), 'x'],
      ['99999999999999999999', 'x'],
      [UID, ''],
      [UID, 'x'.repeat(73)],
      [UID, null],
    ]) {
      assert.deepEqual(await passwordSignIn(uid, password, null, f.deps), { state: 'refused' });
    }
    assert.deepEqual(f.calls, []);
  });
});

describe('adding an address', () => {
  const issued = { email_code_issue: { data: true } };

  it('mails a code to the new address and changes nothing', async () => {
    const f = fake({ rpc: issued });
    assert.deepEqual(await startEmail(CALLER, ' New@Test.Invalid ', DOMAINS, f.deps), {
      state: 'code_sent',
    });
    assert.equal(
      f.calls[0],
      'rpc email_code_issue {"p_user_id":"user-1","p_email":"new@test.invalid","p_code_hash":"hash(user-1|01234567)"}',
    );
    assert.ok(f.calls[1]?.startsWith('mail new@test.invalid 01234567'));
    assert.equal(f.calls.length, 2);
  });

  it('is only for an account still on its placeholder', async () => {
    for (const caller of [
      { ...CALLER, madeByGame: false },
      { ...CALLER, email: 'mine@test.invalid' },
      { ...CALLER, email: `game-${UID}@elsewhere.invalid` },
      { ...CALLER, gameUid: null },
    ]) {
      const f = fake({ rpc: { ...issued, email_code_redeem: { data: 'a@test.invalid' } } });
      assert.equal(
        (await startEmail(caller, 'a@test.invalid', DOMAINS, f.deps)).state,
        'unavailable',
      );
      assert.equal((await confirmEmail(caller, '01234567', DOMAINS, f.deps)).state, 'unavailable');
      assert.deepEqual(f.calls, []);
    }
  });

  it('says when it cannot', async () => {
    const start = (over: Parameters<typeof fake>[0], address = 'a@test.invalid') =>
      startEmail(CALLER, address, DOMAINS, fake(over).deps);
    assert.deepEqual(await start({ rpc: issued, mail: 'none' }), { state: 'unavailable' });
    assert.deepEqual(await start({ rpc: issued, mail: 'fails' }), { state: 'unavailable' });
    assert.deepEqual(await start({ rpc: { email_code_issue: { data: false } } }), {
      state: 'busy',
    });
    assert.deepEqual(await start({ rpc: issued }, 'not an address'), { state: 'bad_email' });
    assert.deepEqual(await start({ rpc: issued }, 'game-1@game.cbfw.us'), { state: 'bad_email' });
  });

  it('sets the address the code was mailed to', async () => {
    const f = fake({ rpc: { email_code_redeem: { data: 'new@test.invalid' } } });
    assert.deepEqual(await confirmEmail(CALLER, ' 0123 4567 ', DOMAINS, f.deps), {
      state: 'email_set',
      email: 'new@test.invalid',
    });
    assert.equal(f.calls[1], 'set user-1 new@test.invalid');
  });

  it('sets nothing for a wrong code, or an address somebody has', async () => {
    const wrong = fake({ rpc: { email_code_redeem: { data: null } } });
    assert.deepEqual(await confirmEmail(CALLER, '99999999', DOMAINS, wrong.deps), {
      state: 'wrong_code',
    });
    assert.equal(wrong.calls.length, 1);
    const junk = fake({});
    assert.equal((await confirmEmail(CALLER, '123', DOMAINS, junk.deps)).state, 'wrong_code');
    assert.deepEqual(junk.calls, []);
    const taken = fake({ rpc: { email_code_redeem: { data: 'a@test.invalid' } }, taken: true });
    assert.deepEqual(await confirmEmail(CALLER, '01234567', DOMAINS, taken.deps), {
      state: 'email_taken',
    });
  });

  it('draws eight digits, and draws again past the last whole round', () => {
    const draws = [2 ** 32 - 1, 7];
    assert.equal(
      randomCode(() => draws.shift() ?? 0),
      '00000007',
    );
  });
});
