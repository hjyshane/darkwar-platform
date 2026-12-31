import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POLL_MS } from '../account/storeQr';
import { GameSignIn } from './GameSignIn';
import type { GameAnswer } from './gameLogin';

vi.mock('qrcode', () => ({ toDataURL: vi.fn(async () => 'data:image/png;base64,AAAA') }));

// Made-up values throughout.
const SAMPLE_QR = '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a5b';

const state = vi.hoisted(() => ({
  answers: [] as unknown[],
  bodies: [] as unknown[],
  verified: [] as string[],
  order: [] as string[],
}));

vi.mock('../../lib/supabase', () => ({
  supabase: {
    functions: {
      invoke: async (_name: string, { body }: { body: Record<string, unknown> }) => {
        state.bodies.push(body);
        if (body.action === 'start') {
          return { data: { state: 'started', token: SAMPLE_QR, store: 'global' }, error: null };
        }
        return { data: state.answers.shift() ?? { state: 'waiting' }, error: null };
      },
    },
    auth: {
      verifyOtp: async ({ token_hash }: { token_hash: string }) => {
        state.verified.push(token_hash);
        state.order.push('session written');
        return { data: { user: { email: 'game-1100000000000579@game.test' } }, error: null };
      },
    },
  },
}));

async function wait(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  state.answers = [];
  state.bodies = [];
  state.verified = [];
  state.order = [];
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('GameSignIn', () => {
  it('shows the QR, waits for the scan, and signs in with what the function hands back', async () => {
    state.answers = [
      { state: 'waiting' },
      { state: 'signed_in', tokenHash: 'one-time', created: true },
    ] satisfies GameAnswer[];
    const onSignedIn = vi.fn();
    const before = vi.fn(() => state.order.push('stay signed in recorded'));
    const { container } = render(<GameSignIn onSignedIn={onSignedIn} beforeSession={before} />);
    // The sign-in form's box is the one that counts: no second box here.
    expect(screen.queryByRole('checkbox', { name: /Stay signed in/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Sign in with the game' }));
    await wait(0);
    expect(container.querySelector('img')).not.toBeNull();

    await wait(POLL_MS);
    expect(onSignedIn).not.toHaveBeenCalled();
    await wait(POLL_MS);
    expect(state.verified).toEqual(['one-time']);
    expect(state.order).toEqual(['stay signed in recorded', 'session written']);
    expect(onSignedIn).toHaveBeenCalledWith('game-1100000000000579@game.test', true);
    expect(state.bodies).toEqual([
      { action: 'start', store: 'global' },
      { action: 'poll', token: SAMPLE_QR },
      { action: 'poll', token: SAMPLE_QR },
    ]);
  });

  it('offers its own "Stay signed in" where no other box is on the screen', () => {
    render(<GameSignIn onSignedIn={vi.fn()} />);
    expect(screen.getByRole('checkbox', { name: /Stay signed in/ })).toBeTruthy();
  });

  it('stops and says where to go when the character already has an account', async () => {
    state.answers = [{ state: 'taken' }] satisfies GameAnswer[];
    const onSignedIn = vi.fn();
    render(<GameSignIn onSignedIn={onSignedIn} />);

    fireEvent.click(screen.getByRole('button', { name: 'Sign in with the game' }));
    await wait(0);
    await wait(POLL_MS);
    expect(screen.getByText(/already linked to an account/)).toBeTruthy();
    expect(onSignedIn).not.toHaveBeenCalled();
    // It stops asking.
    const asked = state.bodies.length;
    await wait(POLL_MS * 3);
    expect(state.bodies.length).toBe(asked);
  });
});
