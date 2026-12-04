import { useState } from 'react';
import { useT } from '../../lib/i18n';
import { ACCOUNT_GIFT_KEY } from '../../lib/route';
import { useSession } from '../../lib/useSession';
import { type MyKey, expiredKeys, expirySignature, useMyGiftKeys } from './myGiftKeys';

// Which expiries "Later" set aside, for this browser session only: the banner
// is back at the next sign-in, which is when the owner asked for it (2026-12-04).
const LATER_KEY = 'dw:gift-key-alert-later';

function readLater(): string | null {
  try {
    return window.sessionStorage.getItem(LATER_KEY);
  } catch {
    return null;
  }
}

function writeLater(signature: string): void {
  try {
    window.sessionStorage.setItem(LATER_KEY, signature);
  } catch {
    // Storage refused (private window): the banner simply stays.
  }
}

/** "Your Gift Center key expired", at the top of every page for a member whose
 * key the Gift Center has refused (0357). Their codes wait in the queue until
 * they link again, and nothing else tells them: the account page says it, but
 * only to someone who opens it.
 *
 * Like the reply alerts above it, it is there only when there is something to
 * say, and it never shows a loading or error state of its own. "Later" hides it
 * until the next sign-in, or until another key runs out. */
export function GiftKeyAlert() {
  const { data: session } = useSession();
  const signedIn = (session?.userId ?? null) !== null;
  const { data } = useMyGiftKeys(signedIn);
  const [later, setLater] = useState(readLater);

  const expired = signedIn ? expiredKeys(data ?? []) : [];
  const signature = expirySignature(expired);
  if (expired.length === 0 || signature === later) {
    return null;
  }
  return (
    <ExpiredKeyBanner
      expired={expired}
      onLater={() => {
        writeLater(signature);
        setLater(signature);
      }}
    />
  );
}

/** The banner itself, apart from where its data comes from. */
export function ExpiredKeyBanner({
  expired,
  onLater,
}: {
  expired: readonly MyKey[];
  onLater: () => void;
}) {
  const t = useT();
  const names = expired.map((row) => row.name).join(', ');
  // On a phone the sentence goes and the banner becomes a strip: the title,
  // then the accounts, "Link again" and "Later" on one line (index.css). The
  // names are drawn a second time for that line, hidden from a screen reader,
  // which still reads the whole sentence.
  return (
    <aside aria-label={t('Gift Center key expired')} className="reply-alerts gift-key-alert">
      <div className="reply-alerts-head">
        <strong>{t('Gift Center key expired')}</strong>
        <button onClick={onLater} type="button">
          {t('Later')}
        </button>
      </div>
      <p>
        <span className="gift-key-alert-why">
          {t(
            'Gift codes for {names} are waiting: the store login they use has expired. Link again to receive them.',
            { names },
          )}
        </span>{' '}
        <span aria-hidden="true" className="gift-key-alert-names">
          {names}
        </span>
        <a href={ACCOUNT_GIFT_KEY}>{t('Link again')}</a>
      </p>
    </aside>
  );
}
