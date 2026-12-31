// The Alarms tab with its queries mocked: what a member reads, what an officer
// can do, and the warnings only an officer is shown.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { AlarmsPage } from './AlarmsPage';
import type { AlarmBoard, AlarmEntry, Delivery } from './alarmLogic';

const MIN = 60_000;
const HOUR = 60 * MIN;

const mock = vi.hoisted(() => ({
  role: 'member',
  entries: [] as unknown[],
  boards: [] as unknown[],
  boardsError: null as Error | null,
  deliveries: {} as Record<string, unknown[]> | undefined,
  deliveriesError: null as Error | null,
  channels: [] as string[],
  languages: [] as string[],
  routing: null as unknown,
  picks: [] as unknown[],
  hidden: [] as unknown[],
  orphaned: [] as string[],
  calls: [] as string[],
  inputs: {} as Record<string, unknown[]>,
}));

vi.mock('../../lib/supabase', () => ({ supabase: {} }));
vi.mock('../../lib/useSession', () => ({
  useSession: () => ({ data: { role: mock.role, email: null, userId: 'u-1', playerId: null } }),
}));
vi.mock('../../lib/permissions', async (original) => ({
  ...(await original<typeof import('../../lib/permissions')>()),
  usePermissions: () => ({
    data: {
      capabilities: [],
      grants: [
        { role: 'officer', capability: 'schedule.manage', allowed: true },
        { role: 'member', capability: 'schedule.view', allowed: true },
      ],
    },
  }),
}));
vi.mock('../../lib/channels', () => ({
  useChannelNames: () => ({ data: mock.channels }),
  useLanguageChannels: () => ({ data: mock.languages }),
}));
vi.mock('../../lib/useMyAlliances', () => ({
  useActiveAlliance: () => ({ active: null, alliances: [], switchTo: () => undefined }),
}));
vi.mock('./alarms', () => {
  const record = (name: string, input: unknown) => {
    mock.calls.push(name);
    mock.inputs[name] = [...(mock.inputs[name] ?? []), input];
  };
  const mutation = (name: string) => () => ({
    mutate: (input: unknown) => record(name, input),
    mutateAsync: async (input: unknown) => record(name, input),
    isPending: false,
    error: null,
    reset: () => undefined,
  });
  return {
    useAlarmEntries: () => ({ data: mock.entries, isPending: false, error: null }),
    useAlarmBoards: () => ({
      data: mock.boardsError === null ? mock.boards : undefined,
      isPending: false,
      error: mock.boardsError,
    }),
    useAlarmDeliveries: () => ({ data: mock.deliveries, error: mock.deliveriesError }),
    useGameEventsForServer: () => ({ data: [] }),
    useReminderRouting: () => ({ data: mock.routing }),
    useUnplacedPicks: () => ({ data: mock.picks }),
    useHiddenEntries: () => ({ data: mock.hidden }),
    useUnhideEntry: mutation('unhide'),
    useRestoreGameBoard: mutation('restore'),
    useOrphanedGameEntries: () => ({ data: mock.orphaned }),
    useSaveEntryAlarms: mutation('save'),
    useSendOnce: mutation('send'),
    useHideEntry: mutation('hide'),
    useReleaseEntryTimes: mutation('release'),
    useSaveBoard: mutation('save-board'),
    useSavePing: mutation('ping'),
    useWatchGameEvent: mutation('watch'),
    useCreateBoard: mutation('create-board'),
    useDeleteBoard: mutation('delete-board'),
    useAddEntry: mutation('add'),
    useEditEntry: mutation('edit'),
  };
});

const iso = (ms: number) => new Date(ms).toISOString();

function board(patch: Partial<AlarmBoard>): AlarmBoard {
  return {
    category: 'game_zombie_siege',
    label: 'Zombie Siege',
    kind: 'point',
    channel: null,
    pingRoleId: null,
    pingEveryone: false,
    pingRoster: true,
    startReminders: [720, 60, 5],
    closeReminders: [720, 60, 5],
    alarmOnOpen: true,
    messageTemplate: null,
    messageTranslations: {},
    activityId: null,
    activityStage: 'main',
    sortOrder: 10,
    ...patch,
  };
}

const step = (minutesBefore: number) => ({
  reminderId: `r-${minutesBefore}`,
  anchor: 'start' as const,
  minutesBefore,
  sendAt: null,
  enabled: true,
});

/** Three hours out: the 12 h alarm went out nine hours ago, 1 h and 5 m are ahead. */
function siege(): AlarmEntry {
  return {
    id: 'ev-siege',
    title: 'Zombie Siege',
    category: 'game_zombie_siege',
    startsAt: iso(Date.now() + 3 * HOUR),
    endsAt: null,
    source: 'captured',
    sourceKey: 'pick:siege:1',
    alarmMessage: 'Shields up before {start}',
    timesLocked: false,
    ping: null,
    steps: [step(720), step(60), step(5)],
  };
}

function sent(entry: AlarmEntry): Delivery {
  return {
    alarmStep: 'start:720',
    anchorAt: entry.startsAt,
    deliveredAt: iso(Date.now() - 9 * HOUR),
    expiredAt: null,
  };
}

/** Pick an option of the themed Select labelled `label`. */
function choose(label: string, option: string) {
  fireEvent.click(screen.getByLabelText(label));
  fireEvent.click(screen.getByRole('option', { name: option }));
}

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <AlarmsPage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  const entry = siege();
  mock.role = 'member';
  mock.entries = [entry];
  mock.boards = [board({})];
  mock.boardsError = null;
  mock.deliveries = { [entry.id]: [sent(entry)] };
  mock.deliveriesError = null;
  mock.languages = [];
  mock.channels = ['general'];
  mock.routing = { enabled: true, channel: 'general' };
  mock.picks = [];
  mock.hidden = [];
  mock.orphaned = [];
  mock.calls = [];
  mock.inputs = {};
});

afterEach(cleanup);

describe('AlarmsPage', () => {
  test('a member reads each alarm and cannot send or change anything', () => {
    renderPage();
    expect(screen.getByText('Zombie Siege', { selector: '.alarm-title' })).toBeTruthy();
    expect(screen.getByText('12h ✓ sent')).toBeTruthy();
    expect(screen.getByText('1h · pending')).toBeTruthy();
    expect(screen.getByText('5m · pending')).toBeTruthy();
    expect(screen.getByText('alliance pick')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send now' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Alarms and message/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add an entry' })).toBeNull();
    expect(screen.queryByText(/Nothing will be sent/)).toBeNull();
  });

  test('an officer sends now from an untouched panel without rewriting the message', async () => {
    mock.role = 'officer';
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: /Alarms and message/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Send now' }));
    // The cached message may be older than another officer's: not written back.
    await waitFor(() => expect(mock.calls).toEqual(['send']));
  });

  test('an officer who edited the message saves it before sending now', async () => {
    mock.role = 'officer';
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: /Alarms and message/ }));
    fireEvent.change(screen.getByLabelText("Message on this entry's alarms"), {
      target: { value: 'Rally at the gate {in}' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send now' }));
    await waitFor(() => expect(mock.calls).toEqual(['save', 'send']));
    expect(mock.inputs.save?.[0]).toMatchObject({ message: 'Rally at the gate {in}' });
  });

  test('saving a chip change does not write the cached message back', async () => {
    mock.role = 'officer';
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: /Alarms and message/ }));
    fireEvent.click(screen.getByRole('button', { name: '1h · pending' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mock.calls).toEqual(['save']));
    // The message on screen may be hours old; null means "not edited, leave it".
    expect(mock.inputs.save?.[0]).toMatchObject({ entryId: 'ev-siege', message: null });
    // Nor its ping: untouched, it is not in the write at all.
    expect(mock.inputs.save?.[0]).not.toHaveProperty('ping');
  });

  test('"back to board defaults" then Save leaves the message alone too', async () => {
    mock.role = 'officer';
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: /Alarms and message/ }));
    fireEvent.click(screen.getByRole('button', { name: '5m · pending' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back to board defaults' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mock.calls).toEqual(['save']));
    expect(mock.inputs.save?.[0]).toMatchObject({ message: null });
  });

  test('while the delivery state is loading, a due alarm is not called skipped', () => {
    mock.deliveries = undefined;
    renderPage();
    // 12 h before a start three hours away was due nine hours ago.
    expect(screen.getByText('12h · …')).toBeTruthy();
    expect(screen.queryByText(/skipped/)).toBeNull();
    expect(screen.getByText('1h · pending')).toBeTruthy();
  });

  test('a failed delivery read is said out loud, and the chips stay neutral', () => {
    mock.deliveries = undefined;
    mock.deliveriesError = new Error('400');
    renderPage();
    expect(screen.getByText(/could not be read/)).toBeTruthy();
    expect(screen.getByText('12h · …')).toBeTruthy();
    expect(screen.queryByText(/skipped/)).toBeNull();
  });

  test('a failed board read is an error, not "No boards yet."', () => {
    mock.role = 'officer';
    mock.boardsError = new Error('400');
    renderPage();
    const boards = screen.getByRole('region', { name: 'Boards' });
    expect(within(boards).getByText('The boards could not be read.')).toBeTruthy();
    expect(within(boards).queryByText('No boards yet.')).toBeNull();
  });

  test('an officer adds a board by name and kind', async () => {
    mock.role = 'officer';
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'New board' }));
    fireEvent.change(screen.getByLabelText('Board name'), { target: { value: 'Bear Hunt' } });
    fireEvent.click(screen.getByRole('radio', { name: /A window/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Add board' }));
    await waitFor(() => expect(mock.calls).toEqual(['create-board']));
    expect(mock.inputs['create-board']?.[0]).toEqual({
      label: 'Bear Hunt',
      kind: 'window',
      taken: ['game_zombie_siege'],
    });
  });

  test('deleting a board asks first, and says what happens to its entries', async () => {
    mock.role = 'officer';
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit: Zombie Siege' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete board' }));
    expect(mock.calls).toEqual([]);
    expect(
      screen.getByText(/keep their alarms; with no board, they go to the alliance/),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, delete' }));
    await waitFor(() => expect(mock.calls).toEqual(['delete-board']));
    expect(mock.inputs['delete-board']).toEqual(['game_zombie_siege']);
  });

  test('a watched game event is stopped, not "deleted"', () => {
    mock.role = 'officer';
    mock.boards = [
      board({ category: 'game_40748', label: 'Maple Isle Clash', activityId: '40748' }),
    ];
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit: Maple Isle Clash' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stop watching' }));
    expect(screen.getByRole('button', { name: 'Yes, stop watching' })).toBeTruthy();
    expect(mock.calls).toEqual([]);
  });

  test('a board has a message box per language channel, saved with the board (0467)', async () => {
    mock.role = 'officer';
    mock.languages = ['ko'];
    mock.boards = [board({ messageTemplate: 'Vote now', messageTranslations: { fr: 'Votez' } })];
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit: Zombie Siege' }));
    // French has no channel now, but what was written for it is not hidden.
    expect((screen.getByLabelText('Français') as HTMLTextAreaElement).value).toBe('Votez');
    expect(screen.queryByLabelText('Deutsch')).toBeNull();
    fireEvent.change(screen.getByLabelText('한국어'), { target: { value: '투표하세요' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mock.calls).toEqual(['save-board']));
    expect(mock.inputs['save-board']?.[0]).toMatchObject({
      messageTemplate: 'Vote now',
      messageTranslations: { fr: 'Votez', ko: '투표하세요' },
    });
  });

  test('without a language channel, no such box', () => {
    mock.role = 'officer';
    mock.boards = [board({})];
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit: Zombie Siege' }));
    expect(screen.queryByText('The message in other languages')).toBeNull();
  });

  test('"use for every board" sets only the ping on the other boards, in one call', async () => {
    mock.role = 'officer';
    mock.boards = [
      board({}),
      board({ category: 'game_bio_mutant', label: 'Frankie', messageTemplate: 'Theirs' }),
      board({ category: 'server_clash', label: 'Server Clash', channel: 'general' }),
    ];
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit: Zombie Siege' }));
    choose('Ping', 'A role');
    fireEvent.change(screen.getByLabelText('Role ID'), {
      target: { value: '123456789012345678' },
    });
    fireEvent.click(screen.getByLabelText('Use this ping for every board'));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mock.calls).toEqual(['save-board', 'ping']));
    // The whole-board save touched this board only; the others got the ping alone.
    expect(mock.inputs['save-board']).toHaveLength(1);
    expect(mock.inputs['save-board']?.[0]).toMatchObject({ category: 'game_zombie_siege' });
    expect(mock.inputs.ping).toEqual([
      {
        pingRoleId: '123456789012345678',
        pingEveryone: false,
        categories: ['game_bio_mutant', 'server_clash'],
      },
    ]);
  });

  test('a board can ping @everyone instead of a role', async () => {
    mock.role = 'officer';
    mock.boards = [board({ pingRoleId: '123456789012345678' })];
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit: Zombie Siege' }));
    choose('Ping', '@everyone');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mock.calls).toEqual(['save-board']));
    expect(mock.inputs['save-board']?.[0]).toMatchObject({
      pingRoleId: null,
      pingEveryone: true,
    });
  });

  test('the Black Gold battle board can stop mentioning the team (0408)', async () => {
    mock.role = 'officer';
    mock.boards = [board({ category: 'game_black_gold', label: 'Black Gold' })];
    renderPage();
    expect(screen.getByText(/mentions the team/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Edit: Black Gold' }));
    const roster = screen.getByLabelText("Mention the team's members") as HTMLInputElement;
    expect(roster.checked).toBe(true);
    fireEvent.click(roster);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mock.calls).toEqual(['save-board']));
    expect(mock.inputs['save-board']?.[0]).toMatchObject({
      category: 'game_black_gold',
      pingRoster: false,
    });
  });

  test('only the Black Gold battle board offers the team mention', () => {
    mock.role = 'officer';
    renderPage();
    expect(screen.queryByText(/mentions the team/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Edit: Zombie Siege' }));
    expect(screen.queryByLabelText("Mention the team's members")).toBeNull();
  });

  test('whom an entry pings is on its row', () => {
    mock.boards = [board({ pingEveryone: true })];
    renderPage();
    expect(screen.getByText('pings @everyone')).toBeTruthy();
  });

  test("an entry's own ping is saved with its alarms, and only when changed", async () => {
    mock.role = 'officer';
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: /Alarms and message/ }));
    choose('Ping', '@everyone');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mock.calls).toEqual(['save']));
    expect(mock.inputs.save?.[0]).toMatchObject({ entryId: 'ev-siege', ping: 'everyone' });
  });

  test('adding Server Clash names the entry and makes its board', async () => {
    mock.role = 'officer';
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Add an entry' }));
    choose('Game event', 'Server Clash');
    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Server Clash');
    expect(screen.getByLabelText('Board').textContent).toBe('Server Clash (new board)');
    choose('Ping', '@everyone');
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(mock.calls).toEqual(['add']));
    expect(mock.inputs.add?.[0]).toMatchObject({
      title: 'Server Clash',
      category: 'server-clash',
      ping: 'everyone',
      newBoard: { category: 'server-clash', label: 'Server Clash' },
    });
  });

  test('adding a game event the alliance has a board for uses that board', async () => {
    mock.role = 'officer';
    mock.boards = [board({}), board({ category: 'kill', label: 'Kill day' })];
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Add an entry' }));
    choose('Game event', 'Kill Day');
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(mock.calls).toEqual(['add']));
    expect(mock.inputs.add?.[0]).toMatchObject({ title: 'Kill Day', category: 'kill', ping: null });
    expect(mock.inputs.add?.[0]).not.toHaveProperty('newBoard');
  });

  test('the add form lists the game events, not the calendar', () => {
    mock.role = 'officer';
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Add an entry' }));
    fireEvent.click(screen.getByLabelText('Game event'));
    const names = screen.getAllByRole('option').map((option) => option.textContent);
    for (const name of ['Frankie', 'Black Gold', 'Kill Day', 'Arena', 'Capital Clash']) {
      expect(names).toContain(name);
    }
    expect(names).toContain('Server Clash');
    expect(names).toContain('Zombie Siege');
    expect(names).toContain('Season event');
  });

  test('a game board the picks made again is offered while its entries are off it', async () => {
    mock.role = 'officer';
    mock.boards = [board({}), board({ category: 'game_black_gold', label: 'Black Gold' })];
    mock.orphaned = ['black_gold:1:2026-12-13', 'black_gold:2:2026-12-13'];
    renderPage();
    const offered = screen.getByRole('group', { name: 'Game boards to restore' });
    expect(within(offered).getByText('board here · 2 entries off it')).toBeTruthy();
    fireEvent.click(within(offered).getByRole('button', { name: 'Restore: Black Gold' }));
    await waitFor(() => expect(mock.calls).toEqual(['restore']));
    expect(mock.inputs.restore?.[0]).toMatchObject({ category: 'game_black_gold' });
  });

  test('a deleted game board can be restored', async () => {
    mock.role = 'officer';
    renderPage();
    const missing = screen.getByRole('group', { name: 'Game boards to restore' });
    // Zombie Siege is there; the rest of the game's boards are not.
    expect(within(missing).queryByText('Zombie Siege')).toBeNull();
    fireEvent.click(within(missing).getByRole('button', { name: 'Restore: Black Gold' }));
    await waitFor(() => expect(mock.calls).toEqual(['restore']));
    expect(mock.inputs.restore?.[0]).toMatchObject({
      category: 'game_black_gold',
      sourceKeyPrefix: 'black_gold:',
    });
  });

  test('a hidden game entry can be shown again', async () => {
    mock.role = 'officer';
    mock.hidden = [{ id: 'ev-bg', title: 'Black Gold, team A', startsAt: iso(Date.now() + HOUR) }];
    renderPage();
    expect(screen.getByText('Hidden game entries (1)')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show again: Black Gold, team A' }));
    await waitFor(() => expect(mock.calls).toEqual(['unhide']));
    expect(mock.inputs.unhide).toEqual(['ev-bg']);
  });

  test('an officer is told a board on a switched-off channel sends nothing', () => {
    mock.role = 'officer';
    mock.boards = [board({ channel: 'alarm' })];
    renderPage();
    const boards = screen.getByRole('region', { name: 'Boards' });
    expect(within(boards).getByText(/Nothing will be sent/)).toBeTruthy();
  });

  test('picks the game could not place are listed', () => {
    mock.role = 'officer';
    mock.picks = [
      {
        id: 'p-1',
        eventKey: 'zombie_siege',
        slot: 1,
        startsAt: iso(Date.now() + 5 * HOUR),
        endsAt: null,
        capturedAt: iso(Date.now() - HOUR),
        serverId: 581,
      },
    ];
    renderPage();
    expect(
      screen.getByText('Picks the game reported that could not be tied to an alliance'),
    ).toBeTruthy();
    expect(screen.getByText(/zombie siege, slot 1/)).toBeTruthy();
  });
});
