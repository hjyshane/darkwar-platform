// Home with its reads mocked: what a member is shown first, and what an
// account with no character or no live plan is told instead of an error.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  role: 'member',
  playerId: 'p1' as string | null,
  askedOurs: [] as unknown[],
  plans: [] as unknown[],
  board: [] as unknown[],
  zone: 'Asia/Seoul',
  times: [] as unknown[],
  failed: false,
  seasonsFailed: false,
  seasons: [] as unknown[],
  war: [] as unknown[],
  oniKing: [] as unknown[],
  calendar: [] as unknown[],
  guide: { themes: [], scores: [], calendar: [] } as unknown,
  refetches: 0,
}));

vi.mock('../../lib/supabase', () => ({ supabase: {} }));
vi.mock('../../lib/useSession', () => ({
  useSession: () => ({
    data: { role: mock.role, email: null, userId: 'u', playerId: mock.playerId },
  }),
}));
vi.mock('../../lib/timezone', async (original) => ({
  ...(await original<typeof import('../../lib/timezone')>()),
  browserZone: () => mock.zone,
}));
vi.mock('./homeData', () => ({
  useMyPlayer: () => ({ data: mock.playerId ? { name: 'Ann', serverId: 580 } : undefined }),
  useWarTimes: (enabled: boolean) => {
    mock.askedOurs.push(enabled);
    return { data: enabled ? mock.war : undefined };
  },
  useOniKingTimes: (serverId: number | null) => {
    mock.askedOurs.push(serverId !== null);
    return { data: serverId === null ? undefined : mock.oniKing };
  },
  useMyBlackGold: (playerId: string | null) => ({
    isPending: mock.askedOurs.push(playerId !== null) === 0,
    data: {
      readAt: '2026-11-16T13:00:00Z',
      row: { team_index: 1, state: 1 },
      objective: { label: 'Military Base A', role: 'hold', planName: 'Sunday A' },
    },
  }),
}));
vi.mock('../hive/hiveFormations', () => ({
  useFormations: () =>
    mock.failed
      ? { isPending: false, isError: true, refetch: () => mock.refetches++ }
      : { isPending: false, data: mock.plans },
  useBoard: () => ({ data: mock.board }),
}));
vi.mock('../eventGuide/data', () => ({
  useEventGuide: () =>
    mock.failed ? { isError: true, refetch: () => mock.refetches++ } : { data: mock.guide },
  useCapturedTimes: (enabled: boolean) => {
    mock.askedOurs.push(enabled);
    return { data: enabled ? mock.times : undefined };
  },
}));
vi.mock('../calendar/data', async (original) => ({
  ...(await original<typeof import('../calendar/data')>()),
  fetchCalendar: async () => mock.calendar,
}));
vi.mock('../calendar/categories', async () => {
  const { DEFAULT_CATEGORIES, calendarConfig } = await import('../calendar/categoryModel');
  return { useCalendarConfig: () => calendarConfig(DEFAULT_CATEGORIES, [], 180) };
});
vi.mock('../../lib/seasons', async (original) => ({
  ...(await original<typeof import('../../lib/seasons')>()),
  useSeasons: () =>
    mock.seasonsFailed
      ? { isError: true, refetch: () => mock.refetches++ }
      : { data: mock.seasons },
}));
vi.mock('../overview/AnnouncementsBlock', () => ({ AnnouncementsBlock: () => <p>notices</p> }));
vi.mock('../overview/GuidesBlock', () => ({ GuidesBlock: () => <p>guides</p> }));

import { SURVIVAL } from '../eventGuide/guide';
import { HomePage } from './HomePage';

const livePlan = {
  formationId: 'f1',
  name: 'Saturday move',
  serverId: 580,
  isActive: true,
  deletedAt: null,
  editedAt: '2026-11-18T21:52:00Z',
  editedByName: 'Officer',
};

function show() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <HomePage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mock.role = 'member';
  mock.askedOurs = [];
  mock.playerId = 'p1';
  mock.plans = [livePlan];
  mock.zone = 'Asia/Seoul';
  mock.times = [];
  mock.seasons = [];
  mock.seasonsFailed = false;
  mock.war = [];
  mock.oniKing = [];
  mock.calendar = [];
  mock.guide = { themes: [], scores: [], calendar: [] };
  const base = { label: '', spanX: 3, spanY: 3, kind: 'base', colour: null };
  mock.board = [
    { ...base, slotId: 's1', playerId: 'p1', x: 512, y: 300 },
    { ...base, slotId: 's2', playerId: 'p2', x: 515, y: 303 },
    { ...base, slotId: 's3', playerId: null, x: 509, y: 300, colour: 'red' },
  ];
});

describe('HomePage for a community account', () => {
  it('shows today and tomorrow, and asks for nothing of the alliance', () => {
    mock.role = 'community';
    show();
    expect(screen.getByRole('heading', { name: 'Today and tomorrow' })).toBeTruthy();
    expect(screen.queryByText('notices')).toBeNull();
    expect(screen.queryByText('guides')).toBeNull();
    expect(screen.queryByText(/Hive move/)).toBeNull();
    expect(screen.queryByText(/Black Gold/)).toBeNull();
    expect(new Set(mock.askedOurs)).toEqual(new Set([false]));
  });

  it('does not ask one without a character to link one', () => {
    mock.role = 'community';
    mock.playerId = null;
    show();
    expect(screen.getByRole('heading', { name: 'Home' })).toBeTruthy();
    expect(screen.queryByText(/No character linked/)).toBeNull();
    expect(screen.queryByText(/Link your account/)).toBeNull();
  });
});

describe('HomePage', () => {
  it('puts my tile in the live hive plan first, as the game writes coordinates', () => {
    show();
    expect(screen.getByText('#580[X:512 Y:300]')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy coordinates' })).toBeTruthy();
    expect(screen.getByText(/by Officer/)).toBeTruthy();
  });

  it('draws the plan small under the coordinate with my base picked out', () => {
    const { container } = show();
    expect(screen.getByRole('link', { name: /Your base on the plan map/ })).toBeTruthy();
    expect(container.querySelectorAll('.hive-snap__tile').length).toBe(3);
    const own = container.querySelectorAll('.hive-snap__tile--own');
    expect(own.length).toBe(1);
    // West of p2 and south of it: x counts east, and the picture's y is the
    // map's y turned over, so the more northern base is nearer the top.
    const other = container.querySelector(
      '.hive-snap__tile:not(.hive-snap__tile--own):not(.hive-snap__tile--red)',
    );
    expect(Number(own[0]?.getAttribute('x'))).toBeLessThan(Number(other?.getAttribute('x')));
    expect(Number(own[0]?.getAttribute('y'))).toBeGreaterThan(Number(other?.getAttribute('y')));
  });

  it('leaves the picture out when I have no tile in the plan', () => {
    mock.playerId = 'p9';
    const { container } = show();
    expect(screen.getByText('You have no tile in this plan.')).toBeTruthy();
    expect(container.querySelector('.hive-snap')).toBeNull();
  });

  it('puts the pinned notices above the hive card', () => {
    show();
    const notices = screen.getByText('notices');
    const hive = screen.getByText(/Hive move/);
    expect(notices.compareDocumentPosition(hive) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('gives the next Black Gold time on my own clock beside server time', () => {
    mock.times = [{ id: 'b1', title: 'Black Gold · Team A', startsAt: '2099-01-03T22:30:00Z' }];
    show();
    // 22:30 UTC is 20:30 server time on the 3rd and 07:30 in Seoul on the 4th.
    expect(screen.getByText(/^Sat 20:30/)).toBeTruthy();
    expect(screen.getByText('Sun 07:30 your time')).toBeTruthy();
  });

  it('does not repeat the time for a reader whose clock is server time', () => {
    mock.zone = 'Etc/GMT+2';
    mock.times = [{ id: 'b1', title: 'Black Gold · Team A', startsAt: '2099-01-03T22:30:00Z' }];
    show();
    expect(screen.queryByText(/your time/)).toBeNull();
  });

  it('says nothing of Black Gold once the battle is over and no next one is known', () => {
    mock.times = [
      {
        id: 'b0',
        title: 'Black Gold · Team A',
        startsAt: '2020-01-05T19:00:00Z',
        endsAt: '2020-01-05T19:45:00Z',
      },
    ];
    show();
    expect(screen.queryByText(/You are on Team A/)).toBeNull();
    expect(screen.queryByText('Black Gold · Team A')).toBeNull();
  });

  it('names the Survival Preparedness theme running now, and a scramble with no hour', () => {
    // Tuesday 10:00 server time: slot 3, 08:00 to 12:00.
    vi.useFakeTimers({ now: new Date('2026-12-22T12:00:00Z'), toFake: ['Date'] });
    try {
      mock.seasons = [
        { id: 4, name: 'Season 4', startsAt: '2026-11-09T02:00:00Z', endsAt: null, buildings: [] },
      ];
      mock.guide = {
        themes: [{ activity_id: SURVIVAL, event_id: 'h', name: 'Heroes', day: null }],
        scores: [],
        calendar: [{ activity_id: SURVIVAL, day: 2, slot: 3, event_id: 'h' }],
      };
      show();
      const row = screen.getByText('Survival Preparedness').closest('li');
      expect(row?.textContent).toBe('NowSurvival Preparedness · Heroes until 12:00');
      expect(screen.getByText('Time not set yet')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives Oni King the hour our server picked, and says when nobody has', async () => {
    // Sunday 10:00 server time.
    vi.useFakeTimers({ now: new Date('2026-12-27T12:00:00Z'), toFake: ['Date'] });
    try {
      mock.zone = 'Etc/GMT+2';
      mock.calendar = [
        {
          server_id: 580,
          activity_id: '55520',
          name: 'Oni King Descends',
          category: 'event',
          activity_type: null,
          starts_at: '2026-12-21T02:00:00Z',
          ends_at: '2026-12-28T02:00:00Z',
          need_hq_level: null,
          sub_type: null,
          seen_at: '2026-12-27T00:00:00Z',
        },
      ];
      const first = show();
      const row = (await screen.findByText('Oni King Descends')).closest('li');
      expect(row?.textContent).toBe('Time not set yetOni King Descends');
      first.unmount();

      mock.oniKing = [{ startsAt: '2026-12-27T20:00:00Z', endsAt: '2026-12-27T20:30:00Z' }];
      show();
      const picked = (await screen.findByText('Oni King Descends')).closest('li');
      expect(picked?.textContent).toBe('18:00Oni King Descends');
    } finally {
      vi.useRealTimers();
    }
  });

  it("names the reader's own day where it is not the server's", () => {
    vi.useFakeTimers({ now: new Date('2026-12-22T12:00:00Z'), toFake: ['Date'] });
    try {
      mock.seasons = [
        { id: 4, name: 'Season 4', startsAt: '2026-11-09T02:00:00Z', endsAt: null, buildings: [] },
      ];
      show();
      // Tomorrow's bursts, Wednesday in server time: 00:15 and 09:15 are still
      // Wednesday in Seoul, 17:15 is Thursday there.
      expect(screen.getByText('11:15 · 20:15 · Thu 04:15 your time')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('says so when the seasons did not load, and asks again', () => {
    mock.seasonsFailed = true;
    mock.refetches = 0;
    show();
    expect(screen.getByText(/Could not load this week's events\./)).toBeTruthy();
    screen.getByRole('button', { name: 'Try again' }).click();
    expect(mock.refetches).toBe(1);
  });

  it('shows my Black Gold team and objective, and no upgrade card', () => {
    mock.times = [{ id: 'b1', title: 'Black Gold · Team A', startsAt: '2099-01-03T22:30:00Z' }];
    show();
    expect(
      screen.getByText(/You are on Team A, starter\. Your objective: Military Base A — hold\./),
    ).toBeTruthy();
    // The Upgrades card came out on 2026-11-24 (owner): the calculator is in the sidebar.
    expect(screen.queryByText('Upgrades')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Building' })).toBeNull();
    expect(screen.queryByText(/gift code/i)).toBeNull();
  });

  it('leaves the hive card out when no plan is live, and asks an unlinked account to link', () => {
    mock.plans = [];
    mock.playerId = null;
    show();
    expect(screen.queryByText(/Hive move/)).toBeNull();
    expect(screen.getByRole('link', { name: 'My account' })).toBeTruthy();
  });

  it('says when the hive plan and this week did not load, and asks again on request', () => {
    mock.failed = true;
    mock.refetches = 0;
    show();
    expect(screen.getByText(/Could not load the hive plan\./)).toBeTruthy();
    expect(screen.getByText(/Could not load this week's events\./)).toBeTruthy();
    for (const button of screen.getAllByRole('button', { name: 'Try again' })) button.click();
    expect(mock.refetches).toBeGreaterThanOrEqual(2);
    mock.failed = false;
  });
});
