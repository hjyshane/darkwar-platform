import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GiftInvitePage } from './GiftInvitePage';

vi.mock('qrcode', () => ({ toDataURL: vi.fn(async () => 'data:image/png;base64,AAAA') }));

// Made-up values: no real secret, login token or player is in this file.
const SECRET = 'a'.repeat(64);
const SAMPLE_QR = '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a5b';
const LINK = '5b6c7d8e-1a2b-4c3d-8e4f-0a1b2c3d4e5f';

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
}

/** A fake store and database, answering by address. */
function backend(usable: boolean) {
  const statuses = [{ status: 'pending', error: null, name: 'Duck' }];
  return vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('getindex.php')) return json({ token: SAMPLE_QR });
    if (url.includes('getuser.php')) {
      return json({ code: 0, result: { token: '58012345678', uuid: SAMPLE_QR, name: 'Duck' } });
    }
    if (url.includes('/rpc/gift_invite_info')) {
      return json([
        { alliance_name: 'InviteTest', label: null, expires_at: '2026-12-10T00:00:00Z', usable },
      ]);
    }
    if (url.includes('/rpc/submit_gift_invite_scan')) return json(LINK);
    if (url.includes('/rpc/gift_invite_scan_status')) {
      const next = statuses.shift() ?? { status: 'saved', error: null, name: 'Duck' };
      return json([next]);
    }
    return json([]);
  });
}

function show(secret: string | null) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <GiftInvitePage secret={secret} />
    </QueryClientProvider>,
  );
}

async function wait(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('GiftInvitePage', () => {
  it('says a link without a secret does not work', () => {
    vi.stubGlobal('fetch', backend(true));
    show(null);
    expect(screen.getByText(/This invite link does not work/)).toBeTruthy();
  });

  it('says a withdrawn link does not work, and offers no QR', async () => {
    vi.stubGlobal('fetch', backend(false));
    show(SECRET);
    await wait(0);
    expect(screen.getByText(/This invite link does not work/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Link with the game' })).toBeNull();
  });

  it('links a scanned account once the store has confirmed it', async () => {
    const fetcher = backend(true);
    vi.stubGlobal('fetch', fetcher);
    show(SECRET);
    await wait(0);
    expect(screen.getByText(/Gift codes for InviteTest/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Link with the game' }));
    await wait(0);
    await wait(2_000); // the game has scanned it: the scan is handed in
    expect(screen.getByText('Checking with the store…')).toBeTruthy();
    await wait(2_000); // the database's check comes back
    await wait(2_000);
    expect(
      screen.getByText('Linked Duck. Gift codes for InviteTest will be sent to it.'),
    ).toBeTruthy();
    // What was handed in is the player and key the store answered with.
    const submit = fetcher.mock.calls.find(([url]) =>
      String(url).includes('submit_gift_invite_scan'),
    );
    expect(JSON.parse(String(submit?.[1]?.body))).toMatchObject({
      p_secret: SECRET,
      p_game_uid: 58012345678,
      p_uuid: SAMPLE_QR,
      p_store: 'global',
    });
  });
});
