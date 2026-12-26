import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DiscordDirectory } from '../lib/discordDirectory';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('../lib/supabase', () => ({
  supabase: {
    rpc: (name: string, args?: unknown) => {
      rpc(name, args);
      return Promise.resolve({ data: 'sent', error: null });
    },
  },
}));
vi.mock('../lib/useMyAlliances', () => ({
  useActiveAlliance: () => ({ active: { alliance_id: 'a1' }, alliances: [], switchTo: () => {} }),
}));

import { DiscordDirectoryNotice, DiscordRoleSelect } from './DiscordDirectory';

function wrap(children: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{children}</QueryClientProvider>);
}

const READ: DiscordDirectory = {
  bot: true,
  guild: { id: '411000000000000100', name: 'CBFW Discord' },
  roles: [
    {
      id: '411000000000000301',
      name: 'R4',
      color: 0,
      position: 3,
      managed: false,
      mentionable: true,
    },
    {
      id: '411000000000000302',
      name: 'Member',
      color: 0,
      position: 1,
      managed: false,
      mentionable: false,
    },
  ],
  channels: [],
  webhooks: {},
  problem: null,
  error: null,
  asked_at: new Date().toISOString(),
  read_at: new Date().toISOString(),
  pending: false,
  invite_url: 'https://discord.com/oauth2/authorize?client_id=1&guild_id=2',
  creates: [],
};

beforeEach(() => rpc.mockClear());

describe('DiscordDirectoryNotice', () => {
  it('names the server it read, and reads it again on request', async () => {
    wrap(<DiscordDirectoryNotice directory={READ} />);
    expect(screen.getByText(/Roles and channels of CBFW Discord, read/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Invite the bot' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Read roles and channels again' }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('refresh_discord_directory', undefined));
  });

  it('says the bot is not in the server, with the invite link', () => {
    wrap(<DiscordDirectoryNotice directory={{ ...READ, problem: 'not-in-server', roles: [] }} />);
    expect(screen.getByText(/The bot is not in this alliance’s Discord server/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Invite the bot' }).getAttribute('href')).toBe(
      READ.invite_url,
    );
  });

  it('before any webhook, asks for one pasted URL and can still read again', () => {
    wrap(<DiscordDirectoryNotice directory={{ ...READ, guild: null, problem: 'no-webhook' }} />);
    expect(screen.getByText(/Add one Discord channel by pasting its webhook URL/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Read roles and channels again' })).toBeTruthy();
  });

  it('while answers are out, says it is reading', () => {
    wrap(<DiscordDirectoryNotice directory={{ ...READ, pending: true }} />);
    expect(screen.getByText('Reading the Discord server…')).toBeTruthy();
  });
});

describe('DiscordRoleSelect', () => {
  it('picks a role by name and hands back its ID', () => {
    const onChange = vi.fn();
    wrap(
      <DiscordRoleSelect
        label="Role"
        onChange={onChange}
        placeholder="Pick a role…"
        roles={READ.roles}
        value=""
      />,
    );
    fireEvent.click(screen.getByLabelText('Role'));
    fireEvent.click(screen.getByRole('option', { name: '@Member' }));
    expect(onChange).toHaveBeenCalledWith('411000000000000302');
  });

  it('keeps a saved role the server no longer lists visible by its ID', () => {
    wrap(
      <DiscordRoleSelect
        label="Role"
        onChange={() => {}}
        placeholder="Pick a role…"
        roles={READ.roles}
        value="411000000000000399"
      />,
    );
    expect(screen.getByLabelText('Role').textContent).toContain('411000000000000399');
  });

  it('leaves out roles already chosen', () => {
    wrap(
      <DiscordRoleSelect
        exclude={['411000000000000301']}
        label="Role"
        onChange={() => {}}
        placeholder="Pick a role…"
        roles={READ.roles}
        value=""
      />,
    );
    fireEvent.click(screen.getByLabelText('Role'));
    expect(screen.queryByRole('option', { name: '@R4' })).toBeNull();
    expect(screen.getByRole('option', { name: '@Member' })).toBeTruthy();
  });
});
