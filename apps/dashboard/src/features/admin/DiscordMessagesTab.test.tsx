// Settings › Operations › Discord, Messages tab, with its data layer mocked:
// what the screen sends to save, reset, test and route a message, and who may
// do which. What the database does with it (who may, what it renders) is
// 410's pgTAP test; who may read the routing and webhooks is 44's.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  rpc: vi.fn(),
  saved: [] as Record<string, unknown>[],
  routing: {} as Record<string, unknown>,
  channels: [] as Record<string, unknown>[],
  outbox: [] as Record<string, unknown>[],
  languages: [] as { language: string }[],
  testResult: 'sent',
  alliance: 'a1',
  role: 'officer',
  grants: [] as { role: string; capability: string; allowed: boolean }[],
  directory: null as Record<string, unknown> | null,
}));

vi.mock('../../lib/supabase', () => {
  const catalog = [
    {
      event: 'notices',
      sender: 'collector',
      placeholders: ['title', 'body', 'text', 'link'],
      sample_title: 'Bear hunt tonight',
      sample_body: 'Gather at 20:00.',
      sort_order: 10,
    },
    {
      event: 'departures',
      sender: 'collector',
      placeholders: ['title', 'body', 'name', 'alliance', 'last_seen', 'power'],
      sample_title: 'Member left the alliance',
      sample_body: '**Ann** is no longer in the alliance roster.',
      sort_order: 40,
    },
  ];
  const from = (table: string) => {
    const rows =
      table === 'discord_message_settings'
        ? mock.saved
        : table === 'notification_channels'
          ? mock.channels
          : table === 'notification_outbox'
            ? mock.outbox
            : table === 'notification_channel_names'
              ? mock.languages
              : [];
    const query = Promise.resolve({ data: rows, error: null }) as Promise<unknown> &
      Record<string, unknown>;
    query.select = () => query;
    query.order = () => query;
    query.limit = () => query;
    query.not = () => query;
    return query;
  };
  return {
    supabase: {
      from,
      rpc: (name: string, args?: Record<string, unknown>) => {
        mock.rpc(name, args);
        if (name === 'discord_message_catalog')
          return Promise.resolve({ data: catalog, error: null });
        if (name === 'alliance_setting')
          return Promise.resolve({ data: mock.routing, error: null });
        if (name === 'discord_directory') {
          return Promise.resolve({ data: mock.directory, error: null });
        }
        if (name === 'send_discord_message_test') {
          return Promise.resolve({ data: mock.testResult, error: null });
        }
        if (name === 'preview_discord_message') {
          return Promise.resolve({
            data: {
              embeds: [{ title: args?.p_title_template || 'Member left the alliance' }],
              allowed_mentions: { parse: [] },
            },
            error: null,
          });
        }
        return Promise.resolve({ data: null, error: null });
      },
    },
  };
});
vi.mock('../../lib/useMyAlliances', () => ({
  useActiveAlliance: () => ({
    active: {
      alliance_id: mock.alliance,
      name: 'Alpha',
      code: 'A',
      server_id: 580,
      role: 'officer',
    },
    alliances: [],
    switchTo: () => undefined,
  }),
}));
vi.mock('../../lib/useSession', () => ({
  useSession: () => ({ data: { role: mock.role, email: 'someone@test.invalid' } }),
}));
vi.mock('../../lib/permissions', async (original) => ({
  ...(await original<typeof import('../../lib/permissions')>()),
  usePermissions: () => ({ data: { grants: mock.grants, capabilities: [] } }),
}));
vi.mock('../../lib/trackedServers', () => ({ useTrackedServers: () => [580, 581] }));

import { DiscordSettings } from './DiscordSettings';

function tree(client: QueryClient) {
  return (
    <QueryClientProvider client={client}>
      <DiscordSettings />
    </QueryClientProvider>
  );
}

function draw(client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  return render(tree(client));
}

function calls(name: string) {
  return mock.rpc.mock.calls.filter(([called]) => called === name).map(([, args]) => args);
}

const WORDING = { capability: 'discord.messages', allowed: true };

beforeEach(() => {
  window.location.hash = '#/admin/operations/discord';
  mock.rpc.mockClear();
  mock.saved = [];
  mock.routing = {};
  mock.channels = [];
  mock.languages = [];
  mock.outbox = [];
  mock.testResult = 'sent';
  mock.alliance = 'a1';
  mock.role = 'officer';
  mock.grants = [
    { role: 'officer', ...WORDING },
    { role: 'admin', ...WORDING },
  ];
  mock.directory = null;
});

describe('the Messages tab, wording', () => {
  it('lists the messages by group and marks the ones already worded', async () => {
    mock.saved = [
      {
        event: 'departures',
        title_template: '{name} left',
        body_template: null,
        mention_roles: [],
        mention_everyone: false,
        color: null,
        username: null,
        avatar_url: null,
        updated_at: '2026-12-21T00:00:00Z',
      },
    ];
    draw();
    const departures = await screen.findByRole('button', { name: /^Departures/ });
    expect(departures.textContent).toContain('Customised');
    expect(screen.getByRole('button', { name: /^Notices/ }).textContent).not.toContain(
      'Customised',
    );
  });

  it('saves the wording, the roles pasted as Discord copies them, and the mention', async () => {
    draw();
    fireEvent.click(await screen.findByRole('button', { name: /^Departures/ }));
    fireEvent.change(await screen.findByLabelText('Title'), {
      target: { value: '{name} left' },
    });
    fireEvent.change(screen.getByLabelText('Add a role'), {
      target: { value: '<@&300000000000000001> nope' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(screen.getByText('Not a role: nope')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('@everyone'));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(calls('save_discord_message')).toHaveLength(1));
    expect(calls('save_discord_message')[0]).toEqual({
      p_event: 'departures',
      p_title_template: '{name} left',
      p_body_template: '',
      p_mention_roles: ['300000000000000001'],
      p_mention_everyone: true,
      p_color: null,
      p_username: '',
      p_avatar_url: '',
    });
    expect(await screen.findByText('Saved.')).toBeTruthy();
  });

  it('picks roles by name once the bot has read the server, and names them in chips', async () => {
    mock.directory = {
      bot: true,
      guild: { id: '411000000000000100', name: 'CBFW Discord' },
      roles: [
        { id: '411000000000000301', name: 'R4', color: 0, position: 3, managed: false },
        { id: '411000000000000303', name: 'darkwar', color: 0, position: 2, managed: true },
        { id: '411000000000000302', name: 'Member', color: 0, position: 1, managed: false },
      ],
      channels: [],
      webhooks: {},
      problem: null,
      error: null,
      asked_at: new Date().toISOString(),
      read_at: new Date().toISOString(),
      pending: false,
      invite_url: null,
      creates: [],
    };
    draw();
    fireEvent.click(await screen.findByRole('button', { name: /^Departures/ }));
    fireEvent.click(await screen.findByLabelText('Add a role'));
    expect(screen.queryByRole('option', { name: '@darkwar' })).toBeNull();
    fireEvent.click(screen.getByRole('option', { name: '@R4' }));
    expect(screen.getByRole('button', { name: 'Stop mentioning role R4' })).toBeTruthy();
    expect(screen.getByText(/Roles and channels of CBFW Discord/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls('save_discord_message')).toHaveLength(1));
    expect(calls('save_discord_message')[0]).toMatchObject({
      p_mention_roles: ['411000000000000301'],
    });
    // The ID still has a way in, for a role the bot cannot see.
    fireEvent.click(screen.getByRole('button', { name: 'Paste a role ID instead' }));
    expect(screen.getByLabelText('Paste a role')).toBeTruthy();
  });

  it('puts a placeholder where the cursor is', async () => {
    draw();
    fireEvent.click(await screen.findByRole('button', { name: /^Departures/ }));
    const title = (await screen.findByLabelText('Title')) as HTMLInputElement;
    fireEvent.change(title, { target: { value: 'Gone: ' } });
    fireEvent.focus(title);
    title.setSelectionRange(6, 6);
    fireEvent.click(screen.getByRole('button', { name: '{name}' }));
    expect(title.value).toBe('Gone: {name}');
  });

  it('asks before putting a worded message back, and saves it blank', async () => {
    mock.saved = [
      {
        event: 'notices',
        title_template: 'x',
        body_template: null,
        mention_roles: [],
        mention_everyone: true,
        color: 255,
        username: null,
        avatar_url: null,
        updated_at: '2026-12-21T00:00:00Z',
      },
    ];
    const confirm = vi
      .spyOn(window, 'confirm')
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true);
    draw();
    const reset = await screen.findByRole('button', { name: 'Back to the original wording' });
    fireEvent.click(reset);
    expect(calls('save_discord_message')).toHaveLength(0);
    fireEvent.click(reset);
    await waitFor(() => expect(calls('save_discord_message')).toHaveLength(1));
    expect(calls('save_discord_message')[0]).toMatchObject({
      p_event: 'notices',
      p_title_template: '',
      p_mention_everyone: false,
      p_color: null,
    });
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it('says what became of a test', async () => {
    mock.testResult = 'off';
    draw();
    fireEvent.click(await screen.findByRole('button', { name: 'Send a test' }));
    expect(await screen.findByText(/switched off or has no channel/)).toBeTruthy();
    expect(calls('send_discord_message_test')[0]).toEqual({ p_event: 'notices' });
  });

  it('switching to an alliance already loaded shows that alliance’s wording, not the draft', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { rerender } = draw(client);
    fireEvent.click(await screen.findByRole('button', { name: /^Departures/ }));
    fireEvent.change(await screen.findByLabelText('Title'), {
      target: { value: 'Alpha draft' },
    });
    // Bravo's settings, catalog and routing are cached, so nothing reloads.
    for (const key of ['discord-message-catalog', 'discord-routing']) {
      client.setQueryData([key, 'a2'], client.getQueryData([key, 'a1']));
    }
    client.setQueryData(
      ['discord-message-settings', 'a2'],
      [
        {
          event: 'departures',
          title_template: 'Bravo wording',
          body_template: null,
          mention_roles: [],
          mention_everyone: false,
          color: null,
          username: null,
          avatar_url: null,
          updated_at: '2026-12-21T00:00:00Z',
        },
      ],
    );
    mock.alliance = 'a2';
    rerender(tree(client));
    await waitFor(() =>
      expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Bravo wording'),
    );
  });

  it('opens the message the address names', async () => {
    window.location.hash = '#/admin/operations/discord?m=departures';
    draw();
    expect(await screen.findByRole('heading', { name: 'Departures' })).toBeTruthy();
  });
});

describe('the Messages tab, delivery', () => {
  it('beside each message, says where it goes, that it is off, or that it has no channel', async () => {
    mock.routing = {
      notices: { channel: 'reports', enabled: true },
      departures: { channel: '', enabled: true },
    };
    draw();
    expect((await screen.findByRole('button', { name: /^Notices/ })).textContent).toContain(
      'reports',
    );
    expect(screen.getByRole('button', { name: /^Departures/ }).textContent).toContain('No channel');
    expect(screen.getByRole('button', { name: /^Guides/ }).textContent).toContain('Off');
  });

  it('an officer reads where a message goes and cannot change it', async () => {
    mock.routing = { notices: { channel: 'reports', enabled: true } };
    draw();
    const delivery = await screen.findByRole('group', { name: 'Delivery' });
    expect(within(delivery).getByText(/On, posting to reports\./)).toBeTruthy();
    expect(within(delivery).getByText('Only an admin changes where a message goes.')).toBeTruthy();
    expect(within(delivery).queryByRole('checkbox')).toBeNull();
    // An officer cannot read the webhooks, so the screen does not ask.
    expect(screen.queryByRole('tab', { name: 'Channels' })).toBeNull();
  });

  it('an admin picks the channel, which switches the message on, and the rest of the routing stays', async () => {
    mock.role = 'admin';
    mock.routing = {
      notices: { channel: '', enabled: false },
      guides: { channel: 'reports', enabled: true },
    };
    mock.channels = [
      {
        channel: 'reports',
        webhook_url: 'https://discord.com/api/webhooks/1/x',
        enabled: true,
        language: null,
        last_delivered_at: null,
        last_error: null,
      },
      {
        channel: 'alerts-ko',
        webhook_url: 'https://discord.com/api/webhooks/2/x',
        enabled: true,
        language: 'ko',
        last_delivered_at: null,
        last_error: null,
      },
    ];
    draw();
    fireEvent.click(await screen.findByLabelText('Channel for Notices'));
    // A language's channel gets every alert already (0468).
    expect(screen.queryByRole('option', { name: 'alerts-ko' })).toBeNull();
    fireEvent.click(screen.getByRole('option', { name: 'reports' }));
    await waitFor(() => expect(calls('save_alliance_setting')).toHaveLength(1));
    expect(calls('save_alliance_setting')[0]).toEqual({
      p_key: 'discord_notifications',
      p_value: {
        notices: { channel: 'reports', enabled: true },
        guides: { channel: 'reports', enabled: true },
      },
    });
  });

  it('the when-it-is-sent note is folded away until asked for', async () => {
    draw();
    const summary = await screen.findByText('When it is sent');
    const details = summary.closest('details') as HTMLDetailsElement;
    expect(details.open).toBe(false);
  });

  it('calendar reminders are routed here and worded on their boards', async () => {
    mock.role = 'admin';
    window.location.hash = '#/admin/operations/discord?m=schedule_reminder';
    draw();
    expect(await screen.findByLabelText('Channel for Calendar reminders')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open the alarm boards' }).getAttribute('href')).toBe(
      '#/alarms',
    );
    expect(screen.queryByLabelText('Title')).toBeNull();
  });

  it('an admin without the wording permission still routes every message', async () => {
    mock.role = 'admin';
    mock.grants = [{ role: 'officer', ...WORDING }];
    draw();
    expect(await screen.findByLabelText('Channel for Notices')).toBeTruthy();
    expect(screen.getByText(/needs the “Word Discord messages” permission/)).toBeTruthy();
    expect(calls('discord_message_catalog')).toHaveLength(0);
  });
});

describe('the tabs', () => {
  it('an admin gets Messages, Channels and Log, and the address picks one', async () => {
    mock.role = 'admin';
    window.location.hash = '#/admin/operations/discord?tab=log';
    draw();
    const tabs = await screen.findAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Messages', 'Channels', 'Log']);
    expect(screen.getByRole('tab', { name: 'Log' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.click(screen.getByRole('tab', { name: 'Channels' }));
    expect(window.location.hash).toBe('#/admin/operations/discord?tab=channels');
  });

  it('an officer asking for the log gets the messages', async () => {
    window.location.hash = '#/admin/operations/discord?tab=log';
    draw();
    expect(await screen.findByRole('button', { name: /^Notices/ })).toBeTruthy();
    expect(screen.queryByRole('tablist')).toBeNull();
  });
});

describe('the preview language (0468)', () => {
  it('is offered only for the languages that have a channel', async () => {
    draw();
    await screen.findByText('Preview');
    expect(screen.queryByLabelText('Preview language')).toBeNull();
  });

  it('asks for the English message until another language is picked', async () => {
    mock.languages = [{ language: 'ko' }];
    draw();
    fireEvent.click(await screen.findByLabelText('Preview language'));
    expect(calls('preview_discord_message')[0]).not.toHaveProperty('p_language');
    expect(screen.queryByRole('option', { name: 'Deutsch' })).toBeNull();
    fireEvent.click(screen.getByRole('option', { name: '한국어' }));
    await waitFor(() =>
      expect(calls('preview_discord_message').at(-1)).toMatchObject({ p_language: 'ko' }),
    );
    expect(screen.getByText(/posted as written in every language/)).toBeTruthy();
  });
});
