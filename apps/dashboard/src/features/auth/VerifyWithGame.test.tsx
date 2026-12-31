import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POLL_MS } from '../account/storeQr';
import { LoginPage } from './LoginPage';
import type { GameAnswer } from './gameLogin';

vi.mock('qrcode', () => ({ toDataURL: vi.fn(async () => 'data:image/png;base64,AAAA') }));

// Made-up values throughout.
const SAMPLE_QR = '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a5b';
const USER = {
  id: 'mail-user',
  email: 'someone@test.invalid',
  app_metadata: {},
  user_metadata: {},
};

const state = vi.hoisted(() => ({
  signedIn: true,
  role: 'viewer',
  roleAfterScan: 'community',
  answers: [] as unknown[],
  codeGives: 'community' as string | null,
  bodies: [] as Record<string, unknown>[],
}));

vi.mock('../../lib/supabase', () => {
  const rows = { data: [], error: null };
  const query: Record<string, unknown> = {};
  for (const step of ['select', 'eq', 'order', 'in', 'not']) query[step] = () => query;
  query.limit = async () => rows;
  // biome-ignore lint/suspicious/noThenProperty: a query builder is awaited as it is
  query.then = (done: (value: unknown) => unknown) => Promise.resolve(rows).then(done);
  return {
    supabase: {
      from: () => query,
      rpc: async (name: string) => {
        if (name === 'redeem_join_code') {
          if (state.codeGives) state.role = state.codeGives;
          return { data: state.codeGives, error: null };
        }
        return name === 'current_app_role' ? { data: state.role, error: null } : rows;
      },
      auth: {
        getSession: async () => ({ data: { session: state.signedIn ? { user: USER } : null } }),
        getUser: async () => ({ data: { user: state.signedIn ? USER : null } }),
      },
      functions: {
        invoke: async (_name: string, { body }: { body: Record<string, unknown> }) => {
          state.bodies.push(body);
          if (body.action === 'start') {
            return { data: { state: 'started', token: SAMPLE_QR, store: 'global' }, error: null };
          }
          const answer = (state.answers.shift() ?? { state: 'waiting' }) as GameAnswer;
          if (answer.state === 'verified') state.role = state.roleAfterScan;
          return { data: answer, error: null };
        },
      },
    },
  };
});

async function wait(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function open() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LoginPage />
    </QueryClientProvider>,
  );
  await wait(10);
}

async function scan(answer: GameAnswer) {
  state.answers = [answer];
  fireEvent.click(screen.getByRole('button', { name: 'Show the login QR' }));
  await wait(0);
  await wait(POLL_MS);
  await wait(10);
}

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(state, { signedIn: true, role: 'viewer', roleAfterScan: 'community' });
  state.answers = [];
  state.codeGives = 'community';
  state.bodies = [];
  window.location.hash = '#/login';
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.location.hash = '';
});

describe('an account with no place yet', () => {
  it('is asked for a scan, with the join code folded away', async () => {
    await open();
    expect(screen.getByRole('heading', { name: 'Verify with the game' })).toBeTruthy();
    const folded = screen.getByText('I have a join code').closest('details');
    expect(folded?.open).toBe(false);
    expect(folded?.contains(screen.getByText('Join your alliance'))).toBe(true);
  });

  async function enterCode() {
    fireEvent.change(screen.getByLabelText('Invitation code, first half'), {
      target: { value: 'ACDEF' },
    });
    fireEvent.change(screen.getByLabelText('Invitation code, second half'), {
      target: { value: 'GHJKM' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Join' }));
    await wait(10);
  }

  it('needs only the code: alliance and character are folded', async () => {
    await open();
    const optional = screen.getByText('Join your alliance').closest('details');
    expect(optional?.open).toBe(false);
    expect(optional?.contains(screen.getByLabelText(/Your character/))).toBe(true);
    expect(optional?.contains(screen.getByLabelText('Invitation code, first half'))).toBe(false);
  });

  it('goes to Home on a community code, with nothing else asked', async () => {
    await open();
    await enterCode();
    expect(window.location.hash).toBe('#/home');
  });

  it('stays for the character on a member code', async () => {
    state.codeGives = 'member';
    await open();
    await enterCode();
    expect(window.location.hash).toBe('#/login');
    expect(screen.getByText('Which characters are you?')).toBeTruthy();
  });

  it('stays on a code that is not valid', async () => {
    state.codeGives = null;
    await open();
    await enterCode();
    expect(screen.getByText('That code is not valid.')).toBeTruthy();
    expect(window.location.hash).toBe('#/login');
  });

  it('goes to Home once the scan gave it a place', async () => {
    await open();
    await scan({ state: 'verified' });
    expect(state.bodies.at(-1)).toEqual({ action: 'verify', token: SAMPLE_QR });
    expect(window.location.hash).toBe('#/home');
  });

  it.each([
    [{ state: 'other_server' }, /not on server 580/],
    [{ state: 'taken' }, /Another account already has this character/],
    [{ state: 'removed' }, /ended this account's access/],
  ] as [GameAnswer, RegExp][])('says why it was refused: %o', async (answer, message) => {
    await open();
    await scan(answer);
    expect(screen.getByText(message)).toBeTruthy();
    expect(window.location.hash).toBe('#/login');
  });

  it('is not asked when it has a place', async () => {
    state.role = 'community';
    await open();
    expect(screen.queryByText('Verify with the game')).toBeNull();
    expect(screen.queryByText('I have a join code')).toBeNull();
  });

  it('offers a community account Home, not a list of characters it cannot take', async () => {
    state.role = 'community';
    await open();
    expect(screen.queryByText('Which characters are you?')).toBeNull();
    expect(screen.getByRole('link', { name: 'Go to Home' }).getAttribute('href')).toBe('#/home');
  });
});

describe('signing in', () => {
  it('leads with the game and says what the password is', async () => {
    state.signedIn = false;
    await open();
    const game = screen.getByRole('button', { name: 'Sign in with the game' });
    const uid = screen.getByLabelText('Email or game UID');
    expect(game.closest('details')).toBeNull();
    expect(game.compareDocumentPosition(uid) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText(/Only if you have set a password on this site/)).toBeTruthy();
  });

  it('tells somebody who typed a UID which password it takes', async () => {
    state.signedIn = false;
    state.answers = [{ state: 'refused' }];
    await open();
    fireEvent.change(screen.getByLabelText('Email or game UID'), {
      target: { value: '1100000000000580' },
    });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'a guess' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign In' }));
    await wait(10);
    expect(screen.getByRole('alert').textContent).toContain('password you set on this site');
  });
});

describe('creating an account', () => {
  it('offers the game, and folds the email way', async () => {
    state.signedIn = false;
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Create one' }));
    expect(screen.getByRole('heading', { name: 'With the game' })).toBeTruthy();
    expect(screen.getByText('With an email').closest('details')?.open).toBe(false);
  });
});
