import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, expect, test, vi } from 'vitest';

const auth = vi.hoisted(() => ({
  getSession: vi.fn(),
  // The alliance picker reads the request already on the account.
  getUser: vi.fn(async () => ({ data: { user: null } })),
  signInWithPassword: vi.fn(),
  signOut: vi.fn(),
  setSession: vi.fn(),
}));
const invoke = vi.hoisted(() => vi.fn());

// useSession reads the caller's own app_users row to show which role the
// database has them at.
const from = vi.hoisted(() => vi.fn());

// The role comes from current_app_role() since 0193; the alliance picker asks
// joinable_alliances(), and one alliance (or none) means it shows nothing.
const rpc = vi.hoisted(() =>
  vi.fn(async (fn: string) =>
    fn === 'current_app_role' ? { data: 'viewer', error: null } : { data: [], error: null },
  ),
);

vi.mock('../src/lib/supabase', () => ({ supabase: { auth, from, rpc, functions: { invoke } } }));

import { LoginPage } from '../src/features/auth/LoginPage';
import { routeFromHash } from '../src/lib/route';

/** Retries off: a failing query should surface now, not after backoff. */
function withQueryClient(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{ui}</QueryClientProvider>;
}

beforeEach(() => {
  vi.clearAllMocks();
  auth.getSession.mockResolvedValue({ data: { session: null } });
  from.mockReturnValue({
    select: () => ({ eq: () => ({ limit: async () => ({ data: [] }) }) }),
  });
});

test('the login address is unlinked but routable', () => {
  expect(routeFromHash('#/login')).toBe('login');
  expect(routeFromHash('#/month-cards')).toBe('monthCards');
  expect(routeFromHash('')).toBe('overview');
});

test('submits the entered credentials', async () => {
  auth.signInWithPassword.mockResolvedValue({ error: null });
  render(withQueryClient(<LoginPage />));

  fireEvent.change(screen.getByLabelText('Email or game UID'), { target: { value: 'a@b.c' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'pw' } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign In' }));

  await waitFor(() =>
    expect(auth.signInWithPassword).toHaveBeenCalledWith({ email: 'a@b.c', password: 'pw' }),
  );
});

test('failure is one neutral message', async () => {
  // Not "wrong password", not "no such user": the form must not confirm
  // whether an account exists.
  auth.signInWithPassword.mockResolvedValue({ error: { message: 'Invalid login credentials' } });
  render(withQueryClient(<LoginPage />));

  fireEvent.change(screen.getByLabelText('Email or game UID'), { target: { value: 'a@b.c' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'nope' } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign In' }));

  expect(await screen.findByText('Sign-in failed.')).toBeDefined();
  expect(screen.queryByText(/Invalid login/)).toBeNull();
});

test('a game UID signs in through the function, and only its session comes back', async () => {
  invoke.mockResolvedValue({
    data: { state: 'session', accessToken: 'a', refreshToken: 'r' },
    error: null,
  });
  auth.setSession.mockResolvedValue({ data: { user: { email: 'game-1@game.test' } } });
  render(withQueryClient(<LoginPage />));

  fireEvent.change(screen.getByLabelText('Email or game UID'), {
    target: { value: ' 1100000000000580 ' },
  });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'pw' } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign In' }));

  await waitFor(() =>
    expect(auth.setSession).toHaveBeenCalledWith({ access_token: 'a', refresh_token: 'r' }),
  );
  expect(invoke).toHaveBeenCalledWith('game-login', {
    body: { action: 'password', uid: '1100000000000580', password: 'pw' },
  });
  expect(auth.signInWithPassword).not.toHaveBeenCalled();
});

test.each([
  [{ data: { state: 'refused' }, error: null }, /only with a password you set on this site/],
  [
    { data: null, error: { message: 'the function said why' } },
    /only with a password you set on this site/,
  ],
  [{ data: { state: 'busy' }, error: null }, /Too many tries/],
])('a game UID that does not get in: %j', async (answer, message) => {
  invoke.mockResolvedValue(answer);
  render(withQueryClient(<LoginPage />));
  fireEvent.change(screen.getByLabelText('Email or game UID'), {
    target: { value: '1100000000000580' },
  });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'nope' } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign In' }));
  expect(await screen.findByText(message)).toBeDefined();
  expect(auth.setSession).not.toHaveBeenCalled();
});

test('signing in does not throw a new account off the page', async () => {
  // THE REGRESSION. Sign-in used to set `window.location.hash = takeReturnTo()`
  // the instant the password was accepted, before the role was known. For an
  // account with no invitation code redeemed that is the members-only wall —
  // reached one step after signing in, and one step before the form that would
  // have let them in. Sign up, code, character is meant to be one flow.
  //
  // Pins the "stays put" half: no navigation, and the signed-in view is on
  // screen so the code form has somewhere to appear. The member half — leaving
  // for the board once the role says there is one — needs a session row and is
  // not mocked here.
  // Seeded so the assertion can tell the two behaviours apart. With nothing
  // remembered, `takeReturnTo()` returns '' and the old code left the hash at
  // '' too — the test would have passed against the bug it is here to catch.
  window.sessionStorage.setItem('dw:returnTo', '#/guides');
  window.location.hash = '';
  auth.signInWithPassword.mockResolvedValue({ error: null });
  render(withQueryClient(<LoginPage />));

  fireEvent.change(screen.getByLabelText('Email or game UID'), { target: { value: 'new@b.c' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'pw' } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign In' }));

  expect(await screen.findByText(/new@b\.c/)).toBeDefined();
  expect(window.location.hash).toBe('');
});

test('an existing session shows who you are and offers sign-out', async () => {
  auth.getSession.mockResolvedValue({
    data: { session: { user: { email: 'admin@test.local' } } },
  });
  auth.signOut.mockResolvedValue({ error: null });
  render(withQueryClient(<LoginPage />));

  expect(await screen.findByText(/admin@test.local/)).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  await waitFor(() => expect(auth.signOut).toHaveBeenCalled());
});

// ---------------------------------------------------------------------------
// What the signed-out wall used to guarantee.
// ---------------------------------------------------------------------------
//
// `SignedOutWall` stood at `#/` for anybody without a member role. It is gone —
// that route now renders this page directly — so the assertions that mattered
// move here rather than being deleted with it.

test('a stranger is offered a way in, not told they are already in', async () => {
  // The wall's own bug, worth keeping a guard against: useSession reports
  // 'viewer' for BOTH signed-out and signed-in-without-a-row, so anything
  // branching on the role alone tells a first-time visitor they are signed in.
  render(withQueryClient(<LoginPage />));

  expect(await screen.findByRole('button', { name: 'Sign In' })).toBeTruthy();
  expect(screen.queryByText(/Signed in as/)).toBeNull();
});

test('a signed-in account with no role gets the code and the character on one form', async () => {
  // The wall told this person to "enter a join code on the sign-in page",
  // which is the screen they are now already on. The box itself is better.
  auth.getSession.mockResolvedValue({
    data: { session: { user: { email: 'newcomer@test.local' } } },
  });
  render(withQueryClient(<LoginPage />));

  // The address is on screen because the usual cause of landing here twice is
  // having signed in with the wrong account.
  expect(await screen.findByText(/newcomer@test.local/)).toBeTruthy();
  // One form since 2026-11-18: the code and the in-game name, one button. The
  // name is optional and folded.
  expect(screen.getByText('Join your alliance')).toBeTruthy();
  expect(screen.getByLabelText('Invitation code, first half')).toBeTruthy();
  expect(screen.getByLabelText(/Your character/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Join' })).toBeTruthy();
});

test('the two pages that answer "what about my email address" are linked', async () => {
  // Somebody who gets no further than this screen has still handed over an
  // address. These are the only pages that can say what happens to it.
  render(withQueryClient(<LoginPage />));

  expect((await screen.findByRole('link', { name: 'Terms of Service' })).getAttribute('href')).toBe(
    '#/terms',
  );
  expect(screen.getByRole('link', { name: 'Privacy Policy' }).getAttribute('href')).toBe(
    '#/privacy',
  );
});
