// What the game-login function does, apart from Deno and Supabase (0365), so it
// can be tested with everything it talks to stood in for.
//
//   start  - ask the store for a login QR token and keep it as a ticket;
//   poll   - ask the store about a ticket; once the game has scanned it, the
//            database says where the character signs in (game_login_resolve),
//            an account is made when there is none, and a one-time sign-in
//            (a magic-link token hash, never sent anywhere) goes back to the
//            browser, which trades it for a session;
//   add    - the same wait for somebody already signed in (0458): the scanned
//            character joins their account, and nobody is signed in;
//   verify - the same wait for an account with no place yet (0466), one made with
//            an email: the scanned character gives it the place a sign-up would.

import { type Store, pollQrLogin, requestQrToken } from './store.ts';

/** Where an account the game makes gets its placeholder address. */
export const DEFAULT_EMAIL_DOMAIN = 'game.cbfw.us';

// The format Supabase Auth checks, and the only check it makes on an address
// when the admin API creates a user or issues a sign-in link: `validateEmail` in
// supabase/auth internal/api/mail.go calls checkmail.ValidateFormat, read
// 2026-12-04. The mail-server (MX) check runs only on the way to sending a mail,
// and nothing here sends one - so a domain with no mail server is fine, and
// game.cbfw.us has none on purpose: nothing written to it can arrive anywhere.
export const EMAIL_FORMAT =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;

/** Where placeholder addresses go: a configured domain that would not pass the
 * format check falls back to the default rather than failing every sign-up. */
export function placeholderDomain(domain?: string | null): string {
  const asked = (domain ?? '').trim().toLowerCase();
  return asked !== '' && EMAIL_FORMAT.test(`game@${asked}`) ? asked : DEFAULT_EMAIL_DOMAIN;
}

/** The placeholder address for a character's account: never written to. `secret`
 * is random, so nobody who knows a game UID knows the address (0461). */
export function placeholderEmail(uid: number, secret: string, domain?: string | null): string {
  return `game-${uid}-${secret}@${placeholderDomain(domain)}`;
}

/** What `email` is to an account made for `uid`: a placeholder, one from before
 * they had a random part, or an address somebody added. */
export function placeholderKind(
  email: string,
  uid: string,
  domains: readonly string[],
): 'random' | 'plain' | null {
  const at = email.lastIndexOf('@');
  if (!domains.includes(email.slice(at + 1))) return null;
  const local = email.slice(0, at);
  if (local === `game-${uid}`) return 'plain';
  return local.startsWith(`game-${uid}-`) ? 'random' : null;
}

export interface RpcResult {
  data: unknown;
  error: { message: string; code?: string } | null;
}

export interface Deps {
  fetch: typeof fetch;
  /** A database function, as the service role. */
  rpc(fn: string, args: Record<string, unknown>): Promise<RpcResult>;
  /** Make an account for a character, confirmed, with no password. */
  createUser(input: { uid: number; name: string; store: Store }): Promise<{
    id: string;
    email: string;
  }>;
  deleteUser(id: string): Promise<void>;
  /** The address of an existing account, or null when it has none. */
  userEmail(id: string): Promise<string | null>;
  /** A one-time sign-in for that address: the token hash, not a link. */
  signInToken(email: string): Promise<string>;
}

export type Answer =
  | { state: 'started'; token: string; store: Store }
  | { state: 'waiting' }
  | { state: 'moved'; token: string; store: Store }
  | { state: 'expired' }
  /** Linked to an account that has not turned game sign-in on. */
  | { state: 'taken' }
  /** On no roster of ours and not known to be on server 580: no account (0461). */
  | { state: 'other_server' }
  | { state: 'signed_in'; tokenHash: string; created: boolean }
  /** Joined to the account that asked; `already` when it was there before. */
  | { state: 'added'; name: string; already: boolean }
  | { state: 'not_added'; why: 'not_on_roster' | 'not_member' }
  /** The account that asked has its place, by this scan or from before it. */
  | { state: 'verified' }
  /** An officer took this account's access away, or that of the account that had
   * this character: a scan does not give it back. */
  | { state: 'removed' }
  | { state: 'failed'; problem: string };

function problem(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** `source` is who asked, as a hash (index.ts), so one visitor's loop meets its own
 * limit and not everybody's (0436). Null when nothing says who it is. */
export async function start(store: Store, deps: Deps, source: string | null): Promise<Answer> {
  // Counted before the store is asked, so refusing a caller costs it nothing (0453).
  const admitted = await deps.rpc('game_login_admit', { p_source: source });
  if (admitted.error) return { state: 'failed', problem: admitted.error.message };
  if (admitted.data !== true) {
    return { state: 'failed', problem: 'too many sign-ins just now; try again in a minute' };
  }
  let token: string;
  try {
    token = await requestQrToken(deps.fetch, store);
  } catch (e) {
    return { state: 'failed', problem: problem(e) };
  }
  const issued = await deps.rpc('game_login_issue', {
    p_token: token,
    p_store: store,
    p_source: source,
  });
  if (issued.error) return { state: 'failed', problem: issued.error.message };
  return { state: 'started', token, store };
}

/** `account` is who asked, as index.ts verified it: the scanned character joins it
 * (`add`) or gives it its place (`verify`). Without one the scan signs in. */
export async function poll(
  token: string,
  deps: Deps,
  account: string | null = null,
  purpose: 'add' | 'verify' = 'add',
): Promise<Answer> {
  const ticket = await deps.rpc('game_login_ticket', { p_token: token });
  if (ticket.error) return { state: 'failed', problem: ticket.error.message };
  const store = ticket.data;
  if (store !== 'global' && store !== 'vn') return { state: 'expired' };

  let answer: Awaited<ReturnType<typeof pollQrLogin>>;
  try {
    answer = await pollQrLogin(deps.fetch, store, token);
  } catch {
    return { state: 'waiting' };
  }

  switch (answer.state) {
    case 'waiting':
      return { state: 'waiting' };
    case 'refused':
      return { state: 'expired' };
    case 'unreadable':
      return { state: 'failed', problem: 'the store answered something this page cannot read' };
    case 'moved': {
      const moved = await deps.rpc('game_login_move', {
        p_token: token,
        p_new_token: answer.token,
        p_store: answer.store,
      });
      if (moved.error) return { state: 'failed', problem: moved.error.message };
      return moved.data === true
        ? { state: 'moved', token: answer.token, store: answer.store }
        : { state: 'failed', problem: 'the store answered something this page cannot read' };
    }
    case 'linked':
      if (account === null) return signIn(token, store, answer, deps);
      return purpose === 'verify'
        ? verifyAccount(token, account, answer, deps)
        : addCharacter(token, account, answer, deps);
  }
}

async function verifyAccount(
  token: string,
  userId: string,
  scan: { uid: number; key: string; name: string; server: number | null },
  deps: Deps,
): Promise<Answer> {
  const verified = await deps.rpc('game_login_verify', {
    p_token: token,
    p_game_uid: scan.uid,
    p_key: scan.key,
    p_user_id: userId,
    p_server: scan.server,
    p_name: scan.name,
  });
  if (verified.error) return { state: 'failed', problem: verified.error.message };
  switch (verified.data) {
    case 'verified':
    case 'placed':
      return { state: 'verified' };
    case 'removed':
      return { state: 'removed' };
    case 'taken':
      return { state: 'taken' };
    case 'other_server':
      return { state: 'other_server' };
    default:
      return { state: 'expired' };
  }
}

async function addCharacter(
  token: string,
  userId: string,
  scan: { uid: number; key: string; name: string },
  deps: Deps,
): Promise<Answer> {
  const added = await deps.rpc('game_login_add', {
    p_token: token,
    p_game_uid: scan.uid,
    p_key: scan.key,
    p_user_id: userId,
  });
  if (added.error) return { state: 'failed', problem: added.error.message };
  const row = (Array.isArray(added.data) ? added.data[0] : added.data) as
    | { outcome?: string; name?: string | null }
    | undefined;
  switch (row?.outcome) {
    case 'added':
    case 'already':
      return { state: 'added', name: row.name || scan.name, already: row.outcome === 'already' };
    case 'taken':
      return { state: 'taken' };
    case 'not_on_roster':
    case 'not_member':
      return { state: 'not_added', why: row.outcome };
    default:
      return { state: 'expired' };
  }
}

async function signIn(
  token: string,
  store: Store,
  scan: { uid: number; key: string; name: string; server: number | null },
  deps: Deps,
): Promise<Answer> {
  const resolved = await deps.rpc('game_login_resolve', {
    p_token: token,
    p_game_uid: scan.uid,
    p_key: scan.key,
    p_server: scan.server,
  });
  if (resolved.error) return { state: 'failed', problem: resolved.error.message };
  const row = (Array.isArray(resolved.data) ? resolved.data[0] : resolved.data) as
    | { outcome?: string; user_id?: string | null }
    | undefined;

  switch (row?.outcome) {
    case 'taken':
      return { state: 'taken' };
    case 'other_server':
      return { state: 'other_server' };
    case 'removed':
      return { state: 'removed' };
    case 'existing': {
      if (typeof row.user_id !== 'string') return { state: 'expired' };
      try {
        const email = await deps.userEmail(row.user_id);
        if (email === null) {
          return { state: 'failed', problem: 'this account has no address to sign in with' };
        }
        return { state: 'signed_in', tokenHash: await deps.signInToken(email), created: false };
      } catch (e) {
        return { state: 'failed', problem: problem(e) };
      }
    }
    case 'new':
      return signUp(token, store, scan, deps);
    default:
      return { state: 'expired' };
  }
}

async function signUp(
  token: string,
  store: Store,
  scan: { uid: number; key: string; name: string },
  deps: Deps,
): Promise<Answer> {
  let user: { id: string; email: string };
  try {
    user = await deps.createUser({ uid: scan.uid, name: scan.name, store });
  } catch (e) {
    return { state: 'failed', problem: problem(e) };
  }
  const attached = await deps.rpc('game_login_attach', {
    p_token: token,
    p_user_id: user.id,
    p_key: scan.key,
    p_name: scan.name,
  });
  if (attached.error) {
    // Two scans of one character at once, or a stale ticket: the account made
    // a moment ago is nobody's, so it goes.
    await deps.deleteUser(user.id).catch(() => undefined);
    return { state: 'failed', problem: attached.error.message };
  }
  try {
    return { state: 'signed_in', tokenHash: await deps.signInToken(user.email), created: true };
  } catch (e) {
    return { state: 'failed', problem: problem(e) };
  }
}
