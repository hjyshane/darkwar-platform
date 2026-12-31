// Settings › Operations › Discord, Channels tab: the webhooks, each with the
// Discord channel it posts into (0411) and the messages that use it; a new one
// picked from the server and made by the bot, or pasted; removing one asks
// first. What the database does with it is 411's pgTAP test.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  rpc: vi.fn(),
  upsert: vi.fn(),
  remove: vi.fn(),
  directory: null as Record<string, unknown> | null,
  channels: [] as Record<string, unknown>[],
  // What notification_channels holds from the second read on: a row saved
  // after the screen first read the list.
  channelsLater: null as Record<string, unknown>[] | null,
  channelReads: 0,
  routing: {} as Record<string, unknown>,
  alliance: 'a1',
}));

vi.mock('../../lib/supabase', () => {
  const from = (table: string) => {
    let rows: Record<string, unknown>[] = [];
    if (table === 'notification_channels') {
      mock.channelReads += 1;
      rows = mock.channelReads > 1 && mock.channelsLater ? mock.channelsLater : mock.channels;
    }
    const query = Promise.resolve({ data: rows, error: null }) as Promise<unknown> &
      Record<string, unknown>;
    query.select = () => query;
    query.order = () => query;
    query.limit = () => query;
    query.upsert = (row: unknown) => {
      mock.upsert(table, row);
      return Promise.resolve({ error: null });
    };
    query.delete = () => ({
      eq: (_column: string, value: unknown) => {
        mock.remove(table, value);
        return Promise.resolve({ error: null });
      },
    });
    return query;
  };
  return {
    supabase: {
      from,
      rpc: (name: string, args?: Record<string, unknown>) => {
        mock.rpc(name, args);
        if (name === 'discord_directory') {
          return Promise.resolve({ data: mock.directory, error: null });
        }
        if (name === 'create_discord_webhook') {
          return Promise.resolve({ data: 'sent', error: null });
        }
        if (name === 'alliance_setting')
          return Promise.resolve({ data: mock.routing, error: null });
        return Promise.resolve({ data: null, error: null });
      },
    },
  };
});
vi.mock('../../lib/trackedServers', () => ({ useTrackedServers: () => [] }));
vi.mock('../../lib/useMyAlliances', () => ({
  useActiveAlliance: () => ({
    active: { alliance_id: mock.alliance },
    alliances: [],
    switchTo: () => {},
  }),
}));
vi.mock('../../lib/useSession', () => ({
  useSession: () => ({ data: { role: 'admin', email: 'admin@test.invalid' } }),
}));
vi.mock('../../lib/permissions', async (original) => ({
  ...(await original<typeof import('../../lib/permissions')>()),
  usePermissions: () => ({
    data: {
      grants: [{ role: 'admin', capability: 'discord.messages', allowed: true }],
      capabilities: [],
    },
  }),
}));

import { DiscordSettings } from './DiscordSettings';

const DIRECTORY = {
  bot: true,
  guild: { id: '411000000000000100', name: 'CBFW Discord' },
  roles: [],
  channels: [
    { id: '411000000000000200', name: 'ALERTS', type: 4, parent_id: null, position: 0 },
    {
      id: '411000000000000201',
      name: 'Kill Day',
      type: 0,
      parent_id: '411000000000000200',
      position: 1,
    },
    { id: '411000000000000202', name: 'news', type: 5, parent_id: null, position: 2 },
  ],
  webhooks: { reports: '411000000000000202' },
  problem: null,
  error: null,
  asked_at: new Date().toISOString(),
  read_at: new Date().toISOString(),
  pending: false,
  invite_url: 'https://discord.com/oauth2/authorize?client_id=1',
  creates: [] as Record<string, unknown>[],
};

const channel = (name: string) => ({
  channel: name,
  webhook_url: `https://discord.com/api/webhooks/1/${name}`,
  enabled: true,
  language: null as string | null,
  last_delivered_at: null,
  last_error: null,
});

function draw() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = () => (
    <QueryClientProvider client={client}>
      <DiscordSettings />
    </QueryClientProvider>
  );
  const view = render(tree());
  return { ...view, redraw: () => view.rerender(tree()) };
}

const refreshes = () =>
  mock.rpc.mock.calls.filter(([name]) => name === 'refresh_discord_directory');

beforeEach(() => {
  window.location.hash = '#/admin/operations/discord?tab=channels';
  mock.rpc.mockClear();
  mock.upsert.mockClear();
  mock.remove.mockClear();
  mock.alliance = 'a1';
  mock.directory = { ...DIRECTORY, creates: [] };
  mock.channels = [channel('reports')];
  mock.channelsLater = null;
  mock.channelReads = 0;
  mock.routing = {};
});

describe('the Channels tab', () => {
  it('says which Discord channel each saved channel posts into', async () => {
    draw();
    expect(await screen.findByText('#news')).toBeTruthy();
  });

  it('says which messages use each channel, switched on or not', async () => {
    mock.channels = [channel('reports'), channel('spare')];
    mock.routing = {
      departures: { channel: 'reports', enabled: true },
      notices: { channel: 'reports', enabled: false },
    };
    draw();
    const reports = (await screen.findByText('reports')).closest('tr') as HTMLElement;
    expect(within(reports).getByText('Departures, Notices')).toBeTruthy();
    const spare = screen.getByText('spare').closest('tr') as HTMLElement;
    expect(within(spare).getByText('nothing')).toBeTruthy();
  });

  it('sorts and searches the channels', async () => {
    mock.channels = [channel('alpha'), channel('bravo'), channel('charlie')];
    draw();
    await screen.findByText('alpha');
    const names = () =>
      screen
        .getAllByRole('row')
        .slice(1)
        .map((row) => row.querySelector('td')?.textContent);
    expect(names()).toEqual(['alpha', 'bravo', 'charlie']);
    fireEvent.click(screen.getByRole('button', { name: /^Channel/ }));
    expect(names()).toEqual(['charlie', 'bravo', 'alpha']);
    fireEvent.change(screen.getByPlaceholderText('Search channels'), {
      target: { value: 'bra' },
    });
    expect(names()).toEqual(['bravo']);
  });

  it('asks before removing a channel, naming the messages that would stop', async () => {
    mock.routing = { departures: { channel: 'reports', enabled: true } };
    const confirm = vi
      .spyOn(window, 'confirm')
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true);
    draw();
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    expect(confirm.mock.calls[0]?.[0]).toMatch(/Remove reports\?/);
    expect(confirm.mock.calls[0]?.[0]).toMatch(
      /send nothing until they get another channel: Departures/,
    );
    expect(mock.remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() =>
      expect(mock.remove).toHaveBeenCalledWith('notification_channels', 'reports'),
    );
  });

  it('makes a webhook in a picked channel under a name suggested from it', async () => {
    draw();
    fireEvent.click(await screen.findByLabelText('Discord channel'));
    fireEvent.click(screen.getByRole('option', { name: 'ALERTS › #Kill Day' }));
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('kill-day');
    fireEvent.click(screen.getByRole('button', { name: 'Make the webhook' }));
    await waitFor(() =>
      expect(mock.rpc).toHaveBeenCalledWith('create_discord_webhook', {
        p_channel: 'kill-day',
        p_discord_channel: '411000000000000201',
      }),
    );
    expect(await screen.findByText('Asking Discord for a webhook in #Kill Day…')).toBeTruthy();
  });

  it('reports the webhook once Discord has made it', async () => {
    mock.directory = {
      ...DIRECTORY,
      creates: [
        {
          channel: 'kill-day',
          discord_channel: '411000000000000201',
          sent_at: '2026-12-21T12:00:00Z',
          done: true,
          error: null,
        },
      ],
    };
    draw();
    expect(
      await screen.findByText(/Saved kill-day: the bot made its webhook in #Kill Day/),
    ).toBeTruthy();
  });

  it('reads the channel list again once the webhook is made, so its row can be used at once', async () => {
    mock.directory = {
      ...DIRECTORY,
      webhooks: { ...DIRECTORY.webhooks, 'kill-day': '411000000000000201' },
      creates: [
        {
          channel: 'kill-day',
          discord_channel: '411000000000000201',
          sent_at: '2026-12-21T12:00:00Z',
          done: true,
          error: null,
        },
      ],
    };
    mock.channelsLater = [channel('reports'), channel('kill-day')];
    draw();
    await screen.findByText(/Saved kill-day/);
    const table = await screen.findByRole('table');
    expect(await within(table).findByText('kill-day')).toBeTruthy();
    expect(mock.channelReads).toBeGreaterThan(1);
  });

  it('when the bot lacks the permission, says so and links to fix it', async () => {
    mock.directory = {
      ...DIRECTORY,
      creates: [
        {
          channel: 'kill-day',
          discord_channel: '411000000000000201',
          sent_at: '2026-12-21T12:00:00Z',
          done: true,
          error:
            'The bot is missing a permission there (403). It needs View Channels and Manage Webhooks.',
        },
      ],
    };
    draw();
    expect(await screen.findByText(/No webhook for kill-day: The bot is missing/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Give the bot Manage Webhooks' })).toBeTruthy();
  });

  it('without a server to list, keeps the pasted webhook URL', async () => {
    mock.directory = { ...DIRECTORY, guild: null, channels: [], problem: 'no-webhook' };
    draw();
    expect(await screen.findByLabelText('Webhook URL')).toBeTruthy();
    expect(screen.queryByLabelText('Discord channel')).toBeNull();
  });

  it('reads the server again as soon as the first webhook is saved', async () => {
    mock.directory = { ...DIRECTORY, guild: null, channels: [], problem: 'no-webhook' };
    draw();
    // Opening the screen asks once: a webhook may have been saved elsewhere.
    await waitFor(() => expect(refreshes()).toHaveLength(1));
    fireEvent.change(await screen.findByLabelText('Webhook URL'), {
      target: { value: 'https://discord.com/api/webhooks/2/y' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mock.upsert).toHaveBeenCalled());
    await waitFor(() => expect(refreshes()).toHaveLength(2));
  });

  it('does not save a pasted webhook over a language’s channel (0468)', async () => {
    mock.directory = { ...DIRECTORY, guild: null, channels: [], problem: 'no-webhook' };
    mock.channels = [{ ...channel('reports'), language: 'fr' }];
    draw();
    fireEvent.change(await screen.findByLabelText('Webhook URL'), {
      target: { value: 'https://discord.com/api/webhooks/2/y' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('That name or language already has a channel.')).toBeTruthy();
    expect(mock.upsert).not.toHaveBeenCalled();
  });

  it('refuses a URL that is not a Discord webhook before saving anything', async () => {
    mock.directory = { ...DIRECTORY, guild: null, channels: [], problem: 'no-webhook' };
    draw();
    fireEvent.change(await screen.findByLabelText('Webhook URL'), {
      target: { value: 'https://example.com/hook' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/does not look like a Discord webhook URL/)).toBeTruthy();
    expect(mock.upsert).not.toHaveBeenCalled();
  });

  it('reports the newest webhook result: a retry that worked beats the failure before it', async () => {
    mock.directory = {
      ...DIRECTORY,
      creates: [
        {
          channel: 'kill-day',
          discord_channel: '411000000000000201',
          sent_at: '2026-12-21T12:05:00Z',
          done: true,
          error: null,
        },
        {
          channel: 'kill-day',
          discord_channel: '411000000000000201',
          sent_at: '2026-12-21T12:00:00Z',
          done: true,
          error: 'The bot is missing a permission there (403).',
        },
      ],
    };
    draw();
    expect(
      await screen.findByText(/Saved kill-day: the bot made its webhook in #Kill Day/),
    ).toBeTruthy();
    expect(screen.queryByText(/No webhook for kill-day/)).toBeNull();
    expect(screen.queryByRole('link', { name: 'Give the bot Manage Webhooks' })).toBeNull();
  });

  it('switching alliance on the open screen reads the new alliance’s server too', async () => {
    mock.directory = { ...DIRECTORY, asked_at: null };
    const view = draw();
    await waitFor(() => expect(refreshes()).toHaveLength(1));
    mock.alliance = 'a2';
    view.redraw();
    await waitFor(() => expect(refreshes()).toHaveLength(2));
  });
});
