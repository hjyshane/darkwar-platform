import { useT } from '../../lib/i18n';
import { SignInForms } from '../account/SignInForms';

/** Where an account the game has just made goes once (0461): it can set a
 * password, add an address, do both, or go on. All of it stays on My account. */
export function WelcomePage() {
  const t = useT();
  return (
    <main>
      <section aria-labelledby="welcome-heading" className="welcome">
        <h2 id="welcome-heading">{t('Your account is ready')}</h2>
        <p>
          {t(
            'You can always sign in with the game. If you like, set a password or add an email as well, now or later in My account.',
          )}
        </p>
        <p>
          <a className="filter-chip" href="#/home">
            {t('Go to Home')}
          </a>
        </p>
        <SignInForms />
      </section>
    </main>
  );
}
