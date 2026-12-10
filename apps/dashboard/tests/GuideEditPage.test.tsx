// The guide editor starts from the stored guide, and a cached copy must not
// outrank it (Codex on #738).
//
// The failure: open a guide's editor, go back to the board, move or pin the
// guide there in bulk, open the editor again. The draft came from the cached
// copy, the fresh read was ignored because a draft already existed, and saving
// put the old category and pin back. Now the editor always reads again on
// opening, and an untouched draft follows what comes back. A draft someone has
// typed into is theirs and is never replaced.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { GuideEditPage } from '../src/features/guides/GuideEditPage';

const ID = '00000000-0000-4000-8000-00000000e001';

/** The stored row, handed over when the test says so. */
const read = vi.hoisted(() => ({ answer: null as null | ((row: unknown) => void) }));

vi.mock('../src/lib/supabase', () => {
  const chain = (table: string) => {
    const self: Record<string, unknown> = {};
    for (const name of ['select', 'eq', 'order', 'in', 'is', 'or', 'range', 'limit']) {
      self[name] = () => self;
    }
    self.maybeSingle = () =>
      table === 'guides'
        ? new Promise((resolve) => {
            read.answer = (row) => resolve({ data: row, error: null });
          })
        : Promise.resolve({ data: null, error: null });
    // biome-ignore lint/suspicious/noThenProperty: a query builder is a thenable.
    self.then = (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) =>
      Promise.resolve({ data: [], error: null }).then(ok, bad);
    return self;
  };
  return { supabase: { from: chain } };
});

afterEach(() => {
  cleanup();
  read.answer = null;
});

const row = (title: string, pinned: boolean) => ({
  guide_id: ID,
  title,
  body: 'Tanks first.',
  category_id: null,
  pinned,
  published_at: '2026-12-01T00:00:00Z',
  channels: null,
});

function open() {
  const client = new QueryClient({
    // Seeded answers stay answers; only the editor's own read goes out.
    defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
  });
  client.setQueryData(['session'], { email: 'o@test.invalid', role: 'officer', userId: 'u1' });
  client.setQueryData(['permissions'], {
    capabilities: [],
    grants: [
      { role: 'officer', capability: 'guide.write', allowed: true },
      { role: 'officer', capability: 'guide.edit', allowed: true },
    ],
  });
  client.setQueryData(['post-categories', 'guides'], []);
  client.setQueryData(['notification-channel-names'], []);
  // What an earlier visit left in the cache.
  client.setQueryData(['guide-editable', ID], {
    ...row('Arena line-ups', false),
    channels: [],
  });
  render(
    <QueryClientProvider client={client}>
      <GuideEditPage guideId={ID} />
    </QueryClientProvider>,
  );
}

test('an untouched draft follows the fresh read, not the cached copy', async () => {
  open();
  const pin = () => screen.getByRole('checkbox', { name: /Pin/ }) as HTMLInputElement;
  // The cached copy shows at once rather than a loading line.
  expect(screen.getByDisplayValue('Arena line-ups')).toBeTruthy();
  expect(pin().checked).toBe(false);
  // Pinned and renamed since, from somewhere else.
  await act(async () => read.answer?.(row('Arena line-ups (S4)', true)));
  expect(await screen.findByDisplayValue('Arena line-ups (S4)')).toBeTruthy();
  expect(pin().checked).toBe(true);
  // Following the store is not an edit.
  expect(screen.getByText('No changes yet')).toBeTruthy();
});

test('a draft someone has typed into is kept when the read lands', async () => {
  open();
  fireEvent.change(screen.getByDisplayValue('Arena line-ups'), {
    target: { value: 'Arena: what we learned' },
  });
  await act(async () => read.answer?.(row('Arena line-ups (S4)', true)));
  expect(screen.getByDisplayValue('Arena: what we learned')).toBeTruthy();
  expect(screen.queryByDisplayValue('Arena line-ups (S4)')).toBeNull();
  expect(screen.getByText('Unsaved changes')).toBeTruthy();
});
