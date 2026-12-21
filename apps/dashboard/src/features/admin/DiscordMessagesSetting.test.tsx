// Settings › Operations › Discord messages with its data layer mocked: what
// the screen sends to save, reset and test. What the database does with it
// (who may, what it renders) is 410's pgTAP test.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  rpc: vi.fn(),
  saved: [] as Record<string, unknown>[],
  testResult: 'sent',
  alliance: 'a1',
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
  const from = () => {
    const query = Promise.resolve({ data: mock.saved, error: null }) as Promise<unknown> &
      Record<string, unknown>;
    query.select = () => query;
    return query;
  };
  return {
    supabase: {
      from,
      rpc: (name: string, args?: Record<string, unknown>) => {
        mock.rpc(name, args);
        if (name === 'discord_message_catalog')
          return Promise.resolve({ data: catalog, error: null });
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

import { DiscordMessagesSetting } from './DiscordMessagesSetting';

function draw(client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  return render(
    <QueryClientProvider client={client}>
      <DiscordMessagesSetting />
    </QueryClientProvider>,
  );
}

function calls(name: string) {
  return mock.rpc.mock.calls.filter(([called]) => called === name).map(([, args]) => args);
}

beforeEach(() => {
  mock.rpc.mockClear();
  mock.saved = [];
  mock.testResult = 'sent';
  mock.alliance = 'a1';
});

describe('DiscordMessagesSetting', () => {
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
    const departures = await screen.findByRole('button', { name: /Departures/ });
    expect(departures.textContent).toContain('Customised');
    expect(screen.getByRole('button', { name: 'Notices' }).textContent).not.toContain('Customised');
  });

  it('saves the wording, the roles pasted as Discord copies them, and the mention', async () => {
    draw();
    fireEvent.click(await screen.findByRole('button', { name: /Departures/ }));
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: '{name} left' } });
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

  it('puts a placeholder where the cursor is', async () => {
    draw();
    fireEvent.click(await screen.findByRole('button', { name: /Departures/ }));
    const title = screen.getByLabelText('Title') as HTMLInputElement;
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
    fireEvent.click(await screen.findByRole('button', { name: /Departures/ }));
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Alpha draft' } });
    // Bravo's settings and catalog are cached, so nothing reloads on the switch.
    client.setQueryData(
      ['discord-message-catalog', 'a2'],
      client.getQueryData(['discord-message-catalog', 'a1']),
    );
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
    rerender(
      <QueryClientProvider client={client}>
        <DiscordMessagesSetting />
      </QueryClientProvider>,
    );
    await waitFor(() =>
      expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Bravo wording'),
    );
  });
});
