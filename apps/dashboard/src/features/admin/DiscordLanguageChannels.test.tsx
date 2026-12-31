// Settings › Operations › Discord, Channels tab: one Discord channel per
// language (0468). What the screen asks for when one is added, tested or
// removed; what the database does with it is 468's pgTAP test.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DiscordDirectory } from '../../lib/discordDirectory';
import type { Channel } from './discordDelivery';

const mock = vi.hoisted(() => ({
  rpc: vi.fn(),
  insert: vi.fn(),
  remove: vi.fn(),
  testResult: 'sent',
  insertError: null as { code: string; message: string } | null,
}));

vi.mock('../../lib/supabase', () => ({
  supabase: {
    from: () => ({
      insert: (row: unknown) => {
        mock.insert(row);
        return Promise.resolve({ error: mock.insertError });
      },
      delete: () => ({
        eq: (_column: string, value: unknown) => {
          mock.remove(value);
          return Promise.resolve({ error: null });
        },
      }),
    }),
    rpc: (name: string, args?: unknown) => {
      mock.rpc(name, args);
      return Promise.resolve({
        data: name === 'send_language_channel_test' ? mock.testResult : 'sent',
        error: null,
      });
    },
  },
}));
vi.mock('../../lib/useMyAlliances', () => ({
  useActiveAlliance: () => ({ active: { alliance_id: 'a1' }, alliances: [], switchTo: () => {} }),
}));

import { DiscordLanguageChannels } from './DiscordLanguageChannels';

const channel = (name: string, language: string | null): Channel => ({
  channel: name,
  webhook_url: `https://discord.com/api/webhooks/1/${name}`,
  enabled: true,
  language,
  last_delivered_at: null,
  last_error: null,
});

const DIRECTORY = {
  channels: [
    { id: '201', name: 'Korean', type: 0, parent_id: null, position: 1 },
    { id: '202', name: 'reports', type: 0, parent_id: null, position: 2 },
  ],
  webhooks: { 'alerts-fr': '202' },
  creates: [],
} as unknown as DiscordDirectory;

const say = vi.fn();

function draw(channels: Channel[], directory = DIRECTORY) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <DiscordLanguageChannels channels={channels} directory={directory} say={say} />
    </QueryClientProvider>,
  );
}

const choose = (label: string, option: string) => {
  fireEvent.click(screen.getByLabelText(label));
  fireEvent.click(screen.getByRole('option', { name: option }));
};
const nameField = () => screen.getByLabelText('Its name here') as HTMLInputElement;

beforeEach(() => {
  vi.clearAllMocks();
  mock.testResult = 'sent';
  mock.insertError = null;
});

describe('language channels', () => {
  it('lists only the language channels, each with where it posts', () => {
    draw([channel('reports', null), channel('alerts-fr', 'fr')]);
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows).toHaveLength(1);
    expect(within(rows[0] as HTMLElement).getByText('Français')).toBeTruthy();
    expect(within(rows[0] as HTMLElement).getByText('#reports')).toBeTruthy();
  });

  it('sorts and searches them', () => {
    draw([channel('b', 'fr'), channel('a', 'it')]);
    const names = () =>
      screen
        .getAllByRole('row')
        .slice(1)
        .map((row) => row.querySelector('td')?.textContent);
    expect(names()).toEqual(['Français', 'Italiano']);
    fireEvent.click(screen.getByRole('button', { name: /^Language/ }));
    expect(names()).toEqual(['Italiano', 'Français']);
    fireEvent.change(screen.getByPlaceholderText('Search languages'), {
      target: { value: 'fran' },
    });
    expect(names()).toEqual(['Français']);
  });

  it('offers the languages without a channel, never English', () => {
    draw([channel('alerts-fr', 'fr')]);
    fireEvent.click(screen.getByLabelText('Language'));
    expect(screen.getByRole('option', { name: '한국어' })).toBeTruthy();
    expect(screen.queryByRole('option', { name: 'Français' })).toBeNull();
    expect(screen.queryByRole('option', { name: 'English' })).toBeNull();
  });

  it('asks the bot for the webhook, with the language', async () => {
    draw([]);
    choose('Language', '한국어');
    choose('Its Discord channel', '#Korean');
    expect(nameField().value).toBe('korean');
    fireEvent.click(screen.getByRole('button', { name: 'Add the language' }));
    await waitFor(() =>
      expect(mock.rpc).toHaveBeenCalledWith('create_discord_webhook', {
        p_channel: 'korean',
        p_discord_channel: '201',
        p_language: 'ko',
      }),
    );
  });

  it('suggests a name no ordinary channel has', () => {
    draw([channel('reports', null)]);
    choose('Its Discord channel', '#reports');
    choose('Language', '한국어');
    expect(nameField().value).toBe('reports-ko');
  });

  it('without a server to list, takes a pasted URL and never overwrites a channel', async () => {
    mock.insertError = { code: '23505', message: 'duplicate key' };
    draw([], { ...DIRECTORY, channels: [] });
    choose('Language', '한국어');
    fireEvent.change(screen.getByLabelText('Its webhook URL'), {
      target: { value: 'https://discord.com/api/webhooks/2/y' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add the language' }));
    await waitFor(() =>
      expect(say).toHaveBeenCalledWith('That name or language already has a channel.', true),
    );
    expect(mock.insert).toHaveBeenCalledWith({
      channel: 'alerts-ko',
      webhook_url: 'https://discord.com/api/webhooks/2/y',
      enabled: true,
      language: 'ko',
    });
  });

  it('sends a test in the language, and says when the channel is off', async () => {
    mock.testResult = 'off';
    draw([channel('alerts-fr', 'fr')]);
    fireEvent.click(screen.getByRole('button', { name: 'Send test' }));
    await waitFor(() => expect(say).toHaveBeenCalledWith('Switch this channel on first.', true));
    expect(mock.rpc).toHaveBeenCalledWith('send_language_channel_test', { p_language: 'fr' });
  });

  it('asks before removing one', async () => {
    vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    draw([channel('alerts-fr', 'fr')]);
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(mock.remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(mock.remove).toHaveBeenCalledWith('alerts-fr'));
  });
});
