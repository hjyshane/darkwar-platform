import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GiftKeyAlert } from './GiftKeyAlert';
import { type MyKey, expiredKeys, expirySignature } from './myGiftKeys';

// Made-up characters: nothing real in this file.
function key(over: Partial<MyKey>): MyKey {
  return {
    game_uid: 1100000000000579,
    name: 'Duck',
    has_key: true,
    updated_at: '2026-11-27T00:00:00Z',
    expired_at: null,
    store: 'global',
    alliance_code: 'ABC',
    alliance_on_screen: true,
    ...over,
  };
}

const state = vi.hoisted(() => ({
  userId: 'u1' as string | null,
  rows: [] as unknown[],
}));

vi.mock('../../lib/useSession', () => ({
  useSession: () => ({ data: { userId: state.userId } }),
}));

vi.mock('./myGiftKeys', async (actual) => ({
  ...(await actual<typeof import('./myGiftKeys')>()),
  useMyGiftKeys: (enabled: boolean) => ({ data: enabled ? state.rows : undefined }),
}));

beforeEach(() => {
  state.userId = 'u1';
  state.rows = [];
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
});

describe('expiredKeys', () => {
  it('is the characters whose key the Gift Center refused', () => {
    const rows = [
      key({ game_uid: 1, name: 'Fine' }),
      key({ game_uid: 2, name: 'Ran out', expired_at: '2026-12-04T10:00:00Z' }),
      key({ game_uid: 3, name: 'Never linked', has_key: false, store: null }),
    ];
    expect(expiredKeys(rows).map((row) => row.name)).toEqual(['Ran out']);
  });
});

describe('expirySignature', () => {
  it('is the same for the same expiries in any order, and changes with a new one', () => {
    const a = key({ game_uid: 1, expired_at: '2026-12-04T10:00:00Z' });
    const b = key({ game_uid: 2, expired_at: '2026-12-05T10:00:00Z' });
    expect(expirySignature([a, b])).toBe(expirySignature([b, a]));
    expect(expirySignature([a])).not.toBe(expirySignature([a, b]));
    expect(expirySignature([a])).not.toBe(
      expirySignature([{ ...a, expired_at: '2026-12-11T10:00:00Z' }]),
    );
  });
});

describe('GiftKeyAlert', () => {
  it('says nothing while every key works', () => {
    state.rows = [key({})];
    render(<GiftKeyAlert />);
    expect(screen.queryByRole('complementary')).toBeNull();
  });

  it('names the characters whose key expired and links to where it is linked again', () => {
    state.rows = [
      key({ game_uid: 1, name: 'Duck', expired_at: '2026-12-04T10:00:00Z' }),
      key({ game_uid: 2, name: 'Duck alt', expired_at: '2026-12-04T11:00:00Z' }),
      key({ game_uid: 3, name: 'Fine' }),
    ];
    render(<GiftKeyAlert />);
    const banner = screen.getByRole('complementary', { name: 'Gift Center key expired' });
    expect(banner.textContent).toContain('Gift codes for Duck, Duck alt are waiting');
    expect(banner.textContent).not.toContain('Fine');
    expect(screen.getByRole('link', { name: 'Link again' }).getAttribute('href')).toBe(
      '#/account/gift-key',
    );
  });

  it('says refused, and to use the QR, for a key that never worked', () => {
    const refused = key({
      game_uid: 4,
      name: 'Goose',
      updated_at: '2026-12-04T09:59:00Z',
      expired_at: '2026-12-04T10:00:00Z',
    });
    state.rows = [refused];
    render(<GiftKeyAlert />);
    const alone = screen.getByRole('complementary', { name: 'Gift Center key refused' });
    expect(alone.textContent).toContain('Link again with the QR');
    expect(alone.textContent).not.toContain('expired');
    cleanup();

    state.rows = [refused, key({ game_uid: 1, name: 'Duck', expired_at: '2026-12-04T10:00:00Z' })];
    render(<GiftKeyAlert />);
    const both = screen.getByRole('complementary', { name: 'Gift Center key expired' });
    expect(both.textContent).toContain('Gift codes for Duck are waiting: the store login');
    expect(both.textContent).toContain('Gift codes for Goose are waiting: the Gift Center refused');
  });

  it('names every account whose key ran out', () => {
    state.rows = [
      key({ game_uid: 1, name: 'Duck', expired_at: '2026-12-04T10:00:00Z' }),
      key({ game_uid: 2, name: 'Duck alt', expired_at: '2026-12-04T11:00:00Z' }),
    ];
    render(<GiftKeyAlert />);
    expect(screen.getByText(/Gift codes for Duck, Duck alt are waiting/)).toBeTruthy();
  });

  it('is not asked for while signed out', () => {
    state.userId = null;
    state.rows = [key({ expired_at: '2026-12-04T10:00:00Z' })];
    render(<GiftKeyAlert />);
    expect(screen.queryByRole('complementary')).toBeNull();
  });

  it('goes away on Later, for the rest of this sign-in', () => {
    state.rows = [key({ expired_at: '2026-12-04T10:00:00Z' })];
    const first = render(<GiftKeyAlert />);
    fireEvent.click(screen.getByRole('button', { name: 'Later' }));
    expect(screen.queryByRole('complementary')).toBeNull();
    first.unmount();
    // Another page in the same session: still set aside.
    render(<GiftKeyAlert />);
    expect(screen.queryByRole('complementary')).toBeNull();
  });

  it('comes back after Later when another key runs out', () => {
    state.rows = [key({ game_uid: 1, expired_at: '2026-12-04T10:00:00Z' })];
    const first = render(<GiftKeyAlert />);
    fireEvent.click(screen.getByRole('button', { name: 'Later' }));
    first.unmount();
    state.rows = [
      key({ game_uid: 1, expired_at: '2026-12-04T10:00:00Z' }),
      key({ game_uid: 2, name: 'Duck alt', expired_at: '2026-12-05T10:00:00Z' }),
    ];
    render(<GiftKeyAlert />);
    expect(screen.getByRole('complementary', { name: 'Gift Center key expired' })).toBeTruthy();
  });
});
