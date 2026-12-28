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
vi.mock('../../lib/gameIcons', () => ({ useIcons: () => ({ data: undefined }) }));
vi.mock('../account/push', () => ({
  PUSH_QUERY: ['my-push-status'],
  fetchPushStatus: () => Promise.resolve(mock.push),
  pushSupport: () => 'ready',
  testPush: () => Promise.resolve('queued'),
  enablePush: () => {
    mock.calls.push(['enablePush', null]);
    return Promise.resolve('on');
  },
}));
vi.mock('../../lib/useSession', () => ({ useSession: () => ({ data: { userId: 'me' } }) }));

import { KillDayPage } from './KillDayPage';

const minutes = (n: number) => Math.floor(Date.now() / 1000) + n * 60;
const iso = (n: number) => new Date(minutes(n) * 1000).toISOString();
// Odd uids of this size are the ones a number would round.
const UID = '9423000000000';
// biome-ignore format: one line per half of the array
const row = (
  uid: number, name: string, shield: number | null, moved: number | null = null,
  { code = 'THR', marked = false, player = null, inScan = true }:
    { code?: string | null; marked?: boolean; player?: string | null; inScan?: boolean } = {},
) => [
  `${UID}${uid}`, 566, uid, 7, name, 25, code, uid * 1e6, minutes(-2), shield, null, moved,
  ...(moved === null ? [null, null, null] : [566, 900, 901]), marked, player, inScan,
];
const PLAYER = '11111111-1111-4111-8111-111111111101';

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
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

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
    const servers = within(screen.getByRole('tablist', { name: 'Duel opponents' }));
    expect(servers.getByRole('tab', { selected: true }).textContent).toBe('#580 → #566 [THR]');
    expect(mock.calls).toContainEqual(['kill_day_radar', { p_server_id: 566 }]);
    expect(names()).toEqual(['Carol', 'Bob', 'Alice']);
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
    expect(names()).toEqual(['Alice']);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Shielded (1)' }));
    expect(names()).toEqual(['Bob']);
    fireEvent.click(screen.getByRole('button', { name: 'All (3)' }));
    fireEvent.click(within(screen.getByRole('table')).getByRole('button', { name: /^Power/ }));
    fireEvent.click(within(screen.getByRole('table')).getByRole('button', { name: /^Power/ }));
    expect(names()).toEqual(['Alice', 'Bob', 'Carol']);
  });

  it('puts the mark first, opens a known player, and lights up whom we face', async () => {
    mock.answers.kill_day_radar = {
      data: [
        row(11, 'Alice', null, null, { player: PLAYER }),
        row(12, 'Bob', null, null, { code: 'BIG' }),
        row(13, 'Loner', null, null, { code: null }),
        row(14, 'Gone', null, null, { marked: true, inScan: false }),
      ],
      error: null,
    };
    draw();
    await screen.findByText('Alice');
    expect(screen.getAllByRole('columnheader')[0]?.textContent).toContain('Mark');
    expect(names()).toEqual(['Bob', 'Alice']);
    expect(screen.getByRole('link', { name: 'Alice' }).getAttribute('href')).toBe(
      `#/player/${PLAYER}`,
    );
    expect(screen.queryByRole('link', { name: 'Bob' })).toBeNull();
    const lit = [...document.querySelectorAll('.kill-day__rival td.label')];
    expect(lit.map((cell) => cell.textContent)).toEqual(['Alice']);

    fireEvent.change(screen.getByRole('combobox', { name: 'Alliance' }), {
      target: { value: 'BIG' },
    });
    expect(names()).toEqual(['Bob']);
    fireEvent.change(screen.getByRole('combobox', { name: 'Alliance' }), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Marked (1)' }));
    expect(names()).toEqual(['GoneNot in the latest scan']);
  });

  it('asks for a scan, says it is waiting, and only while a collector listens', async () => {
    const day = mock.answers.kill_day_status as { data: { targets: object[] } };
    const status = (over: object, on: boolean) => ({
      data: {
        ...day.data,
        scan_on_request: on,
        targets: day.data.targets.map((target) => ({ ...target, ...over })),
      },
      error: null,
    });
    const button = () => screen.findByRole('button', { name: 'Scan #566 now' });

    mock.answers.kill_day_status = status({}, false);
    draw();
    expect((await button()).hasAttribute('disabled')).toBe(true);
    expect(screen.getByText('The collector is not taking scan requests right now.')).toBeTruthy();
    cleanup();

    mock.answers.kill_day_status = status({}, true);
    mock.answers.ask_kill_day_scan = { data: { answer: 'asked', retry_at: null }, error: null };
    draw();
    const live = await button();
    const open = { scan_asked_at: iso(-0.1), scan_state: 'open', scan_mine: true };
    mock.answers.kill_day_status = status(open, true);
    fireEvent.click(live);
    await screen.findByText(/^Scan asked for .* You get an alert when it is done\.$/);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mock.calls).toContainEqual(['ask_kill_day_scan', { p_server_id: 566 }]);
    expect((await button()).hasAttribute('disabled')).toBe(true);
    cleanup();

    mock.answers.kill_day_status = status({ ...open, scan_mine: false }, true);
    draw();
    await screen.findByText(/^A scan was asked for /);
    expect((await button()).hasAttribute('disabled')).toBe(false);
    cleanup();

    mock.answers.kill_day_status = status({ scan_asked_at: iso(-25), scan_state: 'missed' }, true);
    draw();
    await screen.findByText(/did not happen. Ask again.$/);
    expect((await button()).hasAttribute('disabled')).toBe(false);
  });

  it('asks by the old name while the database is older', async () => {
    const day = mock.answers.kill_day_status as { data: object };
    mock.answers.kill_day_status = { data: { ...day.data, scan_on_request: true }, error: null };
    mock.answers.ask_kill_day_scan = { data: null, error: { message: 'no', code: 'PGRST202' } };
    mock.answers.request_kill_day_scan = { data: 'fresh', error: null };
    draw();
    // Nor is there another server to pick.
    await screen.findByText('Alice');
    expect(screen.queryByRole('tab', { name: 'Another server' })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Scan #566 now' }));
    await screen.findByText('The map was scanned less than 5 minutes ago.');
  });

  it('offers alerts to one who asks for a scan without them, until told not to', async () => {
    const day = mock.answers.kill_day_status as { data: object };
    mock.answers.kill_day_status = { data: { ...day.data, scan_on_request: true }, error: null };
    mock.answers.ask_kill_day_scan = { data: { answer: 'asked', retry_at: null }, error: null };
    mock.push = { on: false, muted: [] };
    const ask = async () =>
      fireEvent.click(await screen.findByRole('button', { name: 'Scan #566 now' }));
    draw();
    await screen.findByText(/^Alerts are off on this device/);
    await ask();
    await screen.findByRole('heading', { name: 'Turn on alerts on this device?' });
    fireEvent.click(screen.getByRole('button', { name: 'Get alerts on this device' }));
    await screen.findByText('On for this device.');
    expect(mock.calls).toContainEqual(['enablePush', null]);
    cleanup();

    draw();
    await screen.findByText(/^Alerts are off on this device/);
    await ask();
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    mock.calls = [];
    await ask();
    await waitFor(() => expect(mock.calls.length).toBeGreaterThan(1));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows a shield with the age of the sighting, and sets an alarm on its loss', async () => {
    mock.answers.kill_day_alarms = { data: [], error: null };
    mock.answers.set_kill_day_alarm = { data: 'on', error: null };
    mock.answers.kill_day_radar = {
      data: [row(11, 'Alice', null), row(12, 'Bob', minutes(20)), row(13, 'Late', minutes(9000))],
      error: null,
    };
    draw();
    const bell = await screen.findByRole('button', {
      name: 'Alarm for Bob losing its shield',
    });
    // No end anywhere: the one the map carries is not the real one.
    expect(screen.getAllByText('Shielded')).toHaveLength(2);
    expect(screen.getAllByText('· seen 2m ago')).toHaveLength(2);
    expect(screen.queryByText(/ left$/)).toBeNull();
    // None on Alice, who has no shield.
    expect(screen.getAllByRole('button', { name: /losing its shield$/ })).toHaveLength(2);
    expect(bell.getAttribute('aria-pressed')).toBe('false');
    mock.answers.kill_day_alarms = { data: [`${UID}12`], error: null };
    fireEvent.click(bell);
    await screen.findByText('Alarm set: when a later scan sees [THR] Bob without its shield.');
    expect(mock.calls).toContainEqual([
      'set_kill_day_alarm',
      { p_game_uid: `${UID}12`, p_on: true, p_late: true },
    ]);
    await waitFor(() => expect(bell.getAttribute('aria-pressed')).toBe('true'));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(bell);
    await waitFor(() =>
      expect(mock.calls).toContainEqual([
        'set_kill_day_alarm',
        { p_game_uid: `${UID}12`, p_on: false, p_late: true },
      ]),
    );
  });

  it('keeps an alarm within reach once its base has left the list', async () => {
    mock.answers.kill_day_alarms = { data: [`${UID}12`], error: null };
    mock.answers.set_kill_day_alarm = { data: 'off', error: null };
    const gone = row(12, 'Bob', null);
    gone[17] = false;
    mock.answers.kill_day_radar = { data: [row(11, 'Alice', null), gone], error: null };
    draw();
    await screen.findByText('Alice');
    expect(screen.queryByText('Bob')).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Alarm on (1)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Alarm for Bob losing its shield' }));
    await waitFor(() =>
      expect(mock.calls).toContainEqual([
        'set_kill_day_alarm',
        { p_game_uid: `${UID}12`, p_on: false, p_late: true },
      ]),
    );
  });

  it('draws the filtered bases on the map, and the one tapped below it', async () => {
    draw();
    await screen.findByText('Alice');
    fireEvent.click(screen.getByRole('tab', { name: 'Map' }));
    expect(document.querySelectorAll('.atlas-dot')).toHaveLength(3);
    expect(screen.queryByRole('table')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Bob' }));
    expect(names()).toEqual(['Bob']);
    fireEvent.click(screen.getByRole('button', { name: 'Alert me about Bob' }));
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Alert me about Bob' }).getAttribute('aria-pressed'),
      ).toBe('true'),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Shielded (1)' }));
    expect(document.querySelectorAll('.atlas-dot')).toHaveLength(1);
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

describe('another server', () => {
  const status = (over: object = {}) => {
    mock.answers.kill_day_status = {
      data: {
        home_servers: [],
        targets: [],
        scan_on_request: true,
        servers: [566, 570, 571],
        starts_at: iso(-60),
        ends_at: iso(600),
        ...over,
      },
      error: null,
    };
  };
  const server = (over: object = {}) => {
    mock.answers.kill_day_server = {
      data: { server_id: 570, asked: false, seen_at: null, scan_state: null, ...over },
      error: null,
    };
  };
  const pick = async (id = '570') =>
    fireEvent.change(await screen.findByRole('combobox', { name: 'Your opponent’s server' }), {
      target: { value: id },
    });
  const button = () => screen.findByRole('button', { name: 'Scan #570 now' });
  const refuse = async (answer: string, minute: number | null) => {
    mock.answers.ask_kill_day_scan = {
      data: { answer, retry_at: minute === null ? null : iso(minute) },
      error: null,
    };
    fireEvent.click(await button());
  };
  beforeEach(() => {
    status();
    server();
  });

  it('is all a community account has: a server to pick, a scan, then its bases', async () => {
    draw();
    await screen.findByText(/^Choose the server you face/);
    expect(screen.queryByRole('tablist', { name: 'Duel opponents' })).toBeNull();
    await pick();
    await screen.findByText(/^Ask for a scan on the kill day to see the bases of #570/);
    expect(mock.calls).toContainEqual(['kill_day_server', { p_server_id: 570 }]);
    expect(mock.calls.some(([name]) => name === 'kill_day_radar')).toBe(false);

    mock.answers.ask_kill_day_scan = { data: { answer: 'asked', retry_at: null }, error: null };
    server({ asked: true, scan_state: 'open', scan_asked_at: iso(0), scan_mine: true });
    fireEvent.click(await button());
    await screen.findByText(/this can take up to an hour\. You get an alert when it is done\.$/);
    expect(mock.calls).toContainEqual(['ask_kill_day_scan', { p_server_id: 570 }]);
    await screen.findByText('Alice');
    expect(mock.calls).toContainEqual(['kill_day_radar', { p_server_id: 570 }]);
    expect(screen.getAllByRole('button', { name: /^Scan #/ })).toHaveLength(1);
    cleanup();

    draw();
    // The choice is kept on the device.
    await screen.findByText('Alice');
  });

  it('keeps nothing of the server picked before', async () => {
    server({ asked: true });
    draw();
    await pick();
    await screen.findByText('Alice');
    mock.answers.kill_day_server = {
      data: { server_id: 571, asked: true, seen_at: null, scan_state: null },
      error: null,
    };
    await pick('571');
    await screen.findByRole('button', { name: 'Scan #571 now' });
    await pick('570');
    await button();
    expect(screen.getAllByRole('button', { name: /^Scan #/ })).toHaveLength(1);
  });

  it('is a tab of its own for a member', async () => {
    status({ home_servers: [579, 580] });
    draw();
    fireEvent.click(await screen.findByRole('tab', { name: 'Another server' }));
    await pick();
    await button();
    fireEvent.click(screen.getByRole('tab', { name: '#580 → ?' }));
    expect(screen.getByText(/Not known yet whom #580 faces/)).toBeTruthy();
  });

  it('says before the kill day when it opens', async () => {
    status({ starts_at: iso(600), ends_at: iso(2000) });
    draw();
    await pick();
    await screen.findByText(/^Another server can be scanned on the kill day only, from .+\.$/);
    expect((await button()).hasAttribute('disabled')).toBe(true);
  });

  it.each([
    ['fresh', /^This map was scanned less than 15 minutes ago\. Ask again at \d/],
    ['too_soon', /^You asked for a scan a short while ago\. You can ask for another at \d/],
    ['busy', /^Every scan of this hour is taken\. The next can be asked for at \d/],
    ['failed', /^The collector could not scan #570\. You can ask again at \d/],
  ])('says why it refused and when to come back: %s', async (answer, text) => {
    draw();
    await pick();
    await refuse(answer, 12);
    await screen.findByText(text);
  });

  it('says that a server cannot be scanned, and that a try failed', async () => {
    draw();
    await pick();
    await refuse('not_there', null);
    await screen.findByText('#570 cannot be scanned.');
    cleanup();
    server({
      asked: true,
      scan_state: 'failed',
      scan_asked_at: iso(-20),
      scan_retry_at: iso(50),
    });
    draw();
    await screen.findByText(/^The collector could not scan #570/);
    expect((await button()).hasAttribute('disabled')).toBe(true);
    cleanup();
    server({ asked: true, scan_state: 'failed', scan_asked_at: iso(-70), scan_retry_at: iso(-1) });
    draw();
    expect((await button()).hasAttribute('disabled')).toBe(false);
  });

  it('says so at once when requests stopped being taken', async () => {
    draw();
    await pick();
    await button();
    status({ scan_on_request: false });
    await refuse('off', null);
    await screen.findByText('The collector is not taking scan requests right now.');
  });

  it('forgets a server that is no longer on the list', async () => {
    window.localStorage.setItem('dw-kill-day-server', '590');
    draw();
    await screen.findByText(/^Choose the server you face/);
    expect(mock.calls.some(([name]) => name === 'kill_day_server')).toBe(false);
  });
});
