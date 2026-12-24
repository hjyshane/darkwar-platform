// The Kill day radar: a tab per server of ours, search, chips, marking a base,
// copying a coordinate, and saying plainly what is not known.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  answers: {} as Record<
    string,
    { data: unknown; error: { message: string; code?: string } | null }
  >,
  calls: [] as [string, unknown][],
  push: null as { on: boolean; muted?: string[] } | null,
}));

vi.mock('../../lib/supabase', () => ({
  supabase: {
    rpc: (name: string, args: unknown) => {
      mock.calls.push([name, args]);
      return Promise.resolve(mock.answers[name] ?? { data: null, error: null });
    },
  },
}));
vi.mock('../../lib/useMyAlliances', () => ({
  useActiveAlliance: () => ({ active: { server_id: 580 }, alliances: [], switchTo: () => {} }),
}));
vi.mock('../account/push', () => ({
  PUSH_QUERY: ['my-push-status'],
  fetchPushStatus: () => Promise.resolve(mock.push),
}));

import { KillDayPage } from './KillDayPage';

const minutes = (n: number) => Math.floor(Date.now() / 1000) + n * 60;
const iso = (n: number) => new Date(minutes(n) * 1000).toISOString();
// Odd uids of this size are the ones a number would round.
const UID = '9423000000000';
// biome-ignore format: one line per half of the array
const row = (uid: number, name: string, shield: number | null, moved: number | null = null) => [
  `${UID}${uid}`, 566, uid, 7, name, 25, 'THR', uid * 1e6, minutes(-2), shield, null, moved,
  ...(moved === null ? [null, null, null] : [566, 900, 901]), false,
];

beforeEach(() => {
  mock.calls = [];
  mock.push = { on: true, muted: [] };
  mock.answers = {
    kill_day_status: {
      data: {
        home_servers: [579, 580],
        targets: [
          {
            home_server_id: 580,
            server_id: 566,
            home_code: 'OUR',
            opponent_code: 'THR',
            starts_at: iso(-60),
            ends_at: iso(600),
            seen_at: iso(-2),
          },
        ],
      },
      error: null,
    },
    kill_day_radar: {
      data: [
        row(11, 'Alice', null),
        row(12, 'Bob', minutes(20)),
        row(13, 'Carol', null, minutes(-5)),
      ],
      error: null,
    },
    set_kill_day_watch: { data: 'on', error: null },
  };
});
afterEach(cleanup);

function draw() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <KillDayPage />
    </QueryClientProvider>,
  );
}
const names = () =>
  [...document.querySelectorAll('tbody td.label')].map((cell) => cell.textContent);

describe('KillDayPage', () => {
  it('opens on the reader’s own server and lists the opponent’s bases', async () => {
    draw();
    await screen.findByText('Alice');
    expect(screen.getByRole('tab', { selected: true }).textContent).toBe('#580 → #566 [THR]');
    expect(mock.calls).toContainEqual(['kill_day_radar', { p_server_id: 566 }]);
    expect(names()).toEqual(['[THR] Carol', '[THR] Bob', '[THR] Alice']);
    expect(screen.queryByText(/Alerts are off/)).toBeNull();
  });

  it('says that an opponent is not known yet', async () => {
    draw();
    await screen.findByText('Alice');
    fireEvent.click(screen.getByRole('tab', { name: '#579 → ?' }));
    expect(screen.getByText(/Not known yet whom #579 faces/)).toBeTruthy();
  });

  it('searches, filters and sorts', async () => {
    draw();
    await screen.findByText('Alice');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'ali' } });
    expect(names()).toEqual(['[THR] Alice']);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Shielded (1)' }));
    expect(names()).toEqual(['[THR] Bob']);
    fireEvent.click(screen.getByRole('button', { name: 'All (3)' }));
    fireEvent.click(within(screen.getByRole('table')).getByRole('button', { name: /^Power/ }));
    fireEvent.click(within(screen.getByRole('table')).getByRole('button', { name: /^Power/ }));
    expect(names()).toEqual(['[THR] Alice', '[THR] Bob', '[THR] Carol']);
  });

  it('shows where a moved base stood before', async () => {
    draw();
    await screen.findByText('Alice');
    expect(screen.getByText('Moved 5m ago').textContent).toBe('Moved 5m ago from X:900 Y:901');
  });

  it('marks a base, and says so when the list is full', async () => {
    draw();
    await screen.findByText('Alice');
    fireEvent.click(screen.getByRole('button', { name: 'Alert me about Alice' }));
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Alert me about Alice' }).getAttribute('aria-pressed'),
      ).toBe('true'),
    );
    expect(mock.calls).toContainEqual([
      'set_kill_day_watch',
      { p_game_uid: `${UID}11`, p_on: true },
    ]);
    mock.answers.set_kill_day_watch = { data: 'full', error: null };
    fireEvent.click(screen.getByRole('button', { name: 'Alert me about Bob' }));
    await screen.findByText('50 bases are marked already. Unmark one first.');
  });

  it('copies the coordinate the way the game chat links it', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...window.navigator, clipboard: { writeText } });
    draw();
    await screen.findByText('Alice');
    fireEvent.click(screen.getByRole('button', { name: 'X:11 Y:7' }));
    await screen.findByText('Copied #566[X:11 Y:7]');
    expect(writeText).toHaveBeenCalledWith('#566[X:11 Y:7]');
    vi.unstubAllGlobals();
  });

  it('tells a member whose alerts are off that marks will not reach them', async () => {
    mock.push = { on: false };
    draw();
    await screen.findByText(/Alerts are off on this device/);
  });

  it('stands on its own before the database part is applied', async () => {
    mock.answers.kill_day_status = { data: null, error: { message: 'no', code: 'PGRST202' } };
    draw();
    await screen.findByText('This page is not switched on yet.');
  });

  it('shows nothing of it to an account the database does not answer', async () => {
    mock.answers.kill_day_status = { data: null, error: null };
    draw();
    await screen.findByText('This page is for members of the alliance.');
  });
});
