import { describe, expect, it } from 'vitest';
import { dateFormat } from './dateFormat';

const DAY = new Date('2026-12-26T00:00:00Z');
const OPTIONS = { dateStyle: 'medium', timeZone: 'UTC' } as const;

describe('dateFormat', () => {
  it('keeps the English the screen was written in', () => {
    expect(dateFormat('en', OPTIONS).format(DAY)).toBe('26 Dec 2026');
    expect(dateFormat('en', OPTIONS, 'en-US').format(DAY)).toBe('Dec 26, 2026');
  });

  it("writes the reader's language otherwise", () => {
    expect(dateFormat('ko', OPTIONS).format(DAY)).toBe('2026. 12. 26.');
    expect(dateFormat('de', OPTIONS, 'en-US').format(DAY)).toBe('26.12.2026');
  });

  it('builds each formatter once', () => {
    expect(dateFormat('fr', OPTIONS)).toBe(dateFormat('fr', { ...OPTIONS }));
  });
});
