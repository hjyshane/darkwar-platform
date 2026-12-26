import { type Translate, english } from '../../lib/i18n/core';
import { unreadableMessage } from './GiftKeyQr';
import { type QrPoll, STORE_ORIGINS, type Store, type Unreadable, askStore } from './storeQr';

// A pasted Gift Center key, checked with the store before it is saved.
//
// The QR saves a key only after the store has said who it logged in. A paste
// said nothing: a link copied before anybody logged in with it, or the text a
// phone camera reads out of a login QR, saved just as well, was refused by the
// Gift Center on its first code, and then read as "expired" (2026-12-20). The
// same getuser.php question the QR asks answers it here.

export type PastedLogin =
  | { state: 'ok'; uid: number; key: string; name: string; store: Store }
  /** Every store was asked, and none has a login for it. */
  | { state: 'nobody' }
  /** A store that might know it did not give a usable answer. */
  | { state: 'no-answer' }
  | { state: 'unreadable'; problem: Unreadable };

/** Give up on a store that does not answer. */
const ANSWER_MS = 15_000;

async function ask(token: string, store: Store, fetcher: typeof fetch): Promise<QrPoll | null> {
  try {
    return await askStore(token, fetcher, store, AbortSignal.timeout(ANSWER_MS));
  } catch {
    return null;
  }
}

/** Whose login a pasted key is. A paste does not say which store it came from,
 * so each is asked in turn. */
export async function checkPastedKey(
  key: string,
  fetcher: typeof fetch = fetch,
): Promise<PastedLogin> {
  let unanswered = false;
  for (const first of Object.keys(STORE_ORIGINS) as Store[]) {
    let store = first;
    let poll = await ask(key, store, fetcher);
    if (poll?.state === 'moved' && poll.store !== store) {
      store = poll.store;
      poll = await ask(poll.token, store, fetcher);
    }
    if (poll?.state === 'linked') {
      return { state: 'ok', uid: poll.uid, key: poll.key, name: poll.name, store };
    }
    if (poll?.state === 'unreadable' && poll.problem.why !== 'answer') {
      return { state: 'unreadable', problem: poll.problem };
    }
    if (poll === null || poll.state === 'unreadable') {
      unanswered = true;
    }
  }
  return { state: unanswered ? 'no-answer' : 'nobody' };
}

/** The login to save for `mine`, or an error saying why the paste is not saved. */
export async function pastedLoginFor(
  mine: { game_uid: number; name: string },
  key: string,
  t: Translate = english,
  check: (key: string) => Promise<PastedLogin> = checkPastedKey,
): Promise<{ key: string; store: Store }> {
  const login = await check(key);
  switch (login.state) {
    case 'nobody':
      throw new Error(
        t(
          'nobody is logged in to the store with this key, so no code could be sent with it. Use the "Link with the game" button above instead.',
        ),
      );
    case 'no-answer':
      throw new Error(
        t('the store did not answer, so the key could not be checked. Try again in a few minutes.'),
      );
    case 'unreadable':
      throw new Error(unreadableMessage(login.problem, t));
    case 'ok':
      if (login.uid !== mine.game_uid) {
        throw new Error(
          t('this key logs in {name} ({uid}), not {mine}.', {
            name: login.name || '?',
            uid: String(login.uid),
            mine: mine.name,
          }),
        );
      }
      return { key: login.key, store: login.store };
  }
}
