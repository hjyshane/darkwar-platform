import { describe, expect, it } from 'vitest';
import type { Translate } from '../../lib/i18n';
import { landsOnSection, sectionHeading } from '../../lib/route';
import { wordsOf } from './MessagesPage';

const t = ((text: string, values: Record<string, string> = {}) =>
  `T:${text.replace(/\{(\w+)\}/g, (_, key) => values[key] ?? '')}`) as unknown as Translate;

describe('wordsOf', () => {
  it('leaves what a person wrote alone', () => {
    const words = { title: 'War at 8', body: 'Be there', sender_name: 'Ann' };
    expect(wordsOf({ audience: 'alliance', ...words }, t)).toEqual({
      title: 'War at 8',
      body: 'Be there',
    });
  });
  it("puts the notice of a sign-in in the reader's language, with the character", () => {
    const words = { title: 'stored', body: 'stored', sender_name: 'Mira' };
    const shown = wordsOf({ audience: 'sign_in', ...words }, t);
    expect(shown.title).toBe('T:New sign-in: Mira');
    expect(shown.body).toMatch(/^T:Your account was opened by scanning a QR/);
  });
});

describe('sectionHeading', () => {
  it('knows the sections of My account and nothing else', () => {
    expect(sectionHeading('#/account/sign-in')).toBe('game-sign-in-heading');
    expect(sectionHeading('#/account/gift-key?a=1')).toBe('gift-key-heading');
    expect(landsOnSection('#/account/sign-in')).toBe(true);
    expect(landsOnSection('#/account')).toBe(false);
    expect(landsOnSection('#/messages')).toBe(false);
  });
});
