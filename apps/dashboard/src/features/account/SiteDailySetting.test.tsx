import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SiteDailySetting } from './SiteDailySetting';
import type { SiteDailyRow } from './siteDaily';

// Made-up characters: nothing real in this file.
const rows: SiteDailyRow[] = [
  { game_uid: 1100000000000001, name: 'Keyed', usable: true, joined: false },
  { game_uid: 1100000000000002, name: 'In', usable: true, joined: true },
  { game_uid: 1100000000000003, name: 'Unkeyed', usable: false, joined: false },
  { game_uid: 1100000000000004, name: 'Expired', usable: false, joined: true },
];

// After 0375: each row says whether the character also claims.
const withClaims: SiteDailyRow[] = [
  { game_uid: 1100000000000001, name: 'Keyed', usable: true, joined: false, claim: false },
  { game_uid: 1100000000000002, name: 'In', usable: true, joined: true, claim: false },
  { game_uid: 1100000000000003, name: 'Claiming', usable: true, joined: true, claim: true },
  { game_uid: 1100000000000004, name: 'Expired', usable: false, joined: true, claim: false },
];

const api = vi.hoisted(() => ({
  fetchMySiteDaily: vi.fn(),
  setMySiteDaily: vi.fn(),
  setMySiteDailyClaim: vi.fn(),
}));
vi.mock('./siteDaily', async (actual) => ({
  ...(await actual<typeof import('./siteDaily')>()),
  fetchMySiteDaily: api.fetchMySiteDaily,
  setMySiteDaily: api.setMySiteDaily,
  setMySiteDailyClaim: api.setMySiteDailyClaim,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <SiteDailySetting />
    </QueryClientProvider>,
  );
}

function box(name: string): HTMLInputElement {
  return screen.getByRole('checkbox', { name }) as HTMLInputElement;
}

describe('SiteDailySetting', () => {
  it('shows nothing at all before 0373 is pushed', async () => {
    api.fetchMySiteDaily.mockResolvedValue(null);
    const { container } = show();
    await waitFor(() => expect(api.fetchMySiteDaily).toHaveBeenCalled());
    await waitFor(() => expect(container.innerHTML).toBe(''));
  });

  it('lists each character with its choice, and says it only reads for now', async () => {
    api.fetchMySiteDaily.mockResolvedValue(rows);
    show();
    await screen.findByRole('checkbox', { name: 'Keyed' });
    expect(screen.getByRole('heading', { name: 'Store daily rewards' })).toBeTruthy();
    expect(screen.getByText(/nothing is claimed yet/)).toBeTruthy();
    expect(box('Keyed').checked).toBe(false);
    expect(box('In').checked).toBe(true);
    expect(screen.queryByRole('checkbox', { name: /Also claim/ })).toBeNull();
  });

  it('after 0375, offers claiming under each opted-in character only', async () => {
    api.fetchMySiteDaily.mockResolvedValue(withClaims);
    show();
    await screen.findByRole('checkbox', { name: 'Keyed' });
    expect(screen.getByText(/never buys anything or spends points/)).toBeTruthy();
    expect(screen.queryByText(/nothing is claimed yet/)).toBeNull();
    expect(screen.queryByRole('checkbox', { name: 'Also claim: Keyed' })).toBeNull();
    expect(box('Also claim: In').checked).toBe(false);
    expect(box('Also claim: Claiming').checked).toBe(true);
    // A key that stopped working cannot start claiming.
    expect(box('Also claim: Expired').disabled).toBe(true);
  });

  it('ticking "Also claim" turns claiming on for that character', async () => {
    api.fetchMySiteDaily.mockResolvedValue(withClaims);
    api.setMySiteDailyClaim.mockResolvedValue(undefined);
    show();
    await screen.findByRole('checkbox', { name: 'Keyed' });
    fireEvent.click(box('Also claim: In'));
    await waitFor(() =>
      expect(api.setMySiteDailyClaim).toHaveBeenCalledWith(1100000000000002, true),
    );
    await waitFor(() => expect(box('Also claim: Claiming').disabled).toBe(false));
    fireEvent.click(box('Also claim: Claiming'));
    await waitFor(() =>
      expect(api.setMySiteDailyClaim).toHaveBeenCalledWith(1100000000000003, false),
    );
  });

  it('cannot opt in without a working key, but can always opt out', async () => {
    api.fetchMySiteDaily.mockResolvedValue(rows);
    show();
    await screen.findByRole('checkbox', { name: 'Keyed' });
    expect(box('Unkeyed').disabled).toBe(true);
    expect(box('Expired').disabled).toBe(false);
    expect(screen.getAllByText(/Needs a working Gift Center key/)).toHaveLength(2);
  });

  it('ticking a character opts it in', async () => {
    api.fetchMySiteDaily.mockResolvedValue(rows);
    api.setMySiteDaily.mockResolvedValue(undefined);
    show();
    await screen.findByRole('checkbox', { name: 'Keyed' });
    fireEvent.click(box('Keyed'));
    await waitFor(() => expect(api.setMySiteDaily).toHaveBeenCalledWith(1100000000000001, true));
  });

  it("shows the database's refusal", async () => {
    api.fetchMySiteDaily.mockResolvedValue(rows);
    api.setMySiteDaily.mockRejectedValue(new Error('link a working store key first'));
    show();
    await screen.findByRole('checkbox', { name: 'Keyed' });
    fireEvent.click(box('Keyed'));
    expect(await screen.findByText('link a working store key first')).toBeTruthy();
  });
});
