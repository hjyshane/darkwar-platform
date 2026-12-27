// The hive planner with an unsaved draft. Its tabs have addresses of their own
// and the editor stays mounted under all of them, so moving between them asks
// nothing; leaving the hive does, and so does opening another plan in it.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  plansError: null as Error | null,
  createFormation: vi.fn(),
  restoreFormation: vi.fn(),
}));

vi.mock('../../lib/supabase', () => {
  const chain = (data: unknown[] = []) => {
    const self: Record<string, unknown> = {};
    for (const name of ['select', 'eq', 'gte', 'lte', 'order', 'in', 'is', 'or', 'range', 'limit'])
      self[name] = () => self;
    // biome-ignore lint/suspicious/noThenProperty: a query builder is a thenable.
    self.then = (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) =>
      Promise.resolve({ data, error: null }).then(ok, bad);
    return self;
  };
  const servers = [{ server_id: 580 }, { server_id: 581 }];
  return {
    supabase: {
      from: (table: string) => chain(table === 'servers' ? servers : []),
      rpc: () => chain(),
    },
  };
});
vi.mock('../../lib/useSession', () => ({
  useSession: () => ({ data: { role: 'officer', email: null, userId: 'u-1', playerId: null } }),
}));
vi.mock('../../lib/permissions', async (original) => ({
  ...(await original<typeof import('../../lib/permissions')>()),
  usePermissions: () => ({ data: { capabilities: [], grants: [] } }),
  isAllowed: () => true,
}));
vi.mock('./hiveFormations', async (original) => {
  const read = <T,>(data: T) => ({ data, isPending: false, error: null });
  const winter = {
    formationId: 'f1',
    name: 'Winter hive',
    serverId: 580,
    anchorX: 500,
    anchorY: 500,
    note: '',
    isActive: true,
    updatedAt: '2026-12-20T00:00:00Z',
    version: 1,
    editedAt: '2026-12-20T00:00:00Z',
    editedByName: null,
    deletedAt: null,
    deletedByName: null,
  };
  const formations = [
    winter,
    { ...winter, formationId: 'f2', name: 'Spare hive', isActive: false },
    {
      ...winter,
      formationId: 'f3',
      name: 'Old hive',
      isActive: false,
      deletedAt: new Date().toISOString(),
    },
  ];
  const board = read([
    {
      slotId: 's1',
      ordinal: 1,
      label: '',
      dx: 0,
      dy: 0,
      x: 500,
      y: 500,
      spanX: 3,
      spanY: 3,
      kind: 'base',
      colour: null,
      playerId: 'p1',
      playerName: 'Ann',
      hqLevel: 30,
      power: 9,
      pinned: false,
      stillAMember: true,
      assignedAt: null,
      departedName: null,
      formationVersion: 1,
    },
  ]);
  const members = read([{ playerId: 'p1', name: 'Ann', power: 9, hqLevel: 30, memberRank: 3 }]);
  return {
    ...(await original<typeof import('./hiveFormations')>()),
    useFormations: () => ({ ...read(formations), error: mock.plansError }),
    useBoard: () => board,
    useAssignableMembers: () => members,
    createFormation: mock.createFormation,
    restoreFormation: mock.restoreFormation,
  };
});

import { HivePage } from './HivePage';

/** A mutation starts a moment after its click: wait before saying it did not. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

const save = () => screen.getByRole('button', { name: /^Saved?\b/ }) as HTMLButtonElement;
const go = (hash: string) =>
  act(async () => {
    window.location.hash = hash;
    await new Promise((resolve) => setTimeout(resolve, 30));
  });

beforeEach(() => {
  window.history.replaceState(null, '', '#/hive/people');
  mock.plansError = null;
  mock.createFormation.mockReset().mockResolvedValue('f4');
  mock.restoreFormation.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = () => (
    <QueryClientProvider client={client}>
      <HivePage />
    </QueryClientProvider>
  );
  const view = render(tree());
  await screen.findByRole('tab', { name: 'Who goes where' });
  await waitFor(() => expect(picker('Server').textContent).toContain('580'));
  return { again: () => view.rerender(tree()) };
}

const picker = (name: 'Server' | 'Formation') => screen.getByRole('combobox', { name });
const pick = async (name: 'Server' | 'Formation', option: string | RegExp) => {
  fireEvent.click(picker(name));
  fireEvent.click(await screen.findByRole('option', { name: option }));
};
const emptyTiles = () => fireEvent.click(screen.getByRole('button', { name: 'Empty every tile' }));

it('asks once when the hive is left, and a no returns to the tab that was open', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Empty every tile' }));
  fireEvent.click(screen.getByRole('tab', { name: 'Draw the shape' }));
  await go('#/hive/new');
  await go('#/hive/people');
  expect(confirm).not.toHaveBeenCalled();
  expect(save().disabled).toBe(false);

  await go('#/overview');
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(window.location.hash).toBe('#/hive/people');
  expect(save().disabled).toBe(false);
});

it('asks nothing when nothing was changed', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  await open();
  await go('#/overview');
  expect(confirm).not.toHaveBeenCalled();
});

it('keeps the formation and the draft when the answer is no', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  await open();
  emptyTiles();

  await pick('Formation', 'Spare hive');
  expect(confirm).toHaveBeenCalledTimes(1);
  await pick('Server', '581');
  expect(confirm).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button', { name: 'Restore' }));
  await settle();
  expect(confirm).toHaveBeenCalledTimes(3);
  expect(mock.restoreFormation).not.toHaveBeenCalled();
  expect(picker('Formation').textContent).toContain('Winter hive');
  expect(picker('Server').textContent).toContain('580');
  expect(save().disabled).toBe(false);

  // The new-formation page itself drops nothing; creating one does.
  await go('#/hive/new');
  expect(confirm).toHaveBeenCalledTimes(3);
  fireEvent.click(await screen.findByRole('button', { name: 'Nothing' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Create on server 580' }));
  await settle();
  expect(confirm).toHaveBeenCalledTimes(4);
  expect(mock.createFormation).not.toHaveBeenCalled();
});

it('opens the other formation on a yes', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  await open();
  emptyTiles();
  await pick('Formation', 'Spare hive');
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(picker('Formation').textContent).toContain('Spare hive');
  expect(save().disabled).toBe(true);
});

it('asks nothing between formations when nothing was changed, or for the one already open', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  await open();
  await pick('Formation', 'Spare hive');
  expect(picker('Formation').textContent).toContain('Spare hive');
  emptyTiles();
  await pick('Formation', 'Spare hive');
  await pick('Server', '580');
  expect(picker('Formation').textContent).toContain('Spare hive');
  expect(confirm).not.toHaveBeenCalled();
});

it('keeps the draft when a later read of the formations fails', async () => {
  const { again } = await open();
  emptyTiles();
  mock.plansError = new Error('offline');
  again();
  expect(save().disabled).toBe(false);
  // Kept, and said: the list may be missing what was just made.
  expect(screen.getByText('Could not load formations: offline')).toBeTruthy();
});

it('opens the other server on a yes', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  await open();
  emptyTiles();
  await pick('Server', '581');
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(screen.getByText(/No formation has been drawn yet/)).toBeTruthy();
});

it('creates a formation on a yes, and asks once', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  await open();
  emptyTiles();
  await go('#/hive/new');
  fireEvent.click(await screen.findByRole('button', { name: 'Nothing' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Create on server 580' }));
  await settle();
  expect(mock.createFormation).toHaveBeenCalledTimes(1);
  expect(window.location.hash).toBe('#/hive/shape');
  expect(confirm).toHaveBeenCalledTimes(1);
});

it('restores another formation on a yes', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  await open();
  emptyTiles();
  fireEvent.click(screen.getByRole('button', { name: 'Restore' }));
  await settle();
  expect(mock.restoreFormation).toHaveBeenCalledWith('f3');
});

it('says that a delete takes the unsaved draft too', async () => {
  await open();
  const askDelete = async () => {
    fireEvent.click(screen.getByRole('tab', { name: 'Plan' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete this formation' }));
  };
  await askDelete();
  expect(screen.queryByText('Your unsaved edits will be lost.')).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: 'Who goes where' }));
  emptyTiles();
  await askDelete();
  expect(screen.getByText('Your unsaved edits will be lost.')).toBeTruthy();
});

it.each(['create', 'restore'] as const)(
  'takes no edits while a %s is on its way, which would lose them',
  async (what) => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const write = what === 'create' ? mock.createFormation : mock.restoreFormation;
    let fail: (error: Error) => void = () => undefined;
    write.mockImplementation(
      () =>
        new Promise((_, reject) => {
          fail = reject;
        }),
    );
    await open();
    emptyTiles();
    const button = save();
    const locked = () => button.closest('[inert]') !== null;
    expect(locked()).toBe(false);
    if (what === 'create') {
      await go('#/hive/new');
      fireEvent.click(await screen.findByRole('button', { name: 'Nothing' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Create on server 580' }));
    } else {
      fireEvent.click(screen.getByRole('button', { name: 'Restore' }));
    }
    await settle();
    expect(write).toHaveBeenCalledTimes(1);
    expect(locked()).toBe(true);
    await act(async () => fail(new Error('offline')));
    await settle();
    expect(locked()).toBe(false);
  },
);
