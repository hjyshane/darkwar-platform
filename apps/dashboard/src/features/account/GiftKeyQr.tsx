import { useEffect, useRef, useState } from 'react';
import { useT } from '../../lib/i18n';
import {
  POLL_MS,
  QR_LIFETIME_MS,
  type QrPoll,
  type Store,
  gameLoginLink,
  pollQrLogin,
  readResume,
  requestQrToken,
  withResume,
  withoutResume,
} from './storeQr';

/** A touch screen: the game is likely on this very device, so offer to open it
 * instead of (as well as) the QR. */
function onPhone(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches === true;
}

/** Back from the game: the address carries the token being waited for. */
function resumedView(): View {
  if (typeof window === 'undefined') return { phase: 'idle' };
  const resume = readResume(window.location.href);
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

interface GiftKeyQrProps {
  onScanned: (login: ScannedLogin) => void;
}

type View =
  | { phase: 'idle' }
  | { phase: 'loading' }
  | { phase: 'showing'; token: string; image: string; deadline: number; store: Store }
  | { phase: 'expired' }
  | { phase: 'failed'; problem: string };

function countdown(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** Link a Gift Center key by scanning the official store's login QR with the
 * game (0357). The QR and the polling talk to the store straight from this
 * browser (storeQr.ts); the key only leaves through `onScanned`, which saves it. */
export function GiftKeyQr({ onScanned }: GiftKeyQrProps) {
  const t = useT();
  const [view, setView] = useState<View>(resumedView);
  const [now, setNow] = useState(() => Date.now());
  // Picked up once: take the token out of the address so a reload does not.
  useEffect(() => {
    if (readResume(window.location.href) !== null) {
      window.history.replaceState(null, '', withoutResume(window.location.href));
    }
  }, []);
  // An account from the VN build scans the VN store's QR (0361).
  const [store, setStore] = useState<Store>('global');
  // The latest callback, without restarting the poll whenever the parent renders.
  const scanned = useRef(onScanned);
  scanned.current = onScanned;

  async function start() {
    setView({ phase: 'loading' });
    try {
      const token = await requestQrToken(undefined, store);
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
      let poll: QrPoll;
      try {
        poll = await pollQrLogin(view.token, undefined, view.store);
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
              phase: 'failed',
              problem: t('The store answered something this page cannot read.'),
            });
            return;
          }
          setView({ ...view, token: poll.token, store: poll.store });
          return;
        case 'refused':
          setView({ phase: 'expired' });
          return;
        case 'unreadable':
          setView({
            phase: 'failed',
            problem: t('The store answered something this page cannot read.'),
          });
          return;
        case 'linked':
          setView({ phase: 'idle' });
          scanned.current({ uid: poll.uid, key: poll.key, name: poll.name, store: view.store });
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
      <p className="subtle">
        {t(
          'Only scan a login QR shown on this site or on the official store: whoever shows it gets a store login for that character.',
        )}
      </p>

      {view.phase === 'showing' ? (
        <div className="gift-key-qr__show">
          {view.image === '' ? (
            // Back from the game on a phone: no QR to show, only the wait.
            <p>{t('Waiting for Dark War to log in…')}</p>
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
            {onPhone() && view.image !== '' && (
              <p>
                <a
                  className="button"
                  href={gameLoginLink(
                    view.token,
                    withResume(window.location.href, view.token, view.store),
                  )}
                >
                  {t('Open in Dark War on this phone')}
                </a>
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
        <p>
          <label className="check">
            <input
              type="checkbox"
              checked={store === 'vn'}
              disabled={view.phase === 'loading'}
              onChange={(e) => setStore(e.target.checked ? 'vn' : 'global')}
            />{' '}
            {t('Account from the VN store (the Dark War: Survival VN app)')}
          </label>{' '}
          {view.phase === 'expired' && <span className="muted">{t('This QR has expired.')} </span>}
          <button type="button" disabled={view.phase === 'loading'} onClick={() => void start()}>
            {view.phase === 'loading'
              ? t('Loading…')
              : view.phase === 'expired'
                ? t('New QR')
                : t('Link with the game')}
          </button>
        </p>
      )}

      {view.phase === 'failed' && (
        <p className="error">
          {t('Could not get a QR from the store: {problem}', { problem: view.problem })}
        </p>
      )}
    </div>
  );
}
