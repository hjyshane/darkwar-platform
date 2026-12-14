// Deleting a migration from its edit form: it says what goes with it, does nothing on
// Cancel, and reports a refusal instead of closing as if it had worked.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { MigrationEventForm, deleteQuestion } from './MigrationEventForm';
import type { MigrationEvent } from './data';

const mock = vi.hoisted(() => ({
  candidates: 0,
  deleted: [] as string[],
  refuse: false,
}));

vi.mock('../../lib/supabase', () => ({ supabase: {} }));
vi.mock('./data', async (original) => ({
  ...(await original<typeof import('./data')>()),
  countMigrationCandidates: async () => mock.candidates,
  deleteMigrationEvent: async (id: string) => {
    if (mock.refuse) throw new Error('nothing was deleted');
    mock.deleted.push(id);
  },
}));

const wrong: MigrationEvent = {
  event_id: 'e-wrong',
  name: 'Migration 2 (typo)',
  baseline_at: '2026-12-13T12:00:00Z',
  settled_at: null,
  locked_at: null,
};

function show(event: MigrationEvent | null) {
  const onDeleted = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MigrationEventForm event={event} onSaved={() => {}} onDeleted={onDeleted} />
    </QueryClientProvider>,
  );
  return onDeleted;
}

beforeEach(() => {
  mock.candidates = 0;
  mock.deleted = [];
  mock.refuse = false;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('deleteQuestion', () => {
  test('names how many people go with it', () => {
    expect(deleteQuestion('M2', 12)).toContain('candidate list (12 people)');
    expect(deleteQuestion('M2', 1)).toContain('candidate list (1 person)');
  });

  test('says so when the list is empty', () => {
    expect(deleteQuestion('M2', 0)).toContain('candidate list is empty');
  });

  test('points at Save for a wrong name or time', () => {
    expect(deleteQuestion('M2', 3)).toContain('Save keeps the list');
  });
});

describe('MigrationEventForm delete', () => {
  test('a new migration has nothing to delete', () => {
    show(null);
    expect(screen.queryByRole('button', { name: 'Delete migration' })).toBeNull();
  });

  test('Cancel deletes nothing', async () => {
    mock.candidates = 5;
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const onDeleted = show(wrong);
    fireEvent.click(screen.getByRole('button', { name: 'Delete migration' }));
    await waitFor(() => expect(confirm).toHaveBeenCalledOnce());
    expect(confirm.mock.calls[0]?.[0]).toContain('(5 people)');
    expect(mock.deleted).toEqual([]);
    expect(onDeleted).not.toHaveBeenCalled();
  });

  test('OK deletes that migration and closes the form', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const onDeleted = show(wrong);
    fireEvent.click(screen.getByRole('button', { name: 'Delete migration' }));
    await waitFor(() => expect(onDeleted).toHaveBeenCalledOnce());
    expect(mock.deleted).toEqual(['e-wrong']);
  });

  test('a refusal is shown, not taken for success', async () => {
    mock.refuse = true;
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const onDeleted = show(wrong);
    fireEvent.click(screen.getByRole('button', { name: 'Delete migration' }));
    expect(await screen.findByText(/Not deleted: nothing was deleted/)).toBeTruthy();
    expect(onDeleted).not.toHaveBeenCalled();
  });
});
