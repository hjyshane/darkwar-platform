import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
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

afterEach(() => {
  cleanup();
});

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
});
