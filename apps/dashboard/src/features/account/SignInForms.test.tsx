import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WelcomePage } from '../auth/WelcomePage';

const PLACEHOLDER = 'game-9000000000000580-0123456789abcdef0123456789abcdef@game.test';

const state = vi.hoisted(() => ({
  answers: [] as unknown[],
  bodies: [] as unknown[],
  refreshed: 0,
  session: {} as Record<string, unknown>,
}));

vi.mock('../../lib/useSession', () => ({ useSession: () => ({ data: state.session }) }));
vi.mock('../../lib/supabase', () => ({
  supabase: {
    functions: {
      invoke: async (_name: string, { body }: { body: unknown }) => {
        state.bodies.push(body);
        return { data: state.answers.shift(), error: null };
      },
    },
    auth: {
      refreshSession: async () => {
        state.refreshed += 1;
      },
    },
  },
}));

function draw() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <WelcomePage />
    </QueryClientProvider>,
  );
}

function askFor(address: string) {
  fireEvent.change(screen.getByLabelText('New address'), { target: { value: address } });
  fireEvent.click(screen.getByRole('button', { name: 'Send the code' }));
}

beforeEach(() => {
  state.answers = [];
  state.bodies = [];
  state.refreshed = 0;
  state.session = { email: PLACEHOLDER, madeByGame: true, gameUid: 9000000000000580 };
});
afterEach(cleanup);

describe('the page a new game account lands on', () => {
  it('offers a password, an address and a way past both', () => {
    draw();
    expect(screen.getByRole('link', { name: 'Go to Home' }).getAttribute('href')).toBe('#/home');
    expect(screen.getByRole('heading', { name: 'Password' })).toBeTruthy();
    expect(screen.getByText('9000000000000580')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Send the code' })).toBeTruthy();
  });

  it('never shows the placeholder address', () => {
    draw();
    expect(document.body.textContent).not.toContain('@game.test');
  });

  it('adds an address with the code sent to it', async () => {
    state.answers = [{ state: 'code_sent' }, { state: 'email_set', email: 'me@example.test' }];
    draw();
    askFor('me@example.test');
    fireEvent.change(await screen.findByLabelText('Code'), { target: { value: '12345678' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add this address' }));
    await vi.waitFor(() => expect(state.refreshed).toBe(1));
    expect(state.bodies).toEqual([
      { action: 'email_start', email: 'me@example.test' },
      { action: 'email_confirm', code: '12345678' },
    ]);
  });

  it('says a wrong code is wrong and keeps the session as it was', async () => {
    state.answers = [{ state: 'code_sent' }, { state: 'wrong_code' }];
    draw();
    askFor('me@example.test');
    fireEvent.change(await screen.findByLabelText('Code'), { target: { value: '00000000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add this address' }));
    expect((await screen.findByRole('alert')).textContent).toBe('That code is wrong or too old.');
    expect(state.refreshed).toBe(0);
  });

  it('stays on the address when no mail can be sent', async () => {
    state.answers = [{ state: 'unavailable' }];
    draw();
    askFor('me@example.test');
    expect((await screen.findByRole('alert')).textContent).toMatch(/does not work right now/);
    expect(screen.queryByLabelText('Code')).toBeNull();
  });
});

it('gives an account with a real address the ordinary form', () => {
  state.session = { email: 'me@example.test', madeByGame: true, gameUid: 9000000000000580 };
  draw();
  expect(screen.queryByRole('button', { name: 'Send the code' })).toBeNull();
  expect(screen.getByText('me@example.test')).toBeTruthy();
});
