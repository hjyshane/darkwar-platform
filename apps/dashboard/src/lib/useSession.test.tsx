import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const answers = vi.hoisted(() => ({
  own: { data: [{ player_id: 'p1' }], error: null } as unknown,
  role: { data: 'member', error: null } as unknown,
}));
vi.mock('./supabase', () => ({
  supabase: {
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: 'u1', email: 'a@test.invalid' } } },
      }),
    },
    from: () => ({ select: () => ({ eq: () => ({ limit: async () => answers.own }) }) }),
    rpc: async () => answers.role,
  },
}));

import { useSession } from './useSession';

// Read while rendering, as a screen does: a query re-renders for what was read.
function read() {
  const { data, error } = useSession();
  return { data, error };
}

function session() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, hook: renderHook(read, { wrapper }).result };
}

afterEach(() => {
  cleanup();
  answers.own = { data: [{ player_id: 'p1' }], error: null };
  answers.role = { data: 'member', error: null };
});

describe('useSession', () => {
  it('reads the role and the character', async () => {
    const { hook } = session();
    await waitFor(() => expect(hook.current.data?.role).toBe('member'));
    expect(hook.current.data?.playerId).toBe('p1');
  });

  it.each(['own', 'role'] as const)(
    'is an error, not a viewer, when the %s read fails',
    async (read) => {
      answers[read] = { data: null, error: { message: 'timed out' } };
      const { hook } = session();
      await waitFor(() => expect(hook.current.error).not.toBeNull());
      expect(hook.current.data).toBeUndefined();
    },
  );

  it('keeps the member signed in when asking again fails', async () => {
    const { client, hook } = session();
    await waitFor(() => expect(hook.current.data?.role).toBe('member'));
    answers.role = { data: null, error: { message: 'timed out' } };
    await client.invalidateQueries({ queryKey: ['session'] });
    await waitFor(() => expect(hook.current.error).not.toBeNull());
    expect(hook.current.data?.role).toBe('member');
  });
});
