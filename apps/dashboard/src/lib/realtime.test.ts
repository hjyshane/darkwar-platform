import { describe, expect, it, vi } from 'vitest';
import { batchKeys, queryKeysForTopic } from './realtime';

describe('Black Gold refresh', () => {
  it('invalidates the home assignment for both a roster change and a plan publication', () => {
    for (const topic of ['black_money_signup_snapshots', 'bgb_plans']) {
      expect(queryKeysForTopic(topic)).toContainEqual(['home', 'black-gold']);
    }
  });

  it('batches both notifications into one home refresh and keeps the battle keys', () => {
    vi.useFakeTimers();
    try {
      const refresh = vi.fn();
      const batch = batchKeys(refresh);
      batch.add(queryKeysForTopic('black_money_signup_snapshots'));
      batch.add(queryKeysForTopic('bgb_plans'));
      vi.advanceTimersByTime(1999);
      expect(refresh).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(refresh).toHaveBeenCalledTimes(4);
      for (const key of [
        ['bgb', 'starters'],
        ['bgb', 'plans'],
        ['bgb', 'detail'],
        ['home', 'black-gold'],
      ]) {
        expect(refresh).toHaveBeenCalledWith(key);
      }
    } finally {
      vi.useRealTimers();
    }
  });
});
