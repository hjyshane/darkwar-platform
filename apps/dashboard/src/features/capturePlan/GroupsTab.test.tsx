import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AssignableMember } from '../../lib/hiveFormation';
import { LanguageProvider } from '../../lib/i18n';
// Loaded with this file: compiling it inside the test used up the test's time.
import '../../lib/i18n/catalogs/ko';
import { GroupsTab } from './GroupsTab';
// The kit's mocks are for the editor tests at the end; GroupsTab alone needs none.
import { button, detailOf, loaded, mocks, press, reset, show, step } from './PlanEditor.kit';
import type { Group } from './checks';
import type { Draft } from './draft';

// The site's default language comes from the settings registry; never set here.
vi.mock('../../lib/settings/useSiteSetting', () => ({
  useSiteSetting: (setting: { defaultValue: unknown }) => setting.defaultValue,
}));

const member = (
  playerId: string,
  name: string,
  power: number | null,
  hqLevel: number | null = 30,
  memberRank: number | null = 2,
): AssignableMember => ({ playerId, name, power, hqLevel, memberRank });

const MEMBERS = [
  member('p1', 'Juno', 3_000_000),
  member('p2', 'Kim', 5_000_000),
  member('p3', 'Lark', 1_000_000),
  member('p4', 'Ashby', 4_000_000),
  member('p5', 'Nil', null, null, null),
];

const draft = (over: Partial<Draft> = {}): Draft => ({
  name: 'Opening',
  seasonId: 5,
  camp: 1,
  steps: [],
  groupOf: new Map<string, Group>([
    ['p1', 'B'],
    ['p2', 'A'],
    ['p3', 'B'],
  ]),
  ...over,
});

const tab = (over: Partial<Parameters<typeof GroupsTab>[0]> = {}) => {
  const onSetGroup = vi.fn();
  const view = render(
    <GroupsTab
      draft={draft()}
      members={MEMBERS}
      onSetGroup={onSetGroup}
      readOnly={false}
      {...over}
    />,
  );
  return { ...view, onSetGroup };
};

const names = () => screen.queryAllByRole('rowheader').map((cell) => cell.textContent);
const header = (name: string) =>
  within(screen.getByRole('columnheader', { name: new RegExp(`^${name}`) })).getByRole('button');
const chip = (name: string) => button(name);
const select = (name: string) =>
  screen.getByRole('combobox', { name: `Group of ${name}` }) as HTMLSelectElement;
const cells = (name: string) =>
  within(screen.getByRole('rowheader', { name }).closest('tr') as HTMLTableRowElement)
    .getAllByRole('cell')
    .map((cell) => cell.textContent);
const totals = () =>
  within(screen.getByRole('list', { name: 'Group totals' }))
    .getAllByRole('listitem')
    .map((item) => item.textContent);

beforeEach(reset);
afterEach(cleanup);

describe('GroupsTab', () => {
  it('asks for the chosen group, and for none with No group', () => {
    const view = tab();
    fireEvent.change(select('Ashby'), { target: { value: 'B' } });
    expect(view.onSetGroup).toHaveBeenLastCalledWith('p4', 'B');
    fireEvent.change(select('Juno'), { target: { value: '' } });
    expect(view.onSetGroup).toHaveBeenLastCalledWith('p1', null);
  });

  it('starts strongest first, with unknown power last either way', () => {
    tab();
    expect(names()).toEqual(['Kim', 'Ashby', 'Juno', 'Lark', 'Nil']);
    fireEvent.click(header('Power'));
    expect(names()).toEqual(['Lark', 'Juno', 'Ashby', 'Kim', 'Nil']);
    expect(cells('Nil').slice(0, 3)).toEqual(['—', '—', '—']);
  });

  it('sorts by group and then name', () => {
    tab();
    fireEvent.click(header('Group'));
    fireEvent.click(header('Member'), { shiftKey: true });
    // Both descending: B before A, Lark before Juno; no group last, Nil before Ashby.
    expect(names()).toEqual(['Lark', 'Juno', 'Kim', 'Nil', 'Ashby']);
  });

  it('shows only the pressed groups, and everyone with none pressed', () => {
    tab();
    fireEvent.click(chip('No group'));
    expect(names()).toEqual(['Ashby', 'Nil']);
    fireEvent.click(chip('Group A'));
    expect(names()).toEqual(['Kim', 'Ashby', 'Nil']);
    fireEvent.click(chip('No group'));
    fireEvent.click(chip('Group A'));
    expect(names()).toHaveLength(5);
  });

  it('searches by name together with the chips, and says when nobody is left', () => {
    tab();
    fireEvent.click(chip('Group B'));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'ki' } });
    expect(names()).toEqual([]);
    expect(screen.getByText('No member matches these filters.')).toBeTruthy();
  });

  it('totals the whole of each group, whatever is filtered', () => {
    tab();
    const before = totals();
    expect(before).toEqual([
      'Group APeople: 1 · 5M',
      'Group BPeople: 2 · 4M',
      'Group CPeople: 0 · 0',
      'Group DPeople: 0 · 0',
    ]);
    fireEvent.click(chip('No group'));
    expect(totals()).toEqual(before);
  });

  it('counts unknown power as nothing in a total', () => {
    tab({ draft: draft({ groupOf: new Map<string, Group>([['p5', 'C']]) }) });
    expect(totals()[2]).toBe('Group CPeople: 1 · 0');
  });

  it('counts a step once for a member in its group and also named', () => {
    const steps = [
      step(1046, { groups: ['B'], people: ['p1'] }),
      step(1047, { people: ['p1'] }),
      step(1048, { takenBy: 'ally' }),
    ];
    tab({ draft: draft({ steps }) });
    expect(cells('Juno').at(-1)).toBe('2');
    expect(cells('Lark').at(-1)).toBe('1');
    expect(cells('Kim').at(-1)).toBe('0');
  });

  it('heads the rank column with the word for an alliance rank, not a standing', async () => {
    window.localStorage.setItem('dw-language', 'ko');
    try {
      render(
        <QueryClientProvider client={new QueryClient()}>
          <LanguageProvider>
            <GroupsTab draft={draft()} members={MEMBERS} onSetGroup={vi.fn()} readOnly />
          </LanguageProvider>
        </QueryClientProvider>,
      );
      expect(await screen.findByRole('columnheader', { name: /^등급/ })).toBeTruthy();
    } finally {
      window.localStorage.clear();
    }
  });

  it('shows the group as text when read-only', () => {
    tab({ readOnly: true });
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(cells('Juno')).toContain('Group B');
    expect(cells('Ashby')).toContain('No group');
  });
});

describe('PlanEditor on the Groups tab', () => {
  const full = () => {
    mocks.roster = { data: MEMBERS, error: null };
  };

  it('saves and undoes a group change from the tab', async () => {
    full();
    show({ tab: 'groups' });
    fireEvent.change(select('Ashby'), { target: { value: 'C' } });
    fireEvent.change(select('Juno'), { target: { value: 'D' } });
    press('Undo');
    expect(select('Juno').value).toBe('');
    expect(select('Ashby').value).toBe('C');
    press('Save');
    await waitFor(() => expect(mocks.savePlan).toHaveBeenCalled());
    const [, , saved] = mocks.savePlan.mock.calls[0] ?? [];
    expect([...saved.groupOf]).toEqual([['p4', 'C']]);
  });

  it('keeps the focus on the changed member as the row moves', () => {
    full();
    show({ tab: 'groups' });
    fireEvent.click(header('Group'));
    select('Kim').focus();
    fireEvent.change(select('Kim'), { target: { value: 'D' } });
    expect(names()[0]).toBe('Kim');
    expect(document.activeElement).toBe(select('Kim'));
  });

  it('counts the steps of the draft', () => {
    full();
    loaded(detailOf([step(1046, { people: ['p4'] })]));
    show({ tab: 'groups' });
    expect(cells('Ashby').at(-1)).toBe('1');
  });

  it('says the roster is loading instead of showing an empty table', () => {
    mocks.roster = { data: undefined, error: null };
    show({ tab: 'groups' });
    expect(screen.getByText('Loading…')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('says the roster could not be read', () => {
    mocks.roster = { data: undefined, error: new Error('offline') };
    show({ tab: 'groups' });
    expect(screen.getByText('Could not load the members: offline')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('keeps the table when a later read of the roster fails', () => {
    mocks.roster = { data: MEMBERS, error: new Error('offline') };
    show({ tab: 'groups' });
    expect(screen.getByRole('table')).toBeTruthy();
  });
});
