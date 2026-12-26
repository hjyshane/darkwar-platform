import { useState } from 'react';
import { useT } from '../../lib/i18n';
import { ACCOUNT_GIFT_KEY } from '../../lib/route';
import { useSession } from '../../lib/useSession';
import { refusedWhenNew } from './giftKey';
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
  const names = (rows: readonly MyKey[]) => rows.map((row) => row.name).join(', ');
  const isRefused = (row: MyKey) => refusedWhenNew(row.updated_at, row.expired_at);
  const refused = expired.filter(isRefused);
  const ranOut = expired.filter((row) => !isRefused(row));
  const title = ranOut.length > 0 ? t('Gift Center key expired') : t('Gift Center key refused');
  // On a phone the banner is one line, the title, "Link again" and "Later", and
  // the sentence naming the accounts is left to a screen reader (index.css).
  return (
    <aside aria-label={title} className="reply-alerts gift-key-alert">
      <div className="reply-alerts-head">
        <strong>{title}</strong>
        <button onClick={onLater} type="button">
          {t('Later')}
        </button>
      </div>
      <p>
        <span className="gift-key-alert-why">
          {ranOut.length > 0 &&
            t(
              'Gift codes for {names} are waiting: the store login they use has expired. Link again to receive them.',
              { names: names(ranOut) },
            )}
          {ranOut.length > 0 && refused.length > 0 && ' '}
          {refused.length > 0 &&
            t(
              'Gift codes for {names} are waiting: the Gift Center refused the key soon after it was saved. Link again with the QR, not a pasted link.',
              { names: names(refused) },
            )}
        </span>{' '}
        <a href={ACCOUNT_GIFT_KEY}>{t('Link again')}</a>
      </p>
    </aside>
  );
}
