// The Capture plan page (0448) for the local look-around: a full live plan, a
// draft whose steps fail the checks, and a deleted one. Names are invented.

import type { Group, Step } from '../features/capturePlan/checks';
import type { CapturePlan, PlanDetail } from '../features/capturePlan/data';
import type { Camp } from '../features/capturePlan/sites';

export const CAPTURE_SEASON = {
  id: 5,
  name: 'Season 5',
  startsAt: '2027-04-05T02:00:00.000Z',
  endsAt: null,
  buildings: [],
};

const NAMES = [
  'Ashby',
  'Briar',
  'Cinder',
  'Dune',
  'Elm',
  'Flint',
  'Gale',
  'Harbor',
  'Ivy',
  'Juniper',
  'Kestrel',
  'Lark',
];

const playerId = (index: number) => `capture-${index}`;

/** Added to the roster fixture, or every one of them would read as departed. */
export const CAPTURE_MEMBERS = NAMES.map((name, index) => ({
  playerId: playerId(index),
  name,
  power: 58_000_000 - index * 2_500_000,
  hqLevel: 40 - index,
  memberRank: index < 2 ? 4 : 2,
}));

/** The signed-in character of fixtures.ts, so that My steps has steps. */
export const CAPTURE_READER = '11111111-1111-4111-8111-111111111101';

const names = new Map([
  [CAPTURE_READER, 'Shane'],
  ...CAPTURE_MEMBERS.map((m) => [m.playerId, m.name] as const),
]);
const GROUPS: readonly Group[] = ['A', 'B', 'C', 'D'];
// The last two are in no group, so some steps can name them alone.
const groupOf = new Map<string, Group>([
  [CAPTURE_READER, 'A'],
  ...CAPTURE_MEMBERS.slice(0, 10).map(
    (m, index) => [m.playerId, GROUPS[index % 4] ?? 'A'] as const,
  ),
]);

function ours(day: number, siteId: number, groups: Group[], people: number[] = []): Step {
  return { day, siteId, takenBy: 'us', groups, people: people.map(playerId) };
}

function ally(day: number, siteId: number): Step {
  return { day, siteId, takenBy: 'ally', groups: [], people: [] };
}

/** Three weeks of camp 1, in capture order. */
const LIVE_STEPS: Step[] = [
  ours(1, 1046, ['A', 'B']),
  ours(2, 1047, ['C']),
  ours(2, 1025, ['D']),
  ours(3, 1048, ['A']),
  ours(3, 992, ['B'], [10]),
  ours(3, 993, ['C']),
  ours(4, 1049, ['D']),
  ours(4, 994, ['A']),
  ours(5, 1050, ['B']),
  ours(6, 1051, ['C'], [11]),
  ours(8, 995, ['A']),
  ours(8, 1026, ['B']),
  ours(9, 996, ['C']),
  ally(9, 928),
  ours(10, 1012, ['A', 'B', 'C', 'D']),
  ours(10, 997, ['D']),
  ours(11, 976, ['A']),
  ours(11, 998, ['B']),
  ours(12, 1013, ['C', 'D']),
  ours(15, 951, ['A']),
  ours(15, 952, ['B'], [10, 11]),
  ours(16, 1017, ['A', 'B']),
  ally(16, 929),
  ours(17, 1014, ['C', 'D']),
  ours(17, 927, ['A']),
  ours(18, 926, [], [10]),
];

function plan(planId: string, name: string, camp: Camp, over: Partial<CapturePlan>): CapturePlan {
  return {
    planId,
    name,
    seasonId: CAPTURE_SEASON.id,
    camp,
    isLive: false,
    version: 2,
    editedAt: new Date(Date.now() - 90 * 60_000).toISOString(),
    editedByName: 'Mira',
    deletedAt: null,
    ...over,
  };
}

function detail(of: CapturePlan, steps: Step[]): PlanDetail {
  return {
    version: of.version,
    draft: { name: of.name, seasonId: of.seasonId, camp: of.camp, steps, groupOf },
    names,
  };
}

const LIVE = plan('capture-live', 'Opening three weeks', 1, { isLive: true });
// The same route from another base: nothing on it can be reached.
const DRAFT = plan('capture-draft', 'If we draw camp 3', 3, {});
const DELETED = plan('capture-deleted', 'First sketch', 1, {
  deletedAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
});

export const CAPTURE_PLAN_FIXTURES: [readonly unknown[], unknown][] = [
  [
    ['capturePlan', 'plans', null],
    [LIVE, DRAFT, DELETED],
  ],
  [['capturePlan', 'detail', LIVE.planId], detail(LIVE, LIVE_STEPS)],
  [['capturePlan', 'detail', DRAFT.planId], detail(DRAFT, LIVE_STEPS.slice(0, 6))],
];
