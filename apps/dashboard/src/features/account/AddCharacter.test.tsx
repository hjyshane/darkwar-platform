import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameAnswer } from '../auth/gameLogin';
import { AddCharacter } from './AddCharacter';
import { GiftKeyQr } from './GiftKeyQr';
import { POLL_MS, withResume } from './storeQr';

vi.mock('qrcode', () => ({ toDataURL: vi.fn(async () => 'data:image/png;base64,AAAA') }));

// Made-up values throughout.
const SAMPLE_QR = '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a5b';

const state = vi.hoisted(() => ({ answers: [] as unknown[], bodies: [] as unknown[] }));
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
  },
}));

async function wait(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

const client = new QueryClient();
const page = (children: React.ReactNode) =>
  render(<QueryClientProvider client={client}>{children}</QueryClientProvider>);

async function scanWith(answer: GameAnswer) {
  state.answers = [answer];
  page(<AddCharacter />);
  fireEvent.click(screen.getByRole('button', { name: 'Show the login QR' }));
  await wait(0);
  await wait(POLL_MS);
}

beforeEach(() => {
  vi.useFakeTimers();
  state.answers = [];
  state.bodies = [];
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('AddCharacter', () => {
  it('asks to add, never to sign in, and refreshes the lists of characters', async () => {
    const refresh = vi.spyOn(client, 'invalidateQueries');
    await scanWith({ state: 'added', name: 'Duck Two', already: false });
    expect(screen.getByText('Added Duck Two to this account.')).toBeTruthy();
    expect(state.bodies).toEqual([
      { action: 'start', store: 'global' },
      { action: 'add', token: SAMPLE_QR },
    ]);
    expect(refresh).toHaveBeenCalled();
  });

  it('says so when it was there already', async () => {
    await scanWith({ state: 'added', name: 'Duck Two', already: true });
    expect(screen.getByText('Duck Two is already on this account.')).toBeTruthy();
  });

  it.each([
    [{ state: 'taken' }, /Another account already has this character/],
    [{ state: 'not_added', why: 'not_on_roster' }, /not on the roster of any of our alliances/],
    [{ state: 'not_added', why: 'not_member' }, /Only members of our alliances/],
    [{ state: 'failed', problem: 'sign in first' }, /Adding the character failed: sign in first/],
  ] satisfies [GameAnswer, RegExp][])('says why not: %o', async (answer, message) => {
    await scanWith(answer);
    expect(screen.getByRole('alert').textContent).toMatch(message);
  });

  it('back from the game on a phone, only the QR that was waiting carries on', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    window.history.replaceState(
      null,
      '',
      withResume(`${window.location.origin}/#/account`, SAMPLE_QR, 'global', 'add'),
    );
    page(
      <>
        <GiftKeyQr onScanned={vi.fn()} />
        <AddCharacter />
      </>,
    );
    expect(window.location.hash).toBe('#/account');
    expect(screen.getAllByText('Waiting for Dark War to log in…')).toHaveLength(1);
    await wait(POLL_MS);
    expect(state.bodies).toEqual([{ action: 'add', token: SAMPLE_QR }]);
    expect(fetcher).not.toHaveBeenCalled();
  });
});
