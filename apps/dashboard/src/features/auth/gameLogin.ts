// Signing in, or making an account, with the game (0365).
//
// The browser shows the QR and waits; the game-login Edge Function asks the
// store and decides. What comes back at the end is a one-time sign-in (a token
// hash) that auth.verifyOtp trades for a session - the same exchange as an
// emailed sign-in link, without the email.

import { COMMUNITY_SERVER } from '../../lib/communityAccess';
import type { Translate } from '../../lib/i18n/core';
import { supabase } from '../../lib/supabase';
import type { QrSource, SourcePoll } from '../account/GiftKeyQr';
import type { Store } from '../account/storeQr';

/** What the function answers; see supabase/functions/game-login/login.ts. */
export type GameAnswer =
  | { state: 'started'; token: string; store: Store }
  | { state: 'waiting' }
  | { state: 'moved'; token: string; store: Store }
  | { state: 'expired' }
  | { state: 'taken' }
  /** No account, on no roster of ours, and not known to be on the community's
   * server (0461). */
  | { state: 'other_server' }
  | { state: 'signed_in'; tokenHash: string; created: boolean }
  /** Answers to 'add' (features/account/addSource.ts), never to 'poll'. */
  | { state: 'added'; name: string; already: boolean }
  | { state: 'not_added'; why: 'not_on_roster' | 'not_member' }
  /** An answer to 'verify' (verifySource.ts), never to 'poll'. */
  | { state: 'verified' }
  /** An officer removed the account that had this character (0466). */
  | { state: 'removed' }
  | { state: 'failed'; problem: string };

export interface GameSignedIn {
  tokenHash: string;
  created: boolean;
}

export type Invoke = (body: Record<string, unknown>) => Promise<GameAnswer>;

export async function invokeGameLogin(body: Record<string, unknown>): Promise<GameAnswer> {
  const { data, error } = await supabase.functions.invoke('game-login', { body });
  if (error) throw new Error(error.message);
  return data as GameAnswer;
}

/** A function answer as one of the QR's states. */
export function readGameAnswer(answer: GameAnswer, t: Translate): SourcePoll<GameSignedIn> {
  switch (answer.state) {
    case 'waiting':
    case 'started':
      return { state: 'waiting' };
    case 'moved':
      return { state: 'moved', token: answer.token, store: answer.store };
    case 'expired':
    case 'added':
    case 'not_added':
    case 'verified':
      return { state: 'refused' };
    case 'taken':
      return {
        state: 'stopped',
        message: t(
          'This character is already linked to an account. Sign in to it the usual way and turn on "Sign in with the game" on your account page. Not your account? Ask an officer.',
        ),
      };
    case 'other_server':
      return {
        state: 'stopped',
        message: t(
          'New accounts are for players of server {server}, and this character is not on it. In one of our alliances? Ask an officer for a join code.',
          { server: COMMUNITY_SERVER },
        ),
      };
    case 'removed':
      return {
        state: 'stopped',
        message: t("An officer ended this account's access. Ask an officer for a join code."),
      };
    case 'signed_in':
      return { state: 'done', value: { tokenHash: answer.tokenHash, created: answer.created } };
    case 'failed':
      return {
        state: 'stopped',
        message: t('Signing in with the game failed: {problem}', { problem: answer.problem }),
      };
  }
}

/** The QR source for StoreQr: the function, not the store. */
export function gameSource(t: Translate, invoke: Invoke = invokeGameLogin): QrSource<GameSignedIn> {
  return {
    request: async (store) => {
      const answer = await invoke({ action: 'start', store });
      if (answer.state === 'started') return answer.token;
      throw new Error(answer.state === 'failed' ? answer.problem : answer.state);
    },
    poll: async (token) => readGameAnswer(await invoke({ action: 'poll', token }), t),
  };
}

/** Trade the one-time sign-in for a session; the account's address, or why not. */
export async function finishGameSignIn(
  tokenHash: string,
): Promise<{ email: string } | { problem: string }> {
  const { data, error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: 'email' });
  if (error) return { problem: error.message };
  const email = data.user?.email;
  return email ? { email } : { problem: 'no account came back' };
}
