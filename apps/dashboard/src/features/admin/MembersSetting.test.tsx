// The members screen with its data layer mocked: which alliance a role change
// lands in when the alliance on screen changes. Whether set_membership honours
// p_alliance is pgTAP's job (supabase/tests).
//
// 2026-12-11: a CBFW viewer became an ACE officer. One way the screen allows
// that: switch CBFW -> ACE and the CBFW list stays up while ACE's loads, but
// a role chosen in it is written to ACE, the alliance now in the header.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

const mock = vi.hoisted(() => ({
  activeId: 'cbfw',
  // What each alliance's directory answers. A promise that never settles is
  // a request still in flight.
  directory: {} as Record<string, Promise<Row[]>>,
  rpc: vi.fn(),
}));

vi.mock('../../lib/supabase', () => {
  const answer = (table: string): Promise<{ data: unknown; error: null }> => {
    if (table === 'app_user_directory') {
      // Read as the request goes out, as the x-alliance-id header is.
      const rows = mock.directory[mock.activeId] ?? Promise.resolve([]);
      return rows.then((data) => ({ data, error: null }));
    }
    return Promise.resolve({ data: [], error: null });
  };
  // The answer itself, with the builder's methods hung on it: the screen
  // builds and awaits a query in one go, so the alliance is read here.
  const from = (table: string) => {
    const query = answer(table) as Promise<unknown> & Record<string, unknown>;
    for (const method of ['select', 'order', 'eq', 'limit']) {
      query[method] = () => query;
    }
    return query;
  };
  return {
    supabase: {
      from,
      rpc: (name: string, args?: unknown) => {
        mock.rpc(name, args);
        return Promise.resolve({ data: [], error: null });
      },
    },
  };
});
vi.mock('../../lib/useSession', () => ({
  useSession: () => ({ data: { role: 'admin', email: null, userId: 'me', playerId: null } }),
}));
vi.mock('../../lib/useMyAlliances', () => ({
  useActiveAlliance: () => ({
    active: {
      alliance_id: mock.activeId,
      name: mock.activeId,
      code: mock.activeId.toUpperCase(),
      server_id: 580,
      role: 'officer',
    },
    alliances: [],
    switchTo: () => undefined,
  }),
}));
vi.mock('../roster/RosterPanel', () => ({
  fetchOwnAllianceId: async () => mock.activeId,
}));

import { MembersSetting } from './MembersSetting';

function member(userId: string, name: string, allianceRole: string): Row {
  return {
    user_id: userId,
    display_name: name,
    role: 'viewer',
    game_rank: null,
    player_id: null,
    email: `${userId}@example.com`,
    last_sign_in_at: null,
    created_at: '2026-08-06T00:00:00Z',
    alliance_role: allianceRole,
    other_alliances: 0,
  };
}

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = () => (
    <QueryClientProvider client={client}>
      <MembersSetting />
    </QueryClientProvider>
  );
  const view = render(tree());
  /** What useActiveAlliance's switchTo does: a new header on every later
   * request, and everything cached invalidated. */
  const switchTo = (allianceId: string) => {
    mock.activeId = allianceId;
    void client.invalidateQueries();
    view.rerender(tree());
  };
  return { switchTo };
}

beforeEach(() => {
  vi.clearAllMocks();
  mock.activeId = 'cbfw';
  mock.directory = {};
});

describe('MembersSetting across an alliance switch', () => {
  it("does not offer the previous alliance's list while the new one loads", async () => {
    mock.directory.cbfw = Promise.resolve([member('m-1', 'Morrighan', 'viewer')]);
    mock.directory.ace = new Promise<Row[]>(() => undefined);
    const { switchTo } = show();
    await screen.findByLabelText('Role for Morrighan');

    switchTo('ace');

    await waitFor(() => expect(screen.queryByLabelText('Role for Morrighan')).toBeNull());
    expect(screen.getByText('Loading…')).toBeTruthy();
  });

  it('writes a role to the alliance whose list is on screen', async () => {
    mock.directory.cbfw = Promise.resolve([member('m-1', 'Morrighan', 'viewer')]);
    mock.directory.ace = Promise.resolve([member('m-2', 'Aster', 'member')]);
    const { switchTo } = show();
    await screen.findByLabelText('Role for Morrighan');

    switchTo('ace');
    fireEvent.click(await screen.findByLabelText('Role for Aster'));
    fireEvent.click(screen.getByRole('option', { name: 'officer' }));

    await waitFor(() =>
      expect(mock.rpc).toHaveBeenCalledWith('set_membership', {
        p_user: 'm-2',
        p_alliance: 'ace',
        p_role: 'officer',
      }),
    );
    expect(mock.rpc).not.toHaveBeenCalledWith(
      'set_membership',
      expect.objectContaining({ p_user: 'm-1' }),
    );
  });
});
