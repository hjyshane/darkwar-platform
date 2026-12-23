import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FindEverywhere, ScanNote } from './FindEverywhere';
import { type FoundBase, askableBase, findBases, unreadPath, useMapScan } from './findBase';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('../../lib/supabase', () => ({ supabase: { rpc } }));
afterEach(() => {
  cleanup();
  rpc.mockReset();
});

const NOW = new Date('2026-12-23T12:00:00Z');
const FOUND: FoundBase = {
  gameUid: 1_000_000_900_000_579,
  serverId: 579,
  at: { x: 412, y: 388 },
  name: 'Runner',
  hq: 24,
  code: 'ACE',
  power: 18_400_000,
  seenAt: new Date('2026-12-23T11:57:00Z'),
  shieldEnd: null,
};

describe('askableBase', () => {
  it('asks for a name of three letters, two outside ASCII, or a uid', () => {
    expect(askableBase(' Run ')).toBe('Run');
    expect(askableBase('김민')).toBe('김민');
    expect(askableBase('1000000900000579')).toBe('1000000900000579');
  });

  it('does not ask for less, nor for a coordinate', () => {
    expect(askableBase('Ru')).toBeNull();
    expect(askableBase('김')).toBeNull();
    expect(askableBase('446:393')).toBeNull();
    expect(askableBase('#580[X:446 Y:393]')).toBeNull();
  });
});

describe('findBases', () => {
  it('keeps what the map did not say as null', async () => {
    rpc.mockResolvedValue({
      data: [
        {
          game_uid: 5,
          map_server_id: 580,
          x: 1,
          y: 2,
          name: null,
          hq_level: null,
          alliance_code: null,
          power: null,
          captured_at: '2026-12-23T11:57:00Z',
          shield_end_at: null,
        },
      ],
      error: null,
    });
    const [base] = await findBases('abc');
    expect(rpc).toHaveBeenCalledWith('find_bases', { p_query: 'abc' });
    expect(base).toMatchObject({ serverId: 580, at: { x: 1, y: 2 }, name: null, shieldEnd: null });
  });

  it('says when it failed', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'timeout' } });
    await expect(findBases('abc')).rejects.toThrow('timeout');
  });
});

describe('unreadPath', () => {
  it('is empty when every cell was read', () => {
    expect(unreadPath(Array.from({ length: 1600 }, (_, i) => i))).toBe('');
  });

  it('covers the whole map when none was', () => {
    expect(unreadPath([]).match(/M/g)).toHaveLength(40);
  });

  it('puts row 0 at the bottom, where the map has y 0', () => {
    const allButFirst = Array.from({ length: 1599 }, (_, i) => i + 1);
    expect(unreadPath(allButFirst)).toBe('M0 39H1v1H0z');
  });
});

describe('FindEverywhere', () => {
  const search = { asking: true, searching: false, failed: false, found: [FOUND] };
  const props = { now: NOW, onOpen: vi.fn(), onThisMap: () => false, hereCount: 0 };

  it('lists a base on another map with its server and opens it', () => {
    render(<FindEverywhere {...props} search={search} />);
    screen.getByRole('button', { name: /#579 \[ACE\] Runner/ }).click();
    expect(props.onOpen).toHaveBeenCalledWith(FOUND);
  });

  it('leaves out what this map already lists', () => {
    render(<FindEverywhere {...props} hereCount={1} onThisMap={() => true} search={search} />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByText(/No base by that name/)).toBeNull();
  });

  it('says nobody was found only when no map has them', () => {
    render(<FindEverywhere {...props} search={{ ...search, found: [] }} />);
    expect(screen.getByText('No base by that name or UID on any scanned map.')).toBeTruthy();
  });

  it('does not call a failed search an empty one', () => {
    render(<FindEverywhere {...props} search={{ ...search, found: [], failed: true }} />);
    expect(screen.queryByText(/No base by that name/)).toBeNull();
    expect(screen.getByText('Could not search the other maps.')).toBeTruthy();
  });
});

describe('ScanNote', () => {
  it('tells an unscanned map from an unknown one', () => {
    const { container, rerender } = render(<ScanNote now={NOW} scan={undefined} />);
    expect(container.textContent).toBe('');
    rerender(<ScanNote now={NOW} scan={null} />);
    expect(container.textContent).toBe('Not scanned in the last day');
  });
});

describe('useMapScan', () => {
  it('asks for the map again when a newer scan arrives, not on the first answer', async () => {
    const scan = (at: string) => ({
      data: [{ server_id: 580, last_scan_at: at, cells_seen: 16, cells_total: 1600, cells: [0] }],
      error: null,
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    rpc.mockResolvedValue(scan('2026-12-23T11:00:00Z'));
    const { result } = renderHook(() => useMapScan(580), { wrapper });
    await waitFor(() => expect(result.current?.share).toBe(0.01));
    expect(invalidate).not.toHaveBeenCalled();
    rpc.mockResolvedValue(scan('2026-12-23T11:05:00Z'));
    await client.refetchQueries({ queryKey: ['map', 'scans', 580] });
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['map', 'atlas', 580] }),
    );
  });
});
