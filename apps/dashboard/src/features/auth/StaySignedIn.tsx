import { useState } from 'react';
import { browserStores, chooseStaySignedIn, prefersStaySignedIn } from '../../lib/authStorage';
import { useT } from '../../lib/i18n';

/** The "Stay signed in" tick box, and what each sign-in does with it.
 *
 * Kept here so the sign-in form, the provider buttons and the sign-up form all
 * read the same box and record it the same way — one of them forgetting would
 * be the one path that signs people out when the tab closes, or keeps them in
 * on a shared PC. Why it exists at all: `lib/authStorage.ts`.
 */
export function useStaySignedIn() {
  const [stay, setStay] = useState(() => prefersStaySignedIn(browserStores()));
  /** Call immediately before `signInWith…`/`signUp`, never after: the
   * session is written the moment the call succeeds, to wherever this says. */
  const commit = () => chooseStaySignedIn(browserStores(), stay);
  return { stay, setStay, commit };
}

export function StaySignedInBox({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const t = useT();
  return (
    <label className="stay-signed-in">
      <input
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        type="checkbox"
      />
      {t('Stay signed in')}
      <span className="stay-signed-in-hint">{t('Untick on a shared computer.')}</span>
    </label>
  );
}
