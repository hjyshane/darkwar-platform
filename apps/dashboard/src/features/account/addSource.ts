// Another of your characters on the account you are signed in to (0458).
//
// The same QR and the same function as signing in with the game (gameLogin.ts),
// asked with your session: the scanned character joins your account instead of
// opening one. The database decides whether it may (game_login_add).

import type { Translate } from '../../lib/i18n/core';
import { type GameAnswer, type Invoke, invokeGameLogin } from '../auth/gameLogin';
import type { QrSource, SourcePoll } from './GiftKeyQr';

export interface AddedCharacter {
  name: string;
  /** It was on this account before the scan. */
  already: boolean;
}

/** A function answer as one of the QR's states. */
export function readAddAnswer(answer: GameAnswer, t: Translate): SourcePoll<AddedCharacter> {
  switch (answer.state) {
    case 'waiting':
    case 'started':
      return { state: 'waiting' };
    case 'moved':
      return { state: 'moved', token: answer.token, store: answer.store };
    case 'expired':
      return { state: 'refused' };
    case 'added':
      return { state: 'done', value: { name: answer.name, already: answer.already } };
    case 'taken':
      return {
        state: 'stopped',
        message: t('Another account already has this character. Ask an admin to move it here.'),
      };
    case 'not_added':
      return {
        state: 'stopped',
        message:
          answer.why === 'not_member'
            ? t('Only members of our alliances can add a character.')
            : t(
                'This character is not on the roster of any of our alliances, so it cannot be added. If it joined just now, try again after the next roster update.',
              ),
      };
    case 'signed_in':
    case 'other_server':
    case 'verified':
    case 'removed':
      // Never the answer to 'add'; a session is not something to take by surprise.
      return { state: 'refused' };
    case 'failed':
      return {
        state: 'stopped',
        message: t('Adding the character failed: {problem}', { problem: answer.problem }),
      };
  }
}

export function addSource(
  t: Translate,
  invoke: Invoke = invokeGameLogin,
): QrSource<AddedCharacter> {
  return {
    request: async (store) => {
      const answer = await invoke({ action: 'start', store });
      if (answer.state === 'started') return answer.token;
      throw new Error(answer.state === 'failed' ? answer.problem : answer.state);
    },
    poll: async (token) => readAddAnswer(await invoke({ action: 'add', token }), t),
  };
}
