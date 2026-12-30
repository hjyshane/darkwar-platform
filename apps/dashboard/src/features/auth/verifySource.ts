// Giving an account made with an email, Google or Discord its place by scanning
// with the game (0466).
//
// The same QR and the same function as signing in with the game (gameLogin.ts),
// asked with your session. The database decides the place (game_login_verify): a
// member on one of our rosters, a community account on the community's server.

import { COMMUNITY_SERVER } from '../../lib/communityAccess';
import type { Translate } from '../../lib/i18n/core';
import type { QrSource, SourcePoll } from '../account/GiftKeyQr';
import { type GameAnswer, type Invoke, invokeGameLogin } from './gameLogin';

/** A function answer as one of the QR's states. */
export function readVerifyAnswer(answer: GameAnswer, t: Translate): SourcePoll<true> {
  switch (answer.state) {
    case 'waiting':
    case 'started':
      return { state: 'waiting' };
    case 'moved':
      return { state: 'moved', token: answer.token, store: answer.store };
    case 'verified':
      return { state: 'done', value: true };
    case 'taken':
      return {
        state: 'stopped',
        message: t(
          'Another account already has this character. Sign out and sign in with the game to open it. Not your account? Ask an officer.',
        ),
      };
    case 'other_server':
      return {
        state: 'stopped',
        message: t(
          'This character is not on server {server} or on the roster of one of our alliances. Ask an officer for a join code.',
          { server: COMMUNITY_SERVER },
        ),
      };
    case 'removed':
      return {
        state: 'stopped',
        message: t("An officer ended this account's access. Ask an officer for a join code."),
      };
    case 'expired':
    case 'signed_in':
    case 'added':
    case 'not_added':
      // Only 'expired' is an answer to 'verify'; a session is not something to take
      // by surprise.
      return { state: 'refused' };
    case 'failed':
      return {
        state: 'stopped',
        message: t('Verifying with the game failed: {problem}', { problem: answer.problem }),
      };
  }
}

export function verifySource(t: Translate, invoke: Invoke = invokeGameLogin): QrSource<true> {
  return {
    request: async (store) => {
      const answer = await invoke({ action: 'start', store });
      if (answer.state === 'started') return answer.token;
      throw new Error(answer.state === 'failed' ? answer.problem : answer.state);
    },
    poll: async (token) => readVerifyAnswer(await invoke({ action: 'verify', token }), t),
  };
}
