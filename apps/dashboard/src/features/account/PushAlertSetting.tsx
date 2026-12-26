import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useT } from '../../lib/i18n';
import type { Translate } from '../../lib/i18n/core';
import { useSession } from '../../lib/useSession';
import {
  PUSH_QUERY,
  type PushStatus,
  type PushTopic,
  disablePush,
  enablePush,
  fetchPushStatus,
  pushSupport,
  setPushTopic,
  testPush,
} from './push';

/** Attack and shield alerts on this device, without Discord (0418).
 *
 * Per device, because a push subscription is: a phone and a PC are turned on
 * separately. The whole section, heading included, so that before 0418 is
 * pushed the page shows nothing for it. */
export function PushAlertSetting() {
  const t = useT();
  const client = useQueryClient();
  const userId = useSession().data?.userId ?? null;
  const [note, setNote] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const status = useQuery({ queryKey: PUSH_QUERY, queryFn: fetchPushStatus });

  const settle = {
    onMutate: () => {
      setNote(null);
      setProblem(null);
    },
    onError: (e: Error) => setProblem(e.message),
    onSettled: () => client.invalidateQueries({ queryKey: PUSH_QUERY }),
  };
  const turnOn = useMutation({
    mutationFn: () => enablePush(t, userId ?? ''),
    ...settle,
    onSuccess: (answer) => {
      if (answer === 'denied') {
        setProblem(
          t(
            'Notifications are blocked for this site. Allow them in the browser or phone settings, then try again.',
          ),
        );
      }
    },
  });
  const turnOff = useMutation({ mutationFn: () => disablePush(), ...settle });
  const test = useMutation({
    mutationFn: testPush,
    ...settle,
    onSuccess: (answer) => setNote(testNote(answer, t)),
  });
  const busy = turnOn.isPending || turnOff.isPending || test.isPending;

  if (status.data === null || userId === null) return null;
  const support = pushSupport();

  return (
    <section aria-labelledby="push-alerts-heading">
      <h2 id="push-alerts-heading">{t('Attack and shield alerts on this device')}</h2>
      <p>
        {t(
          'Any day, this device is told when your base is attacked or a rally is on its way to it. On the kill day (Saturday 02:00 to Sunday 02:00 UTC), also when your base is seen without its shield. No Discord needed.',
        )}
      </p>
      {support === 'ios-install' ? (
        <IosInstallGuide />
      ) : support === 'ios-old' ? (
        <p>{t('Alerts need iOS 16.4 or later. Update the iPhone, then open this page again.')}</p>
      ) : support === 'none' ? (
        <p>{t('This browser cannot show alerts. Try Chrome, Edge, Firefox or Safari.')}</p>
      ) : status.isPending ? (
        <p className="muted">{t('Loading…')}</p>
      ) : status.error ? (
        <p className="error" role="alert">
          {status.error.message}
        </p>
      ) : (
        <>
          <Characters status={status.data} />
          {status.data.on ? (
            <>
              <p>
                <strong>{t('On for this device.')}</strong>{' '}
                <button type="button" disabled={busy} onClick={() => test.mutate()}>
                  {t('Send a test')}
                </button>{' '}
                <button type="button" disabled={busy} onClick={() => turnOff.mutate()}>
                  {t('Turn off')}
                </button>
              </p>
              <p className="muted">
                {t(
                  'A phone on silent or Do Not Disturb makes no sound for these. To hear them anyway, allow this site through in the phone’s settings.',
                )}
              </p>
              {status.data.muted !== undefined && <Topics muted={status.data.muted} />}
              {status.data.last_error && (
                <p className="error" role="alert">
                  {t('Last alert failed: {error}', { error: status.data.last_error })}
                </p>
              )}
            </>
          ) : (
            <p>
              <button type="button" disabled={busy} onClick={() => turnOn.mutate()}>
                {t('Get alerts on this device')}
              </button>
            </p>
          )}
        </>
      )}
      {note && <output>{note}</output>}
      {problem && (
        <p className="error" role="alert">
          {problem}
        </p>
      )}
    </section>
  );
}

function testNote(answer: string, t: Translate): string {
  switch (answer) {
    case 'queued':
      return t('Test sent. It should appear within a few seconds.');
    case 'too_soon':
      return t('A test just went out. Wait a minute before the next.');
    default:
      return t('Alerts are off on this device. Turn them on first.');
  }
}

/** Which alerts to take. For the account, so for all its devices. */
function Topics({ muted }: { muted: readonly PushTopic[] }) {
  const t = useT();
  const client = useQueryClient();
  const change = useMutation({
    mutationFn: ({ topic, on }: { topic: PushTopic; on: boolean }) => setPushTopic(topic, on),
    onSettled: () => client.invalidateQueries({ queryKey: PUSH_QUERY }),
  });
  const topics: [PushTopic, string][] = [
    ['base', t('Attacks, rallies and shields')],
    ['enemy', t('Enemy bases I marked on the Kill day radar')],
    ['gift_key', t('My Gift Center key expired')],
    ['posts', t('New notices and guides')],
    ['messages', t('Messages')],
    ['news', t('News about this site')],
  ];
  return (
    <fieldset className="field">
      <legend>{t('What to be told about, on all your devices')}</legend>
      <div className="field-checks">
        {topics.map(([topic, label]) => (
          <label key={topic}>
            <input
              checked={!muted.includes(topic)}
              disabled={change.isPending}
              onChange={(event) => change.mutate({ topic, on: event.target.checked })}
              type="checkbox"
            />
            {label}
          </label>
        ))}
      </div>
      {change.error && (
        <p className="error" role="alert">
          {change.error.message}
        </p>
      )}
    </fieldset>
  );
}

/** Whose bases it covers. With nobody covered, "on" would be a promise the
 * detector does not keep, so that is said first. */
function Characters({ status }: { status: PushStatus }) {
  const t = useT();
  if (status.characters.length === 0) {
    return <p className="empty">{t('No character is linked to this account yet.')}</p>;
  }
  const covered = status.characters.filter((c) => c.on_roster).map((c) => c.name);
  const left = status.characters.filter((c) => !c.on_roster).map((c) => c.name);
  return (
    <>
      {covered.length > 0 && <p>{t('Watching: {names}', { names: covered.join(', ') })}</p>}
      {left.length > 0 && (
        <p className="muted">
          {t('Not on our alliance roster, so not watched: {names}', { names: left.join(', ') })}
        </p>
      )}
    </>
  );
}

/** An iPhone gives push only to a site on its Home Screen, so the steps come
 * instead of a button that could not work. The pictures are the ones iOS shows
 * on the buttons to look for. */
function IosInstallGuide() {
  const t = useT();
  return (
    <>
      <p>
        <strong>{t('On an iPhone, add this site to your Home Screen first:')}</strong>
      </p>
      <ol className="ios-steps">
        <li>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M8 10H6v11h12V10h-2M12 15V3M8.5 6.5 12 3l3.5 3.5" />
          </svg>
          <span>
            {t('Tap Share in your browser. If you do not see it, open the browser menu first.')}
          </span>
        </li>
        <li>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="4" y="4" width="16" height="16" rx="4" />
            <path d="M12 8v8M8 12h8" />
          </svg>
          <span>
            {t('Tap Add to Home Screen, then Add. If it offers Open as Web App, leave it on.')}
          </span>
        </li>
        <li>
          <img src="/apple-touch-icon.png" alt="" width="24" height="24" />
          <span>
            {t('Open the new icon, sign in, and come back to this page to turn alerts on.')}
          </span>
        </li>
      </ol>
    </>
  );
}
