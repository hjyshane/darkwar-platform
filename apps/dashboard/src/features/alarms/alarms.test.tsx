// The Alarms tab's writes and one read, against a supabase stand-in that
// records every call in the chain: which table, which filters, which payload.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, test, vi } from 'vitest';

type Op = [method: string, args: unknown[]];

// `vi.hoisted` because `vi.mock` is lifted above the imports.
const db = vi.hoisted(() => {
  const calls: Array<{ table: string; ops: Op[] }> = [];
  // `rpcError` answers RPCs alone, so a table write can fail while one succeeds.
  const state = { data: [] as unknown, error: null as unknown, rpcError: null as unknown };
  function from(table: string) {
    const entry = { table, ops: [] as Op[] };
    calls.push(entry);
    // Every method returns the chain; awaiting it gives the canned answer.
    const chain: object = new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === 'then') {
            return (resolve: (v: unknown) => void) =>
              resolve({ data: state.data, error: state.error });
          }
          return (...args: unknown[]) => {
            entry.ops.push([String(prop), args]);
            return chain;
          };
        },
      },
    );
    return chain;
  }
  // An RPC is recorded as a call on `rpc:<name>` with its arguments.
  function rpc(name: string, args: unknown) {
    calls.push({ table: `rpc:${name}`, ops: [['args', [args]]] });
    return Promise.resolve({ data: state.data, error: state.rpcError });
  }
  return { calls, state, from, rpc };
});

vi.mock('../../lib/supabase', () => ({ supabase: { from: db.from, rpc: db.rpc } }));

import type { AlarmStep } from './alarmLogic';
import {
  useAddEntry,
  useCreateBoard,
  useDeleteBoard,
  useEditEntry,
  useRestoreGameBoard,
  useSaveBoard,
  useSaveEntryAlarms,
  useSavePing,
  useUnplacedPicks,
} from './alarms';
import { GAME_BOARDS, GAME_EVENTS } from './gameEvents';

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const ops = (table: string) => db.calls.filter((c) => c.table === table).map((c) => c.ops);
const step = (minutesBefore: number, enabled = true): AlarmStep => ({
  reminderId: `r-${minutesBefore}`,
  anchor: 'start',
  minutesBefore,
  sendAt: null,
  enabled,
});

beforeEach(() => {
  db.calls.length = 0;
  db.state.data = [];
  db.state.error = null;
  db.state.rpcError = null;
});

describe('useSaveEntryAlarms', () => {
  test('a step change alone leaves the saved message alone', async () => {
    const { result } = renderHook(() => useSaveEntryAlarms(), { wrapper });
    await act(() =>
      result.current.mutateAsync({
        entryId: 'ev-1',
        message: null,
        current: [step(60)],
        desired: [step(60, false)],
      }),
    );
    // Another officer's message, saved since this page loaded, stays.
    expect(ops('schedule_events')).toEqual([]);
    expect(ops('schedule_reminders')).toEqual([
      [
        ['update', [{ enabled: false }]],
        ['eq', ['schedule_event_id', 'ev-1']],
        ['eq', ['reminder_id', 'r-60']],
      ],
    ]);
  });

  test('an edited message is written, filtered to its entry', async () => {
    const { result } = renderHook(() => useSaveEntryAlarms(), { wrapper });
    await act(() =>
      result.current.mutateAsync({
        entryId: 'ev-1',
        message: '  Rally {in}  ',
        current: [step(60)],
        desired: [step(60)],
      }),
    );
    expect(ops('schedule_events')).toEqual([
      [
        ['update', [{ alarm_message: 'Rally {in}' }]],
        ['eq', ['schedule_event_id', 'ev-1']],
      ],
    ]);
  });
});

describe("an entry's ping (0380)", () => {
  test('a changed ping alone is written, with the message left alone', async () => {
    const { result } = renderHook(() => useSaveEntryAlarms(), { wrapper });
    await act(() =>
      result.current.mutateAsync({
        entryId: 'ev-1',
        message: null,
        ping: 'everyone',
        current: [step(60)],
        desired: [step(60)],
      }),
    );
    expect(ops('schedule_events')).toEqual([
      [
        ['update', [{ ping: 'everyone' }]],
        ['eq', ['schedule_event_id', 'ev-1']],
      ],
    ]);
  });

  test('back to the board is a null ping, in the same write as the message', async () => {
    const { result } = renderHook(() => useSaveEntryAlarms(), { wrapper });
    await act(() =>
      result.current.mutateAsync({
        entryId: 'ev-1',
        message: 'Go',
        ping: null,
        current: [],
        desired: [],
      }),
    );
    expect(ops('schedule_events')[0]?.[0]).toEqual([
      'update',
      [{ alarm_message: 'Go', ping: null }],
    ]);
  });

  test("a board's save carries whether it mentions the team (0408)", async () => {
    const { result } = renderHook(() => useSaveBoard(), { wrapper });
    await act(() =>
      result.current.mutateAsync({
        category: 'game_black_gold',
        kind: 'point',
        channel: null,
        pingRoleId: null,
        pingEveryone: false,
        pingRoster: false,
        startReminders: [720, 60, 5],
        closeReminders: [],
        alarmOnOpen: true,
        messageTemplate: null,
        messageTranslations: { ko: ' 투표하세요 ', fr: '  ' },
      }),
    );
    const [update] = ops('schedule_categories')[0] ?? [];
    expect(update?.[0]).toBe('update');
    expect(update?.[1][0]).toMatchObject({
      ping_roster: false,
      // Trimmed, and a blank box is left out (0467).
      message_translations: { ko: '투표하세요' },
    });
  });

  test('"use for every board" writes the role and @everyone together', async () => {
    const { result } = renderHook(() => useSavePing(), { wrapper });
    await act(() =>
      result.current.mutateAsync({ pingRoleId: null, pingEveryone: true, categories: ['a', 'b'] }),
    );
    expect(ops('schedule_categories')).toEqual([
      [
        ['update', [{ ping_role_id: null, ping_everyone: true }]],
        ['in', ['category', ['a', 'b']]],
      ],
    ]);
  });
});

describe('game events', () => {
  const future = new Date(Date.now() + 3_600_000).toISOString();

  test("an event's missing board is made BEFORE the entry, so the entry gets its steps", async () => {
    const serverClash = GAME_EVENTS.find((event) => event.key === 'server_clash');
    const { result } = renderHook(() => useAddEntry(), { wrapper });
    await act(() =>
      result.current.mutateAsync({
        title: 'Server Clash',
        startsAt: future,
        endsAt: null,
        category: 'server-clash',
        ping: 'everyone',
        ...(serverClash === undefined ? {} : { newBoard: serverClash.board }),
      }),
    );
    expect(db.calls.map((call) => call.table)).toEqual(['schedule_categories', 'schedule_events']);
    expect(ops('schedule_categories')[0]).toEqual([
      ['insert', [{ category: 'server-clash', label: 'Server Clash', kind: 'point' }]],
    ]);
    expect(ops('schedule_events')[0]?.[0]?.[1][0]).toMatchObject({
      title: 'Server Clash',
      category: 'server-clash',
      ping: 'everyone',
      source: 'manual',
    });
  });

  test('restoring a calendar board follows its activity, then the database takes back its entries', async () => {
    const roster = GAME_BOARDS.find((seed) => seed.category === 'game_black_gold_roster');
    if (roster === undefined) {
      throw new Error('no roster board');
    }
    const { result } = renderHook(() => useRestoreGameBoard(), { wrapper });
    await act(() => result.current.mutateAsync(roster));
    expect(ops('schedule_categories')[0]).toEqual([
      [
        'insert',
        [
          {
            category: 'game_black_gold_roster',
            label: 'Black Gold roster selection',
            kind: 'window',
            start_reminders: [],
            activity_id: '80002',
            activity_stage: 'roster',
            sort_order: 100,
          },
        ],
      ],
    ]);
    // Board first, then 0380's function: never an UPDATE of category from
    // here, which would re-seed every entry's steps from the board (0322).
    expect(db.calls.map((call) => call.table)).toEqual([
      'schedule_categories',
      'rpc:reattach_alarm_entries',
    ]);
    expect(ops('rpc:reattach_alarm_entries')[0]).toEqual([
      ['args', [{ p_category: 'game_black_gold_roster' }]],
    ]);
    expect(ops('schedule_events')).toEqual([]);
  });

  test('a board the game already made again is still asked to take back its entries', async () => {
    const blackGold = GAME_BOARDS.find((seed) => seed.category === 'game_black_gold');
    if (blackGold === undefined) {
      throw new Error('no Black Gold board');
    }
    // The insert meets the board the pick trigger re-made: a duplicate, not a
    // failure. The entries are still put back.
    db.state.error = { code: '23505', message: 'duplicate key' };
    const { result } = renderHook(() => useRestoreGameBoard(), { wrapper });
    await act(() => result.current.mutateAsync(blackGold));
    expect(db.calls.map((call) => call.table)).toEqual([
      'schedule_categories',
      'rpc:reattach_alarm_entries',
    ]);
  });
});

describe('boards', () => {
  test('a new board takes a key derived from its label, free in the alliance', async () => {
    const { result } = renderHook(() => useCreateBoard(), { wrapper });
    await act(() =>
      result.current.mutateAsync({ label: ' Bear Hunt ', kind: 'point', taken: ['bear-hunt'] }),
    );
    // A point board's steps are the column defaults: not sent.
    expect(ops('schedule_categories')).toEqual([
      [['insert', [{ category: 'bear-hunt-2', label: 'Bear Hunt', kind: 'point' }]]],
    ]);
  });

  test('a new window board has no countdown to its opening', async () => {
    const { result } = renderHook(() => useCreateBoard(), { wrapper });
    await act(() => result.current.mutateAsync({ label: 'Sign-up', kind: 'window', taken: [] }));
    expect(ops('schedule_categories')[0]).toEqual([
      ['insert', [{ category: 'sign-up', label: 'Sign-up', kind: 'window', start_reminders: [] }]],
    ]);
  });

  test('a board needs a name', async () => {
    const { result } = renderHook(() => useCreateBoard(), { wrapper });
    await expect(
      act(() => result.current.mutateAsync({ label: '   ', kind: 'point', taken: [] })),
    ).rejects.toThrow(/name/);
    expect(db.calls).toEqual([]);
  });

  test('deleting a board names it in the filter', async () => {
    const { result } = renderHook(() => useDeleteBoard(), { wrapper });
    await act(() => result.current.mutateAsync('bear-hunt'));
    expect(ops('schedule_categories')).toEqual([
      [
        ['delete', []],
        ['eq', ['category', 'bear-hunt']],
      ],
    ]);
  });
});

describe('useUnplacedPicks', () => {
  test("filters by the alliance's server in the query, not after the row cap", async () => {
    const { result } = renderHook(() => useUnplacedPicks(581), { wrapper });
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(ops('alliance_event_times')[0]).toContainEqual([
      'eq',
      ['collected_from_server_id', 581],
    ]);
  });

  test("leaves out other alliances' city declarations", async () => {
    const { result } = renderHook(() => useUnplacedPicks(581), { wrapper });
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(ops('alliance_event_times')[0]).toContainEqual(['neq', ['event_key', 'city_war']]);
  });

  test('with the server unknown, every unplaced pick is asked for', async () => {
    const { result } = renderHook(() => useUnplacedPicks(null), { wrapper });
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(ops('alliance_event_times')[0]?.some(([method]) => method === 'eq')).toBe(false);
  });
});

describe('useEditEntry', () => {
  const draft = {
    title: 'Black Gold roster selection',
    startsAt: new Date(Date.now() + 3_600_000).toISOString(),
    endsAt: new Date(Date.now() + 7_200_000).toISOString(),
  };

  test('a game entry gets its times locked and keeps its title', async () => {
    const { result } = renderHook(() => useEditEntry(), { wrapper });
    await act(() =>
      result.current.mutateAsync({ ...draft, entry: { id: 'e1', source: 'captured' } }),
    );
    const [update] = ops('schedule_events')[0] ?? [];
    expect(update?.[0]).toBe('update');
    expect(update?.[1][0]).toEqual({
      times_locked: true,
      starts_at: draft.startsAt,
      ends_at: draft.endsAt,
    });
  });

  test('a manual entry changes its title and times, with no lock', async () => {
    const { result } = renderHook(() => useEditEntry(), { wrapper });
    await act(() =>
      result.current.mutateAsync({ ...draft, entry: { id: 'e2', source: 'manual' } }),
    );
    const [update] = ops('schedule_events')[0] ?? [];
    expect(update?.[1][0]).toEqual({
      title: draft.title,
      starts_at: draft.startsAt,
      ends_at: draft.endsAt,
    });
  });
});
