// Locking and unlocking a migration: the button says which, asks first, and does nothing
// on Cancel.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { MigrationLockButton, lockQuestion } from './MigrationLockButton';
import type { MigrationEvent } from './data';

const mock = vi.hoisted(() => ({ calls: [] as Array<[string, boolean]> }));

vi.mock('../../lib/supabase', () => ({ supabase: {} }));
vi.mock('./data', async (original) => ({
  ...(await original<typeof import('./data')>()),
  setMigrationLock: async (id: string, locked: boolean) => {
    mock.calls.push([id, locked]);
  },
}));

const done: MigrationEvent = {
  event_id: 'e-1',
  name: '1st Migration',
  baseline_at: '2026-10-26T02:00:00Z',
  settled_at: '2026-11-06T01:59:00Z',
  locked_at: null,
};

function show(event: MigrationEvent) {
  const onLocked = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MigrationLockButton event={event} onLocked={onLocked} />
    </QueryClientProvider>,
  );
  return onLocked;
}

beforeEach(() => {
  mock.calls = [];
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('lockQuestion', () => {
  test('says what a lock freezes', () => {
    expect(lockQuestion('M1', true)).toContain('become read-only');
    expect(lockQuestion('M1', true)).toContain('cannot be deleted');
  });

  test('says what an unlock opens again', () => {
    expect(lockQuestion('M1', false)).toContain('can be changed');
  });
});

describe('MigrationLockButton', () => {
  test('an open migration offers Lock, and Cancel changes nothing', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const onLocked = show(done);
    fireEvent.click(screen.getByRole('button', { name: 'Lock' }));
    await waitFor(() => expect(confirm).toHaveBeenCalledOnce());
    expect(mock.calls).toEqual([]);
    expect(onLocked).not.toHaveBeenCalled();
  });

  test('OK locks it', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const onLocked = show(done);
    fireEvent.click(screen.getByRole('button', { name: 'Lock' }));
    await waitFor(() => expect(onLocked).toHaveBeenCalledOnce());
    expect(mock.calls).toEqual([['e-1', true]]);
  });

  test('a locked migration offers Unlock', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    show({ ...done, locked_at: '2026-12-14T00:00:00Z' });
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
    await waitFor(() => expect(mock.calls).toEqual([['e-1', false]]));
  });
});
