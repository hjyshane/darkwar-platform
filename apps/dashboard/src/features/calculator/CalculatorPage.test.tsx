// The reference page with a known subject. Queries are mocked: what this pins
// is what the page draws from a link, not whether PostgREST answers.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Subject } from '../planner/data';
import type { PlannedStep } from '../planner/plan';

const subject = (
  id: string,
  name: string,
  maxLevel: number,
  gameSeason: number | null = null,
  category: number | null = null,
) => ({ subject: id, name, nameKo: null, maxLevel, category, gameSeason }) as Subject;

const step = (kind: PlannedStep['step']['kind'], subjectId: string, level: number) =>
  ({
    step: {
      kind,
      subject_id: subjectId,
      level,
      name: null,
      costs:
        kind === 'chip'
          ? [{ type: 'counter', id: 'chip_exp', amount: 60000 }]
          : [{ type: 'resource', id: '25', amount: 300000 }],
      seconds: kind === 'building' ? 3600 : null,
      requires: [],
    },
    prerequisite: false,
    goal: 0,
  }) as PlannedStep;

const mocks = vi.hoisted(() => ({
  fetchCalculatorSubjects: vi.fn(),
  loadSteps: vi.fn(),
  fetchExpCards: vi.fn(),
}));

vi.mock('./data', () => ({
  fetchCalculatorSubjects: mocks.fetchCalculatorSubjects,
  loadSteps: mocks.loadSteps,
  fetchExpCards: mocks.fetchExpCards,
}));
vi.mock('../planner/data', () => ({
  fetchTiers: async () =>
    new Map([
      [
        '400000',
        new Map([
          [71, 8],
          [55, 5],
          [70, 8],
          [80, 10],
        ]),
      ],
    ]),
  fetchResearchTabs: async () => [
    { tabId: 1003, name: 'New Home' },
    { tabId: 1007, name: 'Battle' },
  ],
  fetchMaterialNames: async () => ({ items: new Map(), resources: new Map([['25', 'Wood']]) }),
}));
vi.mock('../../lib/gameIcons', () => ({
  useIcons: () => ({ data: undefined }),
  useItemIcons: () => ({ data: undefined }),
  GameIcon: () => null,
}));

import { CalculatorPage } from './CalculatorPage';

function open(hash: string) {
  window.location.hash = hash;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <CalculatorPage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.fetchCalculatorSubjects.mockImplementation(async (kind: string) => {
    if (kind === 'chip') return [subject('4', 'Purple chip', 100)];
    if (kind === 'vehicle_part') return [subject('1', 'Vehicle part (any)', 66)];
    if (kind === 'research') {
      return [
        subject('7001', 'Marching Speed', 10, null, 1007),
        subject('3001', 'Fast Building', 10, null, 1003),
        subject('9001', 'Other screen', 10, null, 7),
      ];
    }
    return [subject('409000', 'Bank', 30), subject('868000', 'Mineral Factory I', 30, 6)];
  });
  mocks.loadSteps.mockImplementation(async (goals: { kind: string; subject: string }[]) => ({
    steps:
      goals[0]?.kind === 'chip'
        ? [step('chip', '4', 1)]
        : [step('building', '409000', 29), step('building', '409000', 30)],
    gaps: [],
  }));
  mocks.fetchExpCards.mockResolvedValue([{ itemId: '300030', name: 'Big card', amount: 60000 }]);
});

describe('CalculatorPage', () => {
  it('draws totals, notes and a step table from the spec link', async () => {
    open('#/calculator?kind=building&subject=409000&from=28&to=30&speed=100&cost=50');

    // Totals: 2 × 300K wood at −50%, 2 × 1h at +100% speed.
    const totals = await screen.findByRole('group', { name: 'Totals' });
    // The material's name arrives with its own query, after the figures.
    expect(await within(totals).findByText('Wood')).toBeTruthy();
    expect(within(totals).getByText('300K')).toBeTruthy();
    expect(within(totals).getByText('1h 0m')).toBeTruthy();

    const table = screen.getByRole('table');
    expect(within(table).getByText('28 → 29')).toBeTruthy();
    expect(within(table).getByText('29 → 30')).toBeTruthy();
    expect(within(table).getAllByText('150K')).toHaveLength(2);
    expect(within(table).getByText('Total')).toBeTruthy();

    expect(screen.getByText(/Buildings this needs first are not included/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeTruthy();
    // The planner goals asked for are exactly the link's range.
    expect(mocks.loadSteps).toHaveBeenCalledWith([
      { kind: 'building', subject: '409000', from: 28, to: 30 },
    ]);
  });

  it('keeps a fractional discount and shortfall when reopening the shared address', async () => {
    const first = open('#/calculator?kind=building&subject=409000&from=28&to=30');
    const have = await screen.findByLabelText('Wood · Have');
    fireEvent.change(have, { target: { value: '523K' } });
    fireEvent.change(screen.getByLabelText('Speed bonus %'), { target: { value: '35.5' } });
    fireEvent.change(screen.getByLabelText('Cost reduction %'), { target: { value: '12.5' } });
    const link = window.location.hash;
    expect(link).toBe(
      '#/calculator?kind=building&subject=409000&from=28&to=30&speed=35.5&cost=12.5',
    );
    expect(screen.getByText('2,000')).toBeTruthy();
    first.unmount();
    open(link);
    const reentered = await screen.findByLabelText<HTMLInputElement>('Wood · Have');
    expect(reentered.value).toBe('');
    fireEvent.change(reentered, { target: { value: '523K' } });
    expect(screen.getByText('2,000')).toBeTruthy();
    expect(within(screen.getByRole('group', { name: 'Totals' })).getByText('525K')).toBeTruthy();
  });

  it('compares stock against discounted costs and keeps it out of the link', async () => {
    const hash = '#/calculator?kind=building&subject=409000&from=28&to=30&speed=100&cost=50';
    open(hash);
    const have = await screen.findByLabelText<HTMLInputElement>('Wood · Have');
    expect(screen.getByText('Saved 1h 0m')).toBeTruthy();
    expect(screen.getByText('Saved 300,000')).toBeTruthy();
    expect(screen.queryByRole('progressbar')).toBeNull();
    fireEvent.change(have, { target: { value: '120K' } });
    expect(screen.getByText('180,000')).toBeTruthy();
    expect(screen.getByText('40%')).toBeTruthy();
    expect(window.location.hash).toBe(hash);
    const copy = vi.fn().mockResolvedValue(undefined);
    const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: copy },
    });
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
      await screen.findByText('Copied');
      expect(copy).toHaveBeenCalledWith(window.location.origin + window.location.pathname + hash);
    } finally {
      if (original) Object.defineProperty(navigator, 'clipboard', original);
      else Reflect.deleteProperty(navigator, 'clipboard');
    }
    fireEvent.click(screen.getByRole('button', { name: 'Clear bonuses' }));
    expect(screen.getByText('480,000')).toBeTruthy();
    expect(screen.getByText('20%')).toBeTruthy();
    expect(have.value).toBe('120K');
    expect(screen.queryByText('Saved 1h 0m')).toBeNull();
    fireEvent.change(screen.getByLabelText('Cost reduction %'), { target: { value: '50' } });
    expect(screen.getByText('180,000')).toBeTruthy();
    fireEvent.change(have, { target: { value: '1,2' } });
    expect(have.getAttribute('aria-invalid')).toBe('true');
    expect(screen.queryByRole('progressbar')).toBeNull();
    fireEvent.change(have, { target: { value: '1.5M' } });
    expect(screen.getByText('100%')).toBeTruthy();
    expect(screen.getByText('Covered 1 / 1')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear stock' }));
    expect(have.value).toBe('');
    expect(screen.queryByRole('progressbar')).toBeNull();
    fireEvent.change(have, { target: { value: '0' } });
    expect(screen.getByText('0%')).toBeTruthy();
    expect(screen.getByText('Covered 0 / 1')).toBeTruthy();
  });

  it('uses the first level of an industry tier and retains stock as the target changes', async () => {
    mocks.fetchCalculatorSubjects.mockResolvedValue([subject('400000', 'Watchtower', 81)]);
    mocks.loadSteps.mockImplementation(async ([goal]: { to: number }[]) => ({
      steps: [step('building', '400000', goal?.to ?? 81)],
      gaps: [],
    }));
    open('#/calculator?kind=building&subject=400000&from=55&to=81');
    const have = await screen.findByLabelText('Wood · Have');
    fireEvent.change(have, { target: { value: '120K' } });
    expect(screen.queryByRole('button', { name: 'i5' })).toBeNull();
    for (const [name, expected] of [
      ['i8', 70],
      ['+1', 56],
      ['+5', 60],
      ['i10', 80],
      ['Max', 81],
    ] as const) {
      fireEvent.click(await screen.findByRole('button', { name }));
      await waitFor(() => expect(window.location.hash).toContain(`to=${expected}`));
      expect((await screen.findByLabelText<HTMLInputElement>('Wood · Have')).value).toBe('120K');
    }
  });

  it('keeps industry labels visible when shortcuts point to the same goal', async () => {
    mocks.fetchCalculatorSubjects.mockResolvedValue([subject('400000', 'Watchtower', 80)]);
    open('#/calculator?kind=building&subject=400000&from=65&to=80');
    const group = await screen.findByRole('group', { name: 'Levels' });
    await within(group).findByRole('button', { name: 'i10 · Max' });
    expect(within(group).getAllByRole('button')).toHaveLength(3);
    fireEvent.click(within(group).getByRole('button', { name: '+5 · i8' }));
    await waitFor(() => expect(window.location.hash).toContain('to=70'));
  });

  it('opens a suggested subject and folds the cost details in both directions', async () => {
    open('#/calculator');
    fireEvent.click(await screen.findByRole('button', { name: 'Bank' }));
    const table = await screen.findByRole('table', { name: 'Step by step' });
    const summary = table.closest('details')?.querySelector('summary');
    if (!summary) throw new Error('missing step disclosure');
    fireEvent.click(summary);
    expect(table.closest('details')?.open).toBe(false);
    fireEvent.click(summary);
    expect(table.closest('details')?.open).toBe(true);
    expect(window.location.hash).toContain('subject=409000');
  });

  it('stops short of reporting coverage when known costs are incomplete', async () => {
    mocks.loadSteps.mockResolvedValue({
      steps: [step('building', '409000', 29)],
      gaps: [{ kind: 'building', subject: '409000', level: 30 }],
    });
    open('#/calculator?kind=building&subject=409000&from=28&to=30');
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('table')).toBeTruthy();
    expect(screen.queryByText('Stock and shortfalls')).toBeNull();
  });

  it('says so when the link names a subject the catalogue does not have', async () => {
    open('#/calculator?kind=building&subject=123456&to=5');
    expect(
      await screen.findByText('This link names something the catalogue does not have.'),
    ).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    expect(mocks.loadSteps).not.toHaveBeenCalled();
  });

  it('clamps a pasted range to the subject track before pricing it', async () => {
    open('#/calculator?kind=building&subject=409000&from=28&to=999');
    await screen.findByRole('table');
    expect(mocks.loadSteps).toHaveBeenCalledWith([
      { kind: 'building', subject: '409000', from: 28, to: 30 },
    ]);
  });

  it('shows buff fields only where they apply', async () => {
    const first = open('#/calculator?kind=building&subject=409000&from=28&to=30');
    await screen.findByRole('table');
    expect(screen.getByLabelText('Speed bonus %')).toBeTruthy();
    expect(screen.getByLabelText('Cost reduction %')).toBeTruthy();
    first.unmount();

    open('#/calculator?kind=chip&subject=4&to=1');
    await screen.findByRole('table');
    expect(screen.queryByLabelText('Speed bonus %')).toBeNull();
    expect(screen.queryByLabelText('Cost reduction %')).toBeNull();
    // A chip range converts its EXP to cards from data.
    expect(screen.getByText('60,000 EXP · minimum 1 × Big card (60,000 each)')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Star-up EXP · Have'), { target: { value: '55K' } });
    expect(screen.getByText('5,000')).toBeTruthy();
    expect(screen.getByText('Additional cards needed · 1')).toBeTruthy();
    expect(screen.getByText(/55,000 extra EXP/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Star-up EXP · Have'), { target: { value: '60K' } });
    expect(screen.getByText('Additional cards needed · 0')).toBeTruthy();
    expect(screen.queryByText(/55,000 extra EXP/)).toBeNull();
    fireEvent.change(screen.getByLabelText('Star-up EXP · Have'), { target: { value: 'bad' } });
    expect(screen.queryByText(/Additional cards needed/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Clear stock' }));
    expect(screen.queryByText(/Additional cards needed/)).toBeNull();
    expect(screen.getByText('Full cost')).toBeTruthy();
  });

  it('keeps duplicate shortages separate from the remaining card count', async () => {
    const item = step('chip', '4', 1);
    mocks.loadSteps.mockResolvedValueOnce({
      steps: [
        {
          ...item,
          step: {
            ...item.step,
            costs: [
              { type: 'counter', id: 'chip_exp', amount: 749625000 },
              { type: 'counter', id: 'chip_duplicate:4', amount: 275 },
            ],
          },
        },
      ],
      gaps: [],
    });
    open('#/calculator?kind=chip&subject=4&to=1');
    await screen.findByRole('table');
    fireEvent.change(screen.getByLabelText('Star-up EXP · Have'), {
      target: { value: '749600000' },
    });
    expect(await screen.findByText('Additional cards needed · 1')).toBeTruthy();
    expect(screen.getByText(/35,000 extra EXP/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Purple chip duplicates · Have'), {
      target: { value: '275' },
    });
    expect(screen.getAllByText(/Additional cards needed/)).toHaveLength(1);
    expect(screen.getByText('Covered 1 / 2')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Star-up EXP · Have'), {
      target: { value: '749625000' },
    });
    expect(screen.getByText('Additional cards needed · 0')).toBeTruthy();
    expect(screen.getByText('Covered 2 / 2')).toBeTruthy();
  });

  it('offers the link and nothing that sends the range to the archived planner', async () => {
    open('#/calculator?kind=building&subject=409000&from=28&to=30');
    await screen.findByRole('table');
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Load into my plan' })).toBeNull();
  });

  it('asks for a subject before it shows anything', async () => {
    open('#/calculator');
    expect(await screen.findByText('Pick what to price.')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });

  describe('post-100 gear', () => {
    beforeEach(() => {
      mocks.fetchCalculatorSubjects.mockResolvedValue([
        subject('promote', '#promote', 36),
        subject('level:q5', 'Orange gear', 100),
      ]);
      mocks.loadSteps.mockImplementation(
        async ([goal]: { subject: string; from: number; to: number }[]) => {
          if (!goal) throw new Error('missing gear goal');
          const steps = Array.from({ length: goal.to - goal.from }, (_, i) => {
            const n = goal.from + i + 1;
            const row = step('hero_gear', goal.subject, n);
            row.step.costs = [{ type: 'item', id: '230110', amount: 10 }];
            if (n > 11) row.step.costs.push({ type: 'item', id: '230104', amount: 100 });
            if (n >= 11 && (n - 11) % 5 === 0)
              row.step.costs.push({ type: 'item', id: '230113', amount: 5 });
            return row;
          });
          return { steps, gaps: [] };
        },
      );
    });

    it('opens promotion from either the gear menu or the orange level cap', async () => {
      const first = open('#/calculator?kind=hero_gear');
      fireEvent.click(
        await screen.findByRole('button', { name: 'Lv. 100 · Promotion & awakening' }),
      );
      await screen.findByRole('table');
      expect(mocks.loadSteps).toHaveBeenCalledWith([
        { kind: 'hero_gear', subject: 'promote', from: 11, to: 16 },
      ]);
      first.unmount();
      open('#/calculator?kind=hero_gear&subject=level:q5&from=99&to=100');
      await screen.findByRole('table');
      expect(screen.getByText('99 → 100', { selector: 'span.calc-step' })).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Lv. 100 · Promotion & awakening' }));
      await screen.findByRole('group', { name: 'Target' });
      expect(window.location.hash).toBe(
        '#/calculator?kind=hero_gear&subject=promote&from=11&to=16',
      );
    });

    it('prices only the next segments, retains stock and displays each paid milestone', async () => {
      open('#/calculator?kind=hero_gear&subject=promote&from=14&to=16');
      const current = await screen.findByRole('group', { name: 'Current' });
      const target = screen.getByRole('group', { name: 'Target' });
      expect(current.querySelectorAll('.rank-pentagon')).toHaveLength(5);
      expect(current.querySelectorAll('.rank-on')).toHaveLength(3);
      expect(target.querySelectorAll('.rank-on')).toHaveLength(5);
      const table = await screen.findByRole('table');
      expect(within(table).getByText('Awakening 0 · 3/5 → Awakening 0 · 4/5')).toBeTruthy();
      expect(within(table).getByText('Awakening 0 · 4/5 → Awakening 1')).toBeTruthy();
      expect(within(table).getByText('0')).toBeTruthy();
      const stock = screen.getByLabelText('Item 230110 · Have');
      fireEvent.change(stock, { target: { value: '3' } });
      expect(screen.getByText('17')).toBeTruthy();
      fireEvent.click(within(current).getByRole('button', { name: 'Next step' }));
      await screen.findByText('Awakening 0 · 4/5 → Awakening 1', { selector: 'span.calc-step' });
      expect(screen.getByLabelText<HTMLInputElement>('Item 230110 · Have').value).toBe('3');
      expect(screen.getByText('7')).toBeTruthy();
      expect(window.location.hash).toBe(
        '#/calculator?kind=hero_gear&subject=promote&from=15&to=16',
      );
      expect(
        (within(target).getByRole('button', { name: 'Previous step' }) as HTMLButtonElement)
          .disabled,
      ).toBe(true);
      fireEvent.click(within(target).getByRole('button', { name: 'Awakening 3' }));
      await waitFor(() => expect(target.querySelectorAll('.rank-on')).toHaveLength(15));
      fireEvent.click(within(target).getByRole('button', { name: 'Previous step' }));
      await waitFor(() => expect(target.querySelectorAll('.rank-on')).toHaveLength(14));
      expect(mocks.loadSteps).toHaveBeenLastCalledWith([
        { kind: 'hero_gear', subject: 'promote', from: 15, to: 25 },
      ]);
      fireEvent.click(within(current).getByRole('button', { name: 'Awakening 4' }));
      await waitFor(() => expect(window.location.hash).toContain('from=31&to=32'));
      fireEvent.click(screen.getByRole('button', { name: 'Promotion 10 → Awakening 0' }));
      await screen.findByText('Promotion 10 → Awakening 0', { selector: 'span.calc-step' });
      expect(screen.queryByLabelText('Item 230104 · Have')).toBeNull();
      expect(screen.getByLabelText('Item 230113 · Have')).toBeTruthy();
    });

    it('supports the last wedge and cannot select a target above the cap', async () => {
      open('#/calculator?kind=hero_gear&subject=promote&from=35&to=999');
      const target = await screen.findByRole('group', { name: 'Target' });
      expect(target.querySelectorAll('.rank-on')).toHaveLength(25);
      expect(
        (within(target).getByRole('button', { name: 'Next step' }) as HTMLButtonElement).disabled,
      ).toBe(true);
      await screen.findByText('Awakening 4 · 4/5 → Awakening 5', { selector: 'span.calc-step' });
      expect(mocks.loadSteps).toHaveBeenCalledWith([
        { kind: 'hero_gear', subject: 'promote', from: 35, to: 36 },
      ]);
    });
  });

  describe('exclusive weapons', () => {
    beforeEach(() => {
      mocks.fetchCalculatorSubjects.mockResolvedValue([
        subject('1004', 'Exclusive weapon (any)', 52),
      ]);
      mocks.loadSteps.mockImplementation(async ([goal]: [{ from: number; to: number }]) => ({
        steps: Array.from({ length: goal.to - goal.from }, (_, index) => {
          const level = goal.from + index + 1;
          const row = step('exclusive', '1004', level);
          row.step.costs = [{ type: 'item', id: '1', amount: level }];
          return row;
        }),
        gaps: [],
      }));
    });

    it('starts at five stars, jumps to either row and keeps the target above the current level', async () => {
      open('#/calculator?kind=exclusive');
      const target = await screen.findByRole('group', { name: 'Target' });
      const current = screen.getByRole('group', { name: 'Current' });
      expect(window.location.hash).toBe('#/calculator?kind=exclusive&subject=1004&to=25');
      expect(target.querySelectorAll('.rank-star .rank-on')).toHaveLength(25);
      expect(target.querySelectorAll('.rank-pentagon .rank-on')).toHaveLength(0);
      fireEvent.click(within(current).getByRole('button', { name: '4★' }));
      fireEvent.click(within(target).getByRole('button', { name: 'Awakening 1' }));
      await waitFor(() => expect(window.location.hash).toContain('from=20&to=30'));
      fireEvent.click(within(current).getByRole('button', { name: 'Awakening 2' }));
      await waitFor(() => expect(window.location.hash).toContain('from=35&to=36'));
      expect(target.querySelectorAll('.rank-pentagon .rank-on')).toHaveLength(11);
      expect(within(target).getByRole<HTMLButtonElement>('button', { name: '5★' }).disabled).toBe(
        true,
      );
      fireEvent.click(screen.getByRole('button', { name: '+5' }));
      await waitFor(() => expect(window.location.hash).toContain('from=35&to=40'));
      fireEvent.click(screen.getByRole('button', { name: 'Max' }));
      await waitFor(() => expect(window.location.hash).toContain('from=35&to=52'));
    });

    it('reopens a weapon link, crosses five stars one segment at a time and retains stock', async () => {
      open('#/calculator?kind=exclusive&subject=40002&from=24&to=26');
      const current = await screen.findByRole('group', { name: 'Current' });
      const target = screen.getByRole('group', { name: 'Target' });
      expect(current.querySelectorAll('.rank-star .rank-on')).toHaveLength(24);
      expect(target.querySelectorAll('.rank-pentagon .rank-on')).toHaveLength(1);
      const table = await screen.findByRole('table');
      expect(within(table).getByText('4★ · 4/5 → 5★')).toBeTruthy();
      expect(within(table).getByText('5★ → Awakening 0 · 1/5')).toBeTruthy();
      expect(within(table).getByText('51')).toBeTruthy();
      fireEvent.change(screen.getByLabelText('Weapon fragments · Have'), {
        target: { value: '10' },
      });
      fireEvent.click(within(current).getByRole('button', { name: 'Next step' }));
      await screen.findByText('5★ → Awakening 0 · 1/5', { selector: 'span.calc-step' });
      expect(screen.getByLabelText<HTMLInputElement>('Weapon fragments · Have').value).toBe('10');
      expect(screen.getByText('16')).toBeTruthy();
      expect(window.location.hash).toBe('#/calculator?kind=exclusive&subject=1004&from=25&to=26');
      expect(
        within(target).getByRole<HTMLButtonElement>('button', { name: 'Previous step' }).disabled,
      ).toBe(true);
    });

    it('can price levels 51 and 52 separately even when all five pentagons are full', async () => {
      open('#/calculator?kind=exclusive&subject=1004&from=50&to=999');
      const target = await screen.findByRole('group', { name: 'Target' });
      const table = await screen.findByRole('table');
      expect(within(table).getByText('Awakening 5 → Lv. 51')).toBeTruthy();
      expect(within(table).getByText('Lv. 51 → Lv. 52')).toBeTruthy();
      expect(
        within(target).getByRole<HTMLButtonElement>('button', { name: 'Next step' }).disabled,
      ).toBe(true);
      fireEvent.click(within(target).getByRole('button', { name: 'Previous step' }));
      await screen.findByText('Awakening 5 → Lv. 51', { selector: 'span.calc-step' });
      expect(mocks.loadSteps).toHaveBeenLastCalledWith([
        { kind: 'exclusive', subject: '1004', from: 50, to: 51 },
      ]);
    });
  });

  it('shares exactly the pet and level from a legacy grade link, without any costs', async () => {
    mocks.fetchCalculatorSubjects.mockResolvedValue([subject('4', 'S', 100)]);
    const page = open('#/calculator?kind=pet&subject=4&from=50&to=51&training=1&stock=10');
    expect(screen.getByRole('heading', { name: 'Titan · S' })).toBeTruthy();
    expect(screen.getByLabelText('Pet level').textContent).toBe('50');
    fireEvent.click(screen.getByRole('combobox', { name: 'Pet' }));
    fireEvent.click(screen.getByRole('option', { name: 'Regulus · S' }));
    fireEvent.click(screen.getByLabelText('Pet level'));
    fireEvent.click(screen.getByRole('option', { name: '70' }));
    const link = '#/calculator?kind=pet&training=1&pet=Regulus&level=70';
    expect(window.location.hash).toBe(link);
    const copy = vi.fn().mockResolvedValue(undefined);
    const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: copy },
    });
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
      await screen.findByText('Copied');
      expect(copy).toHaveBeenCalledWith(window.location.origin + window.location.pathname + link);
    } finally {
      if (original) Object.defineProperty(navigator, 'clipboard', original);
      else Reflect.deleteProperty(navigator, 'clipboard');
    }
    page.unmount();
    open(link);
    expect(screen.getByRole('heading', { name: 'Regulus · S' })).toBeTruthy();
    expect(screen.getByLabelText('Pet level').textContent).toBe('70');
    expect(screen.getByRole('table', { name: 'Pet skills' })).toBeTruthy();
    expect(screen.queryByText('Stock and shortfalls')).toBeNull();
    expect(mocks.loadSteps).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('combobox', { name: 'Pet' }));
    fireEvent.click(screen.getByRole('option', { name: 'Sentinel · C' }));
    expect(window.location.hash).toBe('#/calculator?kind=pet&training=1&pet=Sentinel&level=60');
    expect(screen.getByLabelText('Pet level').textContent).toBe('60');
  });

  it('opens a link to one vehicle part as the entry that stands for all six', async () => {
    open('#/calculator?kind=vehicle_part&subject=4&from=10&to=12');
    await screen.findByRole('table');
    expect(mocks.loadSteps).toHaveBeenCalledWith([
      { kind: 'vehicle_part', subject: '1', from: 10, to: 12 },
    ]);
    expect(screen.getByText('Every vehicle part costs the same.')).toBeTruthy();
  });

  it('shows unused vehicle part materials as zero and counts repeated costs on each step', async () => {
    const steps = [8, 9, 10].map((level) => {
      const planned = step('vehicle_part', '1', level);
      planned.step.costs = [{ type: 'item', id: '200041', amount: 15 }];
      if (level >= 9) planned.step.costs.push({ type: 'item', id: '200040', amount: 75 });
      return planned;
    });
    mocks.loadSteps.mockResolvedValue({ steps, gaps: [] });
    open('#/calculator?kind=vehicle_part&subject=1&from=7&to=10');
    const table = await screen.findByRole('table', { name: 'Step by step' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(
      rows.map((row) =>
        within(row)
          .getAllByRole('cell')
          .map((cell) => cell.textContent),
      ),
    ).toEqual([
      ['7 → 8', '0', '15'],
      ['8 → 9', '75', '15'],
      ['9 → 10', '75', '15'],
      ['Total', '150', '45'],
    ]);
    fireEvent.change(screen.getByLabelText('Item 200041 · Have'), { target: { value: '20' } });
    expect(screen.getByText('25')).toBeTruthy();
  });

  it('offers research a main tree at a time, opening on the linked research tree', async () => {
    open('#/calculator?kind=research&subject=7001&to=2');
    await screen.findByRole('table');
    // The Select is a button until opened: it reads the chosen tree, and the
    // count beside it is the tree's own research, not the catalogue's three.
    expect((await screen.findByLabelText('Tree')).textContent).toBe('Battle (1)');
    expect(screen.getByLabelText('Subject').textContent).toBe('Marching Speed');
  });

  it('has no tree to pick for a kind that is not research', async () => {
    open('#/calculator?kind=building&subject=409000&from=28&to=30');
    await screen.findByRole('table');
    expect(screen.queryByLabelText('Tree')).toBeNull();
  });

  it('opens a season building under the season entry', async () => {
    open('#/calculator?kind=building&subject=868000&to=2');
    await screen.findByRole('table');
    expect(screen.getByLabelText('Season')).toBeTruthy();
  });

  it('prices what the range needs first when the link asks for it', async () => {
    mocks.loadSteps.mockResolvedValue({
      steps: [
        {
          ...step('building', '401000', 29),
          step: { ...step('building', '401000', 29).step, name: 'Wall' },
          prerequisite: true,
        },
        step('building', '409000', 29),
        step('building', '409000', 30),
      ],
      gaps: [],
    });
    open('#/calculator?kind=building&subject=409000&from=28&to=30&pre=1');

    const [needed, own] = await screen.findAllByRole('table');
    expect(mocks.loadSteps).toHaveBeenCalledWith(
      [{ kind: 'building', subject: '409000', from: 28, to: 30 }],
      true,
    );
    // No book in this answer, so the row is read-only: there is nothing to plan again from.
    expect(within(needed as HTMLElement).getByText('Wall · 28 → 29')).toBeTruthy();
    expect(within(own as HTMLElement).getByText('This range alone')).toBeTruthy();
    // Three steps of 300K each at the top; two of them the range's own.
    const totals = screen.getByRole('group', { name: 'Totals' });
    expect(within(totals).getByText('900K')).toBeTruthy();
    expect(within(own as HTMLElement).getByText('600K')).toBeTruthy();
    fireEvent.change(await screen.findByLabelText('Wood · Have'), { target: { value: '600K' } });
    expect(screen.getByText('300,000')).toBeTruthy();
    expect(
      screen.getByText(/Includes 1 needed first, each from where Bank 28 already had it/),
    ).toBeTruthy();
    expect(screen.queryByText(/not included/)).toBeNull();
    expect((screen.getByLabelText('Include what it needs first') as HTMLInputElement).checked).toBe(
      true,
    );
  });

  it('offers the switch for buildings and research only, with the way to the planner', async () => {
    const first = open('#/calculator?kind=building&subject=409000&from=28&to=30');
    await screen.findByRole('table');
    expect((screen.getByLabelText('Include what it needs first') as HTMLInputElement).checked).toBe(
      false,
    );
    expect(screen.getByRole('link', { name: 'planner' }).getAttribute('href')).toBe('#/planner');
    first.unmount();

    open('#/calculator?kind=chip&subject=4&to=1&pre=1');
    await screen.findByRole('table');
    expect(screen.queryByLabelText('Include what it needs first')).toBeNull();
    expect(mocks.loadSteps).toHaveBeenLastCalledWith([
      { kind: 'chip', subject: '4', from: 0, to: 1 },
    ]);
  });
});
