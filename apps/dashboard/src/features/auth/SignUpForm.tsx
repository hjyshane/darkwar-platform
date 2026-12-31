import { useState } from 'react';
import { useT } from '../../lib/i18n';
import { supabase } from '../../lib/supabase';
import { MIN_PASSWORD_LENGTH, passwordRefusal } from '../account/password';
import { StaySignedInBox, useStaySignedIn } from './StaySignedIn';

/** Create an account.
 *
 * There was no way to. 0021 built the join-code flow and every part of it
 * works, but `JoinCodeForm` only renders for a signed-in viewer and nothing
 * created that viewer: an admin could issue a code and the person holding it
 * had nowhere to type it. `signUp` is the missing half.
 *
 * Signing up grants nothing. A new account is a `viewer` with no `app_users`
 * row until a code makes it a member — 0065's front door, unchanged. This
 * form only gets somebody to the doorstep.
 *
 * Confirmation is expected, so the copy says so and the form does not try to
 * sign the user in. Supabase returns a session immediately when
 * confirmations are off and a user with no session when they are on; the
 * difference is a project setting, and reading it back from the response is
 * more honest than assuming either.
 */
export function SignUpForm({ onSignedIn }: { onSignedIn: (email: string) => void }) {
  const t = useT();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  // Here too: with confirmations off, signing up IS signing in.
  const staySignedIn = useStaySignedIn();

  async function signUp(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    staySignedIn.commit();
    const { data, error } = await supabase.auth.signUp({ email: email.trim(), password });
    setBusy(false);
    if (error) {
      setFailed(true);
      // Shown: unlike sign-in, these are about the request rather than about
      // whether an account exists — a short or leaked password, or a
      // malformed address. Supabase does not confirm existing accounts here
      // either; it returns a user with no identities instead.
      setMessage(passwordRefusal(error, t));
      return;
    }
    setFailed(false);
    if (data.session === null) {
      setMessage(t('Check your email for a confirmation link, then sign in.'));
      return;
    }
    // The address goes back with it. The caller shows the signed-in view
    // straight away rather than waiting for a session round trip, and it needs
    // something to put in "Signed in as".
    onSignedIn(data.user?.email ?? email.trim());
  }

  return (
    <form onSubmit={(event) => void signUp(event)}>
      <p className="empty">
        {t(
          'This way takes one more step: once you have confirmed the address and signed in, scan a QR with the game, or enter the invitation code an officer gave you.',
        )}
      </p>
      <label>
        {t('Email')}
        <input
          autoComplete="username"
          onChange={(event) => setEmail(event.target.value)}
          required
          type="email"
          value={email}
        />
      </label>
      <label>
        {t('Password')}
        <input
          autoComplete="new-password"
          // The database is not the place this is enforced; GoTrue is, and
          // it will say so. The attribute is here so the browser says it
          // first, before a round trip.
          minLength={MIN_PASSWORD_LENGTH}
          onChange={(event) => setPassword(event.target.value)}
          required
          type="password"
          value={password}
        />
      </label>
      <StaySignedInBox checked={staySignedIn.stay} onChange={staySignedIn.setStay} />
      <button disabled={busy} type="submit">
        {busy ? t('Creating…') : t('Create account')}
      </button>
      {message && <p className={failed ? 'error' : 'empty'}>{message}</p>}
    </form>
  );
}
