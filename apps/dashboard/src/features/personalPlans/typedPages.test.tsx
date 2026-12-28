// The typed halves of the Siege and Merchant pages, against a small in-memory
// stand-in for the database that writes down every table it is asked for: what a
// community account reads, and saving, opening and deleting a typed plan. Who
// may read whose row is pgTAP's job (465_personal_plans_test.sql).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
type Answer = { data: unknown; error: { code: string; message: string } | null };

const db = vi.hoisted(() => ({
  role: 'community' as string | null | undefined,
  asked: [] as string[],
  rows: [] as Record<string, unknown>[],
  planner: { data: [], error: null } as unknown,
  /** Answers come once this is done. */
  wait: Promise.resolve() as Promise<void>,
  /** What the next personal_plans call answers instead. */
  refuse: null as { code: string; message: string } | null,
}));

vi.mock('../../lib/useSession', () => ({
  useSession: () => ({
    data:
      db.role === undefined
        ? undefined
        : { role: db.role, email: null, userId: 'u-1', playerId: null },
  }),
}));

vi.mock('../../lib/supabase', () => {
  function answer(verb: string, values: Row, id: unknown): Answer {
    if (db.refuse !== null) return { data: null, error: db.refuse };
    const at = db.rows.findIndex((row) => row.plan_id === id);
    if (verb === 'select') return { data: db.rows, error: null };
    if (verb === 'delete') {
      db.rows = db.rows.filter((row) => row.plan_id !== id);
      return { data: null, error: null };
    }
    if (verb === 'update' && at < 0) {
      return { data: null, error: { code: 'PGRST116', message: 'no rows' } };
    }
    const row = {
      plan_id: `new-${db.rows.length + 1}`,
      account_name: '',
      updated_at: '2026-12-28T00:00:00Z',
      ...(verb === 'update' ? db.rows[at] : {}),
      ...values,
    };
    db.rows =
      verb === 'update' ? db.rows.map((old, i) => (i === at ? row : old)) : [...db.rows, row];
    return { data: row, error: null };
  }
  function from(table: string) {
    db.asked.push(table);
    let verb = 'select';
    let values: Row = {};
    let id: unknown = null;
    const query = {
      select: () => query,
      order: () => query,
      limit: () => query,
      single: () => query,
      insert: (row: Row) => {
        verb = 'insert';
        values = row;
        return query;
      },
      update: (row: Row) => {
        verb = 'update';
        values = row;
        return query;
      },
      delete: () => {
        verb = 'delete';
        return query;
      },
      eq: (_: string, value: unknown) => {
        id = value;
        return query;
      },
      // biome-ignore lint/suspicious/noThenProperty: a PostgREST query is awaited like this
      then: (done: (value: unknown) => unknown, failed: (error: unknown) => unknown) =>
        db.wait
          .then(() => (table === 'personal_plans' ? answer(verb, values, id) : db.planner))
          .then(done, failed),
    };
    return query;
  }
  return {
    supabase: {
      from,
      rpc: (name: string) => {
        db.asked.push(`rpc ${name}`);
        return Promise.resolve({ data: null, error: null });
      },
    },
  };
});

import { SavedPlans } from '../planner/SavedPlans';
import { SiegeSimPage } from '../siegeSim/SiegeSimPage';
import { TradeShopPage } from '../tradeShop/TradeShopPage';
import { OursOrTyped } from './OursOrTyped';

const stored = (over: Row): Row => ({
  plan_id: 'plan-1',
  kind: 'siege',
  name: 'Mine',
  account_name: '',
  body: {},
  updated_at: '2026-12-27T00:00:00Z',
  ...over,
});

function show(page: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{page}</QueryClientProvider>);
}

const type = (label: string | RegExp, value: string) => {
  const box = screen.getByLabelText(label);
  fireEvent.change(box, { target: { value } });
  fireEvent.blur(box);
};

function addPerson(name: string, power: string, leads = false) {
  const form = screen.getByRole('button', { name: 'Add' }).closest('form') as HTMLFormElement;
  const inForm = within(form);
  fireEvent.change(inForm.getByLabelText('Name'), { target: { value: name } });
  fireEvent.change(inForm.getByLabelText('Squad 1 power'), { target: { value: power } });
  if (leads) fireEvent.click(inForm.getByLabelText('May lead'));
  fireEvent.submit(form);
}

beforeEach(() => {
  db.role = 'community';
  db.asked = [];
  db.rows = [];
  db.refuse = null;
  db.wait = Promise.resolve();
  db.planner = { data: [], error: null };
  window.location.hash = '';
});
afterEach(cleanup);

describe('a community account', () => {
  it.each([
    ['Siege', <SiegeSimPage key="s" />, 'Your defense'],
    ['Merchant', <TradeShopPage key="m" />, 'People'],
  ])('gets only the typed half of the %s page, and reads nothing else', async (_, page, title) => {
    show(page);
    await waitFor(() => expect(db.asked).toContain('personal_plans'));
    expect(screen.getByRole('heading', { name: title })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: /^Alliance/ })).toBeNull();
    await act(async () => {});
    expect(new Set(db.asked)).toEqual(new Set(['personal_plans']));
  });
});

describe('the two halves', () => {
  const halves = (ours = vi.fn(() => <p>shared</p>)) => (
    <OursOrTyped
      ours={ours}
      oursLabel="Ours"
      typed={() => <input aria-label="typed" />}
      typedLabel="Typed"
    />
  );

  it('opens a member on the alliance half, and keeps typing across a switch', () => {
    db.role = 'member';
    show(halves());
    expect(screen.getByText('shared')).toBeTruthy();
    expect(screen.queryByLabelText('typed')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Typed' }));
    type('typed', 'kept');
    fireEvent.click(screen.getByRole('tab', { name: 'Ours' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Typed' }));
    expect((screen.getByLabelText('typed') as HTMLInputElement).value).toBe('kept');
  });

  it('opens on the typed half at a saved plan’s address', () => {
    db.role = 'member';
    window.location.hash = '#/siege-sim?mine=11111111-1111-4111-8111-111111111111';
    show(halves());
    expect(screen.getByLabelText('typed')).toBeTruthy();
    expect(screen.queryByText('shared')).toBeNull();
  });

  it('makes neither before the account is known', () => {
    db.role = undefined;
    const ours = vi.fn(() => <p>shared</p>);
    show(halves(ours));
    expect(ours).not.toHaveBeenCalled();
  });
});

describe('the siege calculator', () => {
  it('says how far the garrison holds and what the aimed round still needs', () => {
    show(<SiegeSimPage />);
    type('Garrison power, all squads at home', '788M');
    expect(screen.getByText('Round 21')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('To hold round'), { target: { value: '21' } });
    expect(screen.getByText('Enough')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('To hold round'), { target: { value: '22' } });
    expect(screen.getByText(/^exactly [\d,]+ more$/)).toBeTruthy();
  });

  it('takes typed rounds for a difficulty it has no numbers for', () => {
    show(<SiegeSimPage />);
    type('Garrison power, all squads at home', '100M');
    fireEvent.click(screen.getByRole('tab', { name: /^Another/ }));
    expect(screen.getByText(/We have no numbers for this difficulty/)).toBeTruthy();
    type('Round 1: power', '90M');
    type('Round 2: power', '110M');
    expect(screen.getByText('Round 1')).toBeTruthy();
  });

  it('saves under a name, then over the same plan', async () => {
    show(<SiegeSimPage />);
    type('Garrison power, all squads at home', '1.2G');
    type('Plan name', '  D5  ');
    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }));
    await screen.findByRole('button', { name: 'Save changes' });
    expect(db.rows).toHaveLength(1);
    expect(db.rows[0]).toMatchObject({ kind: 'siege', name: 'D5' });
    expect(JSON.stringify(db.rows[0]?.body)).toContain('1200000000');
    type('Garrison power, all squads at home', '1.3G');
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(JSON.stringify(db.rows[0]?.body)).toContain('1300000000'));
    expect(db.rows).toHaveLength(1);
  });

  it('does not switch plans while a save is on its way', async () => {
    db.rows = [stored({}), stored({ plan_id: 'plan-2', name: 'Other' })];
    show(<SiegeSimPage />);
    const pick = (await screen.findByLabelText('Saved plans')) as HTMLSelectElement;
    fireEvent.change(pick, { target: { value: 'plan-1' } });
    type('Garrison power, all squads at home', '1.2G');
    let release = () => {};
    db.wait = new Promise((resolve) => {
      release = resolve;
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(pick.disabled).toBe(true));
    release();
    await waitFor(() => expect(pick.disabled).toBe(false));
  });

  it('counts a new name as an edit', async () => {
    db.rows = [stored({}), stored({ plan_id: 'plan-2', name: 'Other' })];
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    show(<SiegeSimPage />);
    const pick = (await screen.findByLabelText('Saved plans')) as HTMLSelectElement;
    fireEvent.change(pick, { target: { value: 'plan-1' } });
    expect(ask).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await screen.findByText(/^Saved\./);
    type('Plan name', 'Renamed');
    expect(screen.queryByText(/^Saved\./)).toBeNull();
    fireEvent.change(pick, { target: { value: 'plan-2' } });
    expect(ask).toHaveBeenCalledTimes(1);
    expect((screen.getByLabelText('Plan name') as HTMLInputElement).value).toBe('Renamed');
    ask.mockRestore();
  });

  it('keeps a name typed while a save is on its way', async () => {
    show(<SiegeSimPage />);
    type('Plan name', 'First');
    let release = () => {};
    db.wait = new Promise((resolve) => {
      release = resolve;
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }));
    await screen.findByRole('button', { name: 'Saving…' });
    type('Plan name', 'Second');
    release();
    await screen.findByRole('button', { name: 'Save changes' });
    expect((screen.getByLabelText('Plan name') as HTMLInputElement).value).toBe('Second');
    expect(screen.queryByText(/^Saved\./)).toBeNull();
  });

  it('says so when the account is full', async () => {
    show(<SiegeSimPage />);
    await waitFor(() => expect(db.asked).toContain('personal_plans'));
    await act(async () => {});
    db.refuse = { code: 'DW429', message: 'too many' };
    type('Plan name', 'One more');
    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }));
    expect(await screen.findByText(/You have 50 saved plans/)).toBeTruthy();
  });
});

describe('the Merchant builder with typed people', () => {
  it('places typed people in teams, and saves them as text', async () => {
    show(<TradeShopPage />);
    addPerson('Ana', '300M', true);
    addPerson('Ben', '200M');
    fireEvent.click(screen.getByRole('button', { name: 'Auto-build' }));
    expect(screen.getAllByRole('tab', { name: /Team 1/ }).length).toBeGreaterThan(0);
    expect(screen.getByLabelText('Not in a team · 0')).toBeTruthy();
    type('Plan name', 'Friday');
    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }));
    await screen.findByRole('button', { name: 'Save changes' });
    const body = db.rows[0]?.body as { people: Row[]; seats: Row[] };
    expect(body.people).toEqual([
      { name: 'Ana', power: 3e8, leader: true },
      { name: 'Ben', power: 2e8, leader: false },
    ]);
    expect(body.seats).toHaveLength(2);
    expect(body.seats.find((s) => s.person === 0)?.leader).toBe(true);
  });

  it('asks before building over people already placed', () => {
    show(<TradeShopPage />);
    addPerson('Ana', '300M', true);
    fireEvent.click(screen.getByRole('button', { name: 'Auto-build' }));
    fireEvent.click(screen.getByRole('button', { name: 'Auto-build' }));
    expect(screen.getByRole('button', { name: 'Yes, build again' })).toBeTruthy();
  });

  it('opens the plan its address names', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    db.rows = [
      stored({ plan_id: id, kind: 'merchant', name: 'Old', body: { people: [{ name: 'Zed' }] } }),
    ];
    window.location.hash = `#/merchant-builder?mine=${id}`;
    show(<TradeShopPage />);
    expect(await screen.findByDisplayValue('Zed')).toBeTruthy();
    expect((screen.getByLabelText('Plan name') as HTMLInputElement).value).toBe('Old');
  });
});

describe('My account › Plans', () => {
  it('lists typed plans with their page, and deletes on the second click', async () => {
    db.rows = [stored({}), stored({ plan_id: 'plan-2', kind: 'merchant', name: 'Friday' })];
    show(<SavedPlans />);
    const link = await screen.findByRole('link', { name: 'Mine' });
    expect(link.getAttribute('href')).toBe('#/siege-sim?mine=plan-1');
    expect(screen.getByRole('link', { name: 'Friday' }).getAttribute('href')).toBe(
      '#/merchant-builder?mine=plan-2',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Delete Mine' }));
    expect(db.rows).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Yes, delete it' }));
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Mine' })).toBeNull());
    expect(db.rows.map((row) => row.name)).toEqual(['Friday']);
  });

  it('still lists typed plans when Planner plans fail to load', async () => {
    db.rows = [stored({})];
    db.planner = { data: null, error: { code: 'X', message: 'planner down' } };
    show(<SavedPlans />);
    expect(await screen.findByRole('link', { name: 'Mine' })).toBeTruthy();
    expect(await screen.findByText(/planner down/)).toBeTruthy();
  });
});
