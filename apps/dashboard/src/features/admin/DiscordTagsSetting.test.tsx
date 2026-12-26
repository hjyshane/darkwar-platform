// Settings › Access › Discord tags: linking an account to a Discord user by
// name or by pasted ID. Who may, and what wins, is 437's pgTAP test.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TagBoard } from './discordTags';

const ANN = '436000000000000003';
const BEN = '436000000000000004';

const mock = vi.hoisted(() => ({
  rpc: vi.fn(),
  board: null as unknown,
  answers: {} as Record<string, string>,
}));

vi.mock('../../lib/supabase', () => ({
  supabase: {
    rpc: (name: string, args?: unknown) => {
      mock.rpc(name, args);
      return Promise.resolve({
        data: name === 'discord_tag_board' ? mock.board : (mock.answers[name] ?? null),
        error: null,
      });
    },
  },
}));
vi.mock('../../lib/useMyAlliances', () => ({
  useActiveAlliance: () => ({ active: { alliance_id: 'a1' }, alliances: [], switchTo: () => {} }),
}));

import { DiscordTagsSetting } from './DiscordTagsSetting';

function board(over: Partial<TagBoard> = {}): TagBoard {
  return {
    accounts: [
      {
        user_id: 'u-ann',
        name: 'Ann',
        email: 'ann@test.invalid',
        characters: ['AnnMain', 'AnnAlt'],
        discord_id: ANN,
        discord_name: 'Ann in CBFW',
        source: 'admin',
      },
      {
        user_id: 'u-ben',
        name: 'Ben',
        email: 'ben@test.invalid',
        characters: ['Benny'],
        discord_id: null,
        discord_name: null,
        source: null,
      },
      {
        user_id: 'u-own',
        name: 'Owen',
        email: null,
        characters: [],
        discord_id: '436000000000000005',
        discord_name: 'owen',
        source: 'own',
      },
    ],
    characters: [{ player_id: 'p-cat', name: 'CatNoSite', discord_id: null, discord_name: null }],
    members: [
      { id: ANN, name: 'Ann in CBFW', username: 'ann' },
      { id: BEN, name: 'Benny', username: 'ben.b' },
    ],
    read_at: '2026-12-25T00:00:00Z',
    error: null,
    pending: false,
    ...over,
  };
}

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <DiscordTagsSetting />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mock.board = board();
  mock.answers = {
    set_discord_tag: 'linked',
    set_discord_character_tag: 'linked',
    refresh_discord_members: 'sent',
  };
});

describe('DiscordTagsSetting', () => {
  it('links an account to a member picked by name', async () => {
    show();
    fireEvent.click(await screen.findByLabelText('Discord user for Ben'));
    fireEvent.click(screen.getByRole('option', { name: 'Benny (@ben.b)' }));
    await waitFor(() =>
      expect(mock.rpc).toHaveBeenCalledWith('set_discord_tag', {
        p_user: 'u-ben',
        p_discord_user_id: BEN,
      }),
    );
    expect(await screen.findByText(/^Linked\./)).toBeTruthy();
  });

  it('greys out a Discord user another account already has', async () => {
    show();
    fireEvent.click(await screen.findByLabelText('Discord user for Ben'));
    const taken = screen.getByRole('option', { name: 'Ann in CBFW (@ann)' });
    expect(taken.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(taken);
    expect(mock.rpc).not.toHaveBeenCalledWith('set_discord_tag', expect.anything());
  });

  it('removes a link', async () => {
    mock.answers.set_discord_tag = 'cleared';
    show();
    fireEvent.click(await screen.findByLabelText('Discord user for Ann'));
    fireEvent.click(screen.getByRole('option', { name: '— not linked' }));
    await waitFor(() =>
      expect(mock.rpc).toHaveBeenCalledWith('set_discord_tag', {
        p_user: 'u-ann',
        p_discord_user_id: '',
      }),
    );
    expect(await screen.findByText('Link removed.')).toBeTruthy();
  });

  it('shows somebody who connected Discord themselves, without a control', async () => {
    show();
    expect(await screen.findByText('connected by them')).toBeTruthy();
    expect(screen.queryByLabelText('Discord user for Owen')).toBeNull();
  });

  it('takes a pasted ID while there is no member list, and only an ID', async () => {
    mock.board = board({ members: [], read_at: null, error: 'Turn on Server Members Intent' });
    show();
    expect(await screen.findByText('Turn on Server Members Intent')).toBeTruthy();
    const field = screen.getByLabelText('Discord user ID for Ben');
    const button = field.parentElement?.querySelector('button') as HTMLButtonElement;
    fireEvent.change(field, { target: { value: '@ben' } });
    expect(button.disabled).toBe(true);
    fireEvent.change(field, { target: { value: ` ${BEN} ` } });
    fireEvent.click(button);
    await waitFor(() =>
      expect(mock.rpc).toHaveBeenCalledWith('set_discord_tag', {
        p_user: 'u-ben',
        p_discord_user_id: BEN,
      }),
    );
  });

  it('takes a pasted ID beside a kept list, for somebody it does not have', async () => {
    const joined = '436000000000000009';
    mock.board = board({ error: 'Turn on Server Members Intent' });
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Paste user IDs instead' }));
    const field = screen.getByLabelText('Discord user ID for Ben');
    fireEvent.change(field, { target: { value: joined } });
    fireEvent.click(field.parentElement?.querySelector('button') as HTMLButtonElement);
    await waitFor(() =>
      expect(mock.rpc).toHaveBeenCalledWith('set_discord_tag', {
        p_user: 'u-ben',
        p_discord_user_id: joined,
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Pick from the list' }));
    expect(screen.getByLabelText('Discord user for Ben')).toBeTruthy();
  });

  it('narrows to the accounts still to do, and finds one by character', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Not linked (2)' }));
    expect(screen.queryByText('Owen')).toBeNull();
    expect(screen.getByText('Ben')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Not linked (2)' }));
    fireEvent.change(screen.getByPlaceholderText('Search members'), {
      target: { value: 'annalt' },
    });
    expect(screen.getByText('Ann')).toBeTruthy();
    expect(screen.queryByText('Ben')).toBeNull();
  });

  it('tags a member with no account, even as somebody an account already is', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'No account (1)' }));
    expect(screen.queryByText('Ben')).toBeNull();
    fireEvent.click(screen.getByLabelText('Discord user for CatNoSite'));
    fireEvent.click(screen.getByRole('option', { name: 'Ann in CBFW (@ann)' }));
    await waitFor(() =>
      expect(mock.rpc).toHaveBeenCalledWith('set_discord_character_tag', {
        p_player: 'p-cat',
        p_discord_user_id: ANN,
      }),
    );
    expect(mock.rpc).not.toHaveBeenCalledWith('set_discord_tag', expect.anything());
  });

  it('still lists the accounts before 0440 is applied', async () => {
    const { characters: _, ...before } = board();
    mock.board = before;
    show();
    expect(await screen.findByText('Ben')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^No account/ })).toBeNull();
  });

  it('says why the members cannot be read', async () => {
    mock.answers.refresh_discord_members = 'no-server';
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Read members again' }));
    expect(await screen.findByText(/does not know this alliance’s Discord server/)).toBeTruthy();
  });
});
