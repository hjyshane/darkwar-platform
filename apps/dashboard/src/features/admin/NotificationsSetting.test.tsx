// Settings › Operations › Discord notifications, the part 0411 added: a
// channel picked from the alliance's Discord server, the bot making its
// webhook, and each saved channel saying which Discord channel it posts into.
// What the database does with it is 411's pgTAP test.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  rpc: vi.fn(),
  directory: null as Record<string, unknown> | null,
  channels: [] as Record<string, unknown>[],
}));

vi.mock('../../lib/supabase', () => {
  const from = (table: string) => {
    const rows = table === 'notification_channels' ? mock.channels : [];
    const query = Promise.resolve({ data: rows, error: null }) as Promise<unknown> &
      Record<string, unknown>;
    query.select = () => query;
    query.order = () => query;
    query.limit = () => query;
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
        if (name === 'alliance_setting') return Promise.resolve({ data: {}, error: null });
        return Promise.resolve({ data: null, error: null });
      },
    },
  };
});
vi.mock('../../lib/trackedServers', () => ({ useTrackedServers: () => [] }));
vi.mock('../../lib/useMyAlliances', () => ({
  useActiveAlliance: () => ({ active: { alliance_id: 'a1' }, alliances: [], switchTo: () => {} }),
}));

import { NotificationsSetting } from './NotificationsSetting';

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

function draw() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <NotificationsSetting />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mock.rpc.mockClear();
  mock.directory = { ...DIRECTORY, creates: [] };
  mock.channels = [
    {
      channel: 'reports',
      webhook_url: 'https://discord.com/api/webhooks/1/x',
      enabled: true,
      last_delivered_at: null,
      last_error: null,
    },
  ];
});

describe('NotificationsSetting with the bot', () => {
  it('says which Discord channel each saved channel posts into', async () => {
    draw();
    expect(await screen.findByText('#news')).toBeTruthy();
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
});
