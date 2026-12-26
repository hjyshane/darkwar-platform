import { type Translate, english } from '../../lib/i18n/core';

/** Changing your own password, from inside a session (no email involved).
 *
 * This is the one recovery path that works while SMTP is unconfigured:
 * `updateUser` acts on the signed-in session, so nothing has to be delivered.
 * A member handed a temporary password out of band can set their own here
 * rather than living with one somebody else chose.
 *
 * `secure_password_change` is off in config, so Supabase does not demand
 * reauthentication. That is what makes this work without mail — and it is also
 * why the form asks for the new password twice rather than once: the only
 * guard against a typo is the reader, and a mistyped password on an account
 * whose reset path is broken locks somebody out of the alliance.
 */

/** The shortest password the project accepts, mirroring
 * `minimum_password_length` in `supabase/config.toml`.
 *
 * Duplicated on purpose and worth saying why: the database refuses a short
 * password either way, so this is not the boundary. It is here so the refusal
 * arrives as you type instead of after a round trip that says
 * "Password should be at least 8 characters" in the API's words. If the config
 * changes, this number is wrong in the direction of being stricter than
 * necessary, which is the harmless direction.
 */
export const MIN_PASSWORD_LENGTH = 8;

/** What is wrong with this pair, or null when nothing is.
 *
 * Pure, and exported for its own test: the messages are the whole feature. A
 * password form that says "invalid" teaches nobody anything, and this is the
 * screen somebody reaches when they are already locked out of the normal one.
 */
export function passwordProblem(
  next: string,
  confirm: string,
  t: Translate = english,
): string | null {
  if (next === '') {
    return null;
  }
  if (next.length < MIN_PASSWORD_LENGTH) {
    return t('At least {count} characters.', { count: MIN_PASSWORD_LENGTH });
  }
  // Checked before the match, because "they do not match" on two fields that
  // are both wrong sends the reader looking at the wrong problem.
  if (confirm === '') {
    return null;
  }
  if (next !== confirm) {
    return t('The two do not match.');
  }
  return null;
}

/** What Supabase said no to, in the reader's language.
 *
 * Only the refusals a reader can act on are reworded. Anything else keeps the
 * API's own words: they are English, but they are true, and a general "that did
 * not work" would hide them. The code is read rather than the message, which
 * changes between releases.
 */
export function passwordRefusal(
  error: { message: string; code?: string | undefined; reasons?: readonly string[] },
  t: Translate = english,
): string {
  if (error.code === 'weak_password') {
    // Length first: a short password is often a leaked one too, and a longer one
    // is the fix for both.
    if (error.reasons?.includes('length')) {
      return t('At least {count} characters.', { count: MIN_PASSWORD_LENGTH });
    }
    if (error.reasons?.includes('pwned')) {
      return t('This password has appeared in a data leak. Choose a different one.');
    }
  }
  if (error.code === 'same_password') {
    return t('That is already your password. Choose a different one.');
  }
  return error.message;
}

/** Whether the form may be submitted at all. */
export function canSubmitPassword(next: string, confirm: string): boolean {
  return (
    next.length >= MIN_PASSWORD_LENGTH &&
    next === confirm &&
    passwordProblem(next, confirm) === null
  );
}
