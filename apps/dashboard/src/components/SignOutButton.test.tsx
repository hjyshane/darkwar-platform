import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const calls = vi.hoisted(() => ({ order: [] as string[], push: vi.fn() }));
vi.mock('../features/account/push', () => ({ disablePush: calls.push }));
vi.mock('../lib/supabase', () => ({
  supabase: { auth: { signOut: async () => calls.order.push('sign out') } },
}));

import { SignOutButton } from './SignOutButton';

beforeEach(() => {
  calls.order.length = 0;
});
afterEach(cleanup);

function press() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SignOutButton email="a@test.invalid" />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
}

test('turns this device off for alerts first, while it still may', async () => {
  calls.push.mockImplementation(async () => calls.order.push('alerts off'));
  press();
  await waitFor(() => expect(calls.order).toEqual(['alerts off', 'sign out']));
  expect(calls.push).toHaveBeenCalledWith({ forGood: false });
});

test('signs out all the same when that fails', async () => {
  calls.push.mockRejectedValue(new Error('offline'));
  press();
  await waitFor(() => expect(calls.order).toEqual(['sign out']));
});
