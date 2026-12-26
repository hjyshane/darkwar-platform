// The Gift Center key a member saves for their own character (0273).
//
// Pure, so what is accepted from a paste can be checked on its own. The key is
// a login token for the player's store account: nothing in here logs, stores or
// returns more than the one value that was asked for.

import { type Translate, english } from '../../lib/i18n/core';

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const UUID_PARAM = /[?&]uuid=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

const DAY_MS = 86_400_000;

/** Whether the Gift Center turned a key down within a day of its being saved.
 * A store login lasts about a week, so that is a key it would not take, not one
 * that ran out: 0406 draws the same line. */
export function refusedWhenNew(savedAt: string | null, refusedAt: string | null): boolean {
  if (savedAt === null || refusedAt === null) return false;
  return Date.parse(refusedAt) - Date.parse(savedAt) < DAY_MS;
}

export type KeyPaste =
  | { ok: true; key: string }
  | { ok: false; reason: 'empty' | 'none' | 'several' };

/** The key out of whatever was pasted: the whole Gift Center link, a request
 * address, or the bare value. A link's `uuid=` wins; otherwise there must be
 * exactly one UUID in the text, because picking one of several would be a guess
 * about somebody's login token. */
export function extractGiftKey(pasted: string): KeyPaste {
  const text = pasted.trim();
  if (text === '') {
    return { ok: false, reason: 'empty' };
  }
  const param = UUID_PARAM.exec(text);
  if (param?.[1]) {
    return { ok: true, key: param[1].toLowerCase() };
  }
  const found = new Set((text.match(UUID) ?? []).map((value) => value.toLowerCase()));
  if (found.size === 0) {
    return { ok: false, reason: 'none' };
  }
  if (found.size > 1) {
    return { ok: false, reason: 'several' };
  }
  return { ok: true, key: [...found][0] as string };
}

export function pasteProblem(
  result: Exclude<KeyPaste, { ok: true }>,
  t: Translate = english,
): string {
  switch (result.reason) {
    case 'empty':
      return t('Paste your Gift Center link, or the key from it.');
    case 'none':
      return t(
        'No key found there. It looks like 8-4-4-4-12 letters and digits, after uuid= in the link.',
      );
    case 'several':
      return t('More than one key in that text. Paste only your own link.');
  }
}
