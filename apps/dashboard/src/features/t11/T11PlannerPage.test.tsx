import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { T11PlannerPage } from './T11PlannerPage';
import { STORAGE_KEY, exampleForm } from './form';
import {
  STRATEGIES,
  type SimulationInput,
  type StrategyResult,
  simulateStrategiesAsync,
  simulateStrategy,
} from './simulation';

vi.mock('./simulation', async (original) => {
  const actual = await original<typeof import('./simulation')>();
  return { ...actual, simulateStrategiesAsync: vi.fn() };
});

const compare = vi.mocked(simulateStrategiesAsync);
const resultFor = (input: SimulationInput) =>
  STRATEGIES.map((strategy) => simulateStrategy(input, strategy, { trials: 10, seed: 7 }));
const tableName = 'Hammer timing, forge spending and construction reserve comparison';

beforeEach(() => {
  window.localStorage.clear();
  compare.mockReset();
  compare.mockImplementation(async (input) => resultFor(input));
});

describe('T11 planner interactions', () => {
  it('recalculates the repair shortfall from unspent hammers', () => {
    render(<T11PlannerPage />);
    expect(screen.getByText('766')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Unspent hammers held'), { target: { value: '100' } });
    expect(screen.getByText('666')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Unspent hammers held'), { target: { value: '0' } });
    expect(screen.getByText('766')).toBeTruthy();
  });

  it('blocks invalid inputs and permits a corrected value', () => {
    render(<T11PlannerPage />);
    fireEvent.change(screen.getByLabelText('Precision parts held'), { target: { value: '' } });
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Compare strategies' }).disabled,
    ).toBe(true);
    expect(screen.getByRole('alert').textContent).toContain('Check your inputs');
    fireEvent.change(screen.getByLabelText('Precision parts held'), { target: { value: '1,200' } });
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Compare strategies' }).disabled,
    ).toBe(false);
  });

  it('saves, reloads, and clears only the T11 device snapshot', () => {
    window.localStorage.setItem('unrelated', 'keep');
    const page = render(<T11PlannerPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Load example' }));
    expect(
      screen.getByText('Example values loaded. Replace them with your own account figures.'),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save on this device' }));
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}').form.amounts.parts).toBe(
      '12000',
    );
    page.unmount();
    render(<T11PlannerPage />);
    expect(screen.getByLabelText<HTMLInputElement>('Precision parts held').value).toBe('12000');
    const parts = screen.getByLabelText<HTMLInputElement>('Precision parts held');
    fireEvent.change(parts, { target: { value: '13000' } });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const clear = screen.getByRole('button', { name: 'Clear saved inputs' });
    const reset = screen.getByRole('button', { name: 'Reset current inputs' });
    confirm.mockReturnValueOnce(false);
    fireEvent.click(clear);
    expect(window.localStorage.getItem(STORAGE_KEY)).not.toBeNull();
    fireEvent.click(clear);
    expect(parts.value).toBe('13000');
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(window.localStorage.getItem('unrelated')).toBe('keep');
    fireEvent.click(screen.getByRole('button', { name: 'Save on this device' }));
    confirm.mockReturnValueOnce(false);
    fireEvent.click(reset);
    expect(parts.value).toBe('13000');
    fireEvent.click(reset);
    expect(parts.value).toBe('0');
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}').form.amounts.parts).toBe(
      '13000',
    );
    confirm.mockRestore();
  });

  it.each([undefined, '2026-01-05T02:00:00.000Z'])(
    'reviews stale or undated attempts before comparing or saving (%s)',
    async (savedAt) => {
      const form = exampleForm();
      form.amounts.greenUsed = '20';
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, form, savedAt }));
      render(<T11PlannerPage />);
      const compareButton = screen.getByRole<HTMLButtonElement>('button', {
        name: 'Compare strategies',
      });
      expect(compareButton.disabled).toBe(true);
      expect(
        screen.getByRole<HTMLButtonElement>('button', { name: 'Save on this device' }).disabled,
      ).toBe(true);
      expect(screen.getByRole('alert').textContent).toContain('Green 20');
      if (savedAt) expect(screen.getByText('Inventory saved 2026-01-05 02:00 UTC')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Reset all four counts to zero' }));
      expect(compareButton.disabled).toBe(false);
      fireEvent.click(compareButton);
      await screen.findByRole('table', { name: tableName });
      expect(compare.mock.calls[0]?.[0]).toMatchObject({
        initialParts: 12000,
        heatCaps: [20, 20, 20],
        usedThisWeek: [0, 0, 0, 0],
      });
    },
  );

  it('preserves confirmed counts this week and checks them again at a reset in an open tab', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2027-01-04T01:59:59Z'));
      const form = exampleForm();
      form.amounts.greenUsed = '6';
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, form }));
      const first = render(<T11PlannerPage />);
      fireEvent.click(screen.getByRole('button', { name: 'Use these counts this week' }));
      fireEvent.click(screen.getByRole('button', { name: 'Save on this device' }));
      first.unmount();
      render(<T11PlannerPage />);
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.getByLabelText<HTMLInputElement>('Green attempts already used').value).toBe(
        '6',
      );
      act(() => vi.advanceTimersByTime(1000));
      expect(screen.getByRole('alert').textContent).toContain('Green 6');
    } finally {
      vi.useRealTimers();
    }
  });

  it('compares, searches and clears the strategy filter in both directions', async () => {
    render(<T11PlannerPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Load example' }));
    fireEvent.click(screen.getByRole('button', { name: 'Compare strategies' }));
    const table = await screen.findByRole('table', { name: tableName });
    expect(within(table).getAllByRole('row')).toHaveLength(6);
    const search = screen.getByRole('searchbox', { name: 'Search strategies' });
    fireEvent.change(search, { target: { value: 'green' } });
    expect(within(table).getAllByRole('row')).toHaveLength(2);
    fireEvent.change(search, { target: { value: '' } });
    expect(within(table).getAllByRole('row')).toHaveLength(6);
    const budgetFilter = screen.getByLabelText<HTMLInputElement>(
      'Building budget covered in at least 90% of runs',
    );
    fireEvent.click(budgetFilter);
    expect(budgetFilter.checked).toBe(true);
    fireEvent.click(budgetFilter);
    expect(budgetFilter.checked).toBe(false);
    expect(within(table).getAllByRole('row')).toHaveLength(6);
    expect(within(table).getAllByRole('columnheader')).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: 'Show all columns' }));
    expect(within(table).getAllByRole('columnheader')).toHaveLength(12);
    expect(
      within(table)
        .getAllByRole('rowheader')
        .every((th) => th.classList.contains('label')),
    ).toBe(true);
    const sortButton = within(table).getByRole('button', { name: /Parts spent/ });
    fireEvent.click(sortButton);
    expect(sortButton.closest('th')?.getAttribute('aria-sort')).toBe('descending');
    fireEvent.click(sortButton);
    expect(sortButton.closest('th')?.getAttribute('aria-sort')).toBe('ascending');
    fireEvent.click(screen.getByRole('button', { name: 'Show summary' }));
    expect(within(table).getAllByRole('columnheader')).toHaveLength(3);
    expect(within(table).queryByRole('button', { name: 'Parts spent' })).toBeNull();
  });

  it('shows joint readiness first, preserves ties and keeps the hammer-only comparison', async () => {
    compare.mockImplementationOnce(async (input) =>
      resultFor(input).map((row, i) => ({
        ...row,
        hammerReadyByDeadline: 1,
        jointReadyByDeadline: i === 1 ? 0.6 : 0,
        jointReadyResets: { p50: i === 0 ? null : 10, p90: i === 0 ? null : i < 3 ? 18 : 21 },
      })),
    );
    render(<T11PlannerPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Compare strategies' }));
    const table = await screen.findByRole('table', { name: tableName });
    expect(screen.getByText(/18 resets · Stop after green \/ Stop after yellow/)).toBeTruthy();
    const chart = screen.getByRole('group', { name: 'Both goals by deadline' });
    expect(within(chart).getByText('60.0%')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Hammer chance', pressed: false }));
    expect(within(chart).getAllByText('100.0%')).toHaveLength(5);
    expect(screen.queryByText(/Earliest 90% readiness for both goals/)).toBeNull();
    expect(screen.getByText(/Hammer chance · Best at .*100.0%/)).toBeTruthy();
    expect(within(table).getByRole('button', { name: 'Hammer P90' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Both goals by deadline', pressed: false }));
    expect(screen.getByText(/Both goals by deadline · Best at .*60.0%/)).toBeTruthy();
    const byJoint = within(table).getByRole('button', { name: 'Both goals P90' });
    fireEvent.click(byJoint);
    expect(within(table).getAllByRole('row').at(-1)?.textContent).toContain('Save all parts');
  });

  it('removes results as soon as their inputs change', async () => {
    render(<T11PlannerPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Compare strategies' }));
    await screen.findByRole('table', { name: tableName });
    fireEvent.change(screen.getByLabelText('Net parts per week'), { target: { value: '1000' } });
    expect(screen.queryByRole('table', { name: tableName })).toBeNull();
  });

  it('filters by sustained funding, including the 90% boundary, and restores every strategy', async () => {
    compare.mockImplementationOnce(async (input) =>
      resultFor(input).map((row, index) => ({
        ...row,
        buildingReadyByDeadline: index === 0 ? 0.9 : 0,
        deadline: { ...row.deadline, budgetMetProbability: 1 },
      })),
    );
    render(<T11PlannerPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Compare strategies' }));
    const table = await screen.findByRole('table', { name: tableName });
    const initialRows = within(table).getAllByRole('row').slice(1);
    expect(initialRows).toHaveLength(5);
    const budgetFilter = screen.getByLabelText('Building budget covered in at least 90% of runs');
    fireEvent.click(budgetFilter);
    const filteredRows = within(table).getAllByRole('row').slice(1);
    expect(filteredRows).toHaveLength(1);
    expect(filteredRows[0]?.textContent).toBe(initialRows[0]?.textContent);
    fireEvent.click(budgetFilter);
    expect(within(table).getAllByRole('row')).toHaveLength(6);
  });

  it('keeps the server-open toggle reversible and passes the lock to the model', async () => {
    render(<T11PlannerPage />);
    const toggle = screen.getByLabelText<HTMLInputElement>('T11 content is open on my server');
    fireEvent.click(toggle);
    expect(toggle.checked).toBe(false);
    expect(screen.getByText(/Forging requires Watchtower I5/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Compare strategies' }));
    await waitFor(() => expect(compare).toHaveBeenCalled());
    expect(compare.mock.calls[0]?.[0].workshopAvailable).toBe(false);
    fireEvent.click(toggle);
    expect(toggle.checked).toBe(true);
    expect(screen.queryByText(/Forging requires Watchtower I5/)).toBeNull();
  });

  it('keeps building budgeting available below I5 without forging', async () => {
    render(<T11PlannerPage />);
    fireEvent.click(screen.getByRole('button', { name: 'I3' }));
    expect(screen.getByText(/Forging requires Watchtower I5/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Compare strategies' }));
    await screen.findByRole('table', { name: tableName });
    expect(compare.mock.calls[0]?.[0].workshopAvailable).toBe(false);
    expect(compare.mock.calls[0]?.[0].buildingGoalParts).toBeGreaterThan(0);
  });

  it('cancels work and ignores a stale promise that completes afterward', async () => {
    let resolve: ((rows: StrategyResult[]) => void) | undefined;
    compare.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    render(<T11PlannerPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Compare strategies' }));
    const signal = compare.mock.calls[0]?.[1]?.signal;
    fireEvent.click(screen.getByRole('button', { name: 'Cancel calculation' }));
    expect(signal?.aborted).toBe(true);
    await act(async () => {
      resolve?.([]);
    });
    expect(screen.queryByRole('table', { name: tableName })).toBeNull();
    expect(screen.getByRole('button', { name: 'Compare strategies' })).toBeTruthy();
  });
});
