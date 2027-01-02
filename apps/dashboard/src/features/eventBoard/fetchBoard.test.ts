import { afterEach, expect, it, vi } from 'vitest';
import { fetchEventBoard, foldEventBoard } from './data';

afterEach(() => {
  vi.unstubAllGlobals();
});

function page(offset: number, length: number, total: number | string = 1170) {
  const data = Array.from({ length }, (_, index) => {
    const row = index + offset;
    const day = new Date(Date.UTC(2026, 9, 5 + 7 * Math.floor(row / 90)));
    return {
      event_day: day.toISOString().slice(0, 10),
      round: 0,
      player_id: String(row % 90).padStart(3, '0'),
      game_uid: 1000 + (row % 90),
      current_name: `Player ${row % 90}`,
      member_rank: 2,
      attended: true,
      score: 50,
      damage: null,
    };
  });
  return new Response(JSON.stringify(data), {
    status: 206,
    headers: {
      'Content-Type': 'application/json',
      'Content-Range': length
        ? `${[offset, offset + length - 1].join('-')}/${total}`
        : `*/${total}`,
    },
  });
}

it('keeps the newest event when 90 players attend 13 weeks and applies the selected days to both requests', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(page(0, 1000)).mockResolvedValueOnce(page(1000, 170));
  vi.stubGlobal('fetch', fetch);
  const report = foldEventBoard(
    await fetchEventBoard('frankie', { first: '2026-10-05', last: '2026-12-28' }),
  );
  expect(fetch).toHaveBeenCalledTimes(2);
  for (const [i, args] of fetch.mock.calls.entries()) {
    const url = new URL(args[0]);
    expect(url.pathname).toMatch(/rpc\/event_board$/);
    expect(url.searchParams.getAll('event_day')).toEqual(['gte.2026-10-05', 'lte.2026-12-28']);
    expect(url.searchParams.get('order')).toBe('event_day.asc,round.asc,player_id.asc');
    expect(url.searchParams.get('offset')).toBe(String(i * 1000));
    expect(new Headers(args[1].headers).get('prefer')).toContain('count=exact');
  }
  expect(report.days).toHaveLength(13);
  expect(report.events.at(-1)).toMatchObject({ day: '2026-12-28', present: 90, unknown: 0 });
  expect(report.events.at(-2)).toMatchObject({ present: 90, unknown: 0 });
});

it('continues after a smaller server cap and stops on the exact count', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(page(0, 500, 1000))
    .mockResolvedValueOnce(page(500, 500, 1000));
  vi.stubGlobal('fetch', fetch);
  expect(await fetchEventBoard('capital_clash')).toHaveLength(1000);
  expect(new URL(fetch.mock.calls[1]?.[0]).searchParams.get('offset')).toBe('500');
});

it.each([
  ['duplicate', () => page(0, 170)],
  ['short', () => page(1000, 0)],
  ['missing count', () => page(1000, 170, '*')],
  ['changing count', () => page(1000, 160, 1160)],
  ['request error', () => new Response('denied', { status: 403 })],
] as const)('refuses partial results on a %s page', async (_case, broken) => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValueOnce(page(0, 1000)).mockResolvedValueOnce(broken()),
  );
  await expect(fetchEventBoard('frankie')).rejects.toThrow();
});
