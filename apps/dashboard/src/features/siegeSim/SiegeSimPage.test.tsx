// The siege simulator page with its data layer mocked: what a member sees,
// what the buttons do, and what an officer's saves send. Whether PostgREST
// answers is pgTAP's job (supabase/tests/384_siege_simulator_test.sql).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SimData } from './data';
import { DEFAULT_PARAMS, type Member } from './model';

const mock = vi.hoisted(() => ({
  role: 'member' as string,
  alliance: 'a1',
  data: null as unknown,
  /** What the fetch answers for an alliance; absent = still loading. */
  byAlliance: null as Record<string, unknown> | null,
  save: vi.fn(),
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
      grants: [{ role: 'officer', capability: 'data.enter', allowed: true }],
    },
  }),
}));
vi.mock('../../lib/useMyAlliances', () => ({
  useActiveAlliance: () => ({
    active: { alliance_id: mock.alliance, name: 'A', code: 'A', server_id: 580, role: mock.role },
    alliances: [],
    switchTo: () => undefined,
  }),
}));
vi.mock('./data', async (original) => ({
  ...(await original<typeof import('./data')>()),
  fetchSimData: () => {
    if (mock.byAlliance === null) {
      return Promise.resolve(mock.data);
    }
    const answer = mock.byAlliance[mock.alliance];
    return answer === undefined ? new Promise(() => undefined) : Promise.resolve(answer);
  },
  fetchSiegeScores: async () => ({
    heldOn: '2026-12-10',
    lastReadAt: '2026-12-10T16:41:00Z',
    byUid: new Map([[1001, 1_844_728]]),
  }),
  saveSimData: mock.save,
}));

import { SiegeSimPage } from './SiegeSimPage';

// Browsers read a picked file with File.text(); jsdom's File has no text().
if (typeof File.prototype.text !== 'function') {
  Object.defineProperty(File.prototype, 'text', {
    value(this: File) {
      return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(this);
      });
    },
  });
}

const MEMBERS: Member[] = [
  {
    id: 'a',
    name: 'Strong',
    gameUid: 1001,
    gFull: 2.5,
    gOut: 1.5,
    maxOut: 3,
    squads: [
      {
        id: 'a0',
        cp: 2.0,
        heroes: ['Darian', 'Lan'],
        home: true,
        source: 'siege',
        seen: '2026-12-10',
      },
      { id: 'a1', cp: 1.0, heroes: ['Rosa'], source: 'rally', seen: '2026-11-12' },
      { id: 'a2', cp: 0.6, heroes: [] },
      { id: 'a3', cp: 0.4, heroes: ['Lucas'] },
    ],
  },
  {
    id: 'b',
    name: 'Mid',
    gFull: 0.8,
    gOut: 0.5,
    maxOut: 3,
    squads: [{ id: 'b1', cp: 0.3, heroes: ['Cyrus'] }],
  },
  { id: 'c', name: 'Weak', gFull: 0.2, gOut: 0.15, maxOut: 4, squads: [] },
];

function data(over: Partial<SimData> = {}): SimData {
  return {
    allianceId: 'a1',
    members: MEMBERS,
    params: DEFAULT_PARAMS,
    plan: null,
    source: 'test import',
    updatedAt: '2026-12-10T20:00:00Z',
    ...over,
  };
}

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = () => (
    <QueryClientProvider client={client}>
      <SiegeSimPage />
    </QueryClientProvider>
  );
  const view = render(tree());
  return { ...view, again: () => view.rerender(tree()) };
}

/** Open a member's row: its squads are drawn only while it is open. */
function openRow(name: string) {
  const row = screen.getByText(name, { selector: '.name' }).closest('details');
  if (row === null) {
    throw new Error(`no row for ${name}`);
  }
  row.open = true;
  fireEvent(row, new Event('toggle'));
}

beforeEach(() => {
  mock.role = 'member';
  mock.alliance = 'a1';
  mock.byAlliance = null;
  mock.data = data();
  mock.save.mockReset();
  mock.save.mockResolvedValue(undefined);
});

describe('the siege simulator', () => {
  it('tells a member to wait for an officer when nothing is imported', async () => {
    mock.data = data({ members: [], updatedAt: null, source: null });
    show();
    expect(await screen.findByText(/An officer has to import them first/)).toBeTruthy();
    expect(screen.queryByText('Import members (JSON)')).toBeNull();
  });

  it('shows a member the prediction, the squads with their heroes, and the board', async () => {
    show();
    expect(await screen.findByText('Predicted alliance score')).toBeTruthy();
    // Closed, a row is one line: no squads, no selects.
    expect(screen.queryByText('Darian team')).toBeNull();
    openRow('Strong');
    expect(screen.getByText('Darian team')).toBeTruthy();
    expect(screen.getByText('Darian · Lan')).toBeTruthy();
    expect(screen.getByText('Siege 12-10')).toBeTruthy();
    expect(screen.getByText('Rally 11-12')).toBeTruthy();
    expect(screen.getAllByText('Heroes unknown')).toHaveLength(1);
    expect(await screen.findByText('Board: 1,844,728')).toBeTruthy();
    // A member plans on screen but cannot save.
    expect(screen.queryByText('Save plan')).toBeNull();
  });

  it('finds the alliance plan and writes it as a notice', async () => {
    show();
    fireEvent.click(await screen.findByText('Best for the alliance'));
    await waitFor(() => expect(screen.queryByText(/Working/)).toBeNull());
    fireEvent.click(screen.getByRole('tab', { name: 'Notice' }));
    const notice = screen.getByRole('textbox', { name: 'Notice' }) as HTMLTextAreaElement;
    expect(notice.value).toMatch(/^Zombie Siege plan\n/);
    expect(notice.value).toMatch(/waves 1–20 → /);
    expect(notice.value).not.toMatch(/Nobody sends anything/);
  });

  it("refuses a squad past the member's cap", async () => {
    show();
    await screen.findByText('Predicted alliance score');
    openRow('Strong');
    const send = (squad: string, to: string) =>
      fireEvent.change(screen.getByRole('combobox', { name: `${squad} in waves 1–20` }), {
        target: { value: to },
      });
    send('Darian team', 'b');
    send('Rosa team', 'c');
    send('Squad 3', 'c');
    expect(screen.queryByText(/can have only/)).toBeNull();
    send('Lucas team', 'b');
    expect(screen.getByText('Strong can have only 3 squads out at once.')).toBeTruthy();
    expect(
      (screen.getByRole('combobox', { name: 'Lucas team in waves 1–20' }) as HTMLSelectElement)
        .value,
    ).toBe('');
  });

  it("saves an officer's plan with the burn guard", async () => {
    mock.role = 'officer';
    show();
    await screen.findByText('Predicted alliance score');
    openRow('Strong');
    fireEvent.change(screen.getByRole('combobox', { name: 'Rosa team in waves 1–20' }), {
      target: { value: 'c' },
    });
    fireEvent.change(screen.getByRole('combobox', { name: "Don't burn" }), {
      target: { value: '0.8' },
    });
    fireEvent.click(screen.getByText('Save plan'));
    await waitFor(() => expect(mock.save).toHaveBeenCalledTimes(1));
    expect(mock.save).toHaveBeenCalledWith('a1', {
      plan: { a1: { A: 'c', B: null } },
      params: { guard: 0.8 },
    });
  });

  it('lets an officer import the members file and save it', async () => {
    mock.role = 'officer';
    mock.data = data({ members: [], updatedAt: null });
    show();
    const input = (await screen.findByLabelText('Import members (JSON)')) as HTMLInputElement;
    const file = new File(
      [JSON.stringify({ members: [{ id: 'x', name: 'Xavier', gFull: 1, squads: [{ cp: 0.5 }] }] })],
      'members.json',
      { type: 'application/json' },
    );
    fireEvent.change(input, { target: { files: [file] } });
    // It opens on Members, where the imported list can be checked.
    expect(await screen.findByRole('tab', { name: 'Members', selected: true })).toBeTruthy();
    expect(screen.getAllByText('Xavier').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByText('Save members'));
    await waitFor(() => expect(mock.save).toHaveBeenCalledTimes(1));
    const [alliance, patch] = mock.save.mock.calls[0] ?? [];
    expect(alliance).toBe('a1');
    expect(patch.plan).toBeNull();
    expect(patch.members).toMatchObject([{ id: 'x', name: 'Xavier', gFull: 1, maxOut: 3 }]);
  });

  it('names a bad import file instead of taking it', async () => {
    mock.role = 'officer';
    mock.data = data({ members: [], updatedAt: null });
    show();
    const input = (await screen.findByLabelText('Import members (JSON)')) as HTMLInputElement;
    const file = new File(['{"members": [{"id": "x", "squads": [{}]}]}'], 'bad.json');
    fireEvent.change(input, { target: { files: [file] } });
    expect(
      await screen.findByText('Could not import that file: member x: squad 1 has no CP'),
    ).toBeTruthy();
    expect(screen.queryByText('Save members')).toBeNull();
  });

  it("finds one member's best against everybody else's plan", async () => {
    show();
    await screen.findByText('Predicted alliance score');
    fireEvent.click(screen.getByRole('tab', { name: 'My best' }));
    fireEvent.click(screen.getByText('Find my best'));
    const line = await screen.findByText(/^Now .*\. Best .*\./);
    expect(line).toBeTruthy();
    fireEvent.click(screen.getByText('Which squad to keep home'));
    const table = await screen.findByRole('columnheader', { name: 'Kept home the whole siege' });
    const rows = within(table.closest('table') as HTMLTableElement).getAllByRole('row');
    // A header, "None", and one row per squad.
    expect(rows).toHaveLength(1 + 1 + 4);
  });

  it("never shows one alliance's members while another is active", async () => {
    mock.role = 'officer';
    mock.byAlliance = { a1: data() };
    const view = show();
    expect(await screen.findByText('Save plan')).toBeTruthy();
    // An admin switches alliance: the new one's row is still loading.
    mock.alliance = 'a2';
    view.again();
    expect(await screen.findByText('Loading…')).toBeTruthy();
    expect(screen.queryByText('Save plan')).toBeNull();
    expect(screen.queryByText('Strong', { selector: '.name' })).toBeNull();
  });

  it('saves unsaved member edits with the plan, not over them', async () => {
    mock.role = 'officer';
    show();
    await screen.findByText('Predicted alliance score');
    fireEvent.click(screen.getByRole('tab', { name: 'Members' }));
    const garrison = screen.getByRole('textbox', { name: 'Garrison' }) as HTMLInputElement;
    fireEvent.change(garrison, { target: { value: '3.1' } });
    fireEvent.blur(garrison);
    fireEvent.click(screen.getByText('Save plan'));
    await waitFor(() => expect(mock.save).toHaveBeenCalledTimes(1));
    const [, patch] = mock.save.mock.calls[0] ?? [];
    expect(patch.members?.[0]).toMatchObject({ id: 'a', gFull: 3.1 });
    expect(patch.params).toEqual({ guard: DEFAULT_PARAMS.guard });
  });

  it('keeps a decimal as typed until the field is left', async () => {
    mock.role = 'officer';
    show();
    await screen.findByText('Predicted alliance score');
    fireEvent.click(screen.getByRole('tab', { name: 'Members' }));
    const garrison = screen.getByRole('textbox', { name: 'Garrison' }) as HTMLInputElement;
    fireEvent.change(garrison, { target: { value: '1.' } });
    expect(garrison.value).toBe('1.');
    fireEvent.change(garrison, { target: { value: '1.5' } });
    fireEvent.blur(garrison);
    expect(garrison.value).toBe('1.5');
    expect(screen.getAllByText('1.50G').length).toBeGreaterThan(0);
    // A hero list keeps its comma while typing.
    const heroes = screen.getAllByRole('textbox', { name: 'Heroes' })[1] as HTMLInputElement;
    fireEvent.change(heroes, { target: { value: 'Rosa, ' } });
    expect(heroes.value).toBe('Rosa, ');
  });

  it('drops a My best result once the guard it was found under changes', async () => {
    show();
    await screen.findByText('Predicted alliance score');
    fireEvent.click(screen.getByRole('tab', { name: 'My best' }));
    fireEvent.click(screen.getByText('Find my best'));
    expect(await screen.findByText('Use this')).toBeTruthy();
    fireEvent.change(screen.getByRole('combobox', { name: "Don't burn" }), {
      target: { value: '0.5' },
    });
    expect(screen.queryByText('Use this')).toBeNull();
  });
});
