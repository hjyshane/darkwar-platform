import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GiftKeyForm } from './GiftKeyForm';
import type { MyKey } from './myGiftKeys';

// Made-up characters: nothing real in this file.
const rows: MyKey[] = [
  {
    game_uid: 1100000000000001,
    name: 'Here',
    has_key: true,
    updated_at: '2026-12-01T00:00:00Z',
    expired_at: null,
    store: 'global',
    alliance_code: 'AAA',
    alliance_on_screen: true,
  },
  {
    game_uid: 1100000000000002,
    name: 'Alt',
    has_key: true,
    updated_at: '2026-12-02T00:00:00Z',
    expired_at: null,
    store: 'global',
    alliance_code: 'BBB',
    alliance_on_screen: false,
  },
  {
    game_uid: 1100000000000003,
    name: 'Refused',
    has_key: true,
    updated_at: '2026-12-20T01:46:00Z',
    expired_at: '2026-12-20T01:47:00Z',
    store: 'global',
    alliance_code: 'AAA',
    alliance_on_screen: true,
  },
  {
    game_uid: 1100000000000004,
    name: 'Ran out',
    has_key: true,
    updated_at: '2026-12-10T00:00:00Z',
    expired_at: '2026-12-16T12:00:00Z',
    store: 'global',
    alliance_code: 'AAA',
    alliance_on_screen: true,
  },
  {
    game_uid: 1100000000000005,
    name: 'Unkeyed',
    has_key: false,
    updated_at: null,
    expired_at: null,
    store: null,
    alliance_code: 'BBB',
    alliance_on_screen: false,
  },
];

vi.mock('./myGiftKeys', async (actual) => ({
  ...(await actual<typeof import('./myGiftKeys')>()),
  useMyGiftKeys: () => ({ data: rows, error: null, isPending: false }),
}));
// The scanner talks to the store; nothing here is about it.
vi.mock('./GiftKeyQr', () => ({ GiftKeyQr: () => null }));
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), check: vi.fn() }));
vi.mock('../../lib/supabase', () => ({ supabase: { rpc: mocks.rpc } }));
vi.mock('./pastedKey', () => ({ pastedLoginFor: mocks.check }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const KEY = '00000000-0000-4000-8000-000000000001';

/** Paste KEY for the first character, tick the consent and press Replace. */
function paste() {
  const form = document.querySelector('form') as HTMLFormElement;
  fireEvent.change(form.querySelector('input[type=password]') as Element, {
    target: { value: KEY },
  });
  fireEvent.click(form.querySelector('input[type=checkbox]') as Element);
  fireEvent.submit(form);
}

/** The character's line in the key list (its name is also over a paste form). */
function row(name: string): string {
  const item = screen
    .getAllByRole('listitem')
    .find((li) => li.querySelector('strong')?.textContent === name);
  return item?.textContent ?? '';
}

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <GiftKeyForm />
    </QueryClientProvider>,
  );
}

describe('GiftKeyForm', () => {
  it('names the alliance a key is sent through when it is not the one on screen (0368)', () => {
    show();
    expect(row('Alt')).toContain('key saved 2 Dec 2026');
    expect(row('Alt')).toContain('sent through BBB');
  });

  it('says nothing more for a key in the alliance on screen, or for no key', () => {
    show();
    expect(row('Here')).toContain('key saved 1 Dec 2026');
    expect(row('Here')).not.toContain('sent through');
    expect(row('Unkeyed')).toContain('no key saved');
    expect(row('Unkeyed')).not.toContain('sent through');
  });

  it('tells a key the Gift Center never took from one that ran out', () => {
    show();
    expect(row('Refused')).toContain('key refused by the Gift Center 20 Dec 2026');
    expect(row('Refused')).not.toContain('expired');
    expect(row('Ran out')).toContain('key expired 16 Dec 2026');
  });

  it('saves a pasted key as the store says it is', async () => {
    mocks.check.mockResolvedValue({ key: KEY, store: 'vn' });
    mocks.rpc.mockResolvedValue({ error: null });
    show();
    paste();
    await screen.findByText(/^Linked Here\./);
    expect(mocks.rpc).toHaveBeenCalledWith('save_my_gift_key', {
      p_game_uid: 1100000000000001,
      p_uuid: KEY,
      p_store: 'vn',
    });
  });

  it('saves nothing when the store does not know the key', async () => {
    mocks.check.mockRejectedValue(new Error('nobody is logged in'));
    show();
    paste();
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('Not saved: nobody is logged in'),
    );
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
