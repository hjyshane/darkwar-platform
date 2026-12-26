import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { batchKeys } from './realtime';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

test('refetches each key once for everything one capture wrote', () => {
  const refetch = vi.fn();
  const changes = batchKeys(refetch, 2_000);
  changes.add([['roster'], ['overview']]);
  vi.advanceTimersByTime(1_500);
  changes.add([['roster'], ['player']]);
  expect(refetch).not.toHaveBeenCalled();
  // Two seconds from the first, not from the last: a steady stream still shows.
  vi.advanceTimersByTime(500);
  expect(refetch.mock.calls).toEqual([[['roster']], [['overview']], [['player']]]);

  changes.add([['roster']]);
  vi.advanceTimersByTime(2_000);
  expect(refetch).toHaveBeenCalledTimes(4);
});

test('asks for nothing after it is stopped, or for a topic no screen reads', () => {
  const refetch = vi.fn();
  const changes = batchKeys(refetch, 2_000);
  changes.add([]);
  changes.add([['roster']]);
  changes.stop();
  vi.advanceTimersByTime(5_000);
  expect(refetch).not.toHaveBeenCalled();
});
