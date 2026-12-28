// What an account the game made can do about its password and address (0461),
// apart from Deno and Supabase so it can be tested:
//
//   passwordSignIn - game UID + password. The account's address stays here; the
//                    browser gets a session or one neutral refusal;
//   startEmail     - mail a code to the address somebody wants to add;
//   confirmEmail   - the code came back: only now is the address set.
//
// Auth's own change of address also mails the OLD one, and for these accounts
// that is a placeholder nobody reads (login.ts). Hence the code.

import { EMAIL_FORMAT, type RpcResult, placeholderKind } from './login.ts';

/** The longest anything typed here may be; Auth refuses longer passwords. */
const PASSWORD_MAX = 72;
const EMAIL_MAX = 254;
const GAME_UID = /^[0-9]{10,16}$/;

export interface Caller {
  id: string;
  email: string | null;
  /** From app_metadata, which only the service role writes. */
  madeByGame: boolean;
  gameUid: string | null;
}

export interface AccountDeps {
  rpc(fn: string, args: Record<string, unknown>): Promise<RpcResult>;
  userEmail(id: string): Promise<string | null>;
  /** A session for that address and password, or null when Auth refuses. */
  passwordSession(
    email: string,
    password: string,
  ): Promise<{ accessToken: string; refreshToken: string } | null>;
  /** Mail one message; throws when it was not accepted. Null: not set up. */
  sendMail: ((to: string, subject: string, text: string) => Promise<void>) | null;
  /** Set a confirmed address. 'taken' when another account has it. */
  setEmail(id: string, email: string): Promise<'set' | 'taken'>;
  /** A keyed hash: the database never holds a code, nor enough to find one. */
  hash(text: string): Promise<string>;
  newCode(): string;
  sleep(ms: number): Promise<void>;
}

export type AccountAnswer =
  | { state: 'session'; accessToken: string; refreshToken: string }
  | { state: 'refused' }
  | { state: 'busy' }
  | { state: 'code_sent' }
  | { state: 'email_set'; email: string }
  | { state: 'wrong_code' }
  | { state: 'email_taken' }
  | { state: 'bad_email' }
  | { state: 'unavailable' };

/** No refusal comes back sooner, so how long it took does not say whether the
 * UID has an account. */
export const REFUSAL_MS = 1500;

export async function passwordSignIn(
  uid: unknown,
  password: unknown,
  source: string | null,
  deps: AccountDeps,
): Promise<AccountAnswer> {
  const floor = deps.sleep(REFUSAL_MS);
  const answer = await trySignIn(uid, password, source, deps).catch(
    (): AccountAnswer => ({ state: 'refused' }),
  );
  if (answer.state !== 'session') await floor;
  return answer;
}

async function trySignIn(
  uid: unknown,
  password: unknown,
  source: string | null,
  deps: AccountDeps,
): Promise<AccountAnswer> {
  if (
    typeof uid !== 'string' ||
    !GAME_UID.test(uid) ||
    !Number.isSafeInteger(Number(uid)) ||
    typeof password !== 'string' ||
    password === '' ||
    password.length > PASSWORD_MAX
  ) {
    return { state: 'refused' };
  }
  const found = await deps.rpc('game_login_password_account', {
    p_game_uid: Number(uid),
    p_source: source,
  });
  if (found.error) return { state: 'refused' };
  const row = (Array.isArray(found.data) ? found.data[0] : found.data) as
    | { admitted?: boolean; user_id?: string | null }
    | undefined;
  // Said apart from a refusal: it is the same for a UID with no account.
  if (row?.admitted !== true) return { state: 'busy' };
  if (typeof row.user_id !== 'string') return { state: 'refused' };
  const email = await deps.userEmail(row.user_id);
  if (email === null) return { state: 'refused' };
  const session = await deps.passwordSession(email, password);
  return session === null ? { state: 'refused' } : { state: 'session', ...session };
}

/** Whether the account still has only the address the game gave it. An account
 * with one it can read changes it through Auth, which asks both addresses. */
export function hasPlaceholder(caller: Caller, domains: readonly string[]): boolean {
  return (
    caller.madeByGame &&
    caller.gameUid !== null &&
    caller.email !== null &&
    placeholderKind(caller.email, caller.gameUid, domains) !== null
  );
}

export async function startEmail(
  caller: Caller,
  address: unknown,
  domains: readonly string[],
  deps: AccountDeps,
): Promise<AccountAnswer> {
  if (deps.sendMail === null || !hasPlaceholder(caller, domains)) return { state: 'unavailable' };
  const email = typeof address === 'string' ? address.trim().toLowerCase() : '';
  if (
    email.length > EMAIL_MAX ||
    !EMAIL_FORMAT.test(email) ||
    domains.some((domain) => email.endsWith(`@${domain}`))
  ) {
    return { state: 'bad_email' };
  }
  const code = deps.newCode();
  const issued = await deps.rpc('email_code_issue', {
    p_user_id: caller.id,
    p_email: email,
    p_code_hash: await deps.hash(`${caller.id}|${code}`),
  });
  if (issued.error) return { state: 'unavailable' };
  if (issued.data !== true) return { state: 'busy' };
  try {
    await deps.sendMail(
      email,
      `${code} is your cbfw.us code`,
      [
        `Your code is ${code}`,
        '',
        'Type it on cbfw.us to add this address to your account. It works for 30 minutes.',
        '',
        'If you did not ask for this, ignore this mail: nothing changes without the code.',
      ].join('\n'),
    );
  } catch {
    return { state: 'unavailable' };
  }
  // The same whether or not somebody already has the address.
  return { state: 'code_sent' };
}

export async function confirmEmail(
  caller: Caller,
  code: unknown,
  domains: readonly string[],
  deps: AccountDeps,
): Promise<AccountAnswer> {
  if (!hasPlaceholder(caller, domains)) return { state: 'unavailable' };
  const typed = typeof code === 'string' ? code.replace(/\s/g, '') : '';
  if (!/^[0-9]{8}$/.test(typed)) return { state: 'wrong_code' };
  const redeemed = await deps.rpc('email_code_redeem', {
    p_user_id: caller.id,
    p_code_hash: await deps.hash(`${caller.id}|${typed}`),
  });
  if (redeemed.error) return { state: 'unavailable' };
  if (typeof redeemed.data !== 'string') return { state: 'wrong_code' };
  try {
    const set = await deps.setEmail(caller.id, redeemed.data);
    return set === 'taken'
      ? { state: 'email_taken' }
      : { state: 'email_set', email: redeemed.data };
  } catch {
    return { state: 'unavailable' };
  }
}

/** Eight digits, evenly spread: a value past the last whole round is redrawn. */
export function randomCode(draw: () => number): string {
  const limit = Math.floor(2 ** 32 / 1e8) * 1e8;
  let n = draw();
  while (n >= limit) n = draw();
  return String(n % 1e8).padStart(8, '0');
}
