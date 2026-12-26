import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, test, vi } from 'vitest';

// Answers as PostgREST does: at most 1,000 rows, whatever was asked for.
const DAYS = Array.from({ length: 2_300 }, (_, i) => ({ user_id: 'u1', day: `d${i}`, points: 1 }));
vi.mock('./supabase', () => {
  const daily = {
    select: () => daily,
    gte: () => daily,
    lte: () => daily,
    order: () => daily,
    range: async (from: number, to: number) => ({
      data: DAYS.slice(from, Math.min(to + 1, from + 1_000)),
      error: null,
    }),
  };
  const members = {
    select: async () => ({ data: [{ user_id: 'u1', display_name: 'Mira' }], error: null }),
  };
  return { supabase: { from: (table: string) => (table === 'activity_daily' ? daily : members) } };
});

import { ALL_TIME, useActivityTotals } from './activity';

afterEach(cleanup);

test('counts every day of activity, past the 1,000th row', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useActivityTotals(ALL_TIME), { wrapper });
  await waitFor(() => expect(result.current.data).toBeDefined());
  expect(result.current.data?.[0]?.totalPoints).toBe(2_300);
});
