// A new guide or notice is saved in the alliance it was written in.
//
// It has no row yet, so nothing tied it to one: the database gave it whichever
// alliance was on screen when it was saved (0194). A writer who switched the
// alliance half-way, and kept their words, posted one alliance's notice on the
// other's board and in its Discord. Now they are asked where it goes.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { GuideEditPage } from '../src/features/guides/GuideEditPage';
import { NoticeEditPage } from '../src/features/notices/NoticeEditPage';
import { getActiveAlliance, setActiveAlliance } from '../src/lib/activeAlliance';

const HOME = '00000000-0000-4000-8000-00000000c001';
const OTHER = '00000000-0000-4000-8000-00000000a001';
const alliance = (id: string, code: string) => ({
  alliance_id: id,
  name: `Alliance ${code}`,
  code,
  server_id: 580,
  role: 'admin',
});
const ALLIANCES = [alliance(HOME, 'HOME'), alliance(OTHER, 'OTHER')];

const db = vi.hoisted(() => ({ inserted: [] as Record<string, unknown>[] }));

vi.mock('../src/lib/supabase', () => {
  const chain = () => {
    const self: Record<string, unknown> = {};
    for (const name of ['select', 'eq', 'order', 'in', 'is', 'or', 'range', 'limit']) {
      self[name] = () => self;
    }
    self.insert = (row: Record<string, unknown>) => {
      db.inserted.push(row);
      return self;
    };
    self.single = async () => ({ data: { guide_id: 'new', announcement_id: 'new' }, error: null });
    self.maybeSingle = async () => ({ data: null, error: null });
    // biome-ignore lint/suspicious/noThenProperty: a query builder is a thenable.
    self.then = (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) =>
      Promise.resolve({ data: [], error: null }).then(ok, bad);
    return self;
  };
  return { supabase: { from: chain, rpc: async () => ({ data: ALLIANCES, error: null }) } };
});
vi.mock('../src/lib/useSession', () => ({
  useSession: () => ({ data: { userId: 'u-1', role: 'admin', email: null, playerId: null } }),
}));
vi.mock('../src/lib/permissions', async (original) => ({
  ...(await original<typeof import('../src/lib/permissions')>()),
  usePermissions: () => ({ data: { capabilities: [], grants: [] } }),
  isAllowed: () => true,
}));
vi.mock('../src/lib/channels', () => ({ useChannelNames: () => ({ data: ['home-room'] }) }));

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
const view = async (id: string) => {
  act(() => setActiveAlliance(id));
  await settle();
};
const title = () => screen.getByPlaceholderText('Title') as HTMLInputElement;
const type = (value: string) => fireEvent.change(title(), { target: { value } });
const saveDraft = () => screen.getByRole('button', { name: 'Save draft' }) as HTMLButtonElement;
const save = async () => {
  fireEvent.click(saveDraft());
  await settle();
};
const ASKS = /You started this post in HOME, but you are now viewing OTHER/;

async function open(page: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['my-alliances', 'u-1'], ALLIANCES);
  render(<QueryClientProvider client={client}>{page}</QueryClientProvider>);
  await settle();
}

beforeEach(() => {
  db.inserted = [];
  setActiveAlliance(HOME);
  window.history.replaceState(null, '', '#/editor');
});
afterEach(() => {
  cleanup();
  setActiveAlliance(null);
});

describe.each([
  ['guide', () => <GuideEditPage guideId={null} />],
  ['notice', () => <NoticeEditPage noticeId={null} />],
])('a new %s', (_, page) => {
  test('names the alliance on screen when it is saved', async () => {
    await open(page());
    type('Half a post');
    await save();
    expect(db.inserted).toHaveLength(1);
    expect(db.inserted[0]?.alliance_id).toBe(HOME);
  });

  test('is not saved in the alliance switched to, by button or shortcut', async () => {
    await open(page());
    type('Half a post');
    await view(OTHER);
    expect(screen.getByText(ASKS)).toBeTruthy();
    expect(title().value).toBe('Half a post');
    expect(saveDraft().disabled).toBe(true);
    fireEvent.keyDown(title(), { key: 's', ctrlKey: true });
    await settle();
    expect(db.inserted).toHaveLength(0);
  });

  // Its lists are the other alliance's by then: a room or a category picked from
  // them would go home with the post.
  test('takes no category or room while the other alliance is on screen', async () => {
    await open(page());
    const room = () => screen.getByRole('checkbox', { name: '#home-room' });
    type('Half a post');
    expect(room().closest('[inert]')).toBeNull();
    await view(OTHER);
    expect(room().closest('[inert]')).not.toBeNull();
    expect(title().closest('[inert]')).toBeNull();
    await view(HOME);
    expect(room().closest('[inert]')).toBeNull();
  });

  // A host pinned to an alliance sends that one's id for every account, and the
  // database ignores it for an account outside: so must the row.
  test('leaves it to the database when the alliance on screen is not theirs', async () => {
    act(() => setActiveAlliance('00000000-0000-4000-8000-00000000f001'));
    await open(page());
    type('Half a post');
    await save();
    expect(db.inserted).toHaveLength(1);
    expect(db.inserted[0]?.alliance_id).toBeUndefined();
  });

  test('is saved where it was started after going back', async () => {
    await open(page());
    type('Half a post');
    await view(OTHER);
    fireEvent.click(screen.getByRole('button', { name: 'Go back to HOME' }));
    await settle();
    expect(getActiveAlliance()).toBe(HOME);
    expect(screen.queryByText(ASKS)).toBeNull();
    await save();
    expect(db.inserted[0]).toMatchObject({ title: 'Half a post', alliance_id: HOME });
  });

  test('moves when told to, without the rooms of the alliance it leaves', async () => {
    await open(page());
    type('Half a post');
    fireEvent.click(screen.getByRole('checkbox', { name: '#home-room' }));
    await view(OTHER);
    fireEvent.click(screen.getByRole('button', { name: 'Move it to OTHER' }));
    expect(screen.queryByText(ASKS)).toBeNull();
    await save();
    expect(db.inserted[0]).toMatchObject({
      title: 'Half a post',
      alliance_id: OTHER,
      channels: null,
      category_id: null,
    });
  });

  test('that is still empty follows the switch, with nothing to ask', async () => {
    await open(page());
    await view(OTHER);
    type('Half a post');
    expect(screen.queryByText(/You started this post/)).toBeNull();
    await save();
    expect(db.inserted[0]?.alliance_id).toBe(OTHER);
  });

  test('begun before the alliance is known belongs to the one that loads', async () => {
    act(() => setActiveAlliance(null));
    await open(page());
    type('Half a post');
    await view(HOME);
    expect(screen.queryByText(/You started this post/)).toBeNull();
    await save();
    expect(db.inserted[0]?.alliance_id).toBe(HOME);
  });
});
