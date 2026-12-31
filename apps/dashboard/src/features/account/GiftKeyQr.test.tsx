import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GiftKeyQr } from './GiftKeyQr';
import { POLL_MS, QR_LIFETIME_MS } from './storeQr';

// The QR drawer needs a canvas jsdom does not have; what it draws is not the point.
vi.mock('qrcode', () => ({ toDataURL: vi.fn(async () => 'data:image/png;base64,AAAA') }));

// Made-up values: no real login token or player is in this file.
const SAMPLE_QR = '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a5b';
const UID = 58012345678;

/** A fake store: the QR request, then one answer per poll, in order. */
function store(polls: unknown[]) {
  const answers = [...polls];
  return vi.fn(async (url: string) => {
    if (url.endsWith('getindex.php')) {
      return new Response(JSON.stringify({ token: SAMPLE_QR }));
    }
    return new Response(JSON.stringify(answers.shift() ?? { code: -1 }));
  });
}

async function openQr() {
  fireEvent.click(screen.getByRole('button', { name: 'Link with the game' }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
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
  window.location.hash = '';
});

describe('GiftKeyQr', () => {
  it('shows the store QR, waits for the scan, and hands back who logged in', async () => {
    const fetcher = store([
      { code: -1 },
      { code: 0, result: { token: String(UID), uuid: SAMPLE_QR, name: 'Duck' } },
    ]);
    vi.stubGlobal('fetch', fetcher);
    const onScanned = vi.fn();
    const { container } = render(<GiftKeyQr onScanned={onScanned} />);

    await openQr();
    expect(container.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,AAAA');
    expect(screen.getByText('Expires in 5:00')).toBeTruthy();

    await wait(POLL_MS);
    expect(onScanned).not.toHaveBeenCalled();
    await wait(POLL_MS);
    expect(onScanned).toHaveBeenCalledWith({
      uid: UID,
      key: SAMPLE_QR,
      name: 'Duck',
      store: 'global',
    });
    expect(container.querySelector('img')).toBeNull();
    // The store was asked about this QR's token, and nothing else was sent anywhere.
    expect(
      fetcher.mock.calls.every(([url]) => url.startsWith('https://pay.darkwar-survival.com/')),
    ).toBe(true);
  });

  it('follows the global store handing a VN account over to the VN store', async () => {
    // What a VN account scanning the global QR got (2026-12-03): no player, a
    // link into the VN store with the token that store logs in with.
    const handed = '5b6c7d8e-1a2b-4c3d-8e4f-0a1b2c3d4e5f';
    const fetcher = vi.fn(async (url: string) => {
      if (url.endsWith('getindex.php')) {
        return new Response(JSON.stringify({ token: SAMPLE_QR }));
      }
      if (url.startsWith('https://pay.darkwar-survival.com/')) {
        return new Response(
          JSON.stringify({ url: `https://store-vn.darkwar-survival.com/#/?uuid=${handed}` }),
        );
      }
      return new Response(
        JSON.stringify({ code: 0, result: { token: String(UID), uuid: handed, name: 'Vn' } }),
      );
    });
    vi.stubGlobal('fetch', fetcher);
    const onScanned = vi.fn();
    render(<GiftKeyQr onScanned={onScanned} />);

    await openQr();
    await wait(POLL_MS);
    expect(onScanned).not.toHaveBeenCalled();
    await wait(POLL_MS);
    expect(onScanned).toHaveBeenCalledWith({ uid: UID, key: handed, name: 'Vn', store: 'vn' });
    expect(fetcher.mock.calls.at(-1)?.[0]).toBe(
      `https://store-vn.darkwar-survival.com/getuser.php?uuid=${handed}`,
    );
  });

  it('names the store it was handed to when it does not know that store', async () => {
    // An Australian account (2026-12-10) got "cannot read" with nothing to go
    // on. The member is told the host, so an officer can add that store, and
    // nothing of the link that carries their login.
    const handed = '7c8d9e0f-2a3b-4c5d-9e6f-1a2b3c4d5e6f';
    const fetcher = store([{ url: `https://store-xx.darkwar-survival.com/#/?uuid=${handed}` }]);
    vi.stubGlobal('fetch', fetcher);
    const onScanned = vi.fn();
    const { container } = render(<GiftKeyQr onScanned={onScanned} />);

    await openQr();
    await wait(POLL_MS);
    expect(
      screen.getByText(
        'This account belongs to a store this page does not know yet: store-xx.darkwar-survival.com. Send that name to an officer.',
      ),
    ).toBeTruthy();
    expect(container.textContent).not.toContain(handed);
    expect(screen.getByRole('button', { name: 'Link with the game' })).toBeTruthy();
    // Not followed: the unknown store is never asked.
    expect(fetcher.mock.calls.every(([url]) => !url.includes('store-xx'))).toBe(true);
    expect(onScanned).not.toHaveBeenCalled();
  });

  it('asks the VN store instead for an account from the VN build', async () => {
    const fetcher = store([
      { code: 0, result: { token: String(UID), uuid: SAMPLE_QR, name: 'Vn' } },
    ]);
    vi.stubGlobal('fetch', fetcher);
    const onScanned = vi.fn();
    render(<GiftKeyQr onScanned={onScanned} />);

    fireEvent.click(screen.getByRole('checkbox', { name: /VN store/ }));
    await openQr();
    await wait(POLL_MS);
    expect(onScanned).toHaveBeenCalledWith({ uid: UID, key: SAMPLE_QR, name: 'Vn', store: 'vn' });
    expect(fetcher.mock.calls.length).toBeGreaterThan(0);
    expect(
      fetcher.mock.calls.every(([url]) => url.startsWith('https://store-vn.darkwar-survival.com/')),
    ).toBe(true);
  });

  it('offers a new QR when the store refuses this one', async () => {
    vi.stubGlobal('fetch', store([{ code: 10002001 }]));
    const onScanned = vi.fn();
    render(<GiftKeyQr onScanned={onScanned} />);

    await openQr();
    await wait(POLL_MS);
    expect(screen.getByText('This QR has expired.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'New QR' })).toBeTruthy();
    expect(onScanned).not.toHaveBeenCalled();
  });

  it('gives up after five minutes, like the store page', async () => {
    vi.stubGlobal('fetch', store([]));
    render(<GiftKeyQr onScanned={vi.fn()} />);

    await openQr();
    await wait(QR_LIFETIME_MS + POLL_MS);
    expect(screen.getByText('This QR has expired.')).toBeTruthy();
  });

  it('says so when the store gives no QR', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 200 })),
    );
    render(<GiftKeyQr onScanned={vi.fn()} />);

    await openQr();
    expect(
      screen.getByText('Could not get a QR from the store: the store did not send a login code'),
    ).toBeTruthy();
  });

  it('back from the game with no login, offers the game again and a fresh start', async () => {
    vi.stubGlobal('fetch', store([]));
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    window.location.hash = `#/login?qr=${SAMPLE_QR}&qrstore=global`;
    render(<GiftKeyQr onScanned={vi.fn()} />);

    expect(screen.getByText('Waiting for Dark War to log in…')).toBeTruthy();
    const link = screen.getByRole('link', { name: 'Open in Dark War on this phone' });
    expect(link.getAttribute('href')).toContain(`token=${SAMPLE_QR}`);
    expect(screen.getByRole('button', { name: 'Start over' })).toBeTruthy();
  });

  it('starts a stuck VN login over at the global store', async () => {
    // A global account that had ticked the VN box: the VN store never answers.
    const fetcher = store([]);
    vi.stubGlobal('fetch', fetcher);
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    window.location.hash = `#/login?qr=${SAMPLE_QR}&qrstore=vn`;
    const { container } = render(<GiftKeyQr onScanned={vi.fn()} />);

    // Opening the game again would open the same VN login.
    const link = () => screen.queryByRole('link', { name: 'Open in Dark War on this phone' });
    expect(link()).toBeNull();
    expect(screen.getByText(/waiting on the VN store/)).toBeTruthy();
    await wait(POLL_MS);
    expect(fetcher.mock.calls.at(-1)?.[0]).toContain('store-vn');

    fetcher.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
    await wait(0); // the new QR arrives before the asking starts
    await wait(POLL_MS);
    expect(container.querySelector('img')).not.toBeNull();
    expect(link()).not.toBeNull();
    expect(fetcher.mock.calls.length).toBeGreaterThan(1);
    expect(
      fetcher.mock.calls.every(([url]) => url.startsWith('https://pay.darkwar-survival.com/')),
    ).toBe(true);
  });

  it('stops asking the store once the QR is closed', async () => {
    const fetcher = store([]);
    vi.stubGlobal('fetch', fetcher);
    render(<GiftKeyQr onScanned={vi.fn()} />);

    await openQr();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    const asked = fetcher.mock.calls.length;
    await wait(POLL_MS * 3);
    expect(fetcher.mock.calls.length).toBe(asked);
  });
});
