// The hive planner with an unsaved draft. Its tabs have addresses of their own
// and the editor stays mounted under all of them, so moving between them asks
// nothing; leaving the hive does.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => {
  const chain = () => {
    const self: Record<string, unknown> = {};
    for (const name of ['select', 'eq', 'gte', 'lte', 'order', 'in', 'is', 'or', 'range', 'limit'])
      self[name] = () => self;
    // biome-ignore lint/suspicious/noThenProperty: a query builder is a thenable.
    self.then = (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) =>
      Promise.resolve({ data: [], error: null }).then(ok, bad);
    return self;
  };
  return { supabase: { from: chain, rpc: chain } };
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
  const formations = read([
    {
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
    },
  ]);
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
    useFormations: () => formations,
    useBoard: () => board,
    useAssignableMembers: () => members,
  };
});

import { HivePage } from './HivePage';

const save = () => screen.getByRole('button', { name: /^Saved?\b/ }) as HTMLButtonElement;
const go = (hash: string) =>
  act(async () => {
    window.location.hash = hash;
    await new Promise((resolve) => setTimeout(resolve, 30));
  });

beforeEach(() => window.history.replaceState(null, '', '#/hive/people'));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <HivePage />
    </QueryClientProvider>,
  );
  await screen.findByRole('tab', { name: 'Who goes where' });
}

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
