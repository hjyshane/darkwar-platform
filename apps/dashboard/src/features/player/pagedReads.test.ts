import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchHistory } from './MemberHistory';
import { fetchHistoryWindow, powerDelta } from './deltaWindow';

// PostgREST as it behaves: rows in the order asked for, the range asked for,
// and never more than 1,000 of them however many there are.
const CAP = 1000;
type Row = Record<string, string | number | boolean | null>;

const server = vi.hoisted(() => ({
  rows: [] as Record<string, string | number | boolean | null>[],
  failWith: null as string | null,
}));

function compare(left: Row, right: Row, column: string, ascending: boolean): number {
  const a = left[column] ?? null;
  const b = right[column] ?? null;
  if (a === b) return 0;
  if (a === null) return ascending ? 1 : -1;
  if (b === null) return ascending ? -1 : 1;
  return (a < b ? -1 : 1) * (ascending ? 1 : -1);
}

vi.mock('../../lib/supabase', () => ({
  supabase: {
    from: () => {
      const orders: [string, boolean][] = [];
      let from = 0;
      let to = Number.POSITIVE_INFINITY;
      const answer = () => {
        if (server.failWith !== null) return { data: null, error: { message: server.failWith } };
        const sorted = [...server.rows].sort((left, right) => {
          for (const [column, ascending] of orders) {
            const order = compare(left, right, column, ascending);
            if (order !== 0) return order;
          }
          return 0;
        });
        return { data: sorted.slice(from, Math.min(to + 1, from + CAP)), error: null };
      };
      const query = {
        select: () => query,
        eq: () => query,
        gte: () => query,
        order: (column: string, options?: { ascending?: boolean }) => {
          orders.push([column, options?.ascending ?? true]);
          return query;
        },
        limit: (count: number) => {
          to = from + count - 1;
          return query;
        },
        range: (first: number, last: number) => {
          from = first;
          to = last;
          return query;
        },
        // biome-ignore lint/suspicious/noThenProperty: a PostgREST builder is awaited
        then: (resolve: (value: unknown) => void) => resolve(answer()),
      };
      return query;
    },
  },
}));

const START = Date.parse('2026-11-01T00:00:00Z');
const at = (index: number) => new Date(START + index * 60_000).toISOString();
const COUNT = 2500;

beforeEach(() => {
  server.failWith = null;
  server.rows = [];
});

describe('fetchHistoryWindow', () => {
  it('keeps the newest reading when there are more than one response holds', async () => {
    server.rows = Array.from({ length: COUNT }, (_, index) => ({
      captured_at: at(index),
      power: index,
      kills: null,
      source_command: 'server.rank',
    }));
    const rows = await fetchHistoryWindow('p-1', 30, new Date(at(COUNT)));
    expect(rows).toHaveLength(COUNT);
    expect(powerDelta(rows, 30)).toMatchObject({
      change: COUNT - 1,
      from: at(0),
      to: at(COUNT - 1),
    });
  });

  it('throws when a page cannot be read', async () => {
    server.failWith = 'timeout';
    await expect(fetchHistoryWindow('p-1', 7, new Date(at(0)))).rejects.toThrow(
      'power history query failed: timeout',
    );
  });
});

describe('fetchHistory', () => {
  it('returns every capture once, oldest first, past one response', async () => {
    // Two per moment, so a page boundary can fall between rows with the same time.
    server.rows = Array.from({ length: COUNT }, (_, index) => ({
      snapshot_id: `s-${String(index).padStart(5, '0')}`,
      captured_at: at(Math.floor(index / 2)),
      power: index,
      kills: 0,
      member_rank: 3,
      presence_redacted: false,
      online_state: 'online',
    }));
    const rows = await fetchHistory('p-1');
    expect(new Set(rows.map((row) => row.snapshot_id)).size).toBe(COUNT);
    expect(rows[0]?.snapshot_id).toBe('s-00000');
    expect(rows[rows.length - 1]?.snapshot_id).toBe(`s-0${COUNT - 1}`);
  });

  it('throws when a page cannot be read', async () => {
    server.failWith = 'timeout';
    await expect(fetchHistory('p-1')).rejects.toThrow('history query failed: timeout');
  });
});
