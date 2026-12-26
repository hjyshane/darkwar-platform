import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const calls = vi.hoisted(() => ({
  order: [] as string[],
  error: null as { message: string } | null,
}));
vi.mock('../../lib/supabase', () => ({
  supabase: {
    rpc: async (name: string) => {
      calls.order.push(name);
      return { error: calls.error };
    },
  },
}));

import { disablePush } from './push';

beforeEach(() => {
  calls.order.length = 0;
  calls.error = null;
  const subscription = {
    endpoint: 'https://push.test.invalid/1',
    unsubscribe: async () => calls.order.push('unsubscribe'),
  };
  const registration = { pushManager: { getSubscription: async () => subscription } };
  // Without these two the browser counts as having no push at all.
  vi.stubGlobal('PushManager', {});
  vi.stubGlobal('Notification', {});
  vi.stubGlobal('navigator', {
    ...window.navigator,
    userAgent: 'Chrome',
    serviceWorker: { getRegistration: async () => registration, ready: registration },
  });
});
afterEach(() => vi.unstubAllGlobals());

test('signing out drops this device even when the server does not answer', async () => {
  calls.error = { message: 'timed out' };
  await expect(disablePush({ forGood: false })).rejects.toThrow('timed out');
  expect(calls.order).toEqual(['unsubscribe', 'delete_push_subscription']);
});

test('turning it off by choice keeps the device until the server has let go', async () => {
  calls.error = { message: 'timed out' };
  await expect(disablePush()).rejects.toThrow('timed out');
  expect(calls.order).toEqual(['delete_push_subscription']);
});
