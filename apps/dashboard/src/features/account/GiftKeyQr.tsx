import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useT } from '../../lib/i18n';
import type { Translate } from '../../lib/i18n/core';
import {
  POLL_MS,
  QR_LIFETIME_MS,
  type Store,
  type Unreadable,
  gameLoginLink,
  pollQrLogin,
  readResume,
  requestQrToken,
  storeHost,
  withResume,
  withoutResume,
} from './storeQr';

/** A touch screen: the game is likely on this very device, so offer to open it
 * instead of (as well as) the QR. */
function onPhone(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches === true;
}

/** The token the address asks this QR, and not another on the page, to carry on with. */
function resumeFor(purpose: string | undefined) {
  if (typeof window === 'undefined') return null;
  const resume = readResume(window.location.href);
  return resume !== null && resume.purpose === purpose ? resume : null;
}

/** Back from the game: the address carries the token being waited for. */
function resumedView(purpose: string | undefined): View {
  const resume = resumeFor(purpose);
  if (resume === null) return { phase: 'idle' };
  return {
    phase: 'showing',
    token: resume.token,
    image: '',
    deadline: Date.now() + QR_LIFETIME_MS,
    store: resume.store,
  };
}

/** What a finished scan hands back: the game UID and the key, from the store,
 * and which store it was (0361). */
export interface ScannedLogin {
  uid: number;
  key: string;
  name: string;
  store: Store;
}

/** One answer about a QR being waited for, from wherever the waiting is done. */
export type SourcePoll<T> =
  | { state: 'waiting' }
  /** Carry on with this token at the other store. */
  | { state: 'moved'; store: Store; token: string }
  /** The QR expired or was refused: offer a new one. */
  | { state: 'refused' }
  | { state: 'unreadable'; problem: Unreadable }
  /** Stop, and say this as it is. */
  | { state: 'stopped'; message: string }
  | { state: 'done'; value: T };

/** Where a QR comes from and who is asked about it. The Gift Center key asks the
 * store straight from this browser (storeSource); signing in with the game asks
 * the game-login function, which asks the store itself (0365). */
export interface QrSource<T> {
  request(store: Store): Promise<string>;
  poll(token: string, store: Store): Promise<SourcePoll<T>>;
}

export const storeSource: QrSource<ScannedLogin> = {
  request: (store) => requestQrToken(undefined, store),
  poll: async (token, store) => {
    const poll = await pollQrLogin(token, undefined, store);
    switch (poll.state) {
      case 'linked':
        return { state: 'done', value: { uid: poll.uid, key: poll.key, name: poll.name, store } };
      case 'refused':
        return { state: 'refused' };
      default:
        return poll;
    }
  },
};

interface GiftKeyQrProps {
  onScanned: (login: ScannedLogin) => void;
}

interface StoreQrProps<T> {
  source: QrSource<T>;
  onDone: (value: T) => void;
  /** The button that asks for the QR. */
  startLabel: string;
  /** Said above the QR, before the warning. */
  intro?: ReactNode;
  /** Names this QR where the page has another, so coming back from the game on a
   * phone carries on with the right one. */
  purpose?: string;
  /** The start button is what the page is for. */
  primary?: boolean;
}

type View =
  | { phase: 'idle' }
  | { phase: 'loading' }
  | { phase: 'showing'; token: string; image: string; deadline: number; store: Store }
  | { phase: 'expired' }
  | { phase: 'failed'; problem: string }
  | { phase: 'stopped'; message: string };

/** What to tell the member when a scan's answer could not be used. Only ever a
 * host from the store's link, never the rest of it: the rest is their login.
 * The host is what an officer needs to add a store this page does not know. */
export function unreadableMessage(problem: Unreadable, t: Translate): string {
  switch (problem.why) {
    case 'other-store':
      return t(
        'This account belongs to a store this page does not know yet: {host}. Send that name to an officer.',
        { host: problem.host },
      );
    case 'not-followed':
      return t('The store sent this login on to {host}, and this page could not follow it.', {
        host: problem.host,
      });
    case 'login':
      return t('The store logged in without a character or key this page can use.');
    case 'answer':
      return t('The store answered something this page cannot read.');
  }
}

function countdown(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** Link a Gift Center key by scanning the official store's login QR with the
 * game (0357). The QR and the polling talk to the store straight from this
 * browser (storeQr.ts); the key only leaves through `onScanned`, which saves it. */
export function GiftKeyQr({ onScanned }: GiftKeyQrProps) {
  const t = useT();
  return <StoreQr source={storeSource} onDone={onScanned} startLabel={t('Link with the game')} />;
}

/** The store's login QR, shown until the game scans it, from any source. */
export function StoreQr<T>({
  source,
  onDone,
  startLabel,
  intro,
  purpose,
  primary = false,
}: StoreQrProps<T>) {
  const t = useT();
  const [view, setView] = useState<View>(() => resumedView(purpose));
  const [now, setNow] = useState(() => Date.now());
  // Picked up once: take the token out of the address so a reload does not.
  useEffect(() => {
    if (resumeFor(purpose) !== null) {
      window.history.replaceState(null, '', withoutResume(window.location.href));
    }
  }, [purpose]);
  // An account from the VN build scans the VN store's QR (0361).
  const [store, setStore] = useState<Store>('global');
  // The latest callback, without restarting the poll whenever the parent renders.
  const scanned = useRef(onDone);
  scanned.current = onDone;
  const from = useRef(source);
  from.current = source;

  async function start() {
    setView({ phase: 'loading' });
    try {
      const token = await from.current.request(store);
      // Only this screen needs the QR drawer: load it when a QR is asked for.
      const { toDataURL } = await import('qrcode');
      const image = await toDataURL(token, { width: 240, margin: 2 });
      setNow(Date.now());
      setView({ phase: 'showing', token, image, deadline: Date.now() + QR_LIFETIME_MS, store });
    } catch (e) {
      setView({ phase: 'failed', problem: e instanceof Error ? e.message : String(e) });
    }
  }

  // Ask the store every two seconds whether the game has scanned it.
  useEffect(() => {
    if (view.phase !== 'showing') {
      return;
    }
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      if (stopped) {
        return;
      }
      if (Date.now() >= view.deadline) {
        setView({ phase: 'expired' });
        return;
      }
      let poll: SourcePoll<T>;
      try {
        poll = await from.current.poll(view.token, view.store);
      } catch {
        poll = { state: 'waiting' };
      }
      if (stopped) {
        return;
      }
      switch (poll.state) {
        case 'waiting':
          timer = setTimeout(tick, POLL_MS);
          return;
        case 'moved':
          // The account belongs to the other store (a VN account scanning the
          // global QR, say): carry on asking that store, with the token it was
          // handed. Only ever to a different store, so it cannot go round.
          if (poll.store === view.store) {
            setView({
              phase: 'stopped',
              message: unreadableMessage({ why: 'not-followed', host: storeHost(view.store) }, t),
            });
            return;
          }
          setView({ ...view, token: poll.token, store: poll.store });
          return;
        case 'refused':
          setView({ phase: 'expired' });
          return;
        case 'unreadable':
          // Said as it is, not as "could not get a QR": the QR was got and
          // scanned; it is the answer to the scan that could not be used.
          setView({ phase: 'stopped', message: unreadableMessage(poll.problem, t) });
          return;
        case 'stopped':
          setView({ phase: 'stopped', message: poll.message });
          return;
        case 'done':
          setView({ phase: 'idle' });
          scanned.current(poll.value);
          return;
      }
    };
    timer = setTimeout(tick, POLL_MS);
    return () => {
      stopped = true;
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    };
  }, [view, t]);

  // The countdown under the QR.
  useEffect(() => {
    if (view.phase !== 'showing') {
      return;
    }
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(clock);
  }, [view.phase]);

  return (
    <div className="gift-key-qr">
      {intro}
      <p className="subtle">
        {t(
          'Only scan a login QR shown on this site or on the official store: whoever shows it gets a store login for that character.',
        )}
      </p>

      {view.phase === 'showing' ? (
        <div className="gift-key-qr__show">
          {/* First on a phone: it cannot scan its own screen. Not again for a VN
              login that came back unfinished: it would open the same one. */}
          {onPhone() && !(view.image === '' && view.store === 'vn') && (
            <p>
              <a
                className="button-link primary"
                href={gameLoginLink(
                  view.token,
                  withResume(window.location.href, view.token, view.store, purpose),
                )}
              >
                {t('Open in Dark War on this phone')}
              </a>
            </p>
          )}
          {view.image === '' ? (
            // Back from the game on a phone: the wait, and both ways out of one
            // that never ends. A new QR is the global store's, whichever this
            // was: it hands a VN account over, the VN store hands nobody back.
            <div>
              <p>{t('Waiting for Dark War to log in…')}</p>
              <p className="subtle">
                {view.store === 'vn'
                  ? t(
                      'This is waiting on the VN store. If your app is not Dark War: Survival VN, start over.',
                    )
                  : t(
                      'Nothing after a few seconds? Open Dark War again, or start over with a new QR.',
                    )}
              </p>
              <button
                className={view.store === 'vn' ? 'primary' : undefined}
                onClick={() => void start()}
                type="button"
              >
                {t('Start over')}
              </button>
            </div>
          ) : (
            <img src={view.image} width={240} height={240} alt="" className="gift-key-qr__img" />
          )}
          <div>
            {view.image !== '' && (
              <p>
                {t(
                  'In Dark War, open Settings › Scan and scan this code. Only the game scanner reads it, not a phone camera.',
                )}
              </p>
            )}
            {view.store === 'vn' && view.image !== '' && (
              <p>
                {t(
                  'Waiting on the VN store. If your app is not Dark War: Survival VN, cancel and untick the VN store box.',
                )}
              </p>
            )}
            <p className="muted">
              {t('Expires in {time}', { time: countdown(view.deadline - now) })}
            </p>
            <button type="button" className="link" onClick={() => setView({ phase: 'idle' })}>
              {t('Cancel')}
            </button>
          </div>
        </div>
      ) : (
        <>
          <p>
            {view.phase === 'expired' && (
              <span className="muted">{t('This QR has expired.')} </span>
            )}
            <button
              className={primary ? 'primary' : undefined}
              disabled={view.phase === 'loading'}
              onClick={() => void start()}
              type="button"
            >
              {view.phase === 'loading'
                ? t('Loading…')
                : view.phase === 'expired'
                  ? t('New QR')
                  : startLabel}
            </button>
          </p>
          {/* Folded, and after the button: a VN account scanning the global QR is
            handed over by itself ('moved'), while a global account on the VN QR
            waits for nothing. New players ticked it (2026-12-30). */}
          <details>
            <summary>{t('Dark War: Survival VN app, and it does not work?')}</summary>
            <label className="check">
              <input
                type="checkbox"
                checked={store === 'vn'}
                disabled={view.phase === 'loading'}
                onChange={(e) => setStore(e.target.checked ? 'vn' : 'global')}
              />{' '}
              {t('Account from the VN store (the Dark War: Survival VN app)')}
            </label>
          </details>
        </>
      )}

      {view.phase === 'stopped' && (
        <p className="error" role="alert">
          {view.message}
        </p>
      )}
      {view.phase === 'failed' && (
        <p className="error" role="alert">
          {t('Could not get a QR from the store: {problem}', { problem: view.problem })}
        </p>
      )}
    </div>
  );
}
