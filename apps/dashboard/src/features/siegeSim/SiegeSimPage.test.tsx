// The siege simulator page with its data layer mocked: what a member sees,
// what the buttons do, and what an officer's saves send. Whether PostgREST
// answers is pgTAP's job (supabase/tests/385_siege_simulator_test.sql).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameMember, MyPlayer, OwnEntry, SimData } from './data';
import { DEFAULT_PARAMS, type Member } from './model';

const mock = vi.hoisted(() => ({
  role: 'member' as string,
  alliance: 'a1',
  data: null as unknown,
  /** What the fetch answers for an alliance; absent = still loading. */
  byAlliance: null as Record<string, unknown> | null,
  /** What the game-data read answers (0386): rows, or an error. */
  game: [] as GameMember[] | Error,
  /** The hero names still on their way. */
  heroesPending: false,
  save: vi.fn(),
  /** Members' own squads (0390), and the signed-in account's characters. */
  own: [] as OwnEntry[],
  ownFails: false,
  mine: [] as MyPlayer[],
  saveOwn: vi.fn(),
  deleteOwn: vi.fn(),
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
  fetchGameMembers: () =>
    mock.game instanceof Error ? Promise.reject(mock.game) : Promise.resolve(mock.game),
  fetchSiegeScores: async () => ({
    heldOn: '2026-12-10',
    lastReadAt: '2026-12-10T16:41:00Z',
    byUid: new Map([[1001, 1_844_728]]),
  }),
  saveSimData: mock.save,
  fetchOwnSquads: () =>
    mock.ownFails ? Promise.reject(new Error('offline')) : Promise.resolve(mock.own),
  fetchMyPlayers: () => Promise.resolve(mock.mine),
  saveOwnSquads: mock.saveOwn,
  deleteOwnSquads: mock.deleteOwn,
}));

vi.mock('../../lib/heroes', async (original) => ({
  ...(await original<typeof import('../../lib/heroes')>()),
  useHeroCatalogue: () =>
    mock.heroesPending
      ? { data: undefined, isPending: true, fetchStatus: 'fetching' }
      : {
          data: new Map(
            [
              [6, 'Cyrus'],
              [7, 'Francis'],
              [8, 'Katrina'],
              [9, 'Marcia'],
              [10, 'Noah'],
            ].map(([id, name]) => [
              id,
              { hero_id: id, name, troop_class: null, grade: null, notes: '' },
            ]),
          ),
          isPending: false,
          fetchStatus: 'idle',
        },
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

/** Strong as the game shows them: a city, a pace, an arena deck, one lineup. */
const GAME_STRONG: GameMember = {
  gameUid: 1001,
  name: 'Strong',
  cityPos: 441425,
  joinPace: 0.8,
  joinLegs: 9,
  maxAtOnce: null,
  fourAtOnceAt: null,
  passUntil: null,
  garrison: {
    power: 2_600_000_000,
    seenAt: '2026-12-04T00:00:00Z',
    heroes: [1, 2, 3, 4, 5].map((id) => ({ hero_id: id, star: 5 })),
  },
  lineups: [
    {
      heroes: [6, 7, 8, 9, 10].map((id) => ({ hero_id: id, star: 5 })),
      units: 4_000_000,
      troop_factor: 400,
      seen_at: '2026-12-09T12:00:00Z',
    },
  ],
};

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
  const readAgain = () => act(() => client.refetchQueries({ queryKey: ['siege-sim'] }));
  const readOwnAgain = () => act(() => client.refetchQueries({ queryKey: ['siege-own'] }));
  return { ...view, readAgain, readOwnAgain, again: () => view.rerender(tree()) };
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
  vi.restoreAllMocks();
  mock.role = 'member';
  mock.alliance = 'a1';
  mock.byAlliance = null;
  mock.game = [];
  mock.heroesPending = false;
  mock.data = data();
  mock.save.mockReset();
  mock.save.mockResolvedValue(undefined);
  mock.own = [];
  mock.mine = [];
  mock.ownFails = false;
  mock.saveOwn.mockReset();
  mock.saveOwn.mockResolvedValue(undefined);
  mock.deleteOwn.mockReset();
  mock.deleteOwn.mockResolvedValue(undefined);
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

  it('lets a squad that goes out come home early, and saves that with the plan', async () => {
    mock.role = 'officer';
    show();
    await screen.findByText('Predicted alliance score');
    openRow('Strong');
    fireEvent.change(screen.getByRole('combobox', { name: 'Rosa team in waves 1–20' }), {
      target: { value: 'c' },
    });
    fireEvent.change(screen.getByRole('combobox', { name: 'When Rosa team comes home' }), {
      target: { value: '0.6' },
    });
    fireEvent.click(screen.getByText('Save plan'));
    await waitFor(() => expect(mock.save).toHaveBeenCalledTimes(1));
    expect(mock.save.mock.calls[0]?.[1].plan).toEqual({ a1: { A: 'c', B: null, recall: 0.6 } });
  });

  it('puts members in teams, saves them, and keeps the search inside them (0394)', async () => {
    mock.role = 'officer';
    mock.data = data({
      members: MEMBERS.map((m) => ({
        ...m,
        pos: { a: 438405, b: 440405, c: 470440 }[m.id] ?? null,
      })),
    });
    show();
    await screen.findByText('Predicted alliance score');
    expect(screen.queryByLabelText('Only within teams')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Teams' }));
    expect(screen.getByRole('img', { name: 'Member cities' })).toBeTruthy();
    fireEvent.change(screen.getByRole('combobox', { name: 'Team for Strong' }), {
      target: { value: '1' },
    });
    fireEvent.change(screen.getByRole('combobox', { name: 'Team for Mid' }), {
      target: { value: '1' },
    });
    // Team 2 is offered once it has been added, and the button picks it.
    fireEvent.click(screen.getByText('Add a team'));
    expect((screen.getByLabelText('Team to put cities in') as HTMLSelectElement).value).toBe('2');
    fireEvent.change(screen.getByRole('combobox', { name: 'Team for Weak' }), {
      target: { value: '2' },
    });
    expect(screen.getByText('Teams changed. Save to keep them.')).toBeTruthy();
    expect((screen.getByLabelText('Only within teams') as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByText('Best for the alliance'));
    await waitFor(() => expect(screen.getByText('Save plan')).not.toHaveProperty('disabled', true));
    fireEvent.click(screen.getByText('Save plan'));
    await waitFor(() => expect(mock.save).toHaveBeenCalledTimes(1));
    const [, patch] = mock.save.mock.calls[0] ?? [];
    expect(patch.members.map((m: Member) => [m.id, m.team])).toEqual([
      ['a', 1],
      ['b', 1],
      ['c', 2],
    ]);
    // Weak is alone in team 2: nobody sends to it, and it sends nowhere.
    for (const entry of Object.values(patch.plan ?? {}) as {
      A: string | null;
      B: string | null;
    }[]) {
      expect([entry.A, entry.B]).not.toContain('c');
    }
  });

  it('adds as many teams as asked, and puts a tapped city in the one chosen', async () => {
    mock.role = 'officer';
    mock.data = data({
      members: MEMBERS.map((m) => ({
        ...m,
        pos: { a: 438405, b: 440405, c: 470440 }[m.id] ?? null,
      })),
    });
    show();
    await screen.findByText('Predicted alliance score');
    fireEvent.click(screen.getByRole('tab', { name: 'Teams' }));
    const picker = screen.getByLabelText('Team to put cities in') as HTMLSelectElement;
    // No team and Team 1 to start; each press adds the next and picks it.
    expect(picker.options).toHaveLength(2);
    for (let i = 0; i < 3; i++) {
      fireEvent.click(screen.getByText('Add a team'));
    }
    expect(picker.options).toHaveLength(5);
    expect(picker.value).toBe('4');
    const dot = document.querySelector('[data-city="c"] circle') as SVGCircleElement;
    fireEvent.pointerDown(dot);
    fireEvent.pointerUp(dot);
    expect(
      (screen.getByRole('combobox', { name: 'Team for Weak' }) as HTMLSelectElement).value,
    ).toBe('4');
    expect(screen.getByText('Teams changed. Save to keep them.')).toBeTruthy();
    // The same tap again takes Weak back out.
    fireEvent.pointerDown(dot);
    fireEvent.pointerUp(dot);
    expect(
      (screen.getByRole('combobox', { name: 'Team for Weak' }) as HTMLSelectElement).value,
    ).toBe('0');
  });

  it('rings and names on the map the members a search finds', async () => {
    mock.data = data({
      members: MEMBERS.map((m) => ({
        ...m,
        pos: { a: 438405, b: 440405, c: 470440 }[m.id] ?? null,
      })),
    });
    show();
    await screen.findByText('Predicted alliance score');
    fireEvent.click(screen.getByRole('tab', { name: 'Teams' }));
    expect(document.querySelectorAll('.siege-map-found')).toHaveLength(0);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search a member' }), {
      target: { value: 'wea' },
    });
    const rings = document.querySelectorAll('.siege-map-found');
    expect(rings).toHaveLength(1);
    expect(rings[0]?.textContent).toBe('Weak');
  });

  it('keeps the chosen team in the picker after its last member leaves it', async () => {
    mock.role = 'officer';
    mock.data = data({
      members: MEMBERS.map((m) => ({
        ...m,
        pos: { a: 438405, b: 440405, c: 470440 }[m.id] ?? null,
        team: m.id === 'c' ? 2 : 1,
      })),
    });
    show();
    await screen.findByText('Predicted alliance score');
    fireEvent.click(screen.getByRole('tab', { name: 'Teams' }));
    const picker = screen.getByLabelText('Team to put cities in') as HTMLSelectElement;
    fireEvent.change(picker, { target: { value: '2' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Team for Weak' }), {
      target: { value: '1' },
    });
    // Team 2 is empty now, and still what a click on the map puts cities in.
    expect(picker.value).toBe('2');
    const dot = document.querySelector('[data-city="a"] circle') as SVGCircleElement;
    fireEvent.pointerDown(dot);
    fireEvent.pointerUp(dot);
    expect(
      (screen.getByRole('combobox', { name: 'Team for Strong' }) as HTMLSelectElement).value,
    ).toBe('2');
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

  it("keeps an officer's corrections through an update from the game", async () => {
    mock.role = 'officer';
    // The game now says: garrison 2.6 G, Rosa's lineup at 400, and four
    // marches out at once yesterday: a pass.
    mock.game = [{ ...GAME_STRONG, maxAtOnce: 4, fourAtOnceAt: '2026-12-09T12:00:00Z' }];
    // Strong's garrison, cap and Rosa's squad came from the game before.
    mock.data = data({
      members: MEMBERS.map((m) =>
        m.id === 'a'
          ? {
              ...m,
              garrisonSource: 'arena',
              maxOutSource: 'game',
              squads: m.squads.map((q) =>
                q.id === 'a1'
                  ? {
                      ...q,
                      heroes: ['Cyrus', 'Francis', 'Katrina', 'Marcia', 'Noah'],
                      source: 'rally',
                    }
                  : q,
              ),
            }
          : m,
      ),
    });
    show();
    await screen.findByText('Predicted alliance score');
    fireEvent.click(screen.getByRole('tab', { name: 'Members' }));
    const commit = (input: HTMLElement, value: string) => {
      fireEvent.change(input, { target: { value } });
      fireEvent.blur(input);
    };
    commit(screen.getByRole('textbox', { name: 'Garrison' }), '2.9');
    commit(screen.getAllByRole('textbox', { name: 'CP' })[1] as HTMLElement, '1.25');
    fireEvent.change(screen.getByRole('combobox', { name: 'Out at once' }), {
      target: { value: '3' },
    });
    fireEvent.click(screen.getByText('Update from game data'));
    fireEvent.click(screen.getByText('Save members'));
    await waitFor(() => expect(mock.save).toHaveBeenCalledTimes(1));
    const [, patch] = mock.save.mock.calls[0] ?? [];
    const strong = patch.members.find((m: Member) => m.id === 'a');
    // Without the officer's edits all three would have taken the game's values.
    expect(strong).toMatchObject({ gFull: 2.9, garrisonSource: 'manual', maxOut: 3 });
    expect(strong.squads[1]).toMatchObject({ id: 'a1', cp: 1.25, source: 'manual' });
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

  it('drops a My best result once the team switch it was found under changes', async () => {
    mock.data = data({ members: MEMBERS.map((m) => ({ ...m, team: m.id === 'c' ? 2 : 1 })) });
    show();
    await screen.findByText('Predicted alliance score');
    fireEvent.click(screen.getByRole('tab', { name: 'My best' }));
    fireEvent.click(screen.getByLabelText('Only within teams'));
    fireEvent.click(screen.getByText('Find my best'));
    expect(await screen.findByText('Use this')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Only within teams'));
    expect(screen.queryByText('Use this')).toBeNull();
  });

  it('fills the members in from the game when nothing is saved', async () => {
    mock.role = 'officer';
    mock.data = data({ members: [], updatedAt: null, source: null });
    mock.game = [GAME_STRONG];
    show();
    expect(await screen.findByText('Predicted alliance score')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Members' }));
    expect(screen.getByText(/Filled in from game data/)).toBeTruthy();
    expect(screen.getAllByText('Strong').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByText('Save members'));
    await waitFor(() => expect(mock.save).toHaveBeenCalledTimes(1));
    const [, patch] = mock.save.mock.calls[0] ?? [];
    expect(patch.members).toMatchObject([
      {
        id: 'u1001',
        gameUid: 1001,
        gFull: 2.6,
        garrisonSource: 'arena',
        pos: 441425,
        squads: [{ heroes: ['Cyrus', 'Francis', 'Katrina', 'Marcia', 'Noah'], source: 'rally' }],
      },
    ]);
  });

  it('waits for the hero names before building members from the game', async () => {
    mock.data = data({ members: [], updatedAt: null, source: null });
    mock.game = [GAME_STRONG];
    mock.heroesPending = true;
    show();
    expect(await screen.findByText('Loading…')).toBeTruthy();
    // The game read has finished; the names have not. No members yet.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText('Predicted alliance score')).toBeNull();
  });

  it('shows a member the game-built members, with nothing to save', async () => {
    mock.data = data({ members: [], updatedAt: null, source: null });
    mock.game = [GAME_STRONG];
    show();
    expect(await screen.findByText('Predicted alliance score')).toBeTruthy();
    expect(screen.queryByText('Save members')).toBeNull();
    expect(screen.queryByText('Save plan')).toBeNull();
  });

  it('updates saved members from the game, keeping their ids', async () => {
    mock.role = 'officer';
    mock.game = [GAME_STRONG];
    show();
    await screen.findByText('Predicted alliance score');
    fireEvent.click(screen.getByRole('tab', { name: 'Members' }));
    fireEvent.click(screen.getByText('Update from game data'));
    expect(screen.getByText('3 members after the update. Save to keep them.')).toBeTruthy();
    fireEvent.click(screen.getByText('Save members'));
    await waitFor(() => expect(mock.save).toHaveBeenCalledTimes(1));
    const [, patch] = mock.save.mock.calls[0] ?? [];
    const strong = patch.members.find((m: Member) => m.id === 'a');
    // The imported garrison stays; the city comes in; the unknown 0.6 G squad
    // is not near the game lineup's CP, so it stays unknown; with three
    // marching squads (a0 is the garrison) there is room for the game's one.
    expect(strong).toMatchObject({ gFull: 2.5, pos: 441425, pace: 0.8 });
    expect(strong.squads.map((q: { id: string }) => q.id)).toEqual([
      'a0',
      'a1',
      'a2',
      'a3',
      'u1001-6.7.8.9.10',
    ]);
    expect(strong.squads[2].heroes).toEqual([]);
    expect(strong.squads[4]).toMatchObject({
      heroes: ['Cyrus', 'Francis', 'Katrina', 'Marcia', 'Noah'],
      source: 'rally',
    });
  });

  it('works on what is saved when the game read fails', async () => {
    mock.role = 'officer';
    mock.game = new Error('function public.siege_member_lineups does not exist');
    show();
    expect(await screen.findByText('Predicted alliance score')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Members' }));
    expect(screen.getByText(/Game data unavailable: .*does not exist/)).toBeTruthy();
    expect(screen.queryByText('Update from game data')).toBeNull();
  });

  it('is not stuck waiting when nothing is saved and the game read fails', async () => {
    mock.role = 'officer';
    mock.data = data({ members: [], updatedAt: null, source: null });
    mock.game = new Error('no such function');
    show();
    expect(await screen.findByLabelText('Import members (JSON)')).toBeTruthy();
  });

  it('can inspect an unknown route from Notice and focus its assignment', async () => {
    mock.data = data({ plan: { a1: { A: null, B: 'c' } } });
    show();
    await screen.findByText('Predicted alliance score');
    expect(screen.getByText(/Score with known routes only/)).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Notice' }));
    const notice = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Notice' });
    expect(notice.value).toMatch(/Rosa team.*\n {2}⚠ Travel time unknown \(21–25\)/);
    fireEvent.click(screen.getByLabelText('Include travel warnings'));
    expect(notice.value).not.toContain('Travel time unknown');
    fireEvent.click(screen.getByText(/Routes missing coordinates \(1\)/));
    fireEvent.click(
      screen.getByRole('button', { name: /Strong · Rosa team · Travel time unknown/ }),
    );
    const target = await screen.findByRole<HTMLSelectElement>('combobox', {
      name: 'Rosa team in waves 21–25',
    });
    expect(target.value).toBe('c');
    expect(document.activeElement).toBe(target);
    expect(screen.getByText('Travel time unknown')).toBeTruthy();
    expect(target.closest('td')?.textContent).toContain('Waves 21–25');
    fireEvent.change(target, { target: { value: 'b' } });
    expect(
      screen.getByRole<HTMLSelectElement>('combobox', { name: 'Rosa team in waves 1–20' }).value,
    ).toBe('');
  });

  it('includes cancellations in a changes-only notice and recovers from denied clipboard access', async () => {
    mock.data = data({ plan: { a1: { A: 'c', B: null }, a2: { A: 'b', B: 'b' } } });
    const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const writeText = vi
      .fn()
      .mockRejectedValueOnce(new Error('Denied'))
      .mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    try {
      show();
      await screen.findByText('Predicted alliance score');
      openRow('Strong');
      fireEvent.change(screen.getByRole('combobox', { name: 'Rosa team in waves 1–20' }), {
        target: { value: '' },
      });
      fireEvent.click(screen.getByRole('tab', { name: 'Notice' }));
      fireEvent.click(screen.getByLabelText('Changes since the saved plan'));
      const preview = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Notice' });
      expect(preview.value).toContain('Rosa team: waves 1–20 → home, 21–25 → home');
      expect(preview.value).not.toContain('Squad 3');
      fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
      expect(await screen.findByText('Could not copy')).toBeTruthy();
      expect(preview.selectionEnd).toBe(preview.value.length);
      fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
      expect(await screen.findByText('Copied.')).toBeTruthy();
      expect(writeText).toHaveBeenLastCalledWith(preview.value);
    } finally {
      if (original) Object.defineProperty(navigator, 'clipboard', original);
      else Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  it('shows the walk between the phases, and when it arrives late', async () => {
    const placed = MEMBERS.map((m) =>
      m.id === 'a'
        ? { ...m, pos: 441425, speed: 0.8 }
        : m.id === 'c'
          ? { ...m, pos: 438400 }
          : { ...m, pos: 138100 },
    );
    mock.data = data({
      members: placed,
      plan: { a1: { A: 'c', B: 'b' }, a3: { A: null, B: 'c' } },
    });
    show();
    await screen.findByText('Predicted alliance score');
    openRow('Strong');
    expect(screen.getByText(/s walk: arrives \d+ s into wave 21/)).toBeTruthy();
    expect(screen.getByText(/^\d+ s walk$/)).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Notice' }));
    const notice = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Notice' });
    expect(notice.value).toMatch(/Rosa team.*\n {2}⚠ Wave 21 \+\d+ s/);
    expect(notice.value.match(/⚠/g)).toHaveLength(1);
  });

  it('loads a refit of the model and saves it with the members', async () => {
    mock.role = 'officer';
    show();
    await screen.findByText('Predicted alliance score');
    fireEvent.click(screen.getByRole('tab', { name: 'Members' }));
    const input = screen.getByLabelText('Load model values (JSON)') as HTMLInputElement;
    const file = new File([JSON.stringify({ basePoints: 90000, defaultSpeed: 0.7 })], 'm.json', {
      type: 'application/json',
    });
    fireEvent.change(input, { target: { files: [file] } });
    expect(await screen.findByText('Model values loaded. Save to keep them.')).toBeTruthy();
    fireEvent.click(screen.getByText('Save members'));
    await waitFor(() => expect(mock.save).toHaveBeenCalledTimes(1));
    const [, patch] = mock.save.mock.calls[0] ?? [];
    expect(patch.params).toEqual({
      guard: DEFAULT_PARAMS.guard,
      basePoints: 90000,
      defaultSpeed: 0.7,
    });
  });

  it('lets a member put in their own siege squads, and plans with them', async () => {
    mock.mine = [{ playerId: 'p-strong', gameUid: 1001, name: 'Strong' }];
    show();
    await screen.findByText('Predicted alliance score');
    fireEvent.click(screen.getByRole('tab', { name: 'My best' }));
    expect(await screen.findByText('My siege squads')).toBeTruthy();
    // It starts from what is saved for them.
    const heroes = screen.getAllByRole('textbox', { name: 'Heroes' }) as HTMLInputElement[];
    expect(heroes.map((h) => h.value)).toEqual(['Darian, Lan', 'Rosa', '', 'Lucas']);
    fireEvent.change(heroes[1] as HTMLElement, { target: { value: 'Rosa, Lucas' } });
    fireEvent.blur(heroes[1] as HTMLElement);
    fireEvent.click(screen.getAllByText('Remove')[3] as HTMLElement);
    fireEvent.click(screen.getByText('Save my squads'));
    await waitFor(() => expect(mock.saveOwn).toHaveBeenCalledTimes(1));
    const [alliance, player, saved] = mock.saveOwn.mock.calls[0] ?? [];
    expect([alliance, player]).toEqual(['a1', 'p-strong']);
    expect(saved.squads.map((q: { id: string }) => q.id)).toEqual(['a0', 'a1', 'a2']);
    expect(saved.squads[1].heroes).toEqual(['Rosa', 'Lucas']);
    expect(screen.getByText(/Your squads are saved/)).toBeTruthy();
    // An officer's save never carries them.
    expect(mock.save).not.toHaveBeenCalled();
  });

  it("plans with a member's own squads, shows them, and keeps them out of the saved row", async () => {
    mock.role = 'officer';
    mock.own = [
      {
        playerId: 'p-strong',
        gameUid: 1001,
        updatedAt: '2026-12-11T09:00:00Z',
        gFull: 2.8,
        gOut: null,
        maxOut: 4,
        garrisonHeroes: [],
        squads: [{ id: 'own-1', cp: 1.7, heroes: ['Megan'] }],
      },
    ];
    show();
    await screen.findByText('Predicted alliance score');
    openRow('Strong');
    expect(screen.getByText('Megan team')).toBeTruthy();
    expect(screen.queryByText('Darian team')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Members' }));
    expect(screen.getByText('Own squads · 2026-12-11')).toBeTruthy();
    expect(screen.getByText(/put in their own squads \(2026-12-11\)/)).toBeTruthy();
    // The editor still holds what officers saved.
    expect((screen.getAllByRole('textbox', { name: 'Heroes' })[0] as HTMLInputElement).value).toBe(
      'Darian, Lan',
    );
    fireEvent.change(screen.getByRole('textbox', { name: 'Garrison' }), {
      target: { value: '2.6' },
    });
    fireEvent.blur(screen.getByRole('textbox', { name: 'Garrison' }));
    fireEvent.click(screen.getByText('Save members'));
    await waitFor(() => expect(mock.save).toHaveBeenCalledTimes(1));
    const [, patch] = mock.save.mock.calls[0] ?? [];
    const strong = patch.members.find((m: Member) => m.id === 'a');
    expect(strong.gFull).toBe(2.6);
    expect(strong.squads.map((q: { id: string }) => q.id)).toEqual(['a0', 'a1', 'a2', 'a3']);
  });

  it("keeps a plan's entry for a member's own squad through an officer's save", async () => {
    mock.role = 'officer';
    mock.own = [
      {
        playerId: 'p-strong',
        gameUid: 1001,
        updatedAt: '2026-12-11T09:00:00Z',
        gFull: 2.8,
        gOut: null,
        maxOut: 4,
        garrisonHeroes: [],
        squads: [{ id: 'own-1', cp: 1.7, heroes: ['Megan'] }],
      },
    ];
    // As fetchSimData now gives it: not filtered by the saved members.
    mock.data = data({ plan: { 'own-1': { A: 'c', B: null }, gone: { A: 'c', B: null } } });
    show();
    await screen.findByText('Predicted alliance score');
    fireEvent.click(screen.getByText('Save plan'));
    await waitFor(() => expect(mock.save).toHaveBeenCalledTimes(1));
    const [, patch] = mock.save.mock.calls[0] ?? [];
    expect(patch.plan).toEqual({ 'own-1': { A: 'c', B: null } });
    expect(patch.members).toBeUndefined();
  });
});

/** Built from the game: a deck of five and three rally lineups, the strongest
 * heroes left out of the squads that march (16-20 have no lineup of their own
 * until they are typed). */
const heroPower = (id: number) => 6_200_000 - id * 200_000;
const seenLineup = (ids: number[], factor: number, day: string) => ({
  heroes: ids.map((id) => ({ hero_id: id, star: 5, power: heroPower(id) })),
  units: null,
  troop_factor: factor,
  seen_at: `${day}T12:00:00Z`,
});
const gameRow = (gameUid: number, name: string, power: number): GameMember => ({
  gameUid,
  name,
  cityPos: null,
  joinPace: null,
  joinLegs: 0,
  maxAtOnce: null,
  fourAtOnceAt: null,
  passUntil: null,
  garrison: {
    power,
    seenAt: '2026-12-10T10:00:00Z',
    heroes: [1, 2, 3, 4, 5].map((id) => ({ hero_id: id, star: 5, power: heroPower(id) })),
  },
  // One weak squad marches, and an older lineup shows five stronger heroes.
  lineups: [
    seenLineup([11, 12, 13, 14, 15], 330, '2026-12-14'),
    seenLineup([6, 7, 8, 9, 11], 420, '2026-11-20'),
  ],
});

describe('squads from heroes', () => {
  const open = async () => {
    show();
    await screen.findByText('Predicted alliance score');
    fireEvent.click(screen.getByRole('tab', { name: 'My best' }));
    expect(await screen.findByText('Squads from heroes')).toBeTruthy();
  };

  beforeEach(() => {
    window.localStorage.clear();
    mock.data = data({ members: [], updatedAt: null, source: null });
    mock.game = [gameRow(1001, 'Strong', 900_000_000), gameRow(1002, 'Friend', 300_000_000)];
  });

  it('builds them for your own character and saves them as your siege squads', async () => {
    mock.mine = [{ playerId: 'p-strong', gameUid: 1001, name: 'Strong' }];
    await open();
    fireEvent.click(screen.getByText('Find the best squads'));
    expect(await screen.findByText(/The best found scores [\d,]+, [\d.]+% more/)).toBeTruthy();
    // Somebody is at home in each half of the siege, and it says who.
    const cards = [...document.querySelectorAll('.siege-lineups li')].map((x) => x.textContent);
    for (const half of ['Waves 1–20', 'Waves 21–25']) {
      expect(cards.filter((c) => c?.includes(`${half}: Defends the city`))).toHaveLength(1);
    }
    fireEvent.click(screen.getByText('Use as my siege squads'));
    await waitFor(() => expect(mock.saveOwn).toHaveBeenCalledTimes(1));
    const [alliance, player, saved] = mock.saveOwn.mock.calls[0] ?? [];
    expect([alliance, player]).toEqual(['a1', 'p-strong']);
    expect(saved.squads.filter((q: { home?: boolean }) => q.home)).toHaveLength(1);
    const heroes = saved.squads.flatMap((q: { heroes: string[] }) => q.heroes);
    expect(new Set(heroes).size).toBe(heroes.length);
    // More than today's one squad and the deck.
    expect(saved.squads.length).toBeGreaterThan(1);
    expect(await screen.findByText(/Your squads are saved/)).toBeTruthy();
    expect(mock.save).not.toHaveBeenCalled();
  });

  it('shows them for somebody else without offering to save', async () => {
    await open();
    fireEvent.click(screen.getByText('Find the best squads'));
    expect(await screen.findByText(/own account can save these/)).toBeTruthy();
    expect(screen.queryByText('Use as my siege squads')).toBeNull();
  });

  it('builds them for a member whose lineups all borrow from the arena deck', async () => {
    mock.mine = [{ playerId: 'p-strong', gameUid: 1001, name: 'Strong' }];
    // Two deck heroes in every lineup: none counts as a squad beside the deck.
    mock.game = [
      {
        ...gameRow(1001, 'Strong', 900_000_000),
        lineups: [
          seenLineup([1, 2, 6, 7, 8], 420, '2026-12-14'),
          seenLineup([3, 4, 9, 11, 12], 380, '2026-12-13'),
        ],
      },
      gameRow(1002, 'Friend', 300_000_000),
    ];
    await open();
    expect(screen.getByRole('combobox', { name: 'Member' })).toHaveProperty('value', 'u1001');
    expect(screen.getByText(/No squads of Strong are known yet/)).toBeTruthy();
    expect(screen.getByText('Find my best')).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByText('Find the best squads'));
    expect(await screen.findByText(/No squads of today to compare it with/)).toBeTruthy();
    expect(screen.getByText('Use as my siege squads')).toBeTruthy();
  });

  it('lets somebody seen only in the arena type the rest of their heroes', async () => {
    mock.game = [
      { ...gameRow(1001, 'Strong', 900_000_000), lineups: [] },
      gameRow(1002, 'Friend', 300_000_000),
    ];
    await open();
    // Not the one the tab opens on while others have squads to place.
    const members = screen.getByRole('combobox', { name: 'Member' });
    expect(members).toHaveProperty('value', 'u1002');
    fireEvent.change(members, { target: { value: 'u1001' } });
    expect(screen.getByText(/5 heroes known: not enough/)).toBeTruthy();
    const add = screen.getByRole('combobox', { name: 'Add hero' }) as HTMLSelectElement;
    for (const id of [...add.options]
      .map((o) => o.value)
      .filter((v) => v !== '')
      .slice(0, 5)) {
      fireEvent.change(add, { target: { value: id } });
      fireEvent.change(screen.getByPlaceholderText('6.1M'), { target: { value: '4.1M' } });
      fireEvent.click(screen.getByText('Add'));
    }
    expect(screen.queryByText(/heroes known: not enough/)).toBeNull();
    expect(screen.getByText('Find the best squads')).toHaveProperty('disabled', false);
  });

  it('drops an answer once the heroes change, and keeps the change', async () => {
    await open();
    fireEvent.click(screen.getByText('Find the best squads'));
    expect(await screen.findByText(/The best found scores/)).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Use 1' }));
    expect(screen.queryByText(/The best found scores/)).toBeNull();
    expect(JSON.parse(window.localStorage.getItem('dw.siege.heroes.1001') ?? '{}')).toEqual({
      1: null,
    });
    // Out of the pool, still in the list to be put back.
    expect(screen.getByRole('checkbox', { name: 'Use 1' })).toHaveProperty('checked', false);
  });

  it('asks for a deck power the read did not carry, and takes it typed', async () => {
    const [strong] = mock.game as GameMember[];
    const row = strong as GameMember;
    mock.game = [
      {
        ...row,
        garrison: {
          ...(row.garrison as NonNullable<GameMember['garrison']>),
          heroes: [1, 2, 3, 4, 5].map((id) => ({
            hero_id: id,
            star: 5,
            ...(id === 5 ? {} : { power: heroPower(id) }),
          })),
        },
      },
    ];
    await open();
    expect(screen.getByText(/The power of 5 is not known/)).toBeTruthy();
    const input = screen.getByRole('textbox', { name: 'Power of 5' });
    fireEvent.change(input, { target: { value: 'strong' } });
    fireEvent.blur(input);
    expect(screen.getByText(/is not a hero power/)).toBeTruthy();
    fireEvent.change(input, { target: { value: '5.2M' } });
    fireEvent.blur(input);
    expect(screen.queryByText(/The power of 5 is not known/)).toBeNull();
    expect((screen.getByRole('textbox', { name: 'Power of 5' }) as HTMLInputElement).value).toBe(
      '5,200,000',
    );
  });

  it('filters and sorts the hero list', async () => {
    await open();
    const table = screen.getByRole('checkbox', { name: 'Use 1' }).closest('table') as HTMLElement;
    const first = () => within(table).getAllByRole('rowheader')[0]?.textContent;
    expect(first()).toBe('1');
    fireEvent.click(within(table).getByRole('button', { name: /Power/ }));
    expect(first()).toBe('15');
    fireEvent.change(screen.getByPlaceholderText('Search heroes'), { target: { value: 'Cyr' } });
    expect(
      within(table)
        .getAllByRole('rowheader')
        .map((h) => h.textContent),
    ).toEqual(['Cyrus']);
  });
});

describe('the siege simulator with unsaved edits', () => {
  /** Whether closing the tab, leaving the page or switching the alliance asks. */
  const leavingAsks = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  const savePlan = async () => {
    // Flush the effect that removes the beforeunload listener as well as
    // the text change. The follow-up read can still be pending.
    await act(async () => {
      fireEvent.click(screen.getByText('Save plan'));
    });
    expect(screen.getByText('Plan saved.')).toBeTruthy();
  };
  const sendRosa = () => {
    openRow('Strong');
    fireEvent.change(screen.getByRole('combobox', { name: 'Rosa team in waves 1–20' }), {
      target: { value: 'c' },
    });
  };

  it("asks before an officer's hand-made plan is left, until it is saved", async () => {
    mock.role = 'officer';
    show();
    await screen.findByText('Predicted alliance score');
    expect(leavingAsks()).toBe(false);
    sendRosa();
    expect(leavingAsks()).toBe(true);
    await savePlan();
    expect(leavingAsks()).toBe(false);
  });

  it('still asks about a changed burn guard once a button has replaced the plan', async () => {
    mock.role = 'officer';
    show();
    await screen.findByText('Predicted alliance score');
    fireEvent.change(screen.getByRole('combobox', { name: "Don't burn" }), {
      target: { value: '0.8' },
    });
    fireEvent.click(screen.getByText('Send nothing'));
    expect(leavingAsks()).toBe(true);
    await savePlan();
    expect(leavingAsks()).toBe(false);
  });

  it('asks nothing of a member trying plans out, who has nothing to save', async () => {
    show();
    await screen.findByText('Predicted alliance score');
    sendRosa();
    expect(leavingAsks()).toBe(false);
  });

  it('asks about members typed or imported, not about those the game filled in', async () => {
    mock.role = 'officer';
    mock.data = data({ members: [], updatedAt: null, source: null });
    mock.game = [GAME_STRONG];
    show();
    await screen.findByText('Predicted alliance score');
    expect(leavingAsks()).toBe(false);
    fireEvent.click(screen.getByRole('tab', { name: 'Teams' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Team for Strong' }), {
      target: { value: '1' },
    });
    expect(leavingAsks()).toBe(true);
  });

  it('asks about squads a member has typed for themselves', async () => {
    mock.mine = [{ playerId: 'p-strong', gameUid: 1001, name: 'Strong' }];
    show();
    await screen.findByText('Predicted alliance score');
    fireEvent.click(screen.getByRole('tab', { name: 'My best' }));
    const heroes = await screen.findAllByRole('textbox', { name: 'Heroes' });
    expect(leavingAsks()).toBe(false);
    fireEvent.change(heroes[1] as HTMLElement, { target: { value: 'Rosa, Lucas' } });
    fireEvent.blur(heroes[1] as HTMLElement);
    expect(leavingAsks()).toBe(true);
    fireEvent.click(screen.getByText('Save my squads'));
    await screen.findByText(/Your squads are saved/);
    await waitFor(() => expect(leavingAsks()).toBe(false));
  });

  // A field hands its text over only when it is left.
  it('asks about text still being typed into a member of the officers', async () => {
    mock.role = 'officer';
    show();
    await screen.findByText('Predicted alliance score');
    fireEvent.click(screen.getByRole('tab', { name: 'Members' }));
    const cp = screen.getAllByRole('textbox', { name: 'CP' })[0] as HTMLInputElement;
    const saved = cp.value;
    fireEvent.change(cp, { target: { value: '9' } });
    expect(leavingAsks()).toBe(true);
    fireEvent.change(cp, { target: { value: saved } });
    expect(leavingAsks()).toBe(false);
    fireEvent.change(cp, { target: { value: '9' } });
    fireEvent.blur(cp);
    expect(leavingAsks()).toBe(true);
  });

  it('asks about text still being typed into their own squads', async () => {
    mock.mine = [{ playerId: 'p-strong', gameUid: 1001, name: 'Strong' }];
    show();
    await screen.findByText('Predicted alliance score');
    fireEvent.click(screen.getByRole('tab', { name: 'My best' }));
    const heroes = (await screen.findAllByRole('textbox', { name: 'Heroes' }))[1] as HTMLElement;
    fireEvent.change(heroes, { target: { value: 'Rosa, Luc' } });
    expect(leavingAsks()).toBe(true);
    // The form goes, and what was being typed with it: tapping a tab on a
    // phone does not leave the field first.
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(screen.getByRole('tab', { name: 'Plan' }));
    expect(screen.getByText('My siege squads')).toBeTruthy();
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('tab', { name: 'Plan' }));
    expect(screen.queryByText('My siege squads')).toBeNull();
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(leavingAsks()).toBe(false);
  });

  /** What a member saved for themselves, earlier today. */
  const ownEntry = (playerId: string, over: Partial<Member>): OwnEntry => ({
    playerId,
    gameUid: 1001,
    updatedAt: '2026-12-26T09:00:00Z',
    gOut: null,
    maxOut: 3,
    garrisonHeroes: [],
    squads: over.squads ?? [],
    gFull: 3.3,
  });
  /** My best open, with an edit to the own squads that is not saved. */
  const editOwn = async () => {
    const shown = show();
    await screen.findByText('Predicted alliance score');
    fireEvent.click(screen.getByRole('tab', { name: 'My best' }));
    const garrison = (await screen.findAllByRole('textbox', { name: 'Garrison' }))[0];
    fireEvent.change(garrison as HTMLElement, { target: { value: '7.7' } });
    fireEvent.blur(garrison as HTMLElement);
    return shown;
  };
  const garrisonNow = () =>
    (screen.getAllByRole('textbox', { name: 'Garrison' })[0] as HTMLInputElement).value;

  /** The same character's squads, as another device has just saved them. */
  const elsewhere = (updatedAt: string, gFull: number): OwnEntry => ({
    ...ownEntry('p-strong', {}),
    updatedAt,
    gFull,
  });
  const CHANGED = /Your squads were changed on another device/;

  it('keeps an edit to their own squads when another device saves them', async () => {
    mock.mine = [{ playerId: 'p-strong', gameUid: 1001, name: 'Strong' }];
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { readOwnAgain } = await editOwn();
    mock.own = [elsewhere('2026-12-26T09:00:00Z', 3.3)];
    await readOwnAgain();
    await settle();
    expect(garrisonNow()).toBe('7.7');
    expect(leavingAsks()).toBe(true);
    expect(screen.getByText(CHANGED)).toBeTruthy();

    fireEvent.click(screen.getByText('Load the saved squads'));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(garrisonNow()).toBe('7.7');
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByText('Load the saved squads'));
    await settle();
    expect(garrisonNow()).toBe('3.3');
    expect(screen.queryByText(CHANGED)).toBeNull();
    expect(leavingAsks()).toBe(false);
  });

  it('keeps text still being typed into their own squads through another save', async () => {
    mock.mine = [{ playerId: 'p-strong', gameUid: 1001, name: 'Strong' }];
    const { readOwnAgain } = show();
    await screen.findByText('Predicted alliance score');
    fireEvent.click(screen.getByRole('tab', { name: 'My best' }));
    const garrison = (await screen.findAllByRole('textbox', { name: 'Garrison' }))[0];
    fireEvent.change(garrison as HTMLElement, { target: { value: '6.6' } });
    mock.own = [elsewhere('2026-12-26T09:00:00Z', 3.3)];
    await readOwnAgain();
    await settle();
    expect(garrisonNow()).toBe('6.6');
  });

  // The key held only the day, so a second save of the day went unseen: the
  // form kept the first, and saving it put the first back.
  it('shows a second save of the same day when nothing here is unsaved', async () => {
    mock.mine = [{ playerId: 'p-strong', gameUid: 1001, name: 'Strong' }];
    mock.own = [elsewhere('2026-12-26T09:00:00Z', 3.3)];
    const { readOwnAgain } = show();
    await screen.findByText('Predicted alliance score');
    fireEvent.click(screen.getByRole('tab', { name: 'My best' }));
    await screen.findAllByRole('textbox', { name: 'Garrison' });
    expect(garrisonNow()).toBe('3.3');
    mock.own = [elsewhere('2026-12-26T10:00:00Z', 4.4)];
    await readOwnAgain();
    await settle();
    expect(garrisonNow()).toBe('4.4');
    expect(screen.queryByText(CHANGED)).toBeNull();
  });

  it('saves their edit over what another device saved, and the notice goes', async () => {
    mock.mine = [{ playerId: 'p-strong', gameUid: 1001, name: 'Strong' }];
    const { readOwnAgain } = await editOwn();
    mock.own = [elsewhere('2026-12-26T09:00:00Z', 3.3)];
    await readOwnAgain();
    await settle();
    mock.saveOwn.mockImplementation(async () => {
      mock.own = [elsewhere('2026-12-26T10:00:00Z', 7.7)];
    });
    fireEvent.click(screen.getByText('Save my squads'));
    await screen.findByText(/Your squads are saved/);
    await waitFor(() => expect(screen.queryByText(CHANGED)).toBeNull());
    expect(mock.saveOwn.mock.calls[0]?.[2].gFull).toBe(7.7);
    expect(garrisonNow()).toBe('7.7');
    expect(leavingAsks()).toBe(false);
  });

  it("does not show another device's squads as saved when they cannot be read back", async () => {
    mock.mine = [{ playerId: 'p-strong', gameUid: 1001, name: 'Strong' }];
    const { readOwnAgain } = await editOwn();
    mock.own = [elsewhere('2026-12-26T09:00:00Z', 3.3)];
    await readOwnAgain();
    await settle();
    mock.ownFails = true;
    fireEvent.click(screen.getByText('Save my squads'));
    await screen.findByText(/Your squads are saved/);
    await settle();
    expect(garrisonNow()).toBe('7.7');
  });

  it('takes their squads out even with an edit in the form', async () => {
    mock.mine = [{ playerId: 'p-strong', gameUid: 1001, name: 'Strong' }];
    mock.own = [elsewhere('2026-12-26T09:00:00Z', 3.3)];
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    mock.deleteOwn.mockImplementation(async () => {
      mock.own = [];
    });
    await editOwn();
    fireEvent.click(screen.getByText('Use the saved squads again'));
    await screen.findByText(/Your squads are taken out/);
    await waitFor(() => expect(leavingAsks()).toBe(false));
    expect(garrisonNow()).not.toBe('7.7');
    expect(screen.queryByText(CHANGED)).toBeNull();
  });

  it('keeps their own squads when another character or tab is refused', async () => {
    mock.mine = [
      { playerId: 'p-strong', gameUid: 1001, name: 'Strong' },
      { playerId: 'p-mid', gameUid: 1002, name: 'Mid' },
    ];
    mock.data = data({
      members: MEMBERS.map((m) => (m.id === 'b' ? { ...m, gameUid: 1002 } : m)),
    });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await editOwn();
    const character = screen.getByRole('combobox', { name: 'Character' }) as HTMLSelectElement;
    fireEvent.change(character, { target: { value: 'p-mid' } });
    expect(character.value).toBe('p-strong');
    fireEvent.click(screen.getByRole('tab', { name: 'Notice' }));
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(garrisonNow()).toBe('7.7');
    // The tab already open drops nothing.
    fireEvent.click(screen.getByRole('tab', { name: 'My best' }));
    expect(confirm).toHaveBeenCalledTimes(2);

    confirm.mockReturnValue(true);
    fireEvent.change(character, { target: { value: 'p-mid' } });
    expect(character.value).toBe('p-mid');
    expect(garrisonNow()).toBe('0.8');
  });

  // Saving reads the row again, and the page starts over from it.
  it('asks before saving the plan drops their own squads', async () => {
    mock.role = 'officer';
    mock.mine = [{ playerId: 'p-strong', gameUid: 1001, name: 'Strong' }];
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await editOwn();
    fireEvent.click(screen.getByText('Save plan'));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(mock.save).not.toHaveBeenCalled();
    expect(garrisonNow()).toBe('7.7');
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByText('Save plan'));
    await waitFor(() => expect(mock.save).toHaveBeenCalledTimes(1));
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it('asks nothing between tabs over an officer plan, which every tab keeps', async () => {
    mock.role = 'officer';
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    show();
    await screen.findByText('Predicted alliance score');
    sendRosa();
    for (const name of ['My best', 'Members', 'Plan']) {
      fireEvent.click(screen.getByRole('tab', { name }));
    }
    expect(confirm).not.toHaveBeenCalled();
    expect(leavingAsks()).toBe(true);
  });

  it('asks before squads built from heroes replace the ones being typed', async () => {
    window.localStorage.clear();
    mock.mine = [{ playerId: 'p-strong', gameUid: 1001, name: 'Strong' }];
    mock.data = data({ members: [], updatedAt: null, source: null });
    mock.game = [gameRow(1001, 'Strong', 900_000_000), gameRow(1002, 'Friend', 300_000_000)];
    mock.own = [ownEntry('p-strong', { squads: [{ id: 'own-1', cp: 0.9, heroes: ['Megan'] }] })];
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await editOwn();
    fireEvent.click(screen.getByText('Find the best squads'));
    fireEvent.click(await screen.findByText('Use as my siege squads'));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(mock.saveOwn).not.toHaveBeenCalled();
    expect(screen.queryByText(/Your squads are saved/)).toBeNull();
    expect(garrisonNow()).toBe('7.7');

    // On a yes the form shows what was saved, though it was saved before today:
    // left as it was, its own Save would write the old squads back.
    confirm.mockReturnValue(true);
    mock.saveOwn.mockImplementation(async (_alliance, playerId, member) => {
      mock.own = [ownEntry(playerId, member)];
    });
    const use = screen.getByRole('button', { name: 'Use as my siege squads' });
    await waitFor(() => expect((use as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(use);
    await waitFor(() => expect(garrisonNow()).toBe('3.3'));
    confirm.mockClear();
    fireEvent.click(screen.getByRole('tab', { name: 'Notice' }));
    expect(confirm).not.toHaveBeenCalled();
  });

  it('counts text still in a field when hero squads would replace it', async () => {
    window.localStorage.clear();
    mock.mine = [{ playerId: 'p-strong', gameUid: 1001, name: 'Strong' }];
    mock.data = data({ members: [], updatedAt: null, source: null });
    mock.game = [gameRow(1001, 'Strong', 900_000_000), gameRow(1002, 'Friend', 300_000_000)];
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    show();
    await screen.findByText('Predicted alliance score');
    fireEvent.click(screen.getByRole('tab', { name: 'My best' }));
    await screen.findByText('My siege squads');
    fireEvent.change(screen.getAllByRole('textbox', { name: 'Garrison' })[0] as HTMLElement, {
      target: { value: '8.8' },
    });
    fireEvent.click(screen.getByText('Find the best squads'));
    fireEvent.click(await screen.findByText('Use as my siege squads'));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(mock.saveOwn).not.toHaveBeenCalled();
    expect(garrisonNow()).toBe('8.8');
  });

  it("keeps another character's squads being typed when hero squads are saved", async () => {
    window.localStorage.clear();
    mock.mine = [
      { playerId: 'p-friend', gameUid: 1002, name: 'Friend' },
      { playerId: 'p-strong', gameUid: 1001, name: 'Strong' },
    ];
    mock.data = data({ members: [], updatedAt: null, source: null });
    mock.game = [gameRow(1001, 'Strong', 900_000_000), gameRow(1002, 'Friend', 300_000_000)];
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await editOwn();
    // The form is on Friend; the hero squads are built for Strong.
    const member = screen.getByRole('combobox', { name: 'Member' }) as HTMLSelectElement;
    const strong = [...member.options].find((o) => o.text === 'Strong');
    fireEvent.change(member, { target: { value: strong?.value } });
    fireEvent.click(screen.getByText('Find the best squads'));
    fireEvent.click(await screen.findByText('Use as my siege squads'));
    expect(await screen.findByText(/Your squads are saved/)).toBeTruthy();
    expect(mock.saveOwn.mock.calls[0]?.[1]).toBe('p-strong');
    expect(confirm).not.toHaveBeenCalled();
    expect(garrisonNow()).toBe('7.7');
  });

  it('asks before the saved squads take the place of the ones being typed', async () => {
    mock.mine = [{ playerId: 'p-strong', gameUid: 1001, name: 'Strong' }];
    mock.own = [ownEntry('p-strong', { squads: [{ id: 'own-1', cp: 1.7, heroes: ['Megan'] }] })];
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await editOwn();
    fireEvent.click(screen.getByText('Use the saved squads again'));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(mock.deleteOwn).not.toHaveBeenCalled();
    expect(garrisonNow()).toBe('7.7');

    confirm.mockReturnValue(true);
    mock.deleteOwn.mockImplementation(async () => {
      mock.own = [];
    });
    fireEvent.click(screen.getByText('Use the saved squads again'));
    await waitFor(() => expect(garrisonNow()).toBe('2.5'));
  });

  it("asks before a button replaces an officer's hand-made plan", async () => {
    mock.role = 'officer';
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    show();
    await screen.findByText('Predicted alliance score');
    fireEvent.click(screen.getByText('Best for the alliance'));
    await waitFor(() => expect(screen.queryByText(/^Working/)).toBeNull());
    // A computed plan is nobody's work.
    expect(confirm).not.toHaveBeenCalled();
    sendRosa();
    fireEvent.click(screen.getByText('Send nothing'));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Edited by hand')).toBeTruthy();
    expect(leavingAsks()).toBe(true);
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByText('Send nothing'));
    expect(screen.queryByText('Edited by hand')).toBeNull();
    expect(leavingAsks()).toBe(false);
  });

  /** The officers' member form, with one squad power changed. */
  const editMember = (cp: string) => {
    fireEvent.click(screen.getByRole('tab', { name: 'Members' }));
    const field = screen.getAllByRole('textbox', { name: 'CP' })[0] as HTMLElement;
    fireEvent.change(field, { target: { value: cp } });
    fireEvent.blur(field);
  };
  const rosa = () => {
    openRow('Strong');
    return screen.getByRole('combobox', { name: 'Rosa team in waves 1–20' }) as HTMLSelectElement;
  };

  it('keeps a hand-made plan when a member is edited', async () => {
    mock.role = 'officer';
    show();
    await screen.findByText('Predicted alliance score');
    sendRosa();
    editMember('9');
    fireEvent.click(screen.getByRole('tab', { name: 'Plan' }));
    expect(rosa().value).toBe('c');
    expect(screen.getByText('Edited by hand')).toBeTruthy();
    fireEvent.click(screen.getByText('Save plan'));
    await waitFor(() => expect(mock.save).toHaveBeenCalledTimes(1));
    expect(mock.save.mock.calls[0]?.[1].plan.a1.A).toBe('c');
  });

  it('keeps the saved plan when a member is edited and saved', async () => {
    mock.role = 'officer';
    mock.data = data({ plan: { a1: { A: 'c', B: null } } });
    show();
    await screen.findByText('Predicted alliance score');
    editMember('9');
    fireEvent.click(screen.getByText('Save members'));
    await waitFor(() => expect(mock.save).toHaveBeenCalledTimes(1));
    expect(mock.save.mock.calls[0]?.[1].plan.a1.A).toBe('c');
  });

  it('has no hand-made plan left once other members are imported', async () => {
    mock.role = 'officer';
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    show();
    await screen.findByText('Predicted alliance score');
    sendRosa();
    fireEvent.click(screen.getByRole('tab', { name: 'Members' }));
    const others = [{ id: 'z', name: 'New', gFull: 1, gOut: 1, maxOut: 3, squads: [] }];
    fireEvent.change(screen.getByLabelText('Import members (JSON)'), {
      target: { files: [new File([JSON.stringify(others)], 'm.json')] },
    });
    await waitFor(() => expect(screen.queryByText('Edited by hand')).toBeNull());
    fireEvent.click(screen.getByText('Send nothing'));
    expect(confirm).not.toHaveBeenCalled();
    expect(leavingAsks()).toBe(true);
  });

  const theirs = 'Somebody else saved this plan while you were editing it.';
  /** A read shows a moment after it lands. */
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  const LATER = '2026-12-26T12:00:00Z';

  it("keeps an officer's edits when another officer's save is read", async () => {
    mock.role = 'officer';
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { readAgain } = show();
    await screen.findByText('Predicted alliance score');
    sendRosa();
    mock.data = data({ updatedAt: LATER, plan: { a1: { A: 'b', B: null } } });
    await readAgain();
    await settle();
    expect(await screen.findByText(new RegExp(theirs))).toBeTruthy();
    expect(rosa().value).toBe('c');
    expect(leavingAsks()).toBe(true);

    // Theirs only when asked for, and only on a yes.
    fireEvent.click(screen.getByRole('button', { name: 'Load their version' }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(rosa().value).toBe('c');
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Load their version' }));
    await settle();
    expect(rosa().value).toBe('b');
    expect(screen.queryByText(new RegExp(theirs))).toBeNull();
    expect(leavingAsks()).toBe(false);
  });

  it("keeps a plan worked out here when another officer's save is waiting", async () => {
    mock.role = 'officer';
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { readAgain } = show();
    await screen.findByText('Predicted alliance score');
    sendRosa();
    mock.data = data({ updatedAt: LATER, plan: { a1: { A: 'b', B: null } } });
    await readAgain();
    await settle();
    fireEvent.click(screen.getByText('Send nothing'));
    await settle();
    expect(rosa().value).toBe('');
    expect(screen.getByText(new RegExp(theirs))).toBeTruthy();
    fireEvent.click(screen.getByText('Best for the alliance'));
    await waitFor(() => expect(screen.queryByText(/^Working/)).toBeNull());
    await settle();
    expect(screen.getByText('Best for the alliance').className).toBe('primary');
    expect(screen.getByText(new RegExp(theirs))).toBeTruthy();
  });

  it("takes another officer's save quietly when nothing here is unsaved", async () => {
    mock.role = 'officer';
    const { readAgain } = show();
    await screen.findByText('Predicted alliance score');
    mock.data = data({ updatedAt: LATER, plan: { a1: { A: 'b', B: null } } });
    await readAgain();
    await settle();
    await settle();
    expect(rosa().value).toBe('b');
    expect(screen.queryByText(new RegExp(theirs))).toBeNull();
  });

  it('keeps text a member is typing about themselves when an officer saves', async () => {
    mock.mine = [{ playerId: 'p-strong', gameUid: 1001, name: 'Strong' }];
    const { readAgain } = show();
    await screen.findByText('Predicted alliance score');
    fireEvent.click(screen.getByRole('tab', { name: 'My best' }));
    await screen.findByText('My siege squads');
    fireEvent.change(screen.getAllByRole('textbox', { name: 'Garrison' })[0] as HTMLElement, {
      target: { value: '8.8' },
    });
    mock.data = data({ updatedAt: LATER });
    await readAgain();
    await settle();
    expect(garrisonNow()).toBe('8.8');
    // It is not their plan, and saving their own squads replaces nobody's.
    expect(screen.queryByText(new RegExp(theirs))).toBeNull();
  });

  it('starts over from its own save, without taking it for somebody else’s', async () => {
    mock.role = 'officer';
    mock.save.mockImplementation(async () => {
      mock.data = data({ updatedAt: LATER, plan: { a1: { A: 'c', B: null } } });
    });
    show();
    await screen.findByText('Predicted alliance score');
    sendRosa();
    fireEvent.click(screen.getByText('Save plan'));
    await screen.findByText('Saved plan');
    expect(screen.queryByText(new RegExp(theirs))).toBeNull();
    expect(rosa().value).toBe('c');
    expect(leavingAsks()).toBe(false);
  });

  it('stops warning after the write succeeds even while the refreshed plan is pending', async () => {
    mock.role = 'officer';
    show();
    await screen.findByText('Predicted alliance score');
    sendRosa();
    const field = rosa();
    expect(leavingAsks()).toBe(true);
    let finishRead: (row: SimData) => void = () => undefined;
    mock.data = new Promise<SimData>((resolve) => {
      finishRead = resolve;
    });
    await savePlan();
    expect(field.closest('[inert]')).not.toBeNull();
    expect(leavingAsks()).toBe(false);
    await act(async () =>
      finishRead(data({ updatedAt: LATER, plan: { a1: { A: 'c', B: null } } })),
    );
    await screen.findByText('Saved plan');
    expect(rosa().value).toBe('c');
    expect(leavingAsks()).toBe(false);
  });

  it('takes no edits while a save is on its way, which would lose them', async () => {
    mock.role = 'officer';
    let fail: (error: Error) => void = () => undefined;
    mock.save.mockImplementation(
      () =>
        new Promise((_, reject) => {
          fail = reject;
        }),
    );
    show();
    await screen.findByText('Predicted alliance score');
    sendRosa();
    const field = rosa();
    expect(field.closest('[inert]')).toBeNull();
    fireEvent.click(screen.getByText('Save plan'));
    expect(field.closest('[inert]')).not.toBeNull();
    await act(async () => fail(new Error('offline')));
    expect(field.closest('[inert]')).toBeNull();
    expect(leavingAsks()).toBe(true);
  });

  it('asks before a tab takes text still being typed into the officers’ members', async () => {
    mock.role = 'officer';
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    show();
    await screen.findByText('Predicted alliance score');
    fireEvent.click(screen.getByRole('tab', { name: 'Members' }));
    const cp = screen.getAllByRole('textbox', { name: 'CP' })[0] as HTMLInputElement;
    fireEvent.change(cp, { target: { value: '9' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Plan' }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(cp.value).toBe('9');
  });
});
