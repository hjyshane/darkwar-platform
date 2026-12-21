// The guide's VS marks on screen: a Survival Preparedness slot that also pays
// for something in that day's Alliance Duel (vsBoost.ts). The page is read at
// a fixed server time so "now" is a known slot.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DUEL, SURVIVAL } from './guide';

const theme = (activity: string, eventId: string, day: number | null, name: string) => ({
  activity_id: activity,
  event_id: eventId,
  day,
  name,
  name_ko: null,
  min_day_score: null,
  min_week_score: null,
});
const score = (activity: string, eventId: string, scoreId: string, action: string) => ({
  activity_id: activity,
  event_id: eventId,
  score_id: scoreId,
  action,
  per_value: 1,
  points: 100,
  sort_order: 0,
});

// Building in odd slots, Heroes in even ones, every day; Tuesday's Duel pays
// for recruits, as Heroes does, and for nothing Building pays for.
const GUIDE = {
  themes: [
    theme(SURVIVAL, 'P1', null, 'Building'),
    theme(SURVIVAL, 'P2', null, 'Heroes'),
    theme(DUEL, 'D2', 2, 'Hero Initiative'),
  ],
  scores: [
    score(SURVIVAL, 'P1', 'b1', 'Use {0} Precision Parts'),
    score(SURVIVAL, 'P2', 'h1', 'Perform {0} Prime Recruits'),
    score(SURVIVAL, 'P2', 'h2', 'Use {0} Hero Shards'),
    score(DUEL, 'D2', 'd1', 'Perform {0} Prime Recruits'),
  ],
  calendar: [1, 2, 3, 4, 5, 6, 7].flatMap((day) =>
    [1, 2, 3, 4, 5, 6].map((slot) => ({
      activity_id: SURVIVAL,
      day,
      slot,
      event_id: slot % 2 === 1 ? 'P1' : 'P2',
    })),
  ),
};

vi.mock('../../lib/supabase', () => ({ supabase: {} }));
vi.mock('../../lib/communityAccess', () => ({ useIsCommunity: () => false }));
vi.mock('../../lib/settings/useSiteSetting', () => ({
  useSiteSetting: (setting: { defaultValue: unknown }) => setting.defaultValue,
}));
vi.mock('../../lib/timezone', async (original) => ({
  ...(await original<typeof import('../../lib/timezone')>()),
  browserZone: () => 'Etc/GMT+2',
}));
vi.mock('./data', () => ({
  useEventGuide: () => ({ isPending: false, error: null, data: GUIDE }),
  useCapturedTimes: () => ({ isPending: false, error: null, data: [] }),
}));

import { EventGuidePage } from './EventGuidePage';

function show(tab: 'today' | 'survival' | 'duel') {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <EventGuidePage tab={tab} />
    </QueryClientProvider>,
  );
}

const at = (iso: string) => vi.setSystemTime(new Date(iso));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('EventGuidePage, VS marks', () => {
  it("marks the rows of the slot now that also score in today's Duel, and only those", () => {
    // Tuesday 04:30 server time (06:30 UTC): slot 2, Heroes.
    at('2026-12-22T06:30:00Z');
    show('today');
    expect(
      screen.getByText("The rows marked VS also score in today's Alliance Duel."),
    ).toBeTruthy();
    const prep = within(screen.getByRole('region', { name: 'Survival Preparedness, now' }));
    const recruits = prep.getByText('Perform 1 Prime Recruits').closest('li');
    const shards = prep.getByText('Use 1 Hero Shards').closest('li');
    expect(within(recruits as HTMLElement).queryByText('VS')).toBeTruthy();
    expect(within(shards as HTMLElement).queryByText('VS')).toBeNull();
    // The Duel's own list carries no mark: it is the other half of the pair.
    const duel = within(screen.getByRole('region', { name: 'Alliance Duel, today' }));
    expect(duel.queryByText('VS')).toBeNull();
    // The next one is Tuesday's slot 4, 12:00 server time.
    expect(
      screen.getByText('Next slot that also scores in the Duel: Today 12:00 server time, Heroes.'),
    ).toBeTruthy();
  });

  it("says nothing of the Duel in a slot that shares nothing, and names the next one's day", () => {
    // Monday 00:30 server time: Building, and Monday has no Duel theme here.
    at('2026-12-21T02:30:00Z');
    show('today');
    expect(screen.queryByText(/The rows marked VS/)).toBeNull();
    expect(screen.queryByText('VS')).toBeNull();
    expect(
      screen.getByText('Next slot that also scores in the Duel: Tue 04:00 server time, Heroes.'),
    ).toBeTruthy();
  });

  it('marks the week grid on the Duel day only, with a legend', () => {
    at('2026-12-21T02:30:00Z');
    const { container } = show('survival');
    const marked = [...container.querySelectorAll('td.guide-cell')].filter(
      (cell) => cell.querySelector('.guide-vs') !== null,
    );
    // Tuesday's three Heroes slots.
    expect(marked.length).toBe(3);
    expect(marked.every((cell) => cell.textContent?.startsWith('Heroes'))).toBe(true);
    expect(marked[0]?.getAttribute('title')).toBe('Perform 1 Prime Recruits');
    expect(screen.getAllByText("Also scores in that day's Alliance Duel.").length).toBeGreaterThan(
      0,
    );
  });

  it('lists under the Duel day the Survival Preparedness slots that score in it too', () => {
    at('2026-12-21T02:30:00Z');
    show('duel');
    expect(
      screen.getByText(
        'Survival Preparedness slots that also score here: 04:00 Heroes, 12:00 Heroes, 20:00 Heroes.',
      ),
    ).toBeTruthy();
  });
});
