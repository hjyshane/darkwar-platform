import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useT } from '../../lib/i18n';
import { isIos } from '../../lib/iosManifest';
import type { Route } from '../../lib/route';
import { SHELL_GUIDE, isDue, readSeen } from '../../lib/tour';
import { useSession } from '../../lib/useSession';
import {
  AlertPicture,
  AllowPicture,
  HomePicture,
  SharePicture,
  TurnOnPicture,
} from './PushPictures';
import {
  PUSH_QUERY,
  type PushStatus,
  enablePush,
  fetchPushStatus,
  introDone,
  markIntroDone,
  pushSupport,
  testPush,
  turnedOnHere,
} from './push';

/** Closed without the tick: back at the next sign-in, not on the next page. */
const LATER_KEY = 'dw-push-intro-later';

function setAside(): boolean {
  try {
    return window.sessionStorage.getItem(LATER_KEY) !== null;
  } catch {
    return false;
  }
}

/** Whether this browser is worth asking about at all. */
function mayIntroduce(userId: string | null): userId is string {
  if (userId === null || introDone() || setAside() || turnedOnHere(userId)) return false;
  const support = pushSupport();
  if (support === 'ios-install') return true;
  // A member who already refused gets no card whose button cannot work.
  return support === 'ready' && Notification.permission !== 'denied';
}

function worthShowing(status: PushStatus | null | undefined): boolean {
  return status != null && !status.on && status.characters.some((c) => c.on_roster);
}

/** Introduces push alerts (0418) once, after signing in, to a member who has
 * not turned them on in this browser and has a base they would cover.
 *
 * It waits for the first-visit guide of the frame, and stays off the account
 * page, where the setting itself is. */
export function PushIntro({ route }: { route: Route }) {
  const userId = useSession().data?.userId ?? null;
  const [closed, setClosed] = useState(false);
  const [open, setOpen] = useState(false);
  const ask = !closed && !open && route !== 'account' && mayIntroduce(userId);
  const status = useQuery({ queryKey: PUSH_QUERY, queryFn: fetchPushStatus, enabled: ask });
  const due = ask && worthShowing(status.data) && !isDue(readSeen(), SHELL_GUIDE);

  // Kept open once shown: turning alerts on makes `due` false, and the card
  // still has to say so and offer the test.
  useEffect(() => {
    if (due) setOpen(true);
  }, [due]);

  if (!open || closed || userId === null) return null;
  return (
    <PushIntroCard
      onClose={(never) => {
        if (never) {
          markIntroDone();
        } else {
          try {
            window.sessionStorage.setItem(LATER_KEY, '1');
          } catch {
            // Storage refused: `closed` still holds until the page is reloaded.
          }
        }
        setClosed(true);
      }}
      userId={userId}
    />
  );
}

type Phone = 'android' | 'iphone';

export function PushIntroCard({
  userId,
  onClose,
  lead,
  neverTicked = true,
}: {
  userId: string;
  onClose: (never: boolean) => void;
  /** What the alerts are for, where it is not the member's own base. */
  lead?: { title: string; text: string };
  neverTicked?: boolean;
}) {
  const t = useT();
  const client = useQueryClient();
  const dialog = useRef<HTMLDialogElement>(null);
  const support = pushSupport();
  const apple = isIos();
  const onPhone = apple || /Android/.test(window.navigator.userAgent);
  const [phone, setPhone] = useState<Phone>(apple ? 'iphone' : 'android');
  // Ticked to begin with: the owner wants it seen once (2026-12-22).
  const [never, setNever] = useState(neverTicked);

  // A layout effect, so the card is never in the page with its dialog still
  // closed: a plain effect may run a moment after the text is there.
  useLayoutEffect(() => {
    const node = dialog.current;
    if (node === null || node.open) return;
    // jsdom has no showModal; the attribute is enough for a test to read.
    if (typeof node.showModal === 'function') node.showModal();
    else node.setAttribute('open', '');
  }, []);

  const turnOn = useMutation({
    mutationFn: () => enablePush(t, userId),
    onSettled: () => client.invalidateQueries({ queryKey: PUSH_QUERY }),
  });
  const test = useMutation({ mutationFn: testPush });
  const isOn = turnOn.data === 'on';
  const problem =
    turnOn.data === 'denied'
      ? t(
          'Notifications are blocked for this site. Allow them in the browser or phone settings, then try again.',
        )
      : (turnOn.error?.message ?? test.error?.message ?? null);

  const button = t('Get alerts on this device');
  // An iPhone already in the Home Screen app is past installing.
  const installing = phone === 'iphone' && !(apple && support === 'ready');

  return (
    <dialog
      aria-labelledby="push-intro-heading"
      className="notice-dialog push-intro"
      onCancel={(event) => {
        event.preventDefault();
        onClose(never);
      }}
      ref={dialog}
    >
      <h3 id="push-intro-heading">{lead?.title ?? t('Get base alerts on your phone')}</h3>
      <p>
        {lead?.text ??
          t(
            'Your phone tells you when your base is attacked or a rally is coming, and on the kill day when your base is seen without its shield. No Discord needed.',
          )}
      </p>
      {!onPhone && (
        <>
          <p>{t('Open this site on your phone and sign in. This card shows there too.')}</p>
          <div className="push-intro__phones">
            {(['android', 'iphone'] as const).map((id) => (
              <button
                aria-pressed={phone === id}
                className="filter-chip"
                key={id}
                onClick={() => setPhone(id)}
                type="button"
              >
                {id === 'android' ? 'Android' : 'iPhone'}
              </button>
            ))}
          </div>
        </>
      )}
      {installing ? (
        <ol className="push-intro__steps">
          <li>
            <SharePicture />
            <span>
              {t('Tap Share in your browser. If you do not see it, open the browser menu first.')}
            </span>
          </li>
          <li>
            <HomePicture />
            <span>
              {t('Tap Add to Home Screen, then Add. If it offers Open as Web App, leave it on.')}
            </span>
          </li>
          <li>
            <TurnOnPicture />
            <span>{t('Open the new icon, sign in, tap “{button}”, then Allow.', { button })}</span>
          </li>
        </ol>
      ) : (
        <ol className="push-intro__steps">
          <li>
            <TurnOnPicture />
            <span>{t('Tap “{button}”.', { button })}</span>
          </li>
          <li>
            <AllowPicture />
            <span>{t('When the phone asks, tap Allow.')}</span>
          </li>
          <li>
            <AlertPicture />
            <span>{t('Done. Alerts arrive like this, even with the site closed.')}</span>
          </li>
        </ol>
      )}
      {problem !== null && (
        <p className="error" role="alert">
          {problem}
        </p>
      )}
      {isOn && (
        <output>
          {test.data === 'queued'
            ? t('Test sent. It should appear within a few seconds.')
            : test.data === 'too_soon'
              ? t('A test just went out. Wait a minute before the next.')
              : t('On for this device.')}
        </output>
      )}
      {!isOn && (
        <p className="muted">
          {t('You can also turn it on later: {account} › {manage}.', {
            account: t('My account'),
            manage: t('Manage account'),
          })}
        </p>
      )}
      <div className="push-intro__foot">
        {!isOn && (
          <label>
            <input
              checked={never}
              onChange={(event) => setNever(event.target.checked)}
              type="checkbox"
            />{' '}
            {t('Don’t show this again')}
          </label>
        )}
        <span className="push-intro__buttons">
          <button onClick={() => onClose(isOn || never)} type="button">
            {t('Close')}
          </button>
          {support === 'ready' &&
            (isOn ? (
              <button
                className="push-intro__go"
                disabled={test.isPending}
                onClick={() => test.mutate()}
                type="button"
              >
                {t('Send a test')}
              </button>
            ) : (
              <button
                className="push-intro__go"
                disabled={turnOn.isPending}
                onClick={() => turnOn.mutate()}
                type="button"
              >
                {button}
              </button>
            ))}
        </span>
      </div>
    </dialog>
  );
}
