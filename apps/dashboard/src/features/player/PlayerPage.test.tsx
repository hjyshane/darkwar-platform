import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithQuery } from '../../../tests/renderWithQuery';
import { PlayerPage } from './PlayerPage';

type Answer = { data: unknown; error: { message: string; code?: string } | null };

const server = vi.hoisted(() => ({
  answers: {} as Record<string, { data: unknown; error: unknown }>,
  role: 'member' as string,
}));

// One answer per table, whatever the query asks of it. A table with no answer
// is empty: null for a single row, [] for a list.
vi.mock('../../lib/supabase', () => {
  const builder = (table: string) => {
    let single = false;
    const query: unknown = new Proxy(
      {},
      {
        get: (_, name) => {
          if (name === 'then') {
            const answer = server.answers[table] ?? { data: single ? null : [], error: null };
            return (resolve: (value: unknown) => void) => resolve(answer);
          }
          return () => {
            if (name === 'maybeSingle' || name === 'single') single = true;
            return query;
          };
        },
      },
    );
    return query;
  };
  return { supabase: { from: builder, rpc: () => builder('rpc') } };
});
vi.mock('../../lib/activity', () => ({ useRecordActivity: () => undefined }));
vi.mock('../../lib/useFavourites', () => ({
  useFavourites: () => ({ signedIn: false, isFavourite: () => false, toggle: () => undefined }),
}));
vi.mock('../../lib/useSession', () => ({
  useSession: () => ({ data: { email: 'a@b.c', role: server.role, userId: 'u', playerId: null } }),
}));
vi.mock('../roster/periodRanks', async (original) => ({
  ...(await original<typeof import('../roster/periodRanks')>()),
  useMemberRankPeriod: () => ({ unavailable: true, ranks: undefined, start: null, error: null }),
}));

const now = new Date('2026-11-08T12:00:00Z');
const ok = (data: unknown): Answer => ({ data, error: null });
const broken = (message: string, code = ''): Answer => ({ data: null, error: { message, code } });

beforeEach(() => {
  server.role = 'member';
  server.answers = {
    players: ok({
      player_id: 'p-1',
      game_uid: 58000001,
      current_name: 'Shane',
      server_id: 580,
      current_alliance_id: 'a-1',
      hq_level: 30,
      power: 344_948_617,
      kills: 1_250_000,
      last_seen_at: '2026-11-08T02:05:00Z',
    }),
    alliances: ok({
      alliance_id: 'a-1',
      current_name: 'Crossbow',
      current_code: 'CBFW',
      is_own: true,
    }),
  };
});
afterEach(cleanup);

async function open(): Promise<void> {
  renderWithQuery(<PlayerPage now={now} playerId="p-1" />);
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Shane' })).toBeTruthy());
}
const alerts = () => screen.queryAllByRole('alert').map((alert) => alert.textContent);
const tab = (name: string) => screen.queryByRole('button', { name });
const said = (reason: string) => `Could not load this part: ${reason}`;

describe('PlayerPage when a part cannot be read', () => {
  it('says nothing when every read answered, even with nothing', async () => {
    await open();
    expect(alerts()).toEqual([]);
    expect(tab('Heroes and pets')).toBeNull();
    expect(tab('Also known as')).toBeNull();
  });

  it('says the alliance, the presence and the boards could not be read, in the header', async () => {
    server.answers.alliances = broken('no alliances');
    server.answers.player_presence = broken('no presence');
    server.answers.player_component_power_snapshots = broken('no boards');
    await open();
    expect(alerts()).toEqual([said('no alliances'), said('no presence'), said('no boards')]);
    const light = screen.getByText('PRESENCE UNKNOWN').closest('.led');
    expect(light?.getAttribute('title')).toBe(said('no presence'));
    // The rest of the page still stands.
    expect(screen.getByText('344,948,617')).toBeTruthy();
  });

  it('offers the tab of a block it could not read, and says so there', async () => {
    server.answers.player_component_power_snapshots = broken('no boards');
    server.answers.player_names = broken('no names');
    await open();
    fireEvent.click(tab('Also known as') as HTMLElement);
    expect(alerts()).toContain(said('no names'));
    fireEvent.click(tab('Heroes and pets') as HTMLElement);
    // Once in the header's composition, once in the block.
    expect(alerts()).toEqual([said('no boards'), said('no boards')]);
  });

  it('does not ask a reader to sign in for figures that failed to load', async () => {
    server.answers.player_contributions = broken('no figures');
    await open();
    fireEvent.click(tab('In the alliance') as HTMLElement);
    expect(alerts()).toEqual([said('no figures')]);
    expect(screen.queryByText(/alliance-only/)).toBeNull();
  });

  it('still asks for a sign-in when the gate turned the reader away', async () => {
    server.answers.player_contributions = broken('permission denied', '42501');
    await open();
    fireEvent.click(tab('In the alliance') as HTMLElement);
    expect(alerts()).toEqual([]);
    expect(screen.getByText(/alliance-only/).textContent).toBe(
      'Donation and duel figures are alliance-only. Sign in to see them.',
    );
  });

  it('leaves out the standing tiles whose query failed, and names each reason once', async () => {
    for (const table of ['player_current_rank', 'player_power_growth', 'player_growth_recent']) {
      server.answers[table] = broken('timeout');
    }
    await open();
    fireEvent.click(tab('In the alliance') as HTMLElement);
    expect(screen.getByRole('heading', { name: 'Standing' })).toBeTruthy();
    expect(alerts()).toEqual([said('timeout')]);
    for (const label of ['Computed tier', 'Power 1d', 'Power 7d', 'Since last reading']) {
      expect(screen.queryByText(label)).toBeNull();
    }
  });

  it('tells officers, and only them, that the subscriptions could not be read', async () => {
    server.answers.player_subscriptions = broken('no passes');
    await open();
    fireEvent.click(tab('In the alliance') as HTMLElement);
    expect(alerts()).toEqual([]);
    cleanup();
    server.role = 'officer';
    await open();
    fireEvent.click(tab('In the alliance') as HTMLElement);
    expect(alerts()).toEqual([said('no passes')]);
  });
});
