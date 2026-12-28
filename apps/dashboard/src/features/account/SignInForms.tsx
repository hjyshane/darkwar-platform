import { rich, useT } from '../../lib/i18n';
import { useSession } from '../../lib/useSession';
import { hasPlaceholderEmail } from '../auth/gameAccount';
import { EmailForm } from './EmailForm';
import { GameEmailForm } from './GameEmailForm';
import { PasswordForm } from './PasswordForm';

/** The address and password an account signs in with. Email first: it is the
 * thing people come to check ("which address is this account?") even when they
 * do not change it.
 *
 * An account the game made (0365) starts with a placeholder address, so adding a
 * real one asks only the new address (GameEmailForm); from then on it changes
 * like anybody's. */
export function SignInForms() {
  const t = useT();
  const { data: session } = useSession();
  const placeholder = hasPlaceholderEmail(session);
  return (
    <>
      <section aria-labelledby="email-heading">
        <h2 id="email-heading">{t('Email')}</h2>
        {placeholder ? <GameEmailForm /> : <EmailForm />}
      </section>

      <section aria-labelledby="password-heading">
        <h2 id="password-heading">{t('Password')}</h2>
        {session?.madeByGame && session.gameUid != null && (
          <p className="hint">
            {rich(t('With a password you can also sign in with your game UID, {uid}.'), {
              uid: <strong>{session.gameUid}</strong>,
            })}
          </p>
        )}
        <PasswordForm />
      </section>
    </>
  );
}
