import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { withoutUnspentCode } from '../../lib/authReturn';
import { rich, useT } from '../../lib/i18n';
import { takeReturnTo } from '../../lib/returnTo';
import { supabase } from '../../lib/supabase';
import { TERMS } from '../../lib/terms';
import { useSession } from '../../lib/useSession';
import { GameSignIn } from './GameSignIn';
import { JoinCodeForm } from './JoinCodeForm';
import { JoinForm, type Joined } from './JoinForm';
import { LeaveAllianceForm } from './LeaveAllianceForm';
import { PlayerClaimForm } from './PlayerClaimForm';
import { SignUpForm } from './SignUpForm';
import { StaySignedInBox, useStaySignedIn } from './StaySignedIn';
import { VerifyWithGame } from './VerifyWithGame';
import { signInWithGameUid, typedGameUid } from './gameAccount';

/**
 * No longer unlinked. It was, back when signing in was an admin-only errand
 * and the shared screen looked the same either way — but 0020 moved
 * alliance contribution behind the member role, so ordinary members now
 * sign in to see their own alliance, and a page nobody can find is no use
 * to them. The nav links here and shows who you are.
 *
 * The address is still not the security boundary. Signing in only changes
 * which JWT the queries carry; what that JWT may read is decided by RLS.
 */
export function LoginPage() {
  const t = useT();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sessionEmail, setSessionEmail] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  // What the one-step join said, kept here because the form that produced it
  // disappears the moment the account stops being a viewer.
  const [joined, setJoined] = useState<Joined | null>(null);
  const { data: session } = useSession();
  const queryClient = useQueryClient();
  // Read by the password form AND the provider buttons below it.
  const staySignedIn = useStaySignedIn();

  // Set by this page's own sign-in and sign-up, so the effect below can tell
  // "just got in" from "was already signed in and came here on purpose".
  const [arriving, setArriving] = useState(false);
  // The game just made this account: it goes to the page where it can set a
  // password and an address first.
  const [made, setMade] = useState(false);
  const [unspentLink, setUnspentLink] = useState(false);

  /** Signed in by the game (0365), or by a new account: the same arrival as a
   * password sign-in, decided by the effect below once the role is known. A
   * member goes on; a viewer stays for the code. */
  function arrive(signedInEmail: string, created = false) {
    setCreating(false);
    setMade(created);
    setSessionEmail(signedInEmail);
    setArriving(true);
    void queryClient.invalidateQueries();
  }

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => {
      setSessionEmail(data.session?.user.email ?? null);
      // getSession answers after the address was read, so a code still on it
      // was not taken. Off it goes, or a reload would say this again.
      const rest = withoutUnspentCode(window.location.href);
      if (rest !== null) {
        window.history.replaceState(window.history.state, '', rest);
        if (data.session === null) setUnspentLink(true);
      }
    });
  }, []);

  // Leave for the board only once the role says there is a board to see.
  //
  // Signing in used to jump to `takeReturnTo()` the instant the password was
  // accepted. For a brand-new account that meant the members-only wall — while
  // the invitation-code form it actually needed sat on the page it had just
  // been thrown off. Sign up, code, character is meant to be one flow and it
  // was broken in the middle.
  //
  // THE DECISION IS MADE ONCE, which is why `arriving` is cleared either way.
  // Redeeming a code turns a viewer into a member, and if this still fired on
  // that change it would navigate away from the character picker the moment
  // the picker appeared — the exact step this is here to protect.
  // WAIT FOR THE SESSION TO BE THE NEW ONE. `session` is a cached query, and
  // for somebody who arrived signed out it holds `{email: null, role:
  // 'viewer'}` until the refetch lands. Acting on that value fired the effect
  // immediately, cleared `arriving`, took the viewer branch and stayed put —
  // so signing in left you on the sign-in page even as an admin, with the
  // refetch arriving a moment later and nothing left to act on it.
  //
  // Matching on the address is what makes the wait terminate: `sessionEmail`
  // is set by the sign-in that started this, so the effect resumes exactly
  // when the session query is answering about that account.
  useEffect(() => {
    if (!arriving || session === undefined || sessionEmail === null) {
      return;
    }
    if (session.email !== sessionEmail) {
      return;
    }
    setArriving(false);
    if (session.role !== 'viewer') {
      // `takeReturnTo()` is empty for an ordinary sign-in, and assigning an
      // empty hash leaves the address at a bare `#`. Taken either way, so it
      // does not wait for some later sign-in.
      const back = takeReturnTo();
      window.location.hash = made ? '#/welcome' : back || '#/home';
    }
  }, [arriving, session, sessionEmail, made]);

  async function signIn(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    staySignedIn.commit();
    // A game UID is resolved on the server: the address behind it never comes here.
    const uid = typedGameUid(email);
    if (uid !== null) {
      const result = await signInWithGameUid(uid, password);
      setBusy(false);
      if ('email' in result) arrive(result.email);
      else
        setError(
          result.problem === 'busy'
            ? t('Too many tries. Wait a few minutes and try again.')
            : t(
                'Sign-in failed. A game UID works only with a password you set on this site. Have none? Sign in with the game above.',
              ),
        );
      return;
    }
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    setBusy(false);
    if (signInError) {
      // One neutral message: this form does not confirm which part was wrong,
      // nor whether the account exists.
      setError(t('Sign-in failed.'));
      return;
    }
    // Not straight to `takeReturnTo()`. Where to go depends on what this
    // account turns out to be, and the role has not arrived yet — the effect
    // above decides once it has. A member goes back to the page they were sent
    // to; a viewer stays here, where the invitation code is.
    setSessionEmail(email.trim());
    setArriving(true);
    void queryClient.invalidateQueries();
  }

  /** Sign in through a provider, which skips the email path entirely.
   *
   * DISCORD IS FIRST ON THE SCREEN because the alliance already lives there —
   * every member has an account, which is not true of Google, and a Hotmail-only
   * member would otherwise have to make one just to sign in.
   *
   * NO `arriving` DANCE HERE. `signInWithOAuth` navigates the browser away to
   * Google and comes back through `/auth/v1/callback`, so this component is
   * unmounted before a redirect decision could be made — the session is
   * already established when the app reloads, and the reader lands wherever
   * the returning URL puts them.
   *
   * The provider has to be enabled in Supabase (Authentication → Sign In /
   * Providers → Google). If it is not, this returns "Unsupported provider"
   * rather than throwing, and the message is shown as written: a button that
   * fails silently is worse than one that says why.
   */
  async function signInWithProvider(provider: 'google' | 'discord') {
    setBusy(true);
    setError(null);
    // Before leaving, not on the way back: the page the provider returns to
    // writes the session, and it only knows what was recorded here.
    staySignedIn.commit();
    const { error: oauthError } = await supabase.auth.signInWithOAuth({
      provider,
      // Back to where the reader actually is, rather than to Site URL's
      // default — the two differ while an old address is still bookmarked.
      options: { redirectTo: window.location.origin },
    });
    if (oauthError) {
      setBusy(false);
      setError(oauthError.message);
    }
    // No `setBusy(false)` on success: the browser is leaving.
  }

  async function signOut() {
    await supabase.auth.signOut();
    setSessionEmail(null);
  }

  function refreshSession() {
    // The role changed, so every cached answer was computed under the old
    // one — including the roster's contribution query, which returned
    // nothing a moment ago.
    void queryClient.invalidateQueries();
  }

  /** The scan, or a community code, gave this account its place. The role is read again BEFORE leaving,
   * or the next page would open under the old one. */
  async function verified() {
    await queryClient.invalidateQueries();
    window.location.hash = takeReturnTo() || '#/home';
  }

  if (sessionEmail) {
    return (
      <main>
        <section aria-labelledby="login-heading" className="signin-card">
          <h2 id="login-heading">{t(TERMS.signIn)}</h2>
          <p>
            {t('Signed in as {email}', {
              email: session?.madeByGame && session.gameName ? session.gameName : sessionEmail,
            })}{' '}
            — <strong>{session?.role ?? 'viewer'}</strong>.
          </p>
          {/* ONE SCREEN, ONE BUTTON (2026-11-18). The code and the character
              used to be two screens, the picker replacing the code form once
              the role changed: a viewer cannot read `players` (0065) and
              `claim_player` refuses a viewer (0068). The order is still forced,
              so JoinForm asks for both and does them in turn — see
              joinAndClaim.ts. */}
          {/* The game first (0466): it asks for no code. The code is for somebody
              an officer invited, and stays folded. */}
          {session?.role === 'viewer' && (
            <>
              <VerifyWithGame onVerified={() => void verified()} />
              <details>
                <summary>{t('I have a join code')}</summary>
                <JoinForm
                  gameUid={session.gameUid ?? undefined}
                  onJoined={(outcome) => {
                    // Nothing left to ask a community account.
                    if (outcome.role === 'community') {
                      void verified();
                      return;
                    }
                    setJoined(outcome);
                    refreshSession();
                  }}
                />
              </details>
            </>
          )}
          {joined !== null && session?.role !== 'viewer' && (
            <p className={joined.note === null ? 'empty' : 'error'}>
              {joined.note ??
                `${
                  joined.linked
                    ? t('Welcome — you are now {role}, linked to {name}.', {
                        role: joined.role,
                        name: joined.linked,
                      })
                    : t('Welcome — you are now {role}.', { role: joined.role })
                } `}
              {joined.note === null && <a href="#/home">{t('Go to Home')}</a>}
            </p>
          )}
          {session !== undefined && session.role !== 'viewer' && (
            <>
              {/* The list holds our alliances' characters only, and claim_player
                  refuses those to a community account: nothing to pick there. One
                  that has a character can still remove it here. */}
              {session.role === 'community' && joined === null && (
                <p>
                  <a href="#/home">{t('Go to Home')}</a>
                </p>
              )}
              {(session.role !== 'community' || session.playerId !== null) && (
                <>
                  <h3>{t('Which characters are you?')}</h3>
                  <PlayerClaimForm />
                </>
              )}
              {/* A code is per alliance (0193), so a member of one can still
                  be invited into the other with the same account. */}
              {/* A community account (0282) has no alliance to be invited to
                  another of; a member code would promote it, which is for
                  an officer to hand out, not for this page to suggest. */}
              {session.role !== 'community' && (
                <details>
                  <summary>{t('Invited to another of our alliances?')}</summary>
                  <JoinCodeForm onRedeemed={() => refreshSession()} />
                </details>
              )}
            </>
          )}
          <button onClick={() => void signOut()} type="button">
            {t('Sign out')}
          </button>
          {/* Only once there is something to leave. Offering it to a viewer
              would be offering to give up access they have not been granted,
              and `leave_alliance()` returns quietly for that case anyway. */}
          {session !== undefined && session.role !== 'viewer' && session.role !== 'community' && (
            <LeaveAllianceForm />
          )}
        </section>
      </main>
    );
  }

  if (creating) {
    return (
      <main>
        <section aria-labelledby="login-heading" className="signin-card">
          <h2 id="login-heading">{t('Create an account')}</h2>
          {/* Same treatment as signing in. A confirmation-free project hands
              back a session here, and sending that straight to the board would
              land a brand-new viewer on the wall — one step after creating the
              account, and one step before the code that would have let them in. */}
          {/* The game first: it needs no address and no password, and for a
              member of one of our alliances no code either (0365). The email is
              folded: side by side, people took it for the same thing and ended
              on an account with no access. */}
          <h3>{t('With the game')}</h3>
          <GameSignIn onSignedIn={arrive} />
          <details>
            <summary>{t('With an email')}</summary>
            <SignUpForm onSignedIn={arrive} />
          </details>
          <button onClick={() => setCreating(false)} type="button">
            {t('I already have an account')}
          </button>
        </section>
      </main>
    );
  }

  return (
    <main>
      <section aria-labelledby="login-heading" className="signin-card">
        <h2 id="login-heading">{t(TERMS.signIn)}</h2>
        <p className="subtle">
          {t(
            'Check today’s events and the materials you need for upgrades. Alliance members can also see their assignments.',
          )}
        </p>
        {unspentLink && (
          <p className="empty">
            {t(
              'That link could not sign you in here. It works once, in the browser where you asked for it. If you were confirming your email, that is done: sign in below.',
            )}
          </p>
        )}
        {/* THE GAME FIRST, and open (2026-12-30). It was folded under the form, and
            new players typed their UID and asked what password to use. */}
        <GameSignIn onSignedIn={arrive} beforeSession={staySignedIn.commit} />
        <h3>{t('With a password')}</h3>
        <p className="empty">
          {t(
            'Only if you have set a password on this site. New here? Sign in with the game above, no password needed.',
          )}
        </p>
        <form className="signin-password" onSubmit={(event) => void signIn(event)}>
          <label>
            {t('Email or game UID')}
            <input
              type="text"
              inputMode="email"
              autoCapitalize="none"
              spellCheck={false}
              autoComplete="username"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </label>
          <label>
            {t('Password')}
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
          </label>
          <StaySignedInBox checked={staySignedIn.stay} onChange={staySignedIn.setStay} />
          <button type="submit" disabled={busy}>
            {busy ? t('Signing in…') : t(TERMS.signIn)}
          </button>
        </form>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {/* The reason this page existed and could not be reached: an
            invitation code needs an account to redeem it, and nothing made
            one. */}
        {/* THE PROVIDERS ARE ICONS ON THIS LINE, not two full-width buttons
            above the form. Stacked buttons made signing in look like three
            competing choices; these sit beside "Create one" as what they are —
            another way in.
            The label is on aria-label rather than on screen, so the row stays
            small without the icons being anonymous to a screen reader. */}
        <p className="signin-alt">
          {t('No account yet?')}{' '}
          <button className="linklike" onClick={() => setCreating(true)} type="button">
            {t('Create one')}
          </button>
          <span className="signin-providers">
            <button
              aria-label={t('Continue with {provider}', { provider: 'Discord' })}
              className="provider-icon provider-discord"
              disabled={busy}
              onClick={() => void signInWithProvider('discord')}
              title={t('Continue with {provider}', { provider: 'Discord' })}
              type="button"
            >
              <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16">
                <path
                  d="M20.3 4.5A19 19 0 0 0 15.6 3l-.3.6a17 17 0 0 1 4.2 1.4 15 15 0 0 0-15 0A17 17 0 0 1 8.7 3.6L8.4 3a19 19 0 0 0-4.7 1.5C.9 8.9.2 13.2.5 17.4a19 19 0 0 0 5.8 3l1.2-1.9a12 12 0 0 1-1.9-.9l.5-.4a13 13 0 0 0 11.8 0l.5.4a12 12 0 0 1-1.9.9l1.2 1.9a19 19 0 0 0 5.8-3c.4-4.9-.7-9.2-3.2-12.9ZM8.3 14.9c-1.1 0-2-1-2-2.3s.9-2.3 2-2.3 2 1 2 2.3-.9 2.3-2 2.3Zm7.4 0c-1.1 0-2-1-2-2.3s.9-2.3 2-2.3 2 1 2 2.3-.9 2.3-2 2.3Z"
                  fill="currentColor"
                />
              </svg>
            </button>
            <button
              aria-label={t('Continue with {provider}', { provider: 'Google' })}
              className="provider-icon provider-google"
              disabled={busy}
              onClick={() => void signInWithProvider('google')}
              title={t('Continue with {provider}', { provider: 'Google' })}
              type="button"
            >
              <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16">
                <path
                  d="M21.6 12.2c0-.7-.1-1.4-.2-2H12v3.9h5.4a4.6 4.6 0 0 1-2 3v2.500h3.2c1.9-1.7 3-4.3 3-7.4Z"
                  fill="#4285F4"
                />
                <path
                  d="M12 22c2.7 0 4.9-.9 6.6-2.4l-3.2-2.5c-.9.6-2 1-3.4 1-2.6 0-4.8-1.8-5.6-4.1H3.1v2.6A10 10 0 0 0 12 22Z"
                  fill="#34A853"
                />
                <path
                  d="M6.4 14c-.2-.6-.3-1.3-.3-2s.1-1.4.3-2V7.4H3.1a10 10 0 0 0 0 9.2L6.4 14Z"
                  fill="#FBBC05"
                />
                <path
                  d="M12 5.9c1.5 0 2.8.5 3.8 1.5l2.8-2.8C16.9 2.9 14.7 2 12 2a10 10 0 0 0-8.9 5.4L6.4 10c.8-2.3 3-4.1 5.6-4.1Z"
                  fill="#EA4335"
                />
              </svg>
            </button>
          </span>
        </p>
        {/* Under every way in, including the provider buttons, because it
            applies to all of them. Google and Discord both require these two
            addresses to be reachable from the app they approve, and this is
            the screen their reviewer lands on. Worded as what signing in
            means rather than as a checkbox: there is no separate consent to
            record, and a tick box that gates nothing is theatre. */}
        <p className="legal-consent">
          {rich(t('Signing in means accepting the {terms} and the {privacy}.'), {
            terms: <a href="#/terms">{t('Terms of Service')}</a>,
            privacy: <a href="#/privacy">{t('Privacy Policy')}</a>,
          })}
        </p>
      </section>
    </main>
  );
}
