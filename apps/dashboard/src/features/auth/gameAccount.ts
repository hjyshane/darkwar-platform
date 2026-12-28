// The sign-in details of an account the game made (0461): signing in with the
// game UID and a password, and adding an address. All of it is asked of the
// game-login Edge Function (supabase/functions/game-login/account.ts); the
// account's address is never sent back by a sign-in.

import { supabase } from '../../lib/supabase';
import type { SessionState } from '../../lib/useSession';

export type AccountAnswer =
  | { state: 'session'; accessToken: string; refreshToken: string }
  | { state: 'email_set'; email: string }
  | {
      state:
        | 'refused'
        | 'busy'
        | 'code_sent'
        | 'wrong_code'
        | 'email_taken'
        | 'bad_email'
        | 'unavailable';
    };

export async function askAccount(body: Record<string, unknown>): Promise<AccountAnswer> {
  const { data, error } = await supabase.functions.invoke('game-login', { body });
  if (error) throw new Error(error.message);
  return data as AccountAnswer;
}

/** The game UID somebody typed where an address goes, or null for anything else. */
export function typedGameUid(typed: string): string | null {
  const digits = typed.replace(/\s/g, '');
  return /^[0-9]{10,16}$/.test(digits) ? digits : null;
}

/** Sign in with a game UID and password. `refused` covers every reason but the
 * limit on tries, as the email form's one message does. */
export async function signInWithGameUid(
  uid: string,
  password: string,
): Promise<{ email: string } | { problem: 'refused' | 'busy' }> {
  try {
    const answer = await askAccount({ action: 'password', uid, password });
    if (answer.state !== 'session') {
      return { problem: answer.state === 'busy' ? 'busy' : 'refused' };
    }
    const { data } = await supabase.auth.setSession({
      access_token: answer.accessToken,
      refresh_token: answer.refreshToken,
    });
    const email = data.user?.email;
    return email ? { email } : { problem: 'refused' };
  } catch {
    return { problem: 'refused' };
  }
}

/** Whether the account's address is still the one the game gave it, which
 * nobody can read: the function that adds one checks again. */
export function hasPlaceholderEmail(
  session: Pick<SessionState, 'email' | 'madeByGame' | 'gameUid'> | undefined,
): boolean {
  return (
    session?.madeByGame === true &&
    session.gameUid != null &&
    new RegExp(`^game-${session.gameUid}(-[0-9a-f]+)?@`).test(session.email ?? '')
  );
}
