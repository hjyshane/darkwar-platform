// The server guide (0462): who is offered what. The policies are what keep a
// reader out of drafts and out of writing (462_server_guides_test.sql); these
// say the page does not offer what the database would refuse, and that it
// reads its own table and never the alliance's.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ServerGuidePage } from '../src/features/serverGuide/ServerGuidePage';
import { toPost } from '../src/features/serverGuide/data';
import { replaceHash, useHash } from '../src/lib/useHash';

const ID = '00000000-0000-4000-8000-00000000e001';

const db = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  tables: new Set<string>(),
  written: [] as { how: string; row: unknown }[],
  /** False is row security filtering a write away: no error, no row. */
  stores: true,
  /** Reads after a write never answer. */
  slow: false,
  /** A write waits for this, when set. */
  gate: null as null | Promise<void>,
}));

vi.mock('../src/lib/supabase', () => {
  const BLANK = {
    server_guide_id: '00000000-0000-4000-8000-00000000e001',
    archived_at: null,
    created_at: '2026-12-01T08:00:00Z',
    updated_at: '2026-12-01T08:00:00Z',
  };
  const chain = (table: string) => {
    db.tables.add(table);
    let wrote = false;
    const read = <T,>(answer: T): Promise<T> =>
      db.slow && !wrote && db.written.length > 0
        ? new Promise(() => undefined)
        : Promise.resolve(answer);
    const self: Record<string, unknown> = {};
    for (const name of ['select', 'eq', 'order', 'is', 'not', 'or', 'range']) {
      self[name] = () => self;
    }
    for (const how of ['insert', 'update', 'delete']) {
      self[how] = (row: unknown) => {
        wrote = true;
        db.written.push({ how, row });
        if (db.stores && how !== 'delete')
          db.rows = [{ ...BLANK, ...db.rows[0], ...(row as object) }];
        return self;
      };
    }
    self.maybeSingle = async () => {
      if (wrote) await db.gate;
      return read({ data: wrote && !db.stores ? null : (db.rows[0] ?? null), error: null });
    };
    // biome-ignore lint/suspicious/noThenProperty: a query builder is a thenable.
    self.then = (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) =>
      read({
        data: db.rows,
        count: wrote && !db.stores ? 0 : db.rows.length,
        error: null,
      }).then(ok, bad);
    return self;
  };
  return { supabase: { from: chain } };
});

const row = (extra: Record<string, unknown> = {}) => ({
  server_guide_id: ID,
  title: 'Server rules',
  body: 'Be kind.',
  pinned: false,
  published_at: '2026-12-01T08:00:00Z',
  archived_at: null,
  created_at: '2026-11-30T08:00:00Z',
  updated_at: '2026-11-30T09:00:00Z',
  ...extra,
});

beforeEach(() => {
  db.rows = [];
  db.tables.clear();
  db.written = [];
  db.stores = true;
  db.slow = false;
  db.gate = null;
  window.location.hash = '';
});
afterEach(cleanup);

function open(hash: string, role: string) {
  window.location.hash = hash;
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
  });
  client.setQueryData(['session'], { email: 'x@test.invalid', role, userId: 'u1' });
  client.setQueryData(['permissions'], { capabilities: [], grants: [] });
  render(
    <QueryClientProvider client={client}>
      <Live />
    </QueryClientProvider>,
  );
}

/** The page at the live address, as the router draws it. */
function Live() {
  return <ServerGuidePage hash={useHash()} />;
}

describe('with nothing written yet', () => {
  for (const role of ['member', 'community']) {
    test(`a ${role} account reads that, and is offered no writing`, async () => {
      open('#/server-guide', role);
      expect(await screen.findByText('Nothing here yet. An officer can add one.')).toBeTruthy();
      expect(screen.queryByRole('link', { name: 'Write a guide' })).toBeNull();
      fireEvent.click(screen.getByRole('combobox', { name: 'Which posts' }));
      expect(await screen.findByRole('option', { name: 'Archived' })).toBeTruthy();
      expect(screen.queryByRole('option', { name: 'Drafts' })).toBeNull();
    });
  }

  for (const role of ['officer', 'admin']) {
    test(`an ${role} is offered the first one`, async () => {
      open('#/server-guide', role);
      expect(await screen.findByText(/Write the first one/)).toBeTruthy();
      expect(screen.getByRole('link', { name: 'Write a guide' }).getAttribute('href')).toBe(
        '#/server-guide/new',
      );
      fireEvent.click(screen.getByRole('combobox', { name: 'Which posts' }));
      expect(await screen.findByRole('option', { name: 'Drafts' })).toBeTruthy();
    });
  }
});

test('the list links to the server guide and reads no alliance table', async () => {
  db.rows = [row()];
  open('#/server-guide', 'community');
  const link = await screen.findByRole('link', { name: /Server rules/ });
  expect(link.getAttribute('href')).toBe(`#/server-guide/${ID}`);
  expect(db.tables).toContain('server_guides');
  for (const table of ['guides', 'announcements', 'post_reads', 'post_comments', 'members']) {
    expect(db.tables).not.toContain(table);
  }
});

describe('one guide', () => {
  test('a reader outside the alliance reads it and is offered no action', async () => {
    db.rows = [row()];
    open(`#/server-guide/${ID}`, 'community');
    expect(await screen.findByText('Be kind.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Edit' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Archive' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'delete' })).toBeNull();
  });

  test('an officer may edit and archive, and only an admin delete', async () => {
    db.rows = [row()];
    open(`#/server-guide/${ID}`, 'officer');
    expect(await screen.findByRole('link', { name: 'Edit' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Archive' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'delete' })).toBeNull();
    cleanup();
    open(`#/server-guide/${ID}`, 'admin');
    expect(await screen.findByRole('button', { name: 'delete' })).toBeTruthy();
  });

  test('says so when an archive stored nothing', async () => {
    db.rows = [row()];
    db.stores = false;
    open(`#/server-guide/${ID}`, 'officer');
    fireEvent.click(await screen.findByRole('button', { name: 'Archive' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Nothing was changed/);
  });

  test('a draft or a deleted guide reads as not there', async () => {
    open(`#/server-guide/${ID}`, 'member');
    expect(await screen.findByText(/Nothing here with that address/)).toBeTruthy();
  });
});

describe('the editor', () => {
  for (const role of ['member', 'community']) {
    test(`is shut to a ${role} account`, async () => {
      open('#/server-guide/new', role);
      expect(await screen.findByText('The server guide is written by officers.')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
    });
  }

  test('saves a new one as a draft, and says who will read it once published', async () => {
    open('#/server-guide/new', 'officer');
    expect(screen.getByText(/players outside our alliances included/)).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText('Title'), { target: { value: ' Rules ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(window.location.hash).toBe(`#/server-guide/${ID}/edit`));
    expect(db.written).toEqual([
      { how: 'insert', row: { title: 'Rules', body: '', pinned: false, published_at: null } },
    ]);
  });

  test('a blank one opened after another guide does not write over it', async () => {
    db.rows = [row()];
    open(`#/server-guide/${ID}/edit`, 'officer');
    await screen.findByDisplayValue('Server rules');
    act(() => replaceHash('#/server-guide/new'));
    const title = screen.getByPlaceholderText('Title') as HTMLTextAreaElement;
    expect(title.value).toBe('');
    fireEvent.change(title, { target: { value: 'Another' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(db.written[0]?.how).toBe('insert'));
  });

  test('saving a published guide keeps the day it was published', async () => {
    db.rows = [row()];
    open(`#/server-guide/${ID}/edit`, 'officer');
    fireEvent.change(await screen.findByDisplayValue('Server rules'), {
      target: { value: 'Server rules, revised' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(window.location.hash).toBe(`#/server-guide/${ID}`));
    expect(db.written[0]).toMatchObject({
      how: 'update',
      row: { title: 'Server rules, revised', published_at: '2026-12-01T08:00:00Z' },
    });
  });

  test('a save is not undone by the copy read before it', async () => {
    db.rows = [row()];
    db.slow = true;
    open(`#/server-guide/${ID}/edit`, 'officer');
    fireEvent.change(await screen.findByDisplayValue('Server rules'), {
      target: { value: 'Taken down' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Unpublish' }));
    // Still the new words, and still a draft: another save must not republish.
    expect(await screen.findByRole('button', { name: 'Publish' })).toBeTruthy();
    await act(async () => undefined);
    expect(screen.getByDisplayValue('Taken down')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Publish' })).toBeTruthy();
  });

  for (const from of ['new', `${ID}/edit`]) {
    test(`words typed while it publishes keep the editor open (${from})`, async () => {
      if (from !== 'new') db.rows = [row({ published_at: null })];
      let finish = () => {};
      db.gate = new Promise((resolve) => {
        finish = resolve;
      });
      open(`#/server-guide/${from}`, 'officer');
      const title = await screen.findByPlaceholderText('Title');
      fireEvent.change(title, { target: { value: 'Rules' } });
      fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
      fireEvent.change(title, { target: { value: 'Rules, and more' } });
      await act(async () => finish());
      // Published, with the later words on screen and still to be saved.
      expect(await screen.findByRole('button', { name: 'Save changes' })).toBeTruthy();
      expect(screen.getByDisplayValue('Rules, and more')).toBeTruthy();
      expect(window.location.hash).toBe(`#/server-guide/${ID}/edit`);
      expect(db.written).toHaveLength(1);
      expect(db.written[0]).toMatchObject({ row: { title: 'Rules' } });
      // Saving again updates that guide, and leaves as usual.
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
      await waitFor(() => expect(window.location.hash).toBe(`#/server-guide/${ID}`));
      expect(db.written[1]).toMatchObject({ how: 'update', row: { title: 'Rules, and more' } });
    });
  }

  test('keeps the text when nothing was stored', async () => {
    db.rows = [row()];
    db.stores = false;
    open(`#/server-guide/${ID}/edit`, 'officer');
    fireEvent.change(await screen.findByDisplayValue('Server rules'), {
      target: { value: 'Long work' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText(/Not saved: this post was deleted/)).toBeTruthy();
    expect(screen.getByDisplayValue('Long work')).toBeTruthy();
  });
});

test('"edited" means changed on a later day than it was published', () => {
  const edited = (updated_at: string, published_at: string | null = '2026-12-01T08:00:00Z') => {
    const post = toPost(row({ updated_at, published_at }) as Parameters<typeof toPost>[0]);
    return post.updatedAt !== post.createdAt;
  };
  expect(edited('2026-11-30T09:00:00Z')).toBe(false);
  expect(edited('2026-12-01T20:00:00Z')).toBe(false);
  expect(edited('2026-12-03T09:00:00Z')).toBe(true);
  expect(edited('2026-12-03T09:00:00Z', null)).toBe(false);
});
