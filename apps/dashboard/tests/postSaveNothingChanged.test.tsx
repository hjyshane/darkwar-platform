// A save that changed no row is not a save.
//
// Row-level security hides a post of the other alliance (0194), and an update
// of a row the caller cannot see is zero rows and no error. The guide and
// notice editors read only the error, so they said "Saved" over words that were
// stored nowhere. A post deleted by somebody else in the meantime is the same.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { GuideEditPage } from '../src/features/guides/GuideEditPage';
import { NoticeEditPage } from '../src/features/notices/NoticeEditPage';

const POST = '00000000-0000-4000-8000-00000000e001';
const NOT_SAVED =
  'Not saved: this post was deleted, or it belongs to an alliance you are not viewing. Your text is still here.';

/** Whether the row being updated is one the caller can see. */
const db = vi.hoisted(() => ({ visible: true, updates: 0 }));

vi.mock('../src/lib/supabase', () => {
  const id = '00000000-0000-4000-8000-00000000e001';
  const post = {
    guide_id: id,
    announcement_id: id,
    title: 'Stored title',
    body: 'Stored body',
    category_id: null,
    pinned: false,
    starts_at: null,
    ends_at: null,
    visibility: 'member',
    published_at: null,
    channels: null,
  };
  const chain = () => {
    let updating = false;
    const self: Record<string, unknown> = {};
    for (const name of ['select', 'eq', 'order', 'in', 'is', 'or', 'range', 'limit']) {
      self[name] = () => self;
    }
    self.update = () => {
      updating = true;
      db.updates += 1;
      return self;
    };
    self.maybeSingle = async () => ({
      data: updating && !db.visible ? null : post,
      error: null,
    });
    // An update nobody asked to read back answers the same either way.
    // biome-ignore lint/suspicious/noThenProperty: a query builder is a thenable.
    self.then = (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) =>
      Promise.resolve({ data: updating ? null : [], error: null }).then(ok, bad);
    return self;
  };
  return { supabase: { from: chain, rpc: async () => ({ data: [], error: null }) } };
});
vi.mock('../src/lib/useSession', () => ({
  useSession: () => ({ data: { userId: 'u-1', role: 'admin', email: null, playerId: null } }),
}));
vi.mock('../src/lib/permissions', async (original) => ({
  ...(await original<typeof import('../src/lib/permissions')>()),
  usePermissions: () => ({ data: { capabilities: [], grants: [] } }),
  isAllowed: () => true,
}));

beforeEach(() => {
  db.visible = true;
  db.updates = 0;
});
afterEach(cleanup);

async function editAndSave(page: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>{page}</QueryClientProvider>);
  fireEvent.change(await screen.findByDisplayValue('Stored title'), {
    target: { value: 'Edited title' },
  });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(db.updates).toBe(1);
}

/** Whether the editor still counts its words as unsaved. */
const closingAsks = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

describe.each([
  ['guide', () => <GuideEditPage guideId={POST} />],
  ['notice', () => <NoticeEditPage noticeId={POST} />],
])('saving a %s', (_, page) => {
  test('that is not there any more says so and keeps the words unsaved', async () => {
    db.visible = false;
    await editAndSave(page());
    expect(screen.queryByText(NOT_SAVED)).not.toBeNull();
    expect(screen.getByDisplayValue('Edited title')).toBeTruthy();
    expect(closingAsks()).toBe(true);
  });

  test('that is there is saved, with no error', async () => {
    await editAndSave(page());
    expect(screen.queryByText(NOT_SAVED)).toBeNull();
    expect(closingAsks()).toBe(false);
    expect(screen.getByDisplayValue('Edited title')).toBeTruthy();
  });
});
