import { describe, expect, it } from 'vitest';
import { SERVER_ZONE } from '../../lib/timezone';
import { slotLocalHint } from './extras';

// Monday 2026-12-21, 10:00 server time (12:00 UTC).
const NOW = new Date('2026-12-21T12:00:00Z');

describe('slotLocalHint', () => {
  it("gives today's slot on the reader's clock", () => {
    // Slot 3 opens 08:00 server time = 10:00 UTC = 19:00 in Seoul, same day.
    expect(slotLocalHint(3, NOW, 'Asia/Seoul')).toBe('19:00');
  });
  it('gives a slot days ahead, on that day', () => {
    // Tuesday's slot 3: 10:00 UTC on the 22nd, 19:00 in Seoul on the 22nd.
    expect(slotLocalHint(3, NOW, 'Asia/Seoul', 1)).toBe('19:00');
    // Tuesday's slot 6 opens 20:00 server time = 07:00 Wednesday in Seoul.
    expect(slotLocalHint(6, NOW, 'Asia/Seoul', 1)).toBe('07:00 +1d');
  });
  it('is empty for a reader on the server clock', () => {
    expect(slotLocalHint(3, NOW, SERVER_ZONE, 2)).toBe('');
  });
});
