// Fixtures for the local look-around build. Not shipped, not imported by
// anything under src/ except dev/main.tsx.
//
// These go into the QUERY CACHE, not behind an HTTP server. That is the
// whole point: the last Mac mock was a Python PostgREST that had to
// reimplement the protocol, and the one thing it got wrong — a 204 with a
// body, which browsers reject and curl tolerates — made unstarring look
// broken when the app was correct. There is no protocol here to get wrong.
//
// It follows that this build CANNOT verify anything about queries, RLS,
// column grants, or PostgREST behaviour. It shows layout, typography,
// spacing, empty states and navigation. Nothing else.

import { recentWeeks } from '../features/admin/ManualScoresSetting';
import type { AppUser, Waiting } from '../features/admin/MembersSetting';
import type { ReportRow } from '../features/admin/RankReportTable';
import { rankNotice } from '../features/admin/rankNotice';
import {
  type AlarmBoard,
  type AlarmEntry,
  type AlarmStep,
  type Delivery,
  stepKey,
  wholeSecond,
} from '../features/alarms/alarmLogic';
import { overviewWindow } from '../features/alliance/overview';
import { ALL_POSTS, type BoardPage } from '../features/board/board';
import type { PostCategory } from '../features/board/categories';
import { labelSubjects } from '../features/calculator/data';
import { planWithPrerequisites } from '../features/calculator/prereqs';
import type { CalculatorKind } from '../features/calculator/url';
import { vacateDeparted } from '../features/hive/hiveFormations';
import { parseAtlas } from '../features/map/atlas';
import { activityWindow } from '../features/participation/activity';
import { gameDate, seasonPeriod } from '../features/participation/periods';
import type { Goal, Step, StepBook } from '../features/planner/plan';
import { SEASON3_BUILDINGS, levelKey } from '../features/season/buildings';
import { ALL_SERVER_GUIDES, type ServerGuideRow, toPost } from '../features/serverGuide/data';
import type { PlanDetail as TradePlanDetail, WarPlan } from '../features/tradeShop/data';
import {
  type Candidate as TradeCandidate,
  autoBuild,
  tiersOf,
  usualTeams,
  warDatesOf,
} from '../features/tradeShop/tradeShop';
import { setActiveAlliance } from '../lib/activeAlliance';
import { SERVER_ZONE, zonedDayKey } from '../lib/timezone';
import { CAPTURE_MEMBERS, CAPTURE_PLAN_FIXTURES, CAPTURE_SEASON } from './capturePlanFixtures';

const PLAYER = {
  shane: '11111111-1111-4111-8111-111111111101',
  mira: '11111111-1111-4111-8111-111111111102',
  kova: '11111111-1111-4111-8111-111111111103',
  dex: '11111111-1111-4111-8111-111111111104',
};

const ALLIANCE = {
  ours: '22222222-2222-4222-8222-222222222201',
  rival: '22222222-2222-4222-8222-222222222202',
};

const NOW = Date.now();
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const ahead = (days: number) => new Date(NOW + days * 86_400_000).toISOString();

/** One hero of an arena defence, as `fetchLineups` narrows it. */
function lineupHero(
  slot: number,
  heroId: number,
  troopClass: number,
  level: number,
  star: number,
  heroPower: number,
) {
  return {
    slot,
    hero_id: heroId,
    troop_class: troopClass,
    hero_level: level,
    level_synced: false,
    star,
    stage: 2,
    hero_power: heroPower,
    weapon_level: null,
    skills: [],
    equipment: [],
  };
}

/** One roster row. Deliberately uneven: nulls are the case the UI is most
 *  likely to get wrong, so a third of these figures are unobserved. */
function member(
  playerId: string,
  name: string,
  power: number | null,
  over: Record<string, unknown> = {},
) {
  return {
    player_id: playerId,
    member_rank: 1,
    current_name: name,
    hq_level: 30,
    power,
    kills: 5_400_000,
    daily_donation_score: 120_000,
    weekly_donation_score: 860_000,
    duel_daily_score: 44_000,
    duel_weekly_score: 310_000,
    duel_round_score: 1_020_000,
    assigned_rank: null,
    computed_rank: 'R2',
    rank_score: 62.5,
    growth_1d: 0.004,
    growth_7d: 0.031,
    growth_1d_at: ago(60 * 26),
    growth_7d_at: ago(60 * 24 * 7),
    online_state: 'offline',
    last_online_at: ago(180),
    last_seen_at: ago(35),
    // 0092/0102: the member_roster view CASE-gates these below officer, so
    // null is also what a member-role reader would see. The overrides below
    // put a live pass, an expired one and never-observed side by side.
    month_card_expires_at: null,
    vip_level: null,
    vip_expires_at: null,
    svip_level: null,
    ...over,
  };
}

const ROSTER = [
  member(PLAYER.shane, 'Shane', 61_200_000, {
    assigned_rank: 'R5',
    computed_rank: 'R1',
    member_rank: 5,
    month_card_expires_at: ahead(18),
    vip_level: 9,
    vip_expires_at: ahead(100),
  }),
  member(PLAYER.mira, 'Mira', 48_900_000, {
    assigned_rank: 'R4',
    online_state: 'online',
    member_rank: 4,
    // Ran out — the column fades it rather than hiding it.
    month_card_expires_at: ago(60 * 24 * 6),
    vip_level: 7,
    vip_expires_at: ahead(40),
    svip_level: 1,
  }),
  // Never observed for contribution: every one of these must render "—",
  // never 0, and must sort last in both directions.
  member(PLAYER.kova, 'Kova', 33_100_000, {
    daily_donation_score: null,
    weekly_donation_score: null,
    duel_daily_score: null,
    duel_weekly_score: null,
    duel_round_score: null,
    growth_1d: null,
    growth_7d: null,
    online_state: null,
    last_online_at: null,
    computed_rank: 'R3',
  }),
  member(PLAYER.dex, 'Dex', null, { kills: null, computed_rank: 'R3', member_rank: null }),
];

// The Members tab's period picker (2026-12-02). Fortnights on the default
// grid around today, newest first: the running one, the last finished one
// (the default, built after its last reading), and one built early.
const FORTNIGHT_MS = 14 * 86_400_000;
const GRID_EPOCH = Date.parse('2026-08-03T02:00:00Z');
const RUNNING_START = GRID_EPOCH + Math.floor((NOW - GRID_EPOCH) / FORTNIGHT_MS) * FORTNIGHT_MS;
const MEMBER_PERIODS = Array.from({ length: 12 }, (_unused, index) => {
  const start = RUNNING_START - index * FORTNIGHT_MS;
  return {
    start: new Date(start),
    end: new Date(start + FORTNIGHT_MS),
    overridden: false,
    inProgress: index === 0,
  };
});
const periodIso = (index: number) => (MEMBER_PERIODS[index] as { start: Date }).start.toISOString();
const builtAt = (index: number, hoursAfterEnd: number) =>
  new Date(
    (MEMBER_PERIODS[index] as { end: Date }).end.getTime() + hoursAfterEnd * 3_600_000,
  ).toISOString();
const periodRank = (
  playerId: string,
  tier: string | null,
  score: number | null,
  computedAt: string,
  belowMinimum = false,
) => ({
  player_id: playerId,
  tier,
  activity_score: score,
  below_minimum: belowMinimum,
  computed_at: computedAt,
});
const MEMBER_PERIOD_RANKS: [readonly unknown[], unknown][] = [
  [['rank-periods', 12], MEMBER_PERIODS],
  [['rank-period-newest-finished'], periodIso(1)],
  // The running one, built a day in: what the roster's own columns carry.
  [
    ['rank-period-ranks', periodIso(0)],
    [
      periodRank(PLAYER.shane, 'R1', 18.2, builtAt(0, -13 * 24)),
      periodRank(PLAYER.mira, 'R2', 62.5, builtAt(0, -13 * 24)),
      periodRank(PLAYER.kova, 'R3', 90.1, builtAt(0, -13 * 24)),
      periodRank(PLAYER.dex, 'R3', 88.0, builtAt(0, -13 * 24)),
    ],
  ],
  // The default: finished and built after its last reading. Dex joined later.
  [
    ['rank-period-ranks', periodIso(1)],
    [
      periodRank(PLAYER.shane, 'R2', 49.1, builtAt(1, 3)),
      periodRank(PLAYER.mira, 'R3', 81.0, builtAt(1, 3)),
      periodRank(PLAYER.kova, 'R1', 22.4, builtAt(1, 3), true),
    ],
  ],
  // Built a day before it ended, and never again: partial.
  [
    ['rank-period-ranks', periodIso(2)],
    [
      periodRank(PLAYER.shane, 'R3', 77.7, builtAt(2, -24)),
      periodRank(PLAYER.mira, 'R2', 55.0, builtAt(2, -24)),
      periodRank(PLAYER.kova, 'R2', 41.3, builtAt(2, -24)),
    ],
  ],
];

// Settings › Rank Rebuild on the running period, with the finished one as
// "previous", so its sortable table has rows to sort.
const reportRow = (
  playerId: string,
  name: string,
  tier: string | null,
  score: number | null,
  donation: number | null,
  duel: number | null,
  growth: number | null,
  computedAt: string,
) => ({
  player_id: playerId,
  name,
  donation_total: donation,
  duel_total: duel,
  power_growth: growth,
  activity_score: score,
  offline_hours: 0,
  tier,
  tier_reason: tier === null ? 'measured but not ranked' : 'score',
  below_minimum: false,
  minimum_missed: null,
  lab_level: null,
  lab_adjustment: null,
  duel_scoring: 'points',
  duel_days_met: null,
  duel_days_read: null,
  measured_share: 1,
  computed_at: computedAt,
});
const RANK_REPORT_FIXTURES: [readonly unknown[], unknown][] = [
  [['rank-periods', 6], MEMBER_PERIODS.slice(0, 6)],
  [
    ['rank-report', periodIso(0)],
    {
      now: [
        reportRow(PLAYER.shane, 'Shane', 'R1', 18.2, 120_000, 2_100_000, 0.4, builtAt(0, -312)),
        reportRow(PLAYER.mira, 'Mira', 'R2', 62.5, 860_000, 9_400_000, 2.1, builtAt(0, -312)),
        reportRow(PLAYER.kova, 'Kova', 'R3', 90.1, 1_400_000, 31_000_000, -0.6, builtAt(0, -312)),
        reportRow(PLAYER.dex, 'Dex', null, null, null, null, null, builtAt(0, -312)),
      ],
      before: [
        reportRow(PLAYER.shane, 'Shane', 'R2', 49.1, 400_000, 6_000_000, 1.2, builtAt(1, 3)),
        reportRow(PLAYER.mira, 'Mira', 'R3', 81.0, 900_000, 12_000_000, 3.0, builtAt(1, 3)),
        reportRow(PLAYER.kova, 'Kova', 'R1', 22.4, 90_000, 1_000_000, 0.1, builtAt(1, 3)),
      ],
      previousStart: new Date(periodIso(1)),
    },
  ],
  // The finished period, so the Send button can be seen naming it.
  [
    ['rank-report', periodIso(1)],
    {
      now: [
        reportRow(PLAYER.shane, 'Shane', 'R2', 49.1, 400_000, 6_000_000, 1.2, builtAt(1, 3)),
        reportRow(PLAYER.mira, 'Mira', 'R3', 81.0, 900_000, 12_000_000, 3.0, builtAt(1, 3)),
        reportRow(PLAYER.kova, 'Kova', 'R1', 22.4, 90_000, 1_000_000, 0.1, builtAt(1, 3)),
      ],
      before: [],
      previousStart: null,
    },
  ],
];

const ALLIANCE_ROWS = [
  {
    snapshot_id: 'as-1',
    alliance_id: ALLIANCE.ours,
    external_id: 'ext-ours',
    server_id: 580,
    rank: 1,
    name: 'HELLBOUND',
    code: 'CBFW',
    power: 4_120_000_000,
    member_count: 93,
    captured_at: ago(40),
  },
  {
    snapshot_id: 'as-2',
    alliance_id: ALLIANCE.rival,
    external_id: 'ext-rival',
    server_id: 581,
    rank: 2,
    name: 'Iron Wolves',
    code: 'IRWF',
    power: 3_770_000_000,
    member_count: 88,
    captured_at: ago(40),
  },
  {
    snapshot_id: 'as-3',
    alliance_id: '22222222-2222-4222-8222-222222222203',
    external_id: 'ext-third',
    server_id: 584,
    rank: 3,
    // A rank we have seen but whose member count nobody has read.
    name: 'Nightfall',
    code: null,
    power: 2_140_000_000,
    member_count: null,
    captured_at: ago(60 * 30),
  },
];

const CROSS_ROWS = [
  {
    id: 'x1',
    rank: 1,
    name: 'Shane',
    game_uid: 58001,
    server_id: 580,
    value: 61_200_000,
    unit_id: null,
    captured_at: ago(50),
  },
  {
    id: 'x2',
    rank: 2,
    name: 'Ryn',
    game_uid: 58210,
    server_id: 582,
    value: 59_800_000,
    unit_id: null,
    captured_at: ago(50),
  },
  {
    id: 'x3',
    rank: 3,
    name: 'Mira',
    game_uid: 58002,
    server_id: 580,
    value: 48_900_000,
    unit_id: null,
    captured_at: ago(50),
  },
  {
    id: 'x4',
    rank: 4,
    // Never resolved to a name — the board carries a uid and nothing else.
    name: null,
    game_uid: 58411,
    server_id: 584,
    value: null,
    unit_id: null,
    captured_at: ago(50),
  },
];

const CAPABILITIES = [
  { capability: 'members.view', label: 'See the Members screen', description: '', sort_order: 5 },
  {
    capability: 'data.enter',
    label: 'Enter data by hand',
    description: 'Type in weekly scores and roster changes for weeks the collector could not run.',
    sort_order: 120,
  },
  {
    capability: 'hive.plan',
    label: 'Plan a hive formation',
    description: 'Draw the tiles of a hive or rally formation and assign members to them.',
    sort_order: 110,
  },
  {
    capability: 'members.manage',
    label: 'Manage members',
    description: "Set a member's role and alliance rank, and edit this permission grid.",
    sort_order: 10,
  },
  {
    capability: 'settings.write',
    label: 'Change dashboard settings',
    description: 'The pinned alliance, which figures the overview shows, and the formulas.',
    sort_order: 20,
  },
  {
    capability: 'catalogue.write',
    label: 'Edit the hero and pet catalogues',
    description: 'Names, classes and grades.',
    sort_order: 30,
  },
  { capability: 'arena.view', label: 'See the Arena screen', description: '', sort_order: 35 },
  {
    capability: 'announcement.read',
    label: 'Read member notices',
    description: '',
    sort_order: 40,
  },
  { capability: 'announcement.write', label: 'Post a notice', description: '', sort_order: 50 },
  { capability: 'announcement.edit', label: 'Edit a notice', description: '', sort_order: 60 },
  { capability: 'announcement.delete', label: 'Delete a notice', description: '', sort_order: 70 },
  // 0078. Officers write and edit guides; only an admin deletes one.
  { capability: 'guide.write', label: 'Write a guide', description: '', sort_order: 80 },
  { capability: 'guide.edit', label: 'Edit a guide', description: '', sort_order: 90 },
  { capability: 'guide.delete', label: 'Delete a guide', description: '', sort_order: 100 },
  // 0124. Members read the calendar; officers write it, because a calendar
  // only one person can edit is wrong whenever that person is asleep.
  { capability: 'schedule.view', label: 'See the schedule', description: '', sort_order: 110 },
  {
    capability: 'schedule.manage',
    label: 'Add and change schedule entries',
    description: '',
    sort_order: 120,
  },
  // 0251. Officers and admins by default.
  { capability: 'giftcodes.manage', label: 'Manage gift codes', description: '', sort_order: 140 },
  // 0186. Officers set a migration's two instants and keep its candidate list.
  { capability: 'migration.manage', label: 'Manage migrations', description: '', sort_order: 150 },
  // 0402. Officers make the alliance's sheets and read the ones kept for them.
  { capability: 'sheets.manage', label: 'Manage sheets', description: '', sort_order: 150 },
  { capability: 'push.send', label: 'Send messages', description: '', sort_order: 160 },
  // 0410. Officers and admins word the Discord messages.
  {
    capability: 'discord.messages',
    label: 'Word Discord messages',
    description: '',
    sort_order: 151,
  },
  // 0416. Officers keep the alliance's saved texts for the Text studio.
  { capability: 'text.snippets', label: 'Keep saved texts', description: '', sort_order: 152 },
];

/** `internal.discord_message_catalog` (0410; the database's placeholders 0412), every entry, as the screen reads it. */
const DISCORD_CATALOG = [
  ['notices', 'collector', ['title', 'body', 'text', 'link'], 'Bear hunt tonight', 10],
  [
    'guides',
    'collector',
    ['title', 'body', 'text', 'category', 'link'],
    'Black Gold: where to stand',
    20,
  ],
  [
    'rank_period',
    'collector',
    ['title', 'body', 'period', 'version', 'tiers', 'changes'],
    'Rank period built',
    30,
  ],
  [
    'departures',
    'collector',
    ['title', 'body', 'name', 'alliance', 'last_seen', 'power'],
    'Member left the alliance',
    40,
  ],
  [
    'treasure_spots',
    'collector',
    ['title', 'body', 'server', 'count', 'spots'],
    'Large Treasure Spots · #580 · 2',
    50,
  ],
  [
    'member_attacked',
    'database',
    [
      'title',
      'body',
      'name',
      'coords',
      'attacks',
      'last_attack',
      'rallies',
      'rally_by',
      'rally_at',
      'scouts',
      'attackers',
    ],
    'Under attack — Ann',
    60,
  ],
  [
    'shield_alert',
    'database',
    ['title', 'body', 'name', 'status', 'coords', 'seen'],
    'Shield ending — Ann',
    70,
  ],
  [
    'gift_key_expired',
    'database',
    ['title', 'body', 'name', 'expired', 'link'],
    'Gift Center key expired — Ann',
    80,
  ],
  [
    'gift_key_expired_officers',
    'database',
    ['title', 'body', 'count', 'names', 'link'],
    'Gift Center keys expired — 2 members to remind',
    90,
  ],
  [
    'player_claim',
    'database',
    ['title', 'body', 'member', 'name', 'filed'],
    'Player link requested',
    100,
  ],
  [
    'new_signup',
    'database',
    ['title', 'body', 'account', 'signed_up'],
    'Someone is waiting for access',
    110,
  ],
  ['data_stalled', 'collector', ['title', 'body', 'collector', 'since'], 'Collection stopped', 120],
  ['sync_stalled', 'database', ['title', 'body', 'collector', 'since'], 'Collection stopped', 130],
  ['disk_high', 'database', ['title', 'body', 'size', 'limit'], 'Database is nearly full', 140],
  ['job_failed', 'database', ['title', 'body', 'job', 'error'], 'Database job failed', 150],
  [
    'sync_rejected',
    'database',
    ['title', 'body', 'collector', 'count'],
    'Rows the site refused',
    160,
  ],
  [
    'automation_stopped',
    'database',
    ['title', 'body', 'collector', 'windows', 'since', 'reason'],
    'Automation stopped',
    170,
  ],
  [
    'collector_disk_low',
    'database',
    ['title', 'body', 'collector', 'free', 'total'],
    'Collector disk nearly full',
    180,
  ],
].map(([event, sender, placeholders, sampleTitle, order]) => ({
  event,
  sender,
  placeholders,
  sample_title: sampleTitle,
  sample_body: '',
  sort_order: order,
}));

const DISCORD_EMPTY_DRAFT = {
  title: '',
  body: '',
  roles: [],
  everyone: false,
  color: null,
  username: '',
  avatar: '',
};

const DISCORD_DEPARTURES = {
  event: 'departures',
  title_template: '👋 {name} left',
  body_template: '{name} ({alliance}) · {power} power\n\n{body}',
  mention_roles: ['300000000000000001'],
  mention_everyone: false,
  color: 15158332,
  username: 'Roster',
  avatar_url: null,
  updated_at: '2026-12-21T09:00:00Z',
};

const ROLES = ['viewer', 'member', 'officer', 'admin'] as const;

const GRANTS = ROLES.flatMap((role) =>
  CAPABILITIES.map((cap) => ({
    role,
    capability: cap.capability,
    allowed:
      role === 'admin' ||
      (role === 'officer' && cap.capability !== 'members.manage') ||
      (role === 'member' &&
        ['members.view', 'arena.view', 'announcement.read'].includes(cap.capability)),
  })),
);

/** A board page, as `features/board/board.ts` assembles it.
 *
 * Built rather than typed out: twenty-two titles by hand would be twenty-two
 * chances to look at a list that is uniform in a way a real board never is, and
 * the pager only appears once there are more rows than fit on a page.
 */
const AUTHORS = {
  [PLAYER.shane]: 'ShaneOfCBFW',
  [PLAYER.mira]: 'MiraKV',
};

const GUIDE_TITLES = [
  'Reading the rank report',
  'Bear Hunt: when to save your stamina',
  'Which hero goes in slot three',
  'Zombie siege — the two waves that matter',
  'Duel points without spending gems',
  'What counts as contribution',
  'Tower levels are not power',
  'Arena: picking a team you can beat',
  'Alliance donations, and why Monday matters',
  'Radar missions worth the march time',
];

/** The guide board's categories (0382): 0078's three as seeded, and two an
 * officer added — enough for the chip row to wrap on a phone. */
const GUIDE_CATEGORIES: PostCategory[] = [
  { id: '33333333-3333-4333-8333-3333333c0001', label: 'Information', sortOrder: 1 },
  { id: '33333333-3333-4333-8333-3333333c0002', label: 'Strategy', sortOrder: 2 },
  { id: '33333333-3333-4333-8333-3333333c0003', label: 'Tip', sortOrder: 3 },
  { id: '33333333-3333-4333-8333-3333333c0004', label: 'Zombie Siege', sortOrder: 4 },
  { id: '33333333-3333-4333-8333-3333333c0005', label: 'Arena', sortOrder: 5 },
];
const NOTICE_CATEGORIES: PostCategory[] = [
  { id: '44444444-4444-4444-8444-4444444c0001', label: 'Rules', sortOrder: 1 },
  { id: '44444444-4444-4444-8444-4444444c0002', label: 'Events', sortOrder: 2 },
];

function guidePost(index: number, read: boolean) {
  const id = `33333333-3333-4333-8333-3333333333${String(index).padStart(2, '0')}`;
  return {
    post: {
      id,
      title: `${GUIDE_TITLES[index % GUIDE_TITLES.length]}${index >= GUIDE_TITLES.length ? ` (${Math.floor(index / GUIDE_TITLES.length) + 1})` : ''}`,
      body: `A short body. The list does not show it — **${id.slice(-2)}** is on its own page.`,
      pinned: false,
      liveAt: ago(60 * 24 * (index + 1)),
      createdAt: ago(60 * 24 * (index + 1)),
      // Every fourth one has been edited since, which is the only way to see
      // the Edited column carry a badge rather than a dash.
      updatedAt: index % 4 === 0 ? ago(60 * 3) : ago(60 * 24 * (index + 1)),
      createdBy: index % 3 === 0 ? PLAYER.shane : index % 3 === 1 ? PLAYER.mira : null,
      tag: null,
      // Every seventh is unfiled, the way a board looks after a category was
      // removed; the rest cycle through the list.
      categoryId:
        index % 7 === 6 ? null : (GUIDE_CATEGORIES[index % GUIDE_CATEGORIES.length]?.id ?? null),
      archivedAt: null,
    },
    read,
  };
}

/** Placeholder words, not real rules: what the server agreed is for its
 *  officers to write. */
const SERVER_GUIDES: ServerGuideRow[] = [
  { title: 'Example: server rules', pinned: true, published: 20, updated: 3 },
  {
    title: 'Example: event times agreed between alliances',
    pinned: false,
    published: 9,
    updated: 9,
  },
  { title: 'Example: a draft', pinned: false, published: null, updated: 1 },
].map(({ title, pinned, published, updated }, index) => ({
  server_guide_id: `55555555-5555-4555-8555-55555555550${index + 1}`,
  title,
  body: '## Heading\n\nPlaceholder text with **bold** words.\n\n- one\n- two',
  pinned,
  published_at: published === null ? null : ago(60 * 24 * published),
  archived_at: null,
  created_at: ago(60 * 24 * (published ?? 2)),
  updated_at: ago(60 * 24 * updated),
}));

function serverGuideBoard(): BoardPage {
  const rows = SERVER_GUIDES.filter((row) => row.published_at !== null || devRole() !== 'member');
  return {
    posts: rows.map(toPost),
    pinned: [],
    total: rows.length,
    page: 1,
    pageCount: 1,
    authors: {},
    read: new Set(rows.map((row) => row.server_guide_id)),
    incomplete: false,
    commentCounts: {},
    views: {},
  };
}

function guideBoard(page: number): BoardPage {
  const total = 22;
  const all = Array.from({ length: total }, (_, index) => guidePost(index, index % 3 !== 0));
  const slice = all.slice((page - 1) * 20, (page - 1) * 20 + 20);
  return {
    posts: slice.map((entry) => entry.post),
    pinned: [
      {
        id: '33333333-3333-4333-8333-333333333399',
        title: 'Start here — what this dashboard is',
        body: 'Pinned, so it is on every page.',
        pinned: true,
        liveAt: ago(60 * 24 * 30),
        createdAt: ago(60 * 24 * 30),
        updatedAt: ago(60 * 24 * 30),
        createdBy: PLAYER.shane,
        tag: null,
        categoryId: GUIDE_CATEGORIES[0]?.id ?? null,
        archivedAt: null,
      },
    ],
    total,
    page,
    pageCount: 2,
    authors: AUTHORS,
    read: new Set(all.filter((entry) => entry.read).map((entry) => entry.post.id)),
    // Sparse on purpose, as the real views are: a post nobody has answered or
    // opened has no entry at all. Enough here to put a "top" on the pinned
    // post and a "hot" on one busy thread.
    incomplete: false,
    commentCounts: {
      '33333333-3333-4333-8333-333333333301': 2,
      '33333333-3333-4333-8333-333333333304': 1,
    },
    views: {
      '33333333-3333-4333-8333-333333333399': { total: 41, recent: 3 },
      '33333333-3333-4333-8333-333333333301': { total: 12, recent: 4 },
      '33333333-3333-4333-8333-333333333302': { total: 3, recent: 0 },
    },
  };
}

function noticeBoard(): BoardPage {
  const post = (index: number, title: string, pinned: boolean, visibility: string) => ({
    id: `44444444-4444-4444-8444-4444444444${String(index).padStart(2, '0')}`,
    title,
    body: 'Body lives on the notice page.',
    pinned,
    liveAt: ago(60 * 24 * index),
    createdAt: ago(60 * 24 * index),
    updatedAt: ago(60 * 24 * index),
    createdBy: index % 2 === 0 ? PLAYER.shane : null,
    visibility,
    tag: visibility,
    categoryId: index === 1 ? (NOTICE_CATEGORIES[0]?.id ?? null) : null,
    archivedAt: null,
  });
  return {
    posts: [
      post(2, 'Weekly board resets Monday 02:00 UTC', false, 'member'),
      post(5, 'Arena week — sign-ups close Friday', false, 'member'),
      post(9, 'Anyone can read this one', false, 'public'),
    ],
    pinned: [post(1, 'Welcome to CBFW dashboard!!', true, 'member')],
    total: 3,
    page: 1,
    pageCount: 1,
    authors: AUTHORS,
    read: new Set<string>(),
    incomplete: false,
    commentCounts: { '44444444-4444-4444-8444-444444444405': 1 },
    views: {
      '44444444-4444-4444-8444-444444444401': { total: 19, recent: 2 },
      '44444444-4444-4444-8444-444444444402': { total: 7, recent: 7 },
    },
  };
}

/** Every key the app asks for, with the data it expects behind it.
 *
 * A key that is absent is not a mistake — the screen will render its own
 * "nothing here" state, which is worth looking at too. */
export const SESSION_KEY = ['session'] as const;

/** The map: the one server the look-around build has swept. useScannedServers needs
 * it to appear as swept or the tab never offers it. */
const MAP_SERVER_ID = 581;

/** Trucks and plunder missions over the map: three trucks on this server (two
 * mid-leg with 2 and 4 gold fragments, one only known by where it set off from
 * with 1), one with 3 on another server, and two missions. */
function huntTrucksFixture() {
  const minutes = (n: number) => new Date(Date.now() + n * 60_000);
  type Leg = {
    from: { x: number; y: number };
    to: { x: number; y: number };
    startAt: Date;
    endAt: Date;
  };
  const truck = (id: string, serverId: number, quality: number, gold: number, rob: number) => ({
    truckUuid: id,
    serverId,
    ownerName: `Hauler ${id}`,
    allianceAbbr: 'EXMP',
    quality,
    goldFragments: gold,
    robTimes: rob,
    arriveAt: minutes(60 + gold * 20),
    leg: null as null | Leg,
    route: null as null | { stations: number[]; index: number; startAt: Date },
    path: [] as Leg[],
    origin: null as null | { x: number; y: number },
    positionSeenAt: null,
    cargoSeenAt: minutes(-3),
  });
  const moving = truck('1001', MAP_SERVER_ID, 5, 2, 0);
  moving.leg = {
    from: { x: 300, y: 300 },
    to: { x: 520, y: 480 },
    startAt: minutes(-4),
    endAt: minutes(6),
  };
  const settingOff = truck('1002', MAP_SERVER_ID, 4, 1, 1);
  settingOff.origin = { x: 700, y: 620 };
  // Only a route from the list, placed through HUNT_STATIONS: the map follows
  // it past the leg it was read on, and draws the rest when it is picked.
  const heavy = truck('1004', MAP_SERVER_ID, 5, 4, 0);
  heavy.route = { stations: [1, 2, 3, 4], index: 1, startAt: minutes(-2) };
  const elsewhere = truck('1003', 583, 5, 3, 0);
  elsewhere.origin = { x: 200, y: 700 };
  return [moving, settingOff, heavy, elsewhere];
}

/** Station points for the route fixture above. */
const HUNT_STATIONS = new Map<number, { x: number; y: number }>([
  [1, { x: 600, y: 250 }],
  [2, { x: 420, y: 160 }],
  [3, { x: 300, y: 220 }],
  [4, { x: 240, y: 380 }],
]);

function huntMissionsFixture() {
  const minutes = (n: number) => new Date(Date.now() + n * 60_000);
  const mission = (id: string, x: number, y: number, books: number, left: number) => ({
    missionUuid: id,
    serverId: MAP_SERVER_ID,
    at: { x, y },
    ownerName: `Owner ${id}`,
    allianceAbbr: 'EXMP',
    orangeBooks: books,
    stealMax: 3,
    endsAt: minutes(left),
  });
  return [mission('m1', 410, 215, 6, 70), mission('m2', 130, 230, 6, 25)];
}

/** The alliance-coloured map (0260): eight made-up alliances, each a loose clump
 * of bases around its own centre. A seeded generator, so the picture is the same
 * on every reload and a change in how it looks is a change in the code. */
/** As full as the real list: 480 bases in 34 alliances, 68 of them the one we face,
 * most at tower 25 or more and few shielded (566 on 2026-12-24), in clumps as an
 * alliance builds. Some lack a name, a power or a player on file, and two marked
 * ones are only there for the mark: one left its alliance, one the scan missed. */
function killDayFixture() {
  const names = ['Nâdïnê', 'NGốc Yêu Em 97', '달미Dalmi', '我不会玩ghost', 'WonderingDuck'];
  const others = ['ES_1', 'GAR7', 'LovE', 'SiNS', 'FUCT', 'GNSQ', 'F4T2'];
  const tagOf = (i: number) => {
    if (i % 7 === 0) return 'IRWF';
    const n = i % 33;
    return others[n] ?? `T${n}X`;
  };
  const minutes = (n: number) => new Date(Date.now() + n * 60_000);
  return Array.from({ length: 480 }, (_, i) => {
    const level = i % 6 === 0 ? 14 + (i % 11) : 25 + (i % 11);
    const code = i === 102 ? null : tagOf(i);
    const clump = code === 'IRWF' ? 33 : i % 33;
    const moved = i % 97 === 5;
    const jumped = i === 44;
    const shielded = i % 40 === 0;
    return {
      gameUid: `${1_000_000_000_000_566 + i * 1_000}`,
      serverId: jumped ? 580 : 566,
      at: {
        x: 60 + ((clump * 271) % 880) + (i % 5) * 3,
        y: 60 + ((clump * 137) % 880) + (Math.floor(i / 35) % 14) * 3,
      },
      name: i % 211 === 3 ? null : `${names[i % names.length]}${i > 4 ? ` ${i}` : ''}`,
      level,
      code,
      power: i % 53 === 7 ? null : level ** 4 * 900 + i * 1_000,
      seenAt: minutes(i % 300 === 9 ? -190 : -3 - (i % 4)),
      // One in 40 was up when seen.
      shieldEnd: shielded ? minutes(300 + i) : null,
      openSince: i % 61 === 4 ? minutes(-3) : null,
      movedAt: moved || jumped ? minutes(-(i % 50) - 1) : null,
      from: moved || jumped ? { serverId: 566, at: { x: 512, y: 300 + (i % 90) } } : null,
      marked: [40, 44, 80, 102, 4].includes(i),
      playerId: i % 29 === 2 ? null : PLAYER.dex,
      inScan: i !== 4,
      ...fixtureSkin(i),
    };
  });
}

/** One base in eight wears a skin, as on the real maps: most for good, some on loan, one
 * that has run out and one with no picture yet (both drawn as their tower). */
function fixtureSkin(i: number): { skin: number | null; skinEnd: Date | null } {
  if (i % 8 !== 3) return { skin: null, skinEnd: null };
  const nth = (i - 3) / 8;
  const hours = nth % 9 === 4 ? -1 : nth % 3 === 1 ? 72 : null;
  return {
    skin: nth % 11 === 7 ? 10053 : ([10016, 10020, 10025, 10029][nth % 4] ?? null),
    skinEnd: hours === null ? null : new Date(Date.now() + hours * 3_600_000),
  };
}

function atlasFixture() {
  let seed = 7;
  const random = () => {
    seed = (seed * 1_664_525 + 1_013_904_223) % 4_294_967_296;
    return seed / 4_294_967_296;
  };
  const centres: Array<[string, string, number, number, number]> = [
    ['CBFW', 'HELLBOUND', 130, 215, 68],
    ['ES_1', 'Guardian Galaxy', 400, 210, 99],
    ['GAR7', 'GARUDAKU', 310, 650, 87],
    ['FUCT', 'future city', 120, 405, 76],
    ['GNSQ', 'Goon Squadz', 280, 395, 63],
    ['LovE', 'Little Ovls & Eagles', 860, 330, 63],
    ['F4T2', 'FATE Academy', 600, 520, 17],
    ['SiNS', 'SiNS', 700, 150, 13],
  ];
  const alliances = centres.map(([code, name, , , bases], i) => ({
    id: `fixture-alliance-${i}`,
    code,
    name,
    bases,
    power: bases * 90_000_000,
  }));
  const bases: Array<Array<number | string | null>> = [];
  let uid = 1_000_000_000_000_581;
  // Hives as the game packs them: bases exactly three tiles apart, a few tiles
  // left open. Scattered at random they never showed a tower standing on the
  // next one, which is what a real hive did (2026-12-23).
  const names = ['Nâdïnê', 'NGốc Yêu Em 97', '달미Dalmi', '我不会玩ghost', 'WonderingDuck'];
  centres.forEach(([code, , cx, cy, count], index) => {
    const across = Math.ceil(Math.sqrt(count * 1.15));
    let placed = 0;
    for (let cell = 0; placed < count; cell += 1) {
      if (random() < 0.12) continue;
      const n = placed++;
      bases.push([
        uid++,
        cx + 3 * ((cell % across) - Math.floor(across / 2)),
        cy + 3 * (Math.floor(cell / across) - Math.floor(across / 2)),
        28 + Math.floor(random() * 8),
        Math.round(200_000_000 + random() * 1_200_000_000),
        index,
        Math.floor(Date.now() / 1000) - Math.floor(random() * 200_000),
        n % 3 === 1 ? `${names[n % names.length]}` : `${code} ${n + 1}`,
        // The first hive is on its shields, as every one is on Kill day: at one base in
        // sixteen the domes never met, and a real hive could not be read (2026-12-25).
        random() < (index === 0 ? 0.92 : 0.06)
          ? Math.floor(Date.now() / 1000) + 7200 + (n % 9) * 80_000
          : null,
      ]);
    }
  });
  for (let n = 0; n < 220; n += 1) {
    bases.push([
      uid++,
      Math.floor(random() * 1000),
      Math.floor(random() * 1000),
      20 + Math.floor(random() * 10),
      Math.round(random() * 60_000_000),
      -1,
      Math.floor(Date.now() / 1000) - Math.floor(random() * 400_000),
      `wanderer ${n + 1}`,
    ]);
  }
  const atlas = parseAtlas({ alliances, bases });
  return { ...atlas, bases: atlas.bases.map((base, i) => ({ ...base, ...fixtureSkin(i) })) };
}

/** The Alarms tab (spec 2026-11-14 §8): one entry of each source, both board
 * kinds, and deliveries that put every chip state on screen.
 *
 * EVERY TIME IS RELATIVE TO NOW. The chips are computed against the clock, so
 * a hand-typed date would read "skipped" the day after it was typed, and the
 * deliveries key carries the entry ids, so it is derived from them too. */
const HOUR_MS = 3_600_000;
const inHours = (hours: number) => new Date(NOW + hours * HOUR_MS).toISOString();
const alarmStep = (anchor: 'start' | 'end', minutesBefore: number, enabled = true): AlarmStep => ({
  reminderId: `r-${anchor}-${minutesBefore}`,
  anchor,
  minutesBefore,
  sendAt: null,
  enabled,
});
const ALARM_ONE_OFF: AlarmStep = {
  reminderId: 'r-once',
  anchor: 'start',
  minutesBefore: null,
  sendAt: wholeSecond(new Date(NOW - 2 * HOUR_MS)),
  enabled: true,
};
const ALARM_BOARD_DEFAULTS = {
  pingRoster: true,
  startReminders: [720, 60, 5],
  closeReminders: [720, 60, 5],
  alarmOnOpen: true,
  messageTemplate: null,
  messageTranslations: {},
  activityId: null,
  activityStage: 'main',
};
const ALARM_BOARDS: AlarmBoard[] = [
  {
    ...ALARM_BOARD_DEFAULTS,
    category: 'game_capital_clash',
    label: 'Capital Clash',
    kind: 'point',
    channel: 'alarm',
    pingRoleId: '123456789012345678',
    pingEveryone: false,
    messageTemplate: 'Capital Clash {in}. Teleport to the capital before {start}.',
    messageTranslations: { ko: 'Capital Clash {in}. {start} 전에 수도로 이동하세요.' },
    activityId: '111001',
    sortOrder: 10,
  },
  {
    ...ALARM_BOARD_DEFAULTS,
    category: 'game_zombie_siege',
    label: 'Zombie Siege',
    kind: 'point',
    channel: null,
    pingRoleId: null,
    // Pings @everyone (0380): the row and the board both say so.
    pingEveryone: true,
    sortOrder: 20,
  },
  // A board on a channel that is no longer switched on: the warning case.
  {
    ...ALARM_BOARD_DEFAULTS,
    category: 'server_clash',
    label: 'Server Clash',
    kind: 'point',
    channel: 'old-alarms',
    pingRoleId: null,
    pingEveryone: false,
    sortOrder: 30,
  },
  {
    ...ALARM_BOARD_DEFAULTS,
    category: 'game_black_gold_signup',
    label: 'Black Gold sign-up',
    kind: 'window',
    channel: 'alarm',
    pingRoleId: '123456789012345678',
    pingEveryone: false,
    startReminders: [],
    activityId: '80002',
    activityStage: 'signup',
    sortOrder: 40,
  },
  // The team battles: its last-hour alarms mention the team (0408).
  {
    ...ALARM_BOARD_DEFAULTS,
    category: 'game_black_gold',
    label: 'Black Gold',
    kind: 'point',
    channel: 'alarm',
    pingRoleId: null,
    pingEveryone: false,
    sortOrder: 50,
  },
];
const ALARM_ENTRIES: AlarmEntry[] = [
  {
    // Open since yesterday: its opening alarm went out, its close steps wait.
    id: 'ev-black-gold-signup',
    title: 'Black Gold · Sign-up',
    category: 'game_black_gold_signup',
    startsAt: inHours(-20),
    endsAt: inHours(28),
    source: 'captured',
    sourceKey: 'cal:80002:signup:1',
    alarmMessage: null,
    timesLocked: false,
    ping: null,
    steps: [
      alarmStep('start', 0),
      alarmStep('end', 720),
      alarmStep('end', 60),
      alarmStep('end', 5),
    ],
  },
  {
    // The alliance's pick, three hours out: 12 h sent, 1 h pending, 5 m off,
    // and a one-off an officer sent two hours ago.
    id: 'ev-zombie-siege',
    title: 'Zombie Siege',
    category: 'game_zombie_siege',
    startsAt: inHours(3),
    endsAt: inHours(3.5),
    source: 'captured',
    sourceKey: 'pick:zombie_siege:1',
    alarmMessage: 'Shields up before {start} — it starts {in}.',
    timesLocked: false,
    ping: null,
    steps: [
      alarmStep('start', 720),
      alarmStep('start', 60),
      alarmStep('start', 5, false),
      ALARM_ONE_OFF,
    ],
  },
  {
    // Typed in by hand six hours out, after its 12 h alarm was due: skipped.
    id: 'ev-server-clash',
    title: 'Server Clash vs 584',
    category: 'server_clash',
    startsAt: inHours(6),
    endsAt: null,
    source: 'manual',
    sourceKey: null,
    alarmMessage: null,
    timesLocked: false,
    ping: null,
    steps: [alarmStep('start', 720), alarmStep('start', 60), alarmStep('start', 5)],
  },
  {
    id: 'ev-capital-clash',
    title: 'Capital Clash',
    category: 'game_capital_clash',
    startsAt: inHours(50),
    endsAt: inHours(53),
    source: 'captured',
    sourceKey: 'cal:111001:main:1',
    alarmMessage: null,
    timesLocked: false,
    ping: null,
    steps: [alarmStep('start', 720), alarmStep('start', 60), alarmStep('start', 5)],
  },
];
const ALARM_DELIVERIES: Record<string, Delivery[]> = {
  'ev-black-gold-signup': [
    { alarmStep: 'start:0', anchorAt: inHours(-20), deliveredAt: inHours(-20), expiredAt: null },
  ],
  'ev-zombie-siege': [
    { alarmStep: 'start:720', anchorAt: inHours(3), deliveredAt: inHours(-9), expiredAt: null },
    {
      alarmStep: stepKey(ALARM_ONE_OFF),
      anchorAt: inHours(3),
      deliveredAt: inHours(-2),
      expiredAt: null,
    },
  ],
};
const ALARM_DELIVERIES_KEY = [
  'alarms',
  'deliveries',
  ALARM_ENTRIES.map((entry) => entry.id).sort(),
];

/** Held as a stable reference so main.tsx can tell "still the fixture" from
 *  "something replaced it" by identity. */
/** One formation and the tiles under it, for the look-around build.
 *
 * Offsets rather than coordinates, the way 0165 stores them: the board
 * fixture has to carry x and y as well because the VIEW computes those, and
 * a fixture that computed them differently would hide exactly the bug that
 * matters. `anchor + offset` is done here by hand, once, so the two agree.
 */
export const HIVE_FORMATION_ID = '11111111-1111-4111-8111-1111111111f1';

const MIGRATION_ID = '11111111-1111-4111-8111-1111111111e1';
const EARLIER_MIGRATION_ID = '11111111-1111-4111-8111-1111111111e0';

function migrationServer(serverId: number, counts: Record<string, number>) {
  return {
    server_id: serverId,
    tracked_before: 0,
    tracked_after: 0,
    stayed: 0,
    moved_out: 0,
    moved_in: 0,
    unseen_after: 0,
    appeared: 0,
    power_out: 0,
    power_in: 0,
    top_before: 0,
    top_after: 0,
    top_power_before: 0,
    top_power_after: 0,
    ...counts,
  };
}

function migrationPerson(
  n: number,
  name: string,
  status: string,
  [before, after]: [number | null, number | null],
  [powerBefore, powerAfter]: [number | null, number | null],
  [rankBefore, rankAfter]: [number | null, number | null],
) {
  return {
    game_uid: 9_000_000_000_000_000 + n * 1_000_000 + (before ?? after ?? 580),
    player_id: Object.values(PLAYER)[n - 1],
    name,
    home_server_id: before ?? after ?? 580,
    status,
    before_server_id: before,
    before_power: powerBefore,
    before_alliance: before === null ? null : 'OUR',
    before_rank: rankBefore,
    before_at: before === null ? null : ago(4400),
    after_server_id: after,
    after_power: powerAfter,
    after_alliance: after === null ? null : 'OUR',
    after_rank: rankAfter,
    after_at: after === null ? null : ago(60),
  };
}

const HIVE_ANCHOR = { x: 512, y: 388 };

const HIVE_FORMATIONS = [
  {
    formationId: HIVE_FORMATION_ID,
    name: 'Hive move 09-12',
    serverId: 580,
    anchorX: HIVE_ANCHOR.x,
    anchorY: HIVE_ANCHOR.y,
    note: '',
    isActive: true,
    updatedAt: ago(90),
    version: 3,
    editedAt: ago(90),
    editedByName: 'Mira',
    deletedAt: null,
    deletedByName: null,
  },
  {
    formationId: '11111111-1111-4111-8111-1111111111f2',
    name: 'Bear rally (draft)',
    serverId: 580,
    anchorX: 500,
    anchorY: 500,
    note: '',
    isActive: false,
    updatedAt: ago(60 * 30),
    version: 1,
    editedAt: ago(60 * 30),
    // An account with no character and no display name: the stamp says
    // "someone" rather than a blank.
    editedByName: null,
    deletedAt: null,
    deletedByName: null,
  },
];

/** "Recently deleted": one plan deleted four days ago, kept 26 more. */
const HIVE_DELETED = [
  {
    formationId: '11111111-1111-4111-8111-1111111111f3',
    name: 'Hive move 11-03',
    serverId: 580,
    anchorX: 480,
    anchorY: 360,
    note: '',
    isActive: false,
    updatedAt: ago(60 * 24 * 4),
    version: 5,
    editedAt: ago(60 * 24 * 6),
    editedByName: 'Shane',
    deletedAt: ago(60 * 24 * 4),
    deletedByName: 'Dex',
  },
];

const HIVE_MEMBERS = [
  { playerId: PLAYER.shane, name: 'Shane', power: 61_200_000, hqLevel: 30, memberRank: 5 },
  { playerId: PLAYER.mira, name: 'Mira', power: 48_000_000, hqLevel: 65, memberRank: 4 },
  // Not Kova: the board below has them off the roster, and `member_roster`
  // is the roster, so a member who left is not somebody Fill can hand a tile.
  // No power read yet, which is the case the ordering is most likely to get
  // wrong — it must sort LAST rather than first.
  { playerId: PLAYER.dex, name: 'Dex', power: null, hqLevel: null, memberRank: 1 },
  ...CAPTURE_MEMBERS,
];

// A ring around Frankie rather than a block: the centre four-by-three is its
// ground and nothing may stand on it, so the old fixture's middle tile is
// gone and the east column has moved out to clear the wider footprint.
const HIVE_SLOTS = [
  // Frankie first: a 4x3 structure on the anchor. Since 0169 it is an
  // ordinary tile with a size, which is why it sits in the same list.
  { dx: 0, dy: 0, spanX: 4, spanY: 3, kind: 'structure' as const, colour: 'amber' as const },
  // COLOURED, AND IT IS THE READER'S OWN. An officer can paint a member's base
  // now, and no fixture tile had been, which is why nobody saw that the colour
  // rules were overwriting the own-tile marker: on this square the ring and
  // the paint have to be legible at the same time.
  { dx: -3, dy: 3, colour: 'violet' as const },
  { dx: 0, dy: 3 },
  { dx: 4, dy: 3 },
  { dx: -3, dy: 0 },
  { dx: 4, dy: 0 },
  { dx: -3, dy: -3 },
  { dx: 0, dy: -3 },
  // A 1x1 marker, to see the smallest tile beside the biggest.
  { dx: 4, dy: -3, spanX: 1, spanY: 1, kind: 'structure' as const, colour: 'red' as const },
]
  .map((offset, index) => ({
    slotId: `slot-${index + 1}`,
    ordinal: index + 1,
    label: offset.kind === 'structure' ? (offset.spanX === 1 ? 'keep clear' : 'Frankie') : '',
    dx: offset.dx,
    dy: offset.dy,
    spanX: offset.spanX ?? 3,
    spanY: offset.spanY ?? 3,
    kind: offset.kind ?? ('base' as const),
    colour: offset.colour ?? null,
    x: HIVE_ANCHOR.x + offset.dx,
    y: HIVE_ANCHOR.y + offset.dy,
    playerId:
      offset.kind === 'structure'
        ? null
        : ([PLAYER.shane, PLAYER.mira, PLAYER.kova, PLAYER.dex][index - 1] ?? null),
    playerName:
      offset.kind === 'structure' ? null : (['Shane', 'Mira', 'Kova', 'Dex'][index - 1] ?? null),
    // A plain level and an industry tier side by side: the badge draws them
    // differently, and one level for everybody would never show it.
    hqLevel: [null, 30, 65, 35, null][index] ?? null,
    power: 61_200_000,
    pinned: false,
    stillAMember: index === 3 ? false : index >= 1 && index <= 4 ? true : null,
    assignedAt: index >= 1 && index <= 4 ? ago(90) : null,
    departedName: null,
    formationVersion: 3,
    // Through the same step the real read takes, so Kova (who has left) shows
    // here the way a departed member shows on the live board: as an empty tile.
  }))
  .map(vacateDeparted);

/** The participation report (0204), for the season so far — the range the
 *  page opens on, computed by the same function so the key matches.
 *
 *  Four members, four different shapes: Shane takes part in everything, Mira
 *  is under half on duel days and missed Black Gold, Kova has never been read
 *  on any board (every captured cell must be a dash, not 0), and Dex was never
 *  listed for Black Gold. Typed events are uneven too: Frankie has a member
 *  nobody ticked, and Ice Pit and Furnace Fury were never held.
 *
 *  The page counts from the CURRENT season's start (0242), which is the
 *  seasons fixture's open one below; keying on the Season 3 default instead
 *  missed once Season 4 began and the screen fell to "could not load". */
const SEASON4_START = '2026-11-09T02:00:00.000Z';
const PARTICIPATION_RANGE = seasonPeriod(new Date(), SEASON4_START, 'Season 4');

function participation(
  playerId: string,
  name: string,
  memberRank: number | null,
  over: Record<string, unknown> = {},
) {
  return {
    player_id: playerId,
    current_name: name,
    game_uid: 9100000000000580,
    member_rank: memberRank,
    duel_days_read: 38,
    duel_days_on_board: 37,
    duel_days_scored: 35,
    duel_weeks_read: 6,
    duel_weeks_on_board: 6,
    duel_weeks_scored: 6,
    duel_total: 8_420_000,
    donation_days_read: 41,
    donation_days_on_board: 41,
    donation_days_scored: 40,
    donation_weeks_read: 7,
    donation_weeks_on_board: 7,
    donation_weeks_scored: 7,
    donation_total: 5_960_000,
    black_gold_listed: 4,
    black_gold_played: 4,
    black_gold_starter_missed: 0,
    black_gold_substitute_missed: 0,
    season_levels_gained: 6,
    watchtower_level: 34,
    watchtower_gained: 2,
    typed_events: {
      capital_clash: { held: 2, attended: 2, missed: 0 },
      server_clash: { held: 1, attended: 1, missed: 0, score: 5_742_797, damage: 173_863_980 },
      frankie: { held: 3, attended: 3, missed: 0 },
    },
    ...over,
  };
}

const PARTICIPATION_ROWS = [
  participation(PLAYER.shane, 'Shane', 5),
  participation(PLAYER.mira, 'Mira', 4, {
    duel_days_on_board: 30,
    duel_days_scored: 14,
    duel_total: 2_310_000,
    duel_weeks_scored: 5,
    donation_days_scored: 33,
    black_gold_listed: 4,
    black_gold_played: 2,
    black_gold_starter_missed: 1,
    black_gold_substitute_missed: 1,
    season_levels_gained: 0,
    watchtower_level: 31,
    watchtower_gained: 0,
    typed_events: {
      capital_clash: { held: 2, attended: 1, missed: 1 },
      server_clash: { held: 1, attended: 0, missed: 1 },
      frankie: { held: 3, attended: 1, missed: 0 },
    },
  }),
  participation(PLAYER.kova, 'Kova', 1, {
    duel_days_on_board: 0,
    duel_days_scored: 0,
    duel_weeks_on_board: 0,
    duel_weeks_scored: 0,
    duel_total: null,
    donation_days_on_board: 0,
    donation_days_scored: 0,
    donation_weeks_on_board: 0,
    donation_weeks_scored: 0,
    donation_total: null,
    black_gold_listed: 0,
    black_gold_played: 0,
    season_levels_gained: null,
    watchtower_level: 29,
    watchtower_gained: null,
    typed_events: {
      capital_clash: { held: 2, attended: 0, missed: 2 },
      server_clash: { held: 1, attended: 0, missed: 0 },
      frankie: { held: 3, attended: 0, missed: 3 },
    },
  }),
  participation(PLAYER.dex, 'Dex', null, {
    duel_days_scored: 29,
    black_gold_listed: 0,
    black_gold_played: 0,
    season_levels_gained: 2,
    watchtower_level: 27,
    watchtower_gained: 1,
  }),
];

/** Who to count on (0381), over the 14 days the view opens on — computed by the
 *  same function so the keys match. Shane plays daily and turns up: core. Mira
 *  fought (power down, kills up) and is under half on the duel: low. Kova lost
 *  power while offline for nine days: dormant, the case 0381 exists for. Dex
 *  plays daily but skipped every event: active. */
const ACTIVITY_WINDOW = activityWindow(new Date(NOW), 14);

function activityRow(
  playerId: string,
  name: string,
  memberRank: number | null,
  over: Record<string, unknown> = {},
) {
  return {
    player_id: playerId,
    current_name: name,
    game_uid: 9100000000000580,
    member_rank: memberRank,
    days_seen: 15,
    steps: 14,
    steps_moved: 14,
    steps_played: 14,
    steps_online: 14,
    steps_presence_known: 14,
    power_rose: 11,
    power_fell: 3,
    power_first: 180_400_000,
    power_last: 214_900_000,
    largest_fall: 6_100_000,
    kills_gained: 182_000,
    last_online_at: ago(25),
    ...over,
  };
}

const ACTIVITY_ROWS = [
  activityRow(PLAYER.shane, 'Shane', 5),
  activityRow(PLAYER.mira, 'Mira', 4, {
    power_rose: 6,
    power_fell: 8,
    power_first: 152_000_000,
    power_last: 97_300_000,
    largest_fall: 41_800_000,
    kills_gained: 611_000,
    last_online_at: ago(190),
  }),
  activityRow(PLAYER.kova, 'Kova', 1, {
    steps_moved: 2,
    steps_played: 0,
    steps_online: 0,
    power_rose: 0,
    power_fell: 2,
    power_first: 171_000_000,
    power_last: 6_200_000,
    largest_fall: 160_300_000,
    kills_gained: 2_490,
    last_online_at: ago(9 * 24 * 60),
  }),
  activityRow(PLAYER.dex, 'Dex', null, { last_online_at: ago(400) }),
];

// One Soul Stone war in the fortnight (0389): Shane and Dex fought, Mira and
// Kova did not.
const ACTIVITY_PARTICIPATION = [
  participation(PLAYER.shane, 'Shane', 5, {
    duel_days_read: 12,
    duel_days_scored: 12,
    typed_events: {
      frankie: { held: 3, attended: 3, missed: 0 },
      furnace_fury: { held: 1, attended: 1, missed: 0 },
    },
  }),
  participation(PLAYER.mira, 'Mira', 4, {
    duel_days_read: 12,
    duel_days_scored: 5,
    typed_events: {
      frankie: { held: 3, attended: 2, missed: 0 },
      furnace_fury: { held: 1, attended: 0, missed: 1 },
    },
  }),
  participation(PLAYER.kova, 'Kova', 1, {
    duel_days_read: 12,
    duel_days_scored: 0,
    black_gold_listed: 0,
    black_gold_played: 0,
    typed_events: {
      frankie: { held: 3, attended: 0, missed: 3 },
      furnace_fury: { held: 1, attended: 0, missed: 1 },
    },
  }),
  participation(PLAYER.dex, 'Dex', null, {
    duel_days_read: 12,
    duel_days_scored: 11,
    black_gold_listed: 0,
    black_gold_played: 0,
    typed_events: {
      frankie: { held: 3, attended: 0, missed: 0 },
      furnace_fury: { held: 1, attended: 1, missed: 0 },
    },
  }),
];

/** Hour masks by UTC date (0389), on whole days of the fortnight. */
function onlineHours(days: Record<number, readonly number[]>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [daysAgo, hours] of Object.entries(days)) {
    out[ago(60 * 24 * Number(daysAgo)).slice(0, 10)] = hours.reduce(
      (mask, hour) => mask | (1 << hour),
      0,
    );
  }
  return out;
}

// Shane is on around the clash most days, Mira on one, Dex only at night (UTC),
// and Kova has not been seen online in the fortnight at all.
const ACTIVITY_HOURS = [
  {
    player_id: PLAYER.shane,
    hours: onlineHours({ 2: [14, 22], 3: [13], 5: [15], 6: [1], 9: [14], 12: [2, 14] }),
  },
  { player_id: PLAYER.mira, hours: onlineHours({ 3: [14], 4: [3], 8: [23] }) },
  { player_id: PLAYER.kova, hours: {} },
  { player_id: PLAYER.dex, hours: onlineHours({ 2: [3], 4: [2], 7: [4], 10: [1] }) },
];

const OVERVIEW_WINDOW = overviewWindow(new Date(NOW));

/** One event's verdicts, as many rows as members: present, absent, not known. */
function verdicts(
  kind: string,
  daysAgo: number,
  present: number,
  absent: number,
  unknown: number,
  each: { score?: number; damage?: number },
) {
  const row = (attended: boolean | null) => ({
    kind,
    held_on: ago(60 * 24 * daysAgo).slice(0, 10),
    round: 1,
    attended,
    score: attended === true ? (each.score ?? null) : null,
    damage: attended === true ? (each.damage ?? null) : null,
  });
  return [
    ...Array.from({ length: present }, () => row(true)),
    ...Array.from({ length: absent }, () => row(false)),
    ...Array.from({ length: unknown }, () => row(null)),
  ];
}

const ATTENDANCE_KINDS = [
  {
    kind: 'capital_clash',
    label: 'Capital Clash',
    sort_order: 10,
    captured: false,
    board: 'event',
  },
  { kind: 'server_clash', label: 'Server Clash', sort_order: 20, captured: false, board: 'event' },
  { kind: 'frankie', label: 'Bio-Mutant', sort_order: 30, captured: false, board: 'event' },
  { kind: 'ice_pit', label: 'Ice Pit', sort_order: 40, captured: false, board: 'season' },
  { kind: 'furnace_fury', label: 'Furnace Fury', sort_order: 50, captured: true, board: 'season' },
];

/** `index.dev.html?role=member` (or `officer`, `viewer`, `community`) draws the app as that
 *  role, so a screen's read-only face can be looked at too. Admin otherwise.
 *  The grants below decide what each role holds, as they do in the app. */
function devRole(): string {
  const asked = new URLSearchParams(globalThis.location?.search ?? '').get('role');
  return ['officer', 'member', 'viewer', 'community'].includes(asked ?? '')
    ? (asked as string)
    : 'admin';
}

/** Sheets (0402, officers and admins): the two the owner asked for — a
 * migration list, and a member checklist whose rows are the roster (one
 * member has left and keeps a row because something was written). */
const SHEET = {
  migration: '44444444-4444-4444-8444-444444440201',
  checklist: '44444444-4444-4444-8444-444444440202',
};
const SHEETS = [
  {
    sheetId: SHEET.migration,
    title: 'Migration list',
    kind: 'free',
    note: '',
    position: 10,
    updatedAt: ago(35),
    editedByName: 'Shane',
  },
  {
    sheetId: SHEET.checklist,
    title: 'Zombie Siege check',
    kind: 'members',
    note: '',
    position: 20,
    updatedAt: ago(60 * 5),
    editedByName: 'Mira',
  },
];
const sheetColumn = (
  columnId: string,
  label: string,
  kind: string,
  position: number,
  options: string[] = [],
) => ({ columnId, label, kind, options, position });
const SHEET_COLUMNS = {
  migration: [
    sheetColumn('col-m-name', 'Name', 'text', 10),
    sheetColumn('col-m-server', 'Server', 'number', 20),
    sheetColumn('col-m-power', 'Power', 'number', 30),
    sheetColumn('col-m-status', 'Status', 'dropdown', 40, [
      'Contacted',
      'Accepted',
      'Declined',
      'Arrived',
    ]),
    sheetColumn('col-m-date', 'Arrives', 'date', 50),
    sheetColumn('col-m-note', 'Note', 'note', 60),
  ],
  checklist: [
    sheetColumn('col-c-done', 'Joined', 'checkbox', 10),
    sheetColumn('col-c-shield', 'Shield up', 'checkbox', 20),
    sheetColumn('col-c-note', 'Note', 'note', 30),
  ],
};
const MIGRATION_ENTRIES: Array<[string, string, string, string, string, string]> = [
  ['Rook', '583', '72400000', 'Accepted', '2026-12-18', 'Brings two friends'],
  ['Vela', '577', '55100000', 'Contacted', '', ''],
  ['Torin', '584', '91250000', 'Arrived', '2026-12-09', ''],
  ['Ilsa', '579', '38800000', 'Declined', '', 'Staying for the season'],
  ['Brann', '581', '64000000', 'Considering', '', 'Asked to wait a week'],
  ['', '', '', '', '', ''],
];
const MIGRATION_ROWS = MIGRATION_ENTRIES.filter((entry) => entry[0] !== '').map(
  ([name, server, power, status, date, note], index) => {
    const cells: Record<string, string> = {
      'col-m-name': name,
      'col-m-server': server,
      'col-m-power': power,
      'col-m-status': status,
      'col-m-date': date,
      'col-m-note': note,
    };
    for (const key of Object.keys(cells)) if (cells[key] === '') delete cells[key];
    const rowId = `44444444-4444-4444-8444-4444444403${String(index).padStart(2, '0')}`;
    return {
      key: rowId,
      target: { row: rowId },
      rowId,
      playerId: null,
      position: (index + 1) * 10,
      name: null,
      memberRank: null,
      hqLevel: null,
      power: null,
      onRoster: null,
      cells,
      updatedAt: ago(35 + index * 60),
      editedByName: 'Shane',
    };
  },
);
const CHECKLIST_ROWS = [
  ...ROSTER.map((m, index) => ({
    key: `p:${m.player_id}`,
    target: { player: m.player_id },
    rowId:
      index % 2 === 0
        ? `44444444-4444-4444-8444-4444444404${String(index).padStart(2, '0')}`
        : null,
    playerId: m.player_id,
    position: 0,
    name: m.current_name,
    memberRank: m.member_rank,
    hqLevel: m.hq_level,
    power: m.power,
    onRoster: true,
    cells:
      index % 2 === 0
        ? { 'col-c-done': '1', ...(index % 4 === 0 ? { 'col-c-shield': '1' } : {}) }
        : index === 3
          ? { 'col-c-note': 'Online after 21:00' }
          : {},
    updatedAt: index % 2 === 0 ? ago(60 * 5) : null,
    editedByName: index % 2 === 0 ? 'Mira' : null,
  })),
  {
    key: 'p:gone-player',
    target: { player: 'gone-player' },
    rowId: '44444444-4444-4444-8444-444444440499',
    playerId: 'gone-player',
    position: 0,
    name: 'Drifter',
    memberRank: 2,
    hqLevel: 27,
    power: 21_000_000,
    onRoster: false,
    cells: { 'col-c-done': '1', 'col-c-note': 'Moved to 584 on Friday' },
    updatedAt: ago(60 * 30),
    editedByName: 'Shane',
  },
];

/** Trade Shop war (0393): made-up members, a live Monday plan built by the
 * page's own auto-build, a Friday draft, and two who cannot make Monday. */
const TRADE_TODAY = zonedDayKey(new Date(NOW).toISOString(), SERVER_ZONE);
const TRADE_DAY = (back: number) =>
  new Date(Date.parse(`${TRADE_TODAY}T00:00:00Z`) - back * 86_400_000).toISOString().slice(0, 10);
const TRADE_WATCHED = [1, 3, 5, 8, 10, 12, 15].map(TRADE_DAY);
const TRADE_NAMES = [
  'Ardent',
  'Bramble',
  'Cinder',
  'Dusk',
  'Ember',
  'Fable',
  'Gale',
  'Harrow',
  'Iris',
  'Juno',
  'Kestrel',
  'Lark',
  'Moss',
  'Nettle',
  'Onyx',
  'Pike',
  'Quill',
  'Rook',
  'Sable',
  'Thorn',
  'Umber',
  'Vale',
  'Wren',
  'Yarrow',
  'Zephyr',
  'Ash',
  'Birch',
  'Clove',
  'Drift',
  'Elm',
];
const TRADE_CANDIDATES: TradeCandidate[] = [
  ...TRADE_NAMES.map((name, i) => ({
    playerId: `trade-${i}`,
    gameUid: 958_000_000_000 + i,
    name,
    memberRank: i < 2 ? 4 : 2,
    hqLevel: i % 4 === 0 || i < 3 ? 55 : 48 + (i % 7),
    power: 900_000_000 - i * 20_000_000,
    arenaPower: Math.round(3_200_000_000 / (1 + i * 0.35)),
    arenaSeenAt: i === 17 ? '2026-09-02T14:00:00+00:00' : ago(60 * 24 * 3),
    joinedAt: i === 29 ? `${TRADE_DAY(4)}T10:00:00+00:00` : '2026-11-01T00:00:00+00:00',
    daysSeen: i === 29 ? 3 : 20,
    windowDates: TRADE_WATCHED.filter((_, d) => (i % 9 === 8 ? d < 2 : (d + i) % 7 < 7 - (i % 5))),
  })),
  {
    playerId: PLAYER.shane,
    gameUid: 958_000_000_101,
    name: 'Shane',
    memberRank: 4,
    hqLevel: 53,
    power: 400_000_000,
    arenaPower: 720_000_000,
    arenaSeenAt: ago(60 * 24),
    joinedAt: '2026-11-01T00:00:00+00:00',
    daysSeen: 22,
    windowDates: TRADE_WATCHED.slice(0, 6),
  },
  // Never seen in the game at any hour: the war-hour column reads Unknown,
  // not Rarely (2026-12-11).
  {
    playerId: 'trade-unseen',
    gameUid: 958_000_000_102,
    name: 'Fennel',
    memberRank: 1,
    hqLevel: 41,
    power: 60_000_000,
    arenaPower: null,
    arenaSeenAt: null,
    joinedAt: null,
    daysSeen: 0,
    windowDates: [],
  },
];
const TRADE_MONDAY = warDatesOf(1, TRADE_TODAY, 1)[0] ?? TRADE_TODAY;
// Level 1 shops 1, 4 and 2 (features/tradeShop/shops.ts), and one team left
// to choose, so the look-around shows both.
const TRADE_MONDAY_SHOPS: Record<number, { shopX: number; shopY: number }> = {
  0: { shopX: 725, shopY: 617 },
  1: { shopX: 457, shopY: 250 },
  3: { shopX: 537, shopY: 750 },
};
const TRADE_MONDAY_TEAMS = usualTeams(1, 580).map((team, i) => ({
  ...team,
  ...TRADE_MONDAY_SHOPS[i],
  label: i === 0 ? 'North' : team.label,
}));
const TRADE_MONDAY_PLAN: TradePlanDetail = {
  version: 3,
  draft: {
    teams: TRADE_MONDAY_TEAMS,
    seats: autoBuild({
      teams: TRADE_MONDAY_TEAMS,
      homeServer: 580,
      candidates: TRADE_CANDIDATES,
      tiers: tiersOf(TRADE_CANDIDATES),
      absent: new Set(),
    }),
  },
  names: new Map(TRADE_CANDIDATES.map((c) => [c.playerId, c.name])),
};
const tradePlan = (planId: string, level: 1 | 2 | 3, name: string, isLive: boolean): WarPlan => ({
  planId,
  level,
  name,
  note: '',
  isLive,
  version: 3,
  editedAt: ago(90),
  editedByName: 'Mira',
  deletedAt: null,
});

/** One siege (0383, 0415), as `fetchSiegeDay` folds it: scores where the board
 * named the member, null where it did not; the wave the city held to and
 * the first it fell at, and whom the member reinforced, from the battle
 * stream. Every case the table draws: a fall seen (23 → 24), an end never
 * seen (14+), a city fallen at wave 1 (0), a city never seen (—), and the
 * reinforcement counts beside a 0 (seen, helped nobody). */
const SIEGE_DAY = {
  heldOn: '2026-12-10',
  lastReadAt: '2026-12-10T16:23:00Z',
  members: (
    [
      ['Mira', 1_840_220, 4, 24, null, 3, 11],
      ['Shane', 962_379, 23, 23, 24, 1, 2],
      ['Kova', 514_833, 91, 21, 22, 0, 0],
      ['Dex', 220_400, 160, 14, null, 2, 5],
      ['Ren', null, null, 0, 1, 0, 0],
      ['Lio', null, null, null, null, 0, 0],
    ] as const
  ).map(([name, score, rank, wavesHeld, fellAt, cities, waves], index) => ({
    playerId: `siege-${index}`,
    name: name as string,
    memberRank: index === 0 ? 5 : 2,
    score: score as number | null,
    rank: rank as number | null,
    wavesHeld: wavesHeld as number | null,
    fellAt: fellAt as number | null,
    reinforcedMembers: cities as number,
    reinforcedWaves: waves as number,
  })),
};

/** `?unlinked` shows an account with no character, which for a member or
 * officer is the character picker in front of every page (lib/characterGate). */
const UNLINKED = new URLSearchParams(globalThis.location?.search ?? '').has('unlinked');

export const SESSION = {
  email: 'you@example.invalid',
  role: devRole(),
  userId: '33333333-3333-4333-8333-333333333301',
  // The linked character. Without it the hive board cannot say which tile is
  // yours, which is the one line that screen exists to print — an unlinked
  // account is a real state and worth seeing too, but not the default one.
  playerId: UNLINKED ? null : PLAYER.shane,
};

/** The game calendar (0208): what one login saw. Real ids from the 10-02
 *  capture, named as `game-names` names them. Two are left bare — ids the
 *  client's table has no row for — and the page lists those apart. */
const CALENDAR_SEEN = ago(25);
function calendarEvent(
  id: string,
  startsDays: number | null,
  endsDays: number | null,
  name: string | null = null,
  hq = 10,
) {
  return {
    server_id: 580,
    activity_id: id,
    name,
    category: null,
    activity_type: null,
    starts_at: startsDays === null ? null : ahead(startsDays),
    ends_at: endsDays === null ? null : ahead(endsDays),
    need_hq_level: hq,
    sub_type: null,
    seen_at: CALENDAR_SEEN,
  };
}
/** Category and activity type by id, as `game-names` writes them (0211).
 *  104000 is the Season Celebration: Ice Pit is cut off at its start. */
const CALENDAR_KINDS: Record<string, [string, number]> = {
  '41101': ['season', 126],
  '700001': ['season', 225],
  '55001': ['recurring', 111],
  '111001': ['major', 54],
  '80002': ['major', 71],
  '104000': ['season', 131],
  '492000': ['season', 1008],
  '8072': ['premium', 27],
  '300004': ['premium', 274],
  '40739': ['premium', 20],
  '40086': ['pass', 27],
};
const CALENDAR_ROWS_RAW = [
  calendarEvent('41101', -47, 17, 'Ice Pit'),
  calendarEvent('700001', -47, 9, 'Season 3'),
  calendarEvent('40741', -47, 2, "Francis's Collection"),
  calendarEvent('55001', -5, 0.9, 'Alliance Duel'),
  calendarEvent('400047', -12, 1.9, null, 7),
  calendarEvent('111001', 0.5, 2, 'Capital Clash'),
  calendarEvent('80002', 2, 9, 'Black Gold Battlefield'),
  calendarEvent('104000', 9, 30, 'Season Celebration'),
  calendarEvent('97001', 13, 20, null, 8),
  calendarEvent('492000', -5, -0.1, 'Frozen Rescue'),
  calendarEvent('40086', -182, 6400, 'Hero Battle Pass', 11),
  calendarEvent('8072', -556, 6400, "Catherine's Gift", 8),
  calendarEvent('300004', -1.5, 1.2, 'Mod Vehicle Combo Pack', 8),
  calendarEvent('40739', -47, 9, "Bob's Supply Shack"),
  calendarEvent('30000', null, null, 'Daily Sign-in', 6),
  calendarEvent('96003', -4, 3, 'MutaBeast Hunt'),
  calendarEvent('111401', -1, 1.5, 'Bio-Mutant'),
  calendarEvent('4000401', -0.5, 1.5, 'Tyrant-C Comes'),
];
const CALENDAR_ROWS = CALENDAR_ROWS_RAW.map((row) => ({
  ...row,
  category: CALENDAR_KINDS[row.activity_id]?.[0] ?? 'event',
  activity_type: CALENDAR_KINDS[row.activity_id]?.[1] ?? null,
}));

/** The pack report (0215): three packs and two Ruby-shop entries. */
const SHOP_PACKS = [
  {
    server_id: 580,
    pack_id: '240806011',
    name_key: '240806011',
    name: 'Power Core Pack',
    game_name: 'Power Core Pack',
    renamed: false,
    name_ko: '파워 코어 팩',
    dollars: 4.99,
    rubies: 500,
    claimed_percent: 1200,
    starts_at: ago(24 * 60),
    ends_at: null,
    captured_at: ago(30),
    item_rubies: 5150,
    unvalued_items: 0,
    choices: [],
    choice_rubies: 0,
    value_dollars: 55.94,
    value_ratio: 11.21,
    contents_listed: true,
    contents: [
      {
        id: '230110',
        qty: 10,
        name: 'Power Core',
        name_ko: '파워 코어',
        rubies: 461,
        source: 'estimated',
      },
      { id: '210892', qty: 100, name: 'Speedup 5m', name_ko: null, rubies: 5, source: 'game' },
      { id: '222003', qty: 5, name: 'VIP Points', name_ko: null, rubies: 0, source: 'game' },
    ],
  },
  {
    server_id: 580,
    pack_id: '300001',
    name_key: '300001',
    name: 'Doomsday Key Pack',
    game_name: 'Hero Growth Pack',
    renamed: true,
    name_ko: null,
    dollars: 19.99,
    rubies: 2000,
    claimed_percent: 860,
    starts_at: ago(24 * 60),
    ends_at: null,
    captured_at: ago(30),
    item_rubies: 6000,
    unvalued_items: 1,
    choices: [],
    choice_rubies: 0,
    value_dollars: 79.2,
    value_ratio: 3.96,
    contents_listed: true,
    contents: [
      {
        id: '230100',
        qty: 10,
        name: 'Prime Recruitment Ticket',
        name_ko: null,
        rubies: 400,
        source: 'game',
      },
      {
        id: '230101',
        qty: 100,
        name: 'Orange Skill Book',
        name_ko: null,
        rubies: 20,
        source: 'officer',
      },
      {
        id: '241748',
        qty: 1,
        name: 'Amethyst Oath Chest',
        name_ko: null,
        rubies: null,
        source: null,
      },
    ],
  },
  {
    server_id: 580,
    pack_id: '9001',
    name_key: '9001',
    name: 'Ruby Pack',
    game_name: 'Ruby Pack',
    renamed: false,
    name_ko: null,
    dollars: 0.99,
    rubies: 100,
    claimed_percent: 100,
    starts_at: null,
    ends_at: null,
    captured_at: ago(30),
    item_rubies: 0,
    unvalued_items: 0,
    choices: [],
    choice_rubies: 0,
    value_dollars: 0.99,
    value_ratio: 1,
    contents_listed: true,
    contents: [],
  },
  // A battle pass: listed under one id per tier, contents not in the pack list.
  ...['300000000', '300000001', '300000002'].map((id) => ({
    server_id: 580,
    pack_id: id,
    name: 'Legend Battle Pass',
    name_ko: null,
    dollars: 19.99,
    rubies: 0,
    claimed_percent: 5400,
    starts_at: null,
    ends_at: null,
    captured_at: ago(30),
    item_rubies: 0,
    unvalued_items: 0,
    choices: [],
    choice_rubies: 0,
    value_dollars: null,
    value_ratio: null,
    contents: [],
    contents_listed: false,
  })),
];
const SHOP_LISTINGS = [
  {
    server_id: 580,
    shop_type: 2,
    listing_id: 'l1',
    item_id: '230100',
    name: 'Prime Recruitment Ticket',
    name_ko: null,
    qty: 1,
    price: 240,
    discount: 40,
    captured_at: ago(30),
    unit_rubies: 400,
    value_source: 'game',
    value_ratio: 1.67,
  },
  {
    server_id: 580,
    shop_type: 1,
    listing_id: 'l2',
    item_id: '200002',
    name: 'Advanced Teleporter',
    name_ko: null,
    qty: 1,
    price: 1500,
    discount: 0,
    captured_at: ago(30),
    unit_rubies: 1500,
    value_source: 'game',
    value_ratio: 1,
  },
];

/** The material planner (item 4): one account, and the plan for Watchtower
 *  55 -> 56, which needs Alliance Hall 55 (already met) and Fighter Camp 56
 *  (pulled in as a prerequisite). */
const PLANNER_ID = '11111111-1111-4111-8111-111111111101';
const PLANNER_ACCOUNT = {
  playerId: PLANNER_ID,
  name: 'WonderingDuck',
  serverId: 580,
  source: 'login',
  capturedAt: '2026-10-04T01:13:20Z',
  buildings: { '400000': 55, '402000': 55, '424000': 55 },
  science: { '1601100': 12 },
  heroLevels: { '40002': 108, '1017': 97 },
  heroTrained: ['1017'],
  heroSquads: [
    { index: 1, heroes: ['40002'] },
    { index: 2, heroes: [] },
  ],
  vehicle: { level: 279, exp: 1200, suit_level: 27 },
  vehicleParts: { '1': 35, '2': 34 },
  pets: [
    { petId: 106, level: 83, breakthrough: 80, training: { '1': 161, '2': 150 } },
    { petId: 101, level: 60, breakthrough: 60, training: {} },
  ],
  heroGear: [
    { equipId: 410100, heroId: 40002, level: 100, promote: 24 },
    { equipId: 410200, heroId: 40002, level: 88, promote: 0 },
    { equipId: 410100, heroId: 1017, level: 60, promote: 0 },
  ],
  heroExclusives: { '40002': 42 },
  items: { '253042': 2586, '200040': 20 },
  resources: {
    '25': 7162671974,
    '12': 7213108138,
    '26': 7099720892,
    '24': 144921608,
    '14': 6276060532,
  },
  effects: { '30070': 156.16, '30071': 171.51, '30421': 20 },
  timedEffects: [],
};
const plannerStep = (
  subject: string,
  level: number,
  name: string,
  parts: number,
  requires: unknown[],
) => ({
  kind: 'building',
  subject_id: subject,
  level,
  name,
  costs: [
    { type: 'resource', id: '25', amount: 150000000 },
    { type: 'resource', id: '12', amount: 150000000 },
    { type: 'resource', id: '26', amount: 150000000 },
    { type: 'item', id: '253042', amount: parts },
  ],
  seconds: 2000000,
  requires,
  tier: subject === '400000' ? 5 : null,
});
const PLANNER_BOOK = new Map([
  [
    'building:400000',
    new Map([
      [
        56,
        plannerStep('400000', 56, 'Watchtower', 320, [
          { subject: '402000', level: 55 },
          { subject: '424000', level: 56 },
        ]),
      ],
    ]),
  ],
  ['building:424000', new Map([[56, plannerStep('424000', 56, 'Fighter Camp', 140, [])]])],
]);

/** The calculator reference page (#/calculator). Every number below is made
 * up for the look-around build: round figures in the game's shapes, not the
 * game's tables. Two links have steps: the Bank from unbuilt to 30 and an
 * orange chip from 0★ to 10★; any other selection shows the page's own
 * error state, which is what a missing fixture should look like. */
const calcSubject = (
  subject: string,
  name: string,
  maxLevel: number,
  gameSeason: number | null = null,
  nameKo: string | null = null,
) => ({ subject, name, nameKo, maxLevel, category: null, gameSeason });
const CALC_BUILDINGS = [
  calcSubject('409000', 'Bank', 30, null, '은행'),
  calcSubject('402000', 'Alliance Hall', 81),
  calcSubject('424000', 'Fighter Camp', 81),
  calcSubject('438000', 'Warehouse', 30, null, '창고'),
  calcSubject('400000', 'Watchtower', 81),
  calcSubject('862000', 'Thermal Lab', 35, 4),
  calcSubject('857000', 'Smart Greenhouse I', 30, 4),
  calcSubject('868000', 'Mineral Factory I', 30, 6),
  calcSubject('873000', 'Oni Seal Hall', 35, 6),
];
const calcStep = (
  kind: string,
  subject: string,
  level: number,
  costs: unknown[],
  seconds: number | null,
) => ({
  step: { kind, subject_id: subject, level, name: null, costs, seconds, requires: [] },
  prerequisite: false,
  goal: 0,
});
const CALC_BANK_STEPS = Array.from({ length: 30 }, (_, i) => {
  const level = i + 1;
  return calcStep(
    'building',
    '409000',
    level,
    [
      { type: 'resource', id: '25', amount: 12_000 * level ** 3 },
      { type: 'resource', id: '12', amount: 9_000 * level ** 3 },
      { type: 'resource', id: '26', amount: 4_000 * level ** 3 },
      ...(level > 20 ? [{ type: 'item', id: '253042', amount: (level - 20) * 15 }] : []),
    ],
    90 * level ** 3,
  );
});
/** What the Bank needs first, for the Advanced switch: two buildings, each
 * one row of the "Needed first" table. As made up as the Bank's own steps. */
const calcFirst = (subject: string, name: string, level: number) => {
  const made = calcStep(
    'building',
    subject,
    level,
    [
      { type: 'resource', id: '25', amount: 8_000 * level ** 3 },
      { type: 'resource', id: '12', amount: 6_000 * level ** 3 },
      ...(level > 20 ? [{ type: 'item', id: '253042', amount: (level - 20) * 10 }] : []),
    ],
    60 * level ** 3,
  );
  return { ...made, step: { ...made.step, name }, prerequisite: true };
};
/** The book the real reader would hand back: Bank level n asks for Alliance
 * Hall n-1, and from 6 on for a Warehouse five levels behind. Planned by the
 * page's own code, so the level pickers in the table work here too. */
const CALC_BANK_BOOK: StepBook = new Map([
  [
    'building:409000',
    new Map(
      CALC_BANK_STEPS.map(({ step }) => [
        step.level,
        {
          ...step,
          requires: [
            ...(step.level > 1 ? [{ subject: '402000', level: step.level - 1 }] : []),
            ...(step.level > 5 ? [{ subject: '438000', level: step.level - 5 }] : []),
          ],
        } as Step,
      ]),
    ),
  ],
  ...(
    [
      ['402000', 'Alliance Hall', 29],
      ['438000', 'Warehouse', 25],
    ] as const
  ).map(
    ([subject, name, top]) =>
      [
        `building:${subject}`,
        new Map(
          Array.from({ length: top }, (_, i) => [
            i + 1,
            calcFirst(subject, name, i + 1).step as Step,
          ]),
        ),
      ] as const,
  ),
]);
const calcWithFirst = (from: number): [readonly unknown[], unknown] => {
  const goals: Goal[] = [{ kind: 'building', subject: '409000', from, to: 30 }];
  return [
    ['calculator-steps', JSON.stringify(goals), 'with-prerequisites'],
    { ...planWithPrerequisites(goals, CALC_BANK_BOOK), book: CALC_BANK_BOOK },
  ];
};
const CALC_CHIP_STEPS = Array.from({ length: 100 }, (_, i) => {
  const level = i + 1;
  // Every tenth step takes duplicates instead of EXP, as the game's does.
  return calcStep(
    'chip',
    '5',
    level,
    level % 10 === 0
      ? [{ type: 'counter', id: 'chip_duplicate:5', amount: level / 2 }]
      : [{ type: 'counter', id: 'chip_exp', amount: 2_500 * level ** 2 }],
    null,
  );
});
/** The kinds the calculator folds or renames, as the catalogue returns them
 * and labelled by the page's own labelSubjects — so the look-around build
 * shows what the code does with six parts, not a name typed in here. */
const calcLabelled = (kind: CalculatorKind, rows: ReturnType<typeof calcSubject>[]) =>
  labelSubjects(kind, rows, new Map());
const CALC_PARTS = calcLabelled(
  'vehicle_part',
  ['Gun', 'Engine', 'Armor', 'Body', 'Fuel Tank', 'Wheel'].map((name, i) =>
    calcSubject(String(i + 1), name, 66),
  ),
);
const CALC_WEAPONS = calcLabelled('exclusive', [
  calcSubject('40002', 'Pyro Pup', 52),
  calcSubject('21001', 'Blood Rose', 52),
  calcSubject('40006', 'Night Owl', 52),
]);
const CALC_GEAR = calcLabelled(
  'hero_gear',
  [20, 40, 60, 80, 100].map((top, i) => calcSubject(`level:q${i + 1}`, '#', top)),
);
const CALC_PETS = calcLabelled(
  'pet',
  [60, 70, 80, 100].map((top, i) => calcSubject(String(i + 1), '#', top)),
);
const CALC_RESEARCH_TABS = [
  { tabId: 1003, name: 'New Home' },
  { tabId: 1001, name: 'Shelter Building' },
  { tabId: 1007, name: 'Battle' },
];
const CALC_RESEARCH = [
  ['310', 'Arable Land', 1003],
  ['311', 'Water Purification', 1003],
  ['320', 'Bricklaying', 1001],
  ['330', 'Marching Speed', 1007],
  ['331', 'Squad Attack', 1007],
  ['332', 'Squad Defense', 1007],
  // The other research screen's (servers 1–564): never offered.
  ['900', 'Develop I', 1],
].map(([id, name, tab]) => ({
  ...calcSubject(String(id), String(name), 10),
  category: Number(tab),
}));
// Synthetic amounts. The opening levels alternate materials in two blocks,
// then each step needs both. Repeat prices to exercise consecutive charges.
const CALC_PART_STEPS = Array.from({ length: 66 }, (_, i) => {
  const level = i + 1;
  const costs = [];
  if (level <= 4 || level >= 9) {
    costs.push({ type: 'item', id: '200040', amount: 20 * Math.ceil(level / 2) });
  }
  if (level >= 5) {
    costs.push({ type: 'item', id: '200041', amount: 5 * Math.ceil(level / 2) });
  }
  return calcStep('vehicle_part', CALC_PARTS[0]?.subject ?? '1', level, costs, null);
});
const CALC_WEAPON_STEPS = Array.from({ length: 52 }, (_, i) =>
  calcStep(
    'exclusive',
    CALC_WEAPONS[0]?.subject ?? '21001',
    i + 1,
    [{ type: 'item', id: '253067', amount: 10 + 5 * i }],
    null,
  ),
);
const CALC_RESOURCE_NAMES = new Map([
  ['25', 'Wood'],
  ['12', 'Iron'],
  ['26', 'Electricity'],
]);

/** Placeholder art: a coloured disc. The real icons are the game's and are
 * never committed; this only shows where they sit. */
/** The shape of the game's tower pictures (about twice as tall as wide), drawn by hand. */
const PLACEHOLDER_TOWER = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 78"><path d="M4 74V30h32v44z" fill="#8a4b32"/><path d="M2 30 20 6l18 24z" fill="#4f6b52"/><path d="M4 48h32M4 60h32" stroke="#5b2f20" stroke-width="3"/><circle cx="20" cy="5" r="4" fill="#d9a441"/></svg>',
)}`;
/** A base skin's shape: square, low and wide. By hand, like the tower. */
const PLACEHOLDER_SKIN = (colour: string) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path d="M4 44 32 58l28-14-28-14z" fill="#4b5563"/><path d="M12 42V24l20-14 20 14v18L32 52z" fill="${colour}"/><circle cx="32" cy="26" r="8" fill="#f8fafc"/></svg>`,
  )}`;
const PLACEHOLDER_ICON = (colour: string) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><circle cx="4" cy="4" r="4" fill="${colour}"/></svg>`,
  )}`;

// Gift codes (0251): invented codes and names, shaped like gift_code_progress and
// gift_member_status. Four members, one of them left out, three codes. Keyed by
// 'on-screen', the scope of anyone but an admin with two alliances (who gets a
// tab per alliance instead): look at it with `?role=officer`.
const GIFT_CODE_IDS = ['gc-1', 'gc-2', 'gc-3'] as const;

export const FIXTURES: [readonly unknown[], unknown][] = [
  // Ctrl K, as `findPeople` returns it (0366): type "mira" or "wolf". Any
  // other query asks a backend this build does not have, and says it failed.
  [
    ['find-people', 'mira'],
    [
      {
        kind: 'player',
        id: PLAYER.mira,
        serverId: 580,
        name: 'Mira',
        code: 'CBFW',
        matched: null,
        power: 98_400_000,
        href: `#/player/${PLAYER.mira}`,
      },
      {
        kind: 'player',
        id: PLAYER.kova,
        serverId: 581,
        name: 'Kova',
        code: 'IRWF',
        matched: 'Miracle',
        power: 61_000_000,
        href: `#/player/${PLAYER.kova}`,
      },
    ],
  ],
  [
    ['find-people', 'wolf'],
    [
      {
        kind: 'alliance',
        id: ALLIANCE.rival,
        serverId: 581,
        name: 'Iron Wolves',
        code: 'IRWF',
        matched: null,
        power: 3_900_000_000,
        href: `#/alliance/${ALLIANCE.rival}`,
      },
    ],
  ],
  [
    ['gift', 'on-screen', 'codes'],
    [
      {
        code_id: GIFT_CODE_IDS[0],
        code: 'SAMPLE1',
        status: 'working',
        source: 'officer',
        first_seen_at: '2026-10-08T02:00:00Z',
        checked_at: '2026-10-08T03:00:00Z',
        members: 3,
        queued: 1,
        running: 0,
        done: 1,
        already: 1,
        failed: 0,
        other: 0,
      },
      {
        code_id: GIFT_CODE_IDS[1],
        code: 'SAMPLE2',
        status: 'unverified',
        source: 'officer',
        first_seen_at: '2026-10-09T01:00:00Z',
        checked_at: null,
        members: 3,
        queued: 0,
        running: 0,
        done: 0,
        already: 0,
        failed: 0,
        other: 0,
      },
      {
        code_id: GIFT_CODE_IDS[2],
        code: 'OLDONE3',
        status: 'expired',
        source: 'officer',
        first_seen_at: '2026-09-20T01:00:00Z',
        checked_at: '2026-09-25T01:00:00Z',
        members: 3,
        queued: 0,
        running: 0,
        done: 2,
        already: 0,
        failed: 1,
        other: 0,
      },
    ],
  ],
  [
    ['gift', 'runner'],
    { enabled: false, paused_until: null, halted_reason: null, last_sent_at: null },
  ],
  [
    ['gift', 'on-screen', 'feed'],
    {
      auto_claim: false,
      feed_enabled: false,
      feed_ready: false,
      last_polled_at: null,
      last_ok_at: null,
      last_error: null,
      halted_reason: null,
      codes_found: 0,
      site_enabled: true,
      site_last_polled_at: null,
      site_last_ok_at: null,
      site_last_error: null,
      site_halted_reason: null,
      site_codes_found: 0,
    },
  ],
  [['gift', 'on-screen', 'invites'], []],
  [
    ['gift', 'on-screen', 'members'],
    [
      {
        game_uid: 1000000000000001,
        name: 'Alpha',
        rank: 5,
        excluded: false,
        claims: { 'gc-1': 'done', 'gc-3': 'done' },
      },
      {
        game_uid: 1000000000000002,
        name: 'Bravo',
        rank: 4,
        excluded: false,
        claims: { 'gc-1': 'already', 'gc-3': 'failed' },
        has_key: true,
        key_expired: false,
        auto_claim: true,
        key_store: 'vn',
      },
      {
        game_uid: 1000000000000003,
        name: 'Charlie',
        rank: 4,
        excluded: false,
        claims: { 'gc-1': 'queued', 'gc-3': 'done' },
        // Their key ran out (0357): the queued claim waits for a new one.
        has_key: true,
        key_expired: true,
        auto_claim: false,
        key_store: 'global',
      },
      {
        game_uid: 1000000000000004,
        name: 'Delta (left out)',
        rank: 3,
        excluded: true,
        claims: {},
      },
    ],
  ],
  // The signed-in member's own characters and their Gift Center keys (0273,
  // 0357): one linked, one whose key ran out. Never a key itself.
  [
    ['my-gift-keys'],
    [
      {
        game_uid: 1000000000000001,
        name: 'Alpha',
        has_key: true,
        updated_at: '2026-11-30T09:00:00Z',
        expired_at: null,
        store: 'global',
      },
      {
        game_uid: 1000000000000005,
        name: 'Alpha alt',
        has_key: true,
        updated_at: '2026-11-20T09:00:00Z',
        expired_at: '2026-11-27T12:00:00Z',
        store: 'vn',
      },
    ],
  ],
  // Which of those characters sign in with the game (0365): one turned on.
  [
    ['my-game-sign-ins'],
    [
      {
        game_uid: 1000000000000001,
        name: 'Alpha',
        enabled: true,
        made_account: false,
        last_used_at: '2026-12-03T09:00:00Z',
      },
      {
        game_uid: 1000000000000005,
        name: 'Alpha alt',
        enabled: false,
        made_account: false,
        last_used_at: null,
      },
    ],
  ],
  // Shield alerts (0367): one character on, shielded and seen three hours ago;
  // the alt off, its shield already down when last seen.
  [
    ['my-shield-alerts'],
    [
      {
        player_id: '22222222-2222-4222-8222-222222222201',
        game_uid: 1000000000000001,
        name: 'Alpha',
        enabled: true,
        shield_end_at: ago(-150),
        seen_at: ago(180),
        alliance_code: 'CBFW',
        channel_ready: true,
        discord_linked: true,
        last_queued_at: null,
        last_delivered_at: null,
        last_error: null,
      },
      {
        player_id: '22222222-2222-4222-8222-222222222205',
        game_uid: 1000000000000005,
        name: 'Alpha alt',
        enabled: false,
        shield_end_at: ago(600),
        seen_at: ago(40),
        alliance_code: null,
        channel_ready: false,
        discord_linked: true,
        last_queued_at: null,
        last_delivered_at: null,
        last_error: null,
      },
    ],
  ],
  [['my-discord-identity'], { linked: true, name: 'Alpha' }],
  // Messages (0419).
  [['push-reach'], { posts: 41, alliance: 72, alliance_alerts: 43, site: 190, site_alerts: 88 }],
  [
    ['push-roster'],
    Array.from({ length: 84 }, (_, i) => ({
      player_id: `p-${i}`,
      name: ['Nâdïnê', 'Alpha', 'Echo', '달빛', 'Nadir', 'DarkNight'][i] ?? `Member ${i + 1}`,
      member_rank: i === 0 ? 5 : i < 9 ? 4 : i < 40 ? 3 : i < 70 ? 2 : 1,
      has_account: i % 7 !== 3,
      alerts: i % 7 !== 3 && i % 2 === 0,
    })),
  ],
  [['messages', 'unread'], 1],
  [
    ['messages', 'in'],
    [
      {
        message_id: 'm-1',
        title: 'Everybody online at 12:00 UTC',
        body: 'Capital fight. Shields down only when R4 calls it.\nBring your strongest squad.',
        link: '#/calendar',
        sender_name: 'Nâdïnê',
        audience: 'alliance',
        ranks: null,
        to_names: null,
        sent_at: '2026-12-22T09:10:00Z',
        read_at: null,
        may_reply: true,
        people: null,
        people_read: null,
      },
      {
        message_id: 'm-2',
        title: 'New: messages',
        body: 'Officers can now write to your phone from this site.',
        link: null,
        sender_name: 'Alpha',
        audience: 'site',
        ranks: null,
        to_names: null,
        sent_at: '2026-12-20T18:00:00Z',
        read_at: '2026-12-20T19:00:00Z',
        may_reply: false,
        people: null,
        people_read: null,
      },
    ],
  ],
  [
    ['messages', 'out'],
    [
      {
        message_id: 'm-3',
        title: 'R4 meeting',
        body: 'Tonight in Discord, 20:00 UTC.',
        link: null,
        sender_name: 'Alpha',
        audience: 'ranks',
        ranks: [5, 4],
        to_names: null,
        sent_at: '2026-12-21T08:00:00Z',
        read_at: null,
        may_reply: false,
        people: 8,
        people_read: 5,
      },
      {
        message_id: 'm-4',
        title: 'Your shield',
        body: 'It runs out during the kill day.',
        link: null,
        sender_name: 'Alpha',
        audience: 'players',
        ranks: null,
        to_names: ['Echo', '달빛'],
        sent_at: '2026-12-19T08:00:00Z',
        read_at: null,
        may_reply: false,
        people: 2,
        people_read: 2,
      },
    ],
  ],
  // Push alerts (0418), off: a real browser starts so. `?push=on` for the other.
  [
    ['my-push-status'],
    {
      on: new URLSearchParams(window.location.search).get('push') === 'on',
      muted: ['news'],
      last_error: null,
      characters: [
        { name: 'Alpha', on_roster: true },
        { name: 'Echo', on_roster: false },
      ],
    },
  ],
  [
    ['game-icons', 'hero'],
    new Map([
      ['40002', PLACEHOLDER_ICON('#f59e0b')],
      ['1017', PLACEHOLDER_ICON('#a855f7')],
    ]),
  ],
  [['game-icons', 'gear'], new Map([['410100', PLACEHOLDER_ICON('#64748b')]])],
  [['game-icons', 'exclusive'], new Map([['40002', PLACEHOLDER_ICON('#ef4444')]])],
  [
    ['game-icons', 'item', '230104,253042,253070'],
    new Map([
      ['253042', PLACEHOLDER_ICON('#22c55e')],
      ['230104', PLACEHOLDER_ICON('#38bdf8')],
    ]),
  ],
  [
    ['game-icons', 'resource'],
    new Map([
      ['25', PLACEHOLDER_ICON('#a16207')],
      ['12', PLACEHOLDER_ICON('#94a3b8')],
    ]),
  ],
  [['planner-accounts'], [PLANNER_ACCOUNT]],
  // A saved plan (0341), as the planner reopens it and My account lists it.
  [
    ['planner-plans'],
    [
      {
        planId: '11111111-1111-4111-8111-111111113411',
        name: 'Watchtower 56',
        playerId: PLANNER_ID,
        accountName: 'WonderingDuck',
        targets: [
          { kind: 'building', subject: '400000', name: 'Watchtower', from: 55, to: 56 },
          { kind: 'research', subject: '1601100', name: 'Field Rations', from: 12, to: 14 },
        ],
        extra: { constructionSpeed: 10, researchSpeed: 0, costReduction: 0 },
        withPrereqs: true,
        updatedAt: '2026-11-19T18:40:00Z',
      },
    ],
  ],
  // Typed siege and merchant plans (0465), on their pages and in My account.
  [
    ['personal-plans'],
    [
      {
        planId: '11111111-1111-4111-8111-111111113412',
        kind: 'siege',
        name: 'Difficulty 5',
        accountName: 'WonderingDuck',
        body: { difficulty: 5, garrison: 1_200_000_000, goal: 25 },
        updatedAt: '2026-12-27T18:40:00Z',
      },
      {
        planId: '11111111-1111-4111-8111-111111113413',
        kind: 'merchant',
        name: 'Friday, two teams',
        accountName: '',
        body: {
          level: 3,
          homeServer: 580,
          people: [
            { name: 'Mallard', power: 300_000_000, leader: true },
            { name: 'Teal', power: 210_000_000, leader: false },
          ],
          teams: [{ serverId: 580, label: '', shopX: null, shopY: null }],
          seats: [{ person: 0, team: 0, leader: true, dx: null, dy: null }],
        },
        updatedAt: '2026-12-26T18:40:00Z',
      },
    ],
  ],
  [['calculator-subjects', 'building'], CALC_BUILDINGS],
  [
    ['calculator-subjects', 'chip'],
    [calcSubject('4', 'Purple chip', 100), calcSubject('5', 'Orange chip', 100)],
  ],
  [
    [
      'calculator-steps',
      JSON.stringify([{ kind: 'building', subject: '409000', from: 0, to: 30 }]),
    ],
    { steps: CALC_BANK_STEPS, gaps: [] },
  ],
  calcWithFirst(0),
  calcWithFirst(28),
  [
    ['calculator-steps', JSON.stringify([{ kind: 'chip', subject: '5', from: 0, to: 100 }])],
    { steps: CALC_CHIP_STEPS, gaps: [] },
  ],
  [['calculator-subjects', 'vehicle_part'], CALC_PARTS],
  [['calculator-subjects', 'exclusive'], CALC_WEAPONS],
  [['calculator-subjects', 'hero_gear'], CALC_GEAR],
  [['calculator-subjects', 'pet'], CALC_PETS],
  [['calculator-subjects', 'research'], CALC_RESEARCH],
  [['calculator-research-tabs'], CALC_RESEARCH_TABS],
  [
    ['calculator-steps', JSON.stringify([{ kind: 'vehicle_part', subject: '1', from: 0, to: 66 }])],
    { steps: CALC_PART_STEPS, gaps: [] },
  ],
  [
    [
      'calculator-steps',
      JSON.stringify([{ kind: 'exclusive', subject: '21001', from: 0, to: 52 }]),
    ],
    { steps: CALC_WEAPON_STEPS, gaps: [] },
  ],
  [
    ['calculator-names', '200040,200041'],
    {
      items: new Map([
        ['200040', 'Titanium Alloy'],
        ['200041', 'Design Blueprint'],
      ]),
      resources: CALC_RESOURCE_NAMES,
    },
  ],
  [
    ['calculator-names', '253067'],
    {
      items: new Map([['253067', 'Blood Rose Fragments (Scarlett)']]),
      resources: CALC_RESOURCE_NAMES,
    },
  ],
  [
    ['calculator-names', '253042'],
    { items: new Map([['253042', 'Precision Part']]), resources: CALC_RESOURCE_NAMES },
  ],
  [['calculator-names', ''], { items: new Map(), resources: CALC_RESOURCE_NAMES }],
  [
    ['calculator-exp-cards'],
    [{ itemId: '300030', name: 'Chip Star-Up EXP Card (Big)', amount: 60_000 }],
  ],
  [['game-icons', 'item', '253042'], new Map([['253042', PLACEHOLDER_ICON('#22c55e')]])],
  [
    ['planner-materials'],
    [
      { type: 'resource', id: '25', kinds: ['building'] },
      { type: 'resource', id: '12', kinds: ['building', 'research'] },
      { type: 'resource', id: '26', kinds: ['building'] },
      { type: 'resource', id: '24', kinds: ['hero'] },
      { type: 'resource', id: '14', kinds: ['research'] },
      { type: 'item', id: '253042', kinds: ['building'] },
      { type: 'item', id: '230104', kinds: ['hero_gear'] },
      { type: 'item', id: '253070', kinds: ['exclusive'] },
    ],
  ],
  [
    ['planner-names', '253042,230104,253070'],
    {
      items: new Map([
        ['253042', 'Precision Part'],
        ['230104', 'Boost Ore'],
        ['253070', 'Pyro Pup Fragments'],
      ]),
      resources: new Map([
        ['25', 'Wood'],
        ['12', 'Iron'],
        ['26', 'Electricity'],
        ['24', 'Food'],
        ['14', 'Coin'],
      ]),
    },
  ],
  [
    ['planner-enterable'],
    [{ playerId: '11111111-1111-4111-8111-111111111102', name: 'Player02', serverId: 580 }],
  ],
  [
    ['planner-catalog', 'building', '*'],
    [
      { subject: '400000', name: 'Watchtower', maxLevel: 80, category: null },
      { subject: '402000', name: 'Alliance Hall', maxLevel: 80, category: null },
      { subject: '403000', name: 'Research Center', maxLevel: 80, category: null },
      { subject: '424000', name: 'Fighter Camp', maxLevel: 80, category: null },
    ],
  ],
  [
    ['planner-heroes', '11111111-1111-4111-8111-111111111102', true],
    {
      names: new Map([
        ['40002', 'Pyro Pup'],
        ['1017', 'Mia'],
        ['1002', 'Kane'],
      ]),
      gear: new Map([
        [410100, { name: 'D5-Slayer', quality: 5, slot: 1 }],
        [410200, { name: 'D5-Armor', quality: 5, slot: 2 }],
      ]),
      exclusives: new Map([['40002', 52]]),
      grade: new Map([
        ['40002', 3],
        ['1017', 2],
        ['1002', 1],
      ]),
      troopClass: new Map([
        ['40002', 2],
        ['1017', 1],
      ]),
    },
  ],
  [
    ['planner-tiers'],
    new Map([
      [
        '400000',
        new Map([
          [35, 1],
          [55, 5],
          [56, 5],
          [60, 6],
          [65, 7],
          [80, 10],
        ]),
      ],
    ]),
  ],
  [
    ['planner-catalog', 'building', '400000,402000,424000'],
    [
      { subject: '400000', name: 'Watchtower', maxLevel: 80, category: null },
      { subject: '402000', name: 'Alliance Hall', maxLevel: 80, category: null },
      { subject: '424000', name: 'Fighter Camp', maxLevel: 80, category: null },
    ],
  ],
  [
    ['planner-research-tabs', 580],
    [
      { tabId: 1003, name: 'New Home' },
      { tabId: 1007, name: 'Battle' },
      { tabId: 23, name: 'Battle Strategy' },
    ],
  ],
  [
    ['planner-catalog', 'research', 1003],
    [
      { subject: '1601100', name: 'Field Formation', maxLevel: 20, category: 1003 },
      { subject: '1601200', name: 'Assault Drill', maxLevel: 10, category: 1003 },
    ],
  ],
  [
    ['planner-heroes', PLANNER_ID, false],
    {
      names: new Map([
        ['40002', 'Pyro Pup'],
        ['1017', 'Mia'],
      ]),
      gear: new Map([
        [410100, { name: 'D5-Slayer', quality: 5, slot: 1 }],
        [410200, { name: 'D5-Armor', quality: 5, slot: 2 }],
      ]),
      exclusives: new Map([['40002', 52]]),
      grade: new Map([
        ['40002', 3],
        ['1017', 2],
        ['1002', 1],
      ]),
      troopClass: new Map([
        ['40002', 2],
        ['1017', 1],
      ]),
    },
  ],
  [
    ['planner-catalog', 'hero-maxima'],
    new Map([
      ['hero', 200],
      ['level:q5', 100],
      ['promote', 36],
    ]),
  ],
  [
    [
      'planner-book',
      PLANNER_ID,
      JSON.stringify([{ kind: 'building', subject: '400000', from: 55, to: 56 }]),
      JSON.stringify(PLANNER_ACCOUNT.buildings),
      JSON.stringify(PLANNER_ACCOUNT.science),
      true,
    ],
    PLANNER_BOOK,
  ],
  // The saved two-goal plan above. Either target fits in stock on its
  // own. In combination the two need another 174 parts.
  [
    [
      'planner-book',
      PLANNER_ID,
      JSON.stringify([
        { kind: 'building', subject: '400000', from: 55, to: 56 },
        { kind: 'research', subject: '1601100', from: 12, to: 14 },
      ]),
      JSON.stringify(PLANNER_ACCOUNT.buildings),
      JSON.stringify(PLANNER_ACCOUNT.science),
      true,
    ],
    new Map<string, unknown>([
      ...PLANNER_BOOK,
      [
        'research:1601100',
        new Map(
          [13, 14].map((level) => [
            level,
            {
              kind: 'research',
              subject_id: '1601100',
              name: 'Field Rations',
              level,
              requires: [],
              seconds: 1800,
              costs: [
                { type: 'item', id: '253042', amount: 1150 },
                { type: 'item', id: '200040', amount: 5 },
              ],
            },
          ]),
        ),
      ],
    ]),
  ],
  [
    ['planner-names', '253042,200040'],
    {
      items: new Map([
        ['253042', 'Precision Part'],
        ['200040', 'Titanium Alloy'],
      ]),
      resources: new Map([
        ['25', 'Wood'],
        ['12', 'Iron'],
        ['26', 'Electricity'],
      ]),
    },
  ],
  [
    ['planner-names', '253042'],
    {
      items: new Map([['253042', 'Precision Part']]),
      resources: new Map([
        ['25', 'Wood'],
        ['12', 'Iron'],
        ['26', 'Electricity'],
      ]),
    },
  ],
  [['shop-packs'], SHOP_PACKS],
  [['shop-listings'], SHOP_LISTINGS],
  [
    ['shop-values'],
    [
      {
        item_id: '230110',
        rubies: 461,
        source: 'estimated',
        note: null,
        updated_at: ago(60),
        name: 'Power Core',
        game_name: 'Power Core',
        renamed: false,
        name_ko: '파워 코어',
      },
      {
        item_id: '230100',
        rubies: 400,
        source: 'game',
        note: null,
        updated_at: ago(60),
        name: 'Prime Recruitment Ticket',
        game_name: 'Prime Recruitment Ticket',
        renamed: false,
        name_ko: null,
      },
      {
        item_id: '210892',
        rubies: 5,
        source: 'officer',
        note: 'checked in game',
        updated_at: ago(5),
        name: '5-min Speedup',
        game_name: null,
        renamed: true,
        name_ko: null,
      },
    ],
  ],
  [['event-calendar'], CALENDAR_ROWS],
  // The game's own text for two events (0338); the rest answer "no description".
  [
    ['event-text', '41101'],
    {
      summary: 'Beat Tundra Titan to start your Ice Fishing adventure!',
      rules:
        'Conquest Rules:\n1. When Level 1/2/3 Ice Pits open, the ice surface will thaw at 12:00:00 (server time) that day, and the Tundra Titan will emerge and remain for 1 hour.\n2. When the Tundra Titan is defeated, the alliance that deals the highest cumulative damage will gain 7-day control of the Ice Pit until the next conquest begins.',
    },
  ],
  [
    ['event-text', '111001'],
    {
      summary: 'Seize the Capital, become the State dominator, and gain supreme power!',
      rules: null,
    },
  ],
  [SESSION_KEY, SESSION],
  // The character picker (PlayerClaimForm): no alliance chosen at sign-up, so
  // every own alliance's characters, and the account's own links.
  [['chosen-alliance'], null],
  [
    ['claimable', null],
    [
      { player_id: PLAYER.shane, current_name: 'Shane', code: 'CBFW' },
      { player_id: PLAYER.mira, current_name: 'Mira', code: 'CBFW' },
      { player_id: PLAYER.kova, current_name: 'Kova', code: 'CBFW' },
      { player_id: PLAYER.dex, current_name: 'Dex', code: 'CBFW' },
    ],
  ],
  [['my-players'], UNLINKED ? [] : [{ player_id: PLAYER.shane, current_name: 'Shane' }]],
  [['permissions'], { capabilities: CAPABILITIES, grants: GRANTS }],
  // The score bars (0239) are part of the report's key; none set is the report as it was.
  [['participation-bars'], { duel: null, donation: null }],
  // Between seasons: Season 3 ended on 10-05 and Season 4 begins 11-09, so the
  // Season break tab shows and the season tab holds the finished one.
  [
    ['seasons'],
    [
      {
        id: 3,
        name: 'Season 3',
        startsAt: '2026-08-17T02:00:00.000Z',
        endsAt: '2026-10-05T02:00:00.000Z',
        buildings: [],
      },
      {
        id: 4,
        name: 'Season 4',
        startsAt: SEASON4_START,
        endsAt: null,
        buildings: [],
      },
      CAPTURE_SEASON,
    ],
  ],
  // Frankie damage per member per event (0277): a grid, null where no damage.
  [
    ['frankie-damage'],
    [
      ['2026-10-02', 31_000_000_000, 28_500_000_000],
      ['2026-10-05', 64_000_000_000, 41_000_000_000],
      ['2026-10-11', 52_000_000_000, null],
    ].flatMap(([day, shane, mira]) => [
      {
        event_day: day,
        player_id: PLAYER.shane,
        game_uid: 1001,
        current_name: 'Shane',
        member_rank: 5,
        damage: shane,
        rank: 1,
        source: 'captured',
      },
      {
        event_day: day,
        player_id: PLAYER.mira,
        game_uid: 1002,
        current_name: 'Mira',
        member_rank: 4,
        damage: mira,
        rank: mira === null ? null : 2,
        source: mira === null ? null : 'captured',
      },
    ]),
  ],
  // Capital Clash and Server Clash, one event across its days (0290): the
  // verdict is true / false / null (not known), with a score where there is one.
  [
    ['event-board', 'capital_clash'],
    (
      [
        // [verdict, score] per member: Shane, Mira, Kova, Dex.
        ['2026-09-19', [true, 15_200_000], [false, null], [null, null], [true, 9_800_000]],
        ['2026-10-03', [true, 21_000_000], [true, 12_400_000], [true, 4_100_000], [false, null]],
        ['2026-10-17', [true, 34_354_291], [true, 29_355_870], [null, null], [false, null]],
        // Two inside Season 4, so Participation's event detail has days to show.
        ['2026-11-14', [true, 38_900_000], [true, 31_200_000], [false, null], [true, 11_050_000]],
        ['2026-11-28', [true, 41_700_000], [null, null], [true, 6_300_000], [true, 12_900_000]],
      ] as const
    ).flatMap(([day, ...cells]) =>
      [
        ['Shane', PLAYER.shane, 1001, 5],
        ['Mira', PLAYER.mira, 1002, 4],
        ['Kova', PLAYER.kova, 1003, 3],
        ['Dex', PLAYER.dex, 1004, 2],
      ].map(([name, id, uid, rank], index) => ({
        event_day: day,
        round: 0,
        player_id: id,
        game_uid: uid,
        current_name: name,
        member_rank: rank,
        attended: cells[index]?.[0] ?? null,
        score: cells[index]?.[1] ?? null,
        damage: null,
      })),
    ),
  ],
  [
    ['event-board', 'server_clash'],
    [
      ['Shane', PLAYER.shane, 1001, 5, true, 5_000, 777],
      ['Mira', PLAYER.mira, 1002, 4, true, 3_200, 410],
      ['Kova', PLAYER.kova, 1003, 3, false, null, null],
      ['Dex', PLAYER.dex, 1004, 2, null, null, null],
    ].map(([name, id, uid, rank, attended, score, damage]) => ({
      event_day: '2026-10-10',
      round: 0,
      player_id: id,
      game_uid: uid,
      current_name: name,
      member_rank: rank,
      attended,
      score,
      damage,
    })),
  ],
  // The season boards: a building grid, and the two rankings (newest capture each).
  // The rankings are keyed by the viewed alliance's server; null here, as this
  // build has no `my-alliances` fixture to name one.
  [
    ['seasonBoard', 'buildings', 3, SEASON3_BUILDINGS.map((kind) => kind.id).join(',')],
    {
      members: [
        ['Mira', 31],
        ['Kova', 28],
        ['Dex', 22],
        ['Shane', 35],
        ['Ren', 12],
      ].map(([name, base], index) => ({
        playerId: `season-${index}`,
        name: name as string,
        gameUid: 9100 + index,
        oldestSeen: ago(90),
        levelSince: {},
        seenAt: Object.fromEntries(SEASON3_BUILDINGS.map((kind) => [kind.id, ago(90)])),
        ...Object.fromEntries(
          SEASON3_BUILDINGS.map((kind) => [levelKey(kind.id), (base as number) - (kind.id % 5)]),
        ),
      })),
      columns: SEASON3_BUILDINGS,
      capturedAt: ago(20),
      unnamedSeen: 3,
      rosterTotal: 71,
    },
  ],
  [
    ['seasonBoard', 'alliance_score', 580],
    [
      ['HELLBOUND', 'CBFW', 1_480_000],
      ['GARUDAKU', 'GAR7', 1_390_000],
      ['Little Ovls', 'LovE', 1_020_000],
    ].map(([name, abbr, score], index) => ({
      id: `as-${index}`,
      allianceId: null,
      externalId: `ext-${index}`,
      rank: index + 1,
      previousRank: index + 1,
      name,
      abbr,
      server_id: 580,
      score,
      power: null,
      captured_at: ago(60),
    })),
  ],
  [
    ['seasonBoard', 'player_force', 580],
    [
      ['Mira', 8200],
      ['Kova', 7400],
      ['Dex', 6100],
    ].map(([name, force], index) => ({
      id: `pf-${index}`,
      playerId: null,
      rank: index + 1,
      name,
      game_uid: 9100 + index,
      server_id: 580,
      allianceName: 'HELLBOUND',
      abbr: 'CBFW',
      force,
      captured_at: ago(60),
    })),
  ],
  // The event guide (0248): trimmed from what the game sent on 2026-10-08.
  [
    ['event-guide'],
    {
      themes: [
        {
          activity_id: '100004',
          event_id: '10000401',
          day: null,
          name: 'Shelter Expansion',
          name_ko: null,
          min_day_score: null,
          min_week_score: null,
        },
        {
          activity_id: '100004',
          event_id: '10000402',
          day: null,
          name: 'Hero Initiative',
          name_ko: null,
          min_day_score: null,
          min_week_score: null,
        },
        {
          activity_id: '70005',
          event_id: '110030',
          day: 1,
          name: 'Shelter Expansion',
          name_ko: null,
          min_day_score: 10000,
          min_week_score: 100000,
        },
        // Tuesday's Duel and the second Survival Preparedness theme carry the
        // same name key in the game (370029, journal 2026-12), and both pay for
        // recruits: the slots the guide marks VS.
        {
          activity_id: '70005',
          event_id: '110031',
          day: 2,
          name: 'Hero Initiative',
          name_ko: null,
          min_day_score: 10000,
          min_week_score: 100000,
        },
        {
          activity_id: '70005',
          event_id: '110033',
          day: 4,
          name: 'Arms Expert',
          name_ko: null,
          min_day_score: 10000,
          min_week_score: 100000,
        },
        // A synthetic Friday for testing two upgrade planner materials.
        {
          activity_id: '70005',
          event_id: 'duel-test',
          day: 5,
          name: 'Holistic Growth',
          name_ko: null,
          min_day_score: 1800,
          min_week_score: null,
        },
      ],
      scores: [
        {
          activity_id: '70005',
          event_id: 'duel-test',
          score_id: 'alloy-test',
          action: 'Consume {0} Titanium Alloy',
          per_value: 1,
          points: 100,
          sort_order: 0,
        },
        {
          activity_id: '70005',
          event_id: 'duel-test',
          score_id: 'blueprint-test',
          action: 'Use {0} Design Blueprint',
          per_value: 1,
          points: 400,
          sort_order: 1,
        },
        {
          activity_id: '100004',
          event_id: '10000401',
          score_id: 'a',
          action: 'Use {0} Precision Parts in building upgrades',
          per_value: 1,
          points: 300,
          sort_order: 0,
        },
        {
          activity_id: '100004',
          event_id: '10000401',
          score_id: 'b',
          action: 'Increase Structure CP by {0} Points',
          per_value: 100,
          points: 10,
          sort_order: 1,
        },
        {
          activity_id: '100004',
          event_id: '10000402',
          score_id: 'c',
          action: 'Perform {0} Prime Recruits',
          per_value: 1,
          points: 400,
          sort_order: 0,
        },
        {
          activity_id: '70005',
          event_id: '110030',
          score_id: 'd',
          action: 'Buy Packs to Get {0} Rubies',
          per_value: 1,
          points: 10,
          sort_order: 0,
        },
        {
          activity_id: '70005',
          event_id: '110031',
          score_id: 'f',
          action: 'Perform {0} Prime Recruits',
          per_value: 1,
          points: 1500,
          sort_order: 0,
        },
        {
          activity_id: '70005',
          event_id: '110033',
          score_id: 'e',
          action: 'Open 1 Orange-quality Chip Chest',
          per_value: 1,
          points: 40000,
          sort_order: 0,
        },
      ],
      calendar: [1, 2, 3, 4, 5, 6, 7].flatMap((day) =>
        [1, 2, 3, 4, 5, 6].map((slot) => ({
          activity_id: '100004',
          day,
          slot,
          event_id: (day + slot) % 2 === 0 ? '10000401' : '10000402',
        })),
      ),
    },
  ],
  // Officer mappings and catalogue names for the VS optimizer. Tuesday's
  // recruits score for both events in slot 2. Friday uses synthetic rates.
  [
    ['event-guides', 'score-items'],
    new Map([
      ['alloy-test', { item_ref: { kind: 'item', id: '200040' }, per: 1 }],
      ['blueprint-test', { item_ref: { kind: 'item', id: '200041' }, per: 1 }],
      ['f', { item_ref: { kind: 'item', id: '230100' }, per: 1 }],
      ['c', { item_ref: { kind: 'item', id: '230100' }, per: 1 }],
    ]),
  ],
  [
    ['event-guides', 'catalogue', 'item:200040,item:200041'],
    {
      catalogue: {
        names: new Map([
          ['item:200040', 'Titanium Alloy'],
          ['item:200041', 'Design Blueprint'],
        ]),
        icons: new Map(),
      },
      iconSrc: new Map(),
    },
  ],
  [
    ['event-guides', 'catalogue', 'item:230100'],
    {
      catalogue: {
        names: new Map([['item:230100', 'Prime Recruitment Ticket']]),
        icons: new Map(),
      },
      iconSrc: new Map(),
    },
  ],
  [['alarms', 'war-times'], []],
  [['home', 'player', PLAYER.shane], { name: 'Shane', serverId: 580 }],
  [
    ['home', 'black-gold', PLAYER.shane],
    { readAt: ago(600), row: { team_index: 2, state: 1 }, objective: null },
  ],
  [
    ['event-guide', 'captured-times'],
    [
      { id: 't1', title: 'Zombie Siege', startsAt: '2026-10-08T13:30:00Z', endsAt: null },
      {
        id: 't2',
        title: 'Frankie 1',
        startsAt: '2026-10-08T02:30:00Z',
        endsAt: '2026-10-08T03:02:00Z',
      },
      {
        id: 't3',
        title: 'Black Gold, team B',
        startsAt: '2026-10-11T12:05:00Z',
        endsAt: '2026-10-11T12:50:00Z',
      },
    ],
  ],
  [
    ['participation', PARTICIPATION_RANGE.from, PARTICIPATION_RANGE.to, null, null],
    PARTICIPATION_ROWS,
  ],
  [
    ['member-activity', ACTIVITY_WINDOW.from, ACTIVITY_WINDOW.eventsTo],
    { rows: ACTIVITY_ROWS, asOf: new Date(NOW).toISOString() },
  ],
  [
    ['participation', ACTIVITY_WINDOW.from, ACTIVITY_WINDOW.eventsTo, null, null],
    ACTIVITY_PARTICIPATION,
  ],
  [['member-online-hours', ACTIVITY_WINDOW.from, ACTIVITY_WINDOW.eventsTo], ACTIVITY_HOURS],
  // The season group's three war starts (0388); this alliance last fought at 04:00.
  [['furnace-fury-war-starts'], { starts: [4, 13, 22], last: 4 }],
  [['attendance-kinds'], ATTENDANCE_KINDS],
  // The days 0212 declares for the event the recorder opens on.
  [
    ['attendance-days', 'capital_clash'],
    [
      { held_on: gameDate(new Date()), note: null },
      { held_on: '2026-09-19', note: null },
    ],
  ],
  // Today's Capital Clash, half ticked: the form opens on it.
  [
    ['event-attendance', 'capital_clash', gameDate(new Date())],
    new Map([
      [PLAYER.shane, true],
      [PLAYER.mira, false],
    ]),
  ],
  // Rows as the table stores them — one row per starred thing, two of its
  // three id columns null. useFavourites maps over this directly.
  [
    ['favourites'],
    [
      { favourite_id: 'f1', player_id: PLAYER.mira, alliance_id: null, server_id: null },
      { favourite_id: 'f2', player_id: null, alliance_id: ALLIANCE.rival, server_id: null },
      { favourite_id: 'f3', player_id: null, alliance_id: null, server_id: 582 },
    ],
  ],
  [
    ['favourite-detail', PLAYER.mira, ALLIANCE.rival],
    {
      players: [{ id: PLAYER.mira, label: 'Mira', server: 580 }],
      alliances: [{ id: ALLIANCE.rival, label: '[IRWF] Iron Wolves', server: 581 }],
      servers: [582],
    },
  ],
  [['sync-status'], { last_heartbeat_at: ago(0.2), is_live: true }],

  // The Kill day radar (0423), an hour in: 580 faces 566, and nobody on 579 has
  // opened the duel screen yet.
  [
    ['killDay', 'history', SESSION.userId, ALLIANCE.ours],
    {
      alliance: ALLIANCE.ours,
      code: 'DEMO',
      server: 580,
      alerts: Array.from({ length: 12 }, (_, i) => {
        const day = new Date(Date.UTC(2026, 11, 26 - 7 * i)).toISOString().slice(0, 10);
        return {
          day,
          attack: i === 2 ? 2 : 0,
          shield: i === 2 ? 1 : 0,
          unmatched: i === 2 ? 1 : 0,
          first: i === 2 ? '2026-12-12T02:00:04Z' : null,
          last: i === 2 ? '2026-12-12T02:04:09Z' : null,
          viewports: i <= 2 ? 11234 : 0,
          viewportFirst: i <= 2 ? `${day}T02:01:53Z` : null,
          viewportLast:
            i <= 2 ? new Date(Date.UTC(2026, 11, 27 - 7 * i, 1, 56, 48)).toISOString() : null,
        };
      }),
      canLog: true,
      days: Array.from({ length: 12 }, (_, i) =>
        new Date(Date.UTC(2026, 11, 26 - 7 * i)).toISOString().slice(0, 10),
      ),
      records: [
        {
          day: '2026-12-12',
          uid: '9900000000000113',
          name: 'Dex',
          first: null,
          last: null,
          open: null,
          single: null,
          opening: [5, 10, 15].map((minutes) => ({
            minutes,
            status: 'down',
            at: '2026-12-12T02:00:02Z',
            hit: '2026-12-12T02:04:00Z',
            later: null,
          })),
          shieldAlert: '2026-12-12T02:00:02Z',
          attacked: '2026-12-12T02:04:00Z',
          attacks: 1,
          offlineAttacks: 1,
          firstOfflineAttack: '2026-12-12T02:04:00Z',
          alerts: [
            {
              kind: 'shield',
              sent: '2026-12-12T02:00:04Z',
              at: '2026-12-12T02:00:02Z',
              beforeReset: false,
              attacks: 0,
              scouts: 0,
              rallies: 0,
            },
            {
              kind: 'attack',
              sent: '2026-12-12T02:04:09Z',
              at: '2026-12-12T02:04:00Z',
              beforeReset: false,
              attacks: 1,
              scouts: 2,
              rallies: 1,
            },
          ],
          fires: [],
        },
        {
          day: '2026-12-26',
          uid: '9900000000000111',
          shieldAlert: null,
          offlineAttacks: 0,
          firstOfflineAttack: null,
          alerts: [],
          opening: [5, 10, 15].map((minutes) => ({
            minutes,
            status: 'down',
            at: '2026-12-26T02:01:00Z',
            hit: '2026-12-26T02:03:00Z',
            later: '2026-12-26T02:15:30Z',
          })),
          name: 'Mira',
          first: '2026-12-26T02:01:00Z',
          last: '2026-12-26T04:02:00Z',
          open: '2026-12-26T02:01:00Z',
          single: '2026-12-26T02:01:00Z',
          attacked: '2026-12-26T02:03:00Z',
          attacks: 2,
          fires: [
            {
              at: '2026-12-26T02:16:00Z',
              until: '2026-12-26T02:21:00Z',
              estimated: true,
              mine: false,
              offline: true,
            },
          ],
        },
        {
          day: '2026-12-26',
          uid: '9900000000000112',
          shieldAlert: null,
          offlineAttacks: 0,
          firstOfflineAttack: null,
          alerts: [],
          opening: [5, 10, 15].map((minutes) => ({
            minutes,
            status: 'up',
            at: '2026-12-26T02:02:00Z',
            hit: null,
            later: null,
          })),
          name: 'Kova',
          first: '2026-12-26T02:02:00Z',
          last: '2026-12-26T03:45:00Z',
          open: '2026-12-26T03:08:00Z',
          single: '2026-12-26T03:08:00Z',
          attacked: '2026-12-26T03:20:00Z',
          attacks: 1,
          fires: [
            {
              at: '2026-12-26T03:30:00Z',
              until: '2026-12-26T03:30:00Z',
              estimated: false,
              mine: true,
              offline: null,
            },
          ],
        },
        {
          day: '2026-12-26',
          uid: '9900000000000113',
          shieldAlert: null,
          offlineAttacks: 0,
          firstOfflineAttack: null,
          alerts: [],
          opening: [5, 10, 15].map((minutes) => ({
            minutes,
            status: 'unknown',
            at: null,
            hit: null,
            later: null,
          })),
          name: 'Dex',
          first: null,
          last: null,
          open: null,
          single: null,
          attacked: null,
          attacks: 0,
          fires: [],
        },
        {
          day: '2026-12-26',
          uid: '9900000000000114',
          name: 'Nori',
          opening: [5, 10, 15].map((minutes) => ({
            minutes,
            status: minutes === 5 ? 'unknown' : 'down',
            at: minutes === 5 ? null : '2026-12-26T02:08:50Z',
            hit: null,
            later: null,
          })),
          first: '2026-12-26T02:08:50Z',
          last: '2026-12-26T02:10:10Z',
          open: '2026-12-26T02:08:50Z',
          single: '2026-12-26T02:08:50Z',
          shieldAlert: null,
          attacked: null,
          attacks: 0,
          offlineAttacks: 0,
          firstOfflineAttack: null,
          alerts: [],
          fires: [],
        },
        {
          day: '2026-12-19',
          uid: '9900000000000111',
          shieldAlert: null,
          offlineAttacks: 0,
          firstOfflineAttack: null,
          alerts: [],
          name: 'Mira',
          opening: [5, 10, 15].map((minutes) => ({
            minutes,
            status: 'unknown',
            at: null,
            hit: null,
            later: null,
          })),
          first: '2026-12-19T11:41:00Z',
          last: '2026-12-19T12:28:00Z',
          open: null,
          single: '2026-12-19T11:41:00Z',
          attacked: null,
          attacks: 0,
          fires: [
            {
              at: '2026-12-19T03:15:00Z',
              until: '2026-12-19T03:15:00Z',
              estimated: false,
              mine: false,
              offline: true,
            },
          ],
        },
      ],
    },
  ],
  [['killDay', 'alarms'], ['1000000000080566']],
  [
    ['killDay', 'status'],
    {
      // Whom we face is not told to a community account.
      homeServers: devRole() === 'community' ? [] : [579, 580],
      scanOnRequest: true,
      servers: Array.from({ length: 24 }, (_, i) => 565 + i).filter(
        (id) => ![579, 580, ...(devRole() === 'community' ? [] : [566])].includes(id),
      ),
      startsAt: new Date(Date.now() - 60 * 60_000),
      endsAt: new Date(Date.now() + 23 * 60 * 60_000),
      targets:
        devRole() === 'community'
          ? []
          : [
              {
                homeServerId: 580,
                serverId: 566,
                homeCode: 'CBFW',
                opponentCode: 'IRWF',
                startsAt: new Date(Date.now() - 60 * 60_000),
                endsAt: new Date(Date.now() + 23 * 60 * 60_000),
                seenAt: new Date(Date.now() - 3 * 60_000),
                scanAskedAt: null,
                scanMine: false,
                scanMissed: false,
                scanRetryAt: null,
              },
            ],
    },
  ],
  [['killDay', 'radar', 566], killDayFixture()],
  // Another server (0463): 570 asked for and read, 571 waiting, 572 given up, the
  // rest not asked for.
  [['killDay', 'radar', 570], killDayFixture()],
  ...Array.from({ length: 24 }, (_, i) => 565 + i).map((id): [unknown[], unknown] => [
    ['killDay', 'server', id],
    {
      server_id: id,
      asked: [570, 571, 572].includes(id),
      seen_at: id === 570 ? ago(0.05) : null,
      scan_asked_at: [571, 572].includes(id) ? ago(0.1) : null,
      scan_state: id === 571 ? 'open' : id === 572 ? 'failed' : null,
      scan_retry_at: id === 572 ? new Date(Date.now() + 50 * 60_000).toISOString() : null,
      scan_mine: id === 571,
    },
  ]),
  [['killDay', 'radar', 571], []],
  [['killDay', 'radar', 572], []],

  // Map: the swept server, then what the atlas draws on it.
  [['map', 'servers'], [{ serverId: MAP_SERVER_ID, sweptAt: ago(20) }]],
  [['map', 'atlas', MAP_SERVER_ID], atlasFixture()],
  [
    ['game-icons', 'tower'],
    new Map(Array.from({ length: 16 }, (_, i) => [String(20 + i), PLACEHOLDER_TOWER])),
  ],
  [
    ['game-icons', 'skin'],
    new Map([
      ['10016', PLACEHOLDER_SKIN('#d97706')],
      ['10020', PLACEHOLDER_SKIN('#0ea5e9')],
      ['10025', PLACEHOLDER_SKIN('#a16207')],
      ['10029', PLACEHOLDER_SKIN('#be185d')],
    ]),
  ],
  [
    ['map', 'skin-names'],
    new Map([
      [10016, { name: 'Hankster', nameKo: '햄스터 탱크' }],
      [10020, { name: 'Sample Ark', nameKo: null }],
      [10025, { name: 'Desert Dominator', nameKo: '사막 정복자' }],
      [10029, { name: 'Sample Castle', nameKo: null }],
    ]),
  ],
  // 0422: a scan 4 minutes old that read the lower left of the map, and one
  // search ("CBFW 1") whose player also stands on another server's map.
  [
    ['map', 'scans', MAP_SERVER_ID],
    [
      {
        serverId: MAP_SERVER_ID,
        lastScanAt: new Date(Date.now() - 4 * 60_000).toISOString(),
        share: 0.39,
        cells: Array.from({ length: 25 * 25 }, (_, i) => Math.floor(i / 25) * 40 + (i % 25)),
      },
    ],
  ],
  [
    ['map', 'find', 'CBFW 1'],
    [
      {
        gameUid: 1_000_000_900_000_579,
        serverId: 579,
        at: { x: 412, y: 388 },
        name: 'CBFW 1 farm',
        hq: 24,
        code: 'ACE',
        power: 18_400_000,
        seenAt: new Date(Date.now() - 3 * 60_000),
        shieldEnd: null,
      },
    ],
  ],
  [['map', 'trucks'], huntTrucksFixture()],
  [['map', 'stations'], HUNT_STATIONS],
  [['map', 'missions', MAP_SERVER_ID], huntMissionsFixture()],
  // Two Large Treasure Spots: a lantern nobody has lit, and one already open.
  [
    ['map', 'treasure', MAP_SERVER_ID],
    [
      {
        siteUuid: 't1',
        serverId: MAP_SERVER_ID,
        at: { x: 560, y: 300 },
        gameAt: { x: 559, y: 299 },
        status: 3,
        expiresAt: new Date(Date.now() + 90 * 60_000),
        revealedAt: null,
        limitSeconds: null,
        participants: 0,
      },
      {
        siteUuid: 't2',
        serverId: MAP_SERVER_ID,
        at: { x: 300, y: 520 },
        gameAt: { x: 299, y: 519 },
        status: 2,
        expiresAt: new Date(Date.now() + 90 * 60_000),
        revealedAt: new Date(Date.now() - 10 * 60_000),
        limitSeconds: 3600,
        participants: 3,
      },
    ],
  ],
  [['game-icons', 'item', '230101'], new Map([['230101', PLACEHOLDER_ICON('#f59e0b')]])],

  // Alarms (spec 2026-11-14 §8). The entries and deliveries are built above,
  // relative to now; the deliveries key is derived from the entry ids.
  [['alarms', 'entries'], ALARM_ENTRIES],
  [['alarms', 'boards'], ALARM_BOARDS],
  [ALARM_DELIVERIES_KEY, ALARM_DELIVERIES],
  [['alarms', 'reminder-routing'], { enabled: true, channel: 'alarm' }],
  // A game entry an officer hid: listed under "Hidden game entries" with Show again.
  [
    ['alarms', 'hidden'],
    [{ id: 'alarm-bg-a', title: 'Black Gold, team A', startsAt: inHours(30) }],
  ],
  // A Zombie Siege entry left without its board: the board is here, so
  // "Game boards to restore" offers it for the entry alone.
  [['alarms', 'orphaned'], ['zombie_siege:1:2026-12-12']],
  // Keyed by the alliance's server; null here, as this build has no alliance
  // list to name one (no `my-alliances` fixture), which asks for every server.
  [
    ['alarms', 'unplaced-picks', null],
    [
      {
        id: 'pick-unplaced-1',
        eventKey: 'bio_mutant',
        slot: 2,
        startsAt: inHours(20),
        endsAt: inHours(20.75),
        capturedAt: ago(90),
        serverId: MAP_SERVER_ID,
      },
    ],
  ],
  // The switched-on channels an officer may route to (0125). `old-alarms` is
  // missing on purpose: the Server Clash board still points at it.
  [['notification-channel-names'], ['alarm', 'general']],
  [
    ['notification-channel-names', 'languages'],
    ['ko', 'fr'],
  ],

  // Overview
  [
    ['overview', 'servers'],
    [577, 578, 580, 584, 586, 588].map((serverId, index) => ({
      serverId,
      alliances: 12 - index,
      members: 900 - index * 80,
      power: 4_200_000_000 - index * 300_000_000,
      lastSeen: ago(30 + index * 45),
    })),
  ],
  [
    ['overview'],
    {
      allianceName: 'HELLBOUND',
      allianceCode: 'CBFW',
      allianceCount: 1,
      serverIds: [577, 578, 579, 580, 581, 582, 583, 584],
      rosterObservedAt: ago(35),
      values: {
        total_power: 4_120_000_000,
        members: 93,
        kills: 214_000_000,
        online: 17,
        daily_donation: 6_240_000,
        weekly_donation: 41_800_000,
        duel_daily: 2_190_000,
        duel_weekly: 15_600_000,
        duel_round: 48_900_000,
        alliance_power: 4_120_000_000,
        alliance_members: 93,
      },
    },
  ],
  // `formulas` is not optional: OverviewPanel iterates it unguarded. It is
  // always empty now — a formula is a member column since 0048, and the
  // panel hardcodes that.
  [
    ['overview-metrics'],
    { tiles: ['alliance_power', 'members', 'online', 'weekly_donation'], formulas: [] },
  ],
  [
    ['overview-metrics-admin'],
    { tiles: ['alliance_power', 'members', 'online', 'weekly_donation'] },
  ],

  // Hive formation. A 3x3 block on a three-tile pitch — small enough to read
  // at a glance and big enough that a wrong pitch would be obvious, since
  // every base would be sitting on its neighbour.
  [
    ['hive', 'servers'],
    [580, 581],
  ],
  [['hive', 'formations', null], HIVE_FORMATIONS],
  [['hive', 'formations', 580], HIVE_FORMATIONS],
  [['hive', 'board', HIVE_FORMATION_ID], HIVE_SLOTS],
  [['hive', 'members'], HIVE_MEMBERS],
  // The leave-out list (0413): Dex, the farm account, skipped by every fill.
  [['hive', 'leaveOut'], new Set([PLAYER.dex])],
  // What an officer's hive screen asks for: live and recently deleted plans
  // in one response (0330).
  [
    ['hive', 'formations', null, 'with-deleted'],
    [...HIVE_FORMATIONS, ...HIVE_DELETED],
  ],
  [
    ['blackGold', 'battles'],
    [
      {
        alliance_external_id: 'ours',
        battle_ended_at: '2026-09-27T21:50:00Z',
        team_index: 1,
        state: 2,
        score: 512004,
        user_num: 19,
        max_user_num: 20,
        enemy_name: '100 Thieves',
        enemy_abbr: '1OOT',
        enemy_score: 63091,
        enemy_user_num: 22,
        signup_read_at: '2026-09-27T09:00:00Z',
        starters: 20,
        substitutes: 6,
        players_scored: 0,
        report_seen: false,
      },
      {
        alliance_external_id: 'ours',
        battle_ended_at: '2026-09-27T12:50:00Z',
        team_index: 2,
        state: 2,
        score: 382529,
        user_num: 21,
        max_user_num: 20,
        enemy_name: 'RENASCENCE',
        enemy_abbr: 'RENS',
        enemy_score: 284451,
        enemy_user_num: 22,
        signup_read_at: '2026-09-27T09:00:00Z',
        starters: 20,
        substitutes: 9,
        players_scored: 21,
        report_seen: true,
      },
      {
        alliance_external_id: 'ours',
        battle_ended_at: '2026-09-13T21:50:00Z',
        team_index: 1,
        state: 2,
        score: 665292,
        user_num: 17,
        max_user_num: 20,
        enemy_name: 'Vanguard of Wreckage',
        enemy_abbr: 'VOW',
        enemy_score: 142512,
        enemy_user_num: 22,
        signup_read_at: null,
        starters: null,
        substitutes: null,
        players_scored: 17,
        report_seen: true,
      },
      {
        alliance_external_id: 'ours',
        battle_ended_at: '2026-09-13T03:50:00Z',
        team_index: 2,
        state: 3,
        score: 92414,
        user_num: 18,
        max_user_num: 20,
        enemy_name: 'My Farm, My Rules.',
        enemy_abbr: 'MFR',
        enemy_score: 654808,
        enemy_user_num: 22,
        signup_read_at: null,
        starters: null,
        substitutes: null,
        players_scored: null,
        report_seen: null,
      },
    ],
  ],
  [
    ['blackGold', 'misses', 'ours'],
    [
      {
        game_uid: 9101000000000580,
        starter_misses: 0,
        substitute_misses: 0,
        starter_battles: 2,
        substitute_battles: 0,
      },
      {
        game_uid: 9102000000000580,
        starter_misses: 1,
        substitute_misses: 0,
        starter_battles: 2,
        substitute_battles: 0,
      },
      {
        game_uid: 9103000000000580,
        starter_misses: 0,
        substitute_misses: 1,
        starter_battles: 0,
        substitute_battles: 2,
      },
      {
        game_uid: 9104000000000580,
        starter_misses: 2,
        substitute_misses: 0,
        starter_battles: 2,
        substitute_battles: 0,
      },
    ],
  ],
  [
    ['blackGold', 'opponents', '2026-09-27T12:50:00Z', 2],
    [
      {
        game_uid: 1500000000000581,
        player_id: null,
        name: 'Rival One',
        server_id: 581,
        opponent_abbr: 'RENS',
        score: 402830,
        kill_score: 281981,
        occupy_score: 80566,
        first_occupy_score: 2000,
        collect_score: 38283,
        escort_score: 0,
      },
      {
        game_uid: 1500000000000582,
        player_id: null,
        name: 'Rival Two',
        server_id: 581,
        opponent_abbr: 'RENS',
        score: 188211,
        kill_score: 131747,
        occupy_score: 37642,
        first_occupy_score: 2000,
        collect_score: 16821,
        escort_score: 0,
      },
      {
        game_uid: 1500000000000583,
        player_id: null,
        name: 'Rival Three',
        server_id: 581,
        opponent_abbr: 'RENS',
        score: 16012,
        kill_score: 11208,
        occupy_score: 3202,
        first_occupy_score: 2000,
        collect_score: 0,
        escort_score: 0,
      },
    ],
  ],
  [
    ['blackGold', 'members', '2026-09-27T12:50:00Z', 2],
    [
      {
        game_uid: 9101000000000580,
        player_id: PLAYER.shane,
        name: 'Shane',
        slot: 'starter',
        played: true,
        score: 578571,
        kill_score: 404999,
        occupy_score: 115714,
        first_occupy_score: 2000,
        collect_score: 55857,
        escort_score: 0,
      },
      {
        game_uid: 9102000000000580,
        player_id: PLAYER.mira,
        name: 'Mira',
        slot: 'starter',
        played: true,
        score: 286880,
        kill_score: 200816,
        occupy_score: 57376,
        first_occupy_score: 2000,
        collect_score: 26688,
        escort_score: 0,
      },
      {
        game_uid: 9103000000000580,
        player_id: null,
        name: 'Kova',
        slot: 'substitute',
        played: true,
        score: 169019,
        kill_score: 118313,
        occupy_score: 33803,
        first_occupy_score: 2000,
        collect_score: 14901,
        escort_score: 0,
      },
      {
        game_uid: 9104000000000580,
        player_id: PLAYER.dex,
        name: 'Dex',
        slot: 'starter',
        played: false,
        score: null,
        kill_score: null,
        occupy_score: null,
        first_occupy_score: null,
        collect_score: null,
        escort_score: null,
      },
      {
        game_uid: 9105000000000580,
        player_id: null,
        name: 'Late Joiner',
        slot: null,
        played: true,
        score: 16012,
        kill_score: 11208,
        occupy_score: 3202,
        first_occupy_score: 2000,
        collect_score: 1601,
        escort_score: 0,
      },
    ],
  ],
  // The catalogue the brush loads from. The three 0171 seeds, plus one an
  // officer would have added — a 6x4 is the case that shows the chip is
  // reading the row's own size rather than printing 3x3 at everything.
  [
    ['hive', 'features'],
    [
      {
        featureId: '55555555-5555-4555-8555-555555555501',
        name: 'Member base',
        spanX: 3,
        spanY: 3,
        kind: 'base',
        colour: null,
        note: 'The default. One member stands here.',
        sortOrder: 10,
      },
      {
        featureId: '55555555-5555-4555-8555-555555555502',
        name: 'Frankie',
        spanX: 4,
        spanY: 3,
        kind: 'structure',
        colour: 'amber',
        note: 'Four wide, three tall, on the anchor.',
        sortOrder: 20,
      },
      {
        featureId: '55555555-5555-4555-8555-555555555503',
        name: 'Keep clear',
        spanX: 1,
        spanY: 1,
        kind: 'structure',
        colour: 'red',
        note: 'One tile nobody may build on.',
        sortOrder: 30,
      },
      {
        featureId: '55555555-5555-4555-8555-555555555504',
        name: 'Depot',
        spanX: 6,
        spanY: 4,
        kind: 'structure',
        colour: 'teal',
        note: '',
        sortOrder: 40,
      },
    ],
  ],

  // Saved shapes. Two, because one cannot show that the picker distinguishes
  // them, and the counts differ so a hardcoded 'n tiles' would be visible.
  [
    ['hive', 'templates'],
    [
      {
        templateId: '66666666-6666-4666-8666-666666666601',
        name: 'Bear rally',
        note: 'Tight pack, gate facing east.',
        tiles: 9,
        bases: 8,
        structures: 1,
        updatedAt: ago(2880),
      },
      {
        templateId: '66666666-6666-4666-8666-666666666602',
        name: 'Wide hive',
        note: '',
        tiles: 25,
        bases: 25,
        structures: 0,
        updatedAt: ago(14400),
      },
    ],
  ],

  // Members
  [['roster'], ROSTER],
  // The member filter's tower levels (lib/memberLevels.ts): the roster's own.
  [
    ['member-levels'],
    new Map(
      ROSTER.flatMap((row) =>
        row.hq_level === null ? [] : [[row.player_id, row.hq_level] as const],
      ),
    ),
  ],
  ...MEMBER_PERIOD_RANKS,
  [['member-formulas'], []],
  [['member-formulas-admin'], []],

  // Rankings and cross-server
  [['rankings'], ALLIANCE_ROWS],
  ...(['power', 'kills', 'duel', 'donation'] as const).map(
    (board): [readonly unknown[], unknown] => [['crossRankings', board], CROSS_ROWS],
  ),
  // Power and Kills are paged by the database (0263): the default page, and the
  // per-server counts behind the chips.
  ...(['power', 'kills'] as const).flatMap((metric): [readonly unknown[], unknown][] => [
    [
      ['crossRankings', 'page', metric, null, '', 'rank', 'asc', 1],
      { rows: CROSS_ROWS, total: CROSS_ROWS.length },
    ],
    [
      ['crossRankings', 'servers', metric],
      [...new Set(CROSS_ROWS.map((row) => row.server_id))].sort().map((id) => ({
        id,
        count: CROSS_ROWS.filter((row) => row.server_id === id).length,
        newest: CROSS_ROWS[0]?.captured_at ?? null,
      })),
    ],
  ]),

  // Arena — no board captured, which is a real and common state worth seeing.
  [['arena', 'boards'], []],

  // Recorded server moves (0320): Shane started on 571 and came to 580.
  [
    ['player', PLAYER.shane, 'server-moves'],
    [{ fromServerId: 571, toServerId: 580, seenAt: ago(11520), lastSeenFromAt: ago(14400) }],
  ],
  [
    ['migration', 'move-tally', 'all'],
    [
      { server_id: 571, arrived: 2, departed: 14, last_move_at: ago(2880) },
      { server_id: 575, arrived: 6, departed: 1, last_move_at: ago(4320) },
      { server_id: 580, arrived: 12, departed: 3, last_move_at: ago(1440) },
    ],
  ],
  [
    ['migration', 'server-flow', 580, 'all'],
    [
      ['in', PLAYER.shane, 'Shane', 571, 571, 11520, 14400, 1_480_000_000],
      ['in', PLAYER.dex, 'Dex', 575, 575, 5760, null, 920_000_000],
      [
        'out',
        '11111111-1111-4111-8111-1111111111f1',
        'Wanderer',
        580,
        575,
        1440,
        2880,
        610_000_000,
      ],
    ].map(([direction, player_id, player_name, home_server, other, seen, last, power], at) => ({
      move_id: at + 1,
      direction,
      player_id,
      game_uid: 9_000_000_000_000_000 + at,
      player_name,
      home_server,
      other_server_id: other,
      seen_at: ago(seen as number),
      last_seen_from_at: last === null ? null : ago(last as number),
      power,
      alliance_id: null,
      alliance_code: null,
      alliance_name: null,
    })),
  ],

  // Server migration — one event, window open (settled_at null), a few moves.
  [
    ['migration', 'events'],
    [
      {
        event_id: MIGRATION_ID,
        name: 'Migration 1',
        baseline_at: ago(4320),
        settled_at: null,
        locked_at: null,
      },
      // Concluded and locked (0401): its list shows read-only.
      {
        event_id: EARLIER_MIGRATION_ID,
        name: 'Migration 0',
        baseline_at: ago(60 * 24 * 60),
        settled_at: ago(59 * 24 * 60),
        locked_at: ago(58 * 24 * 60),
      },
    ],
  ],
  // Candidates are kept per migration (0384): each has its own list and columns.
  [
    ['migration', 'candidates-saved', MIGRATION_ID],
    [
      {
        candidate_id: '11111111-1111-4111-8111-11111111c001',
        query: 'Nightfall',
        game_uid: null,
        desired_alliance_id: null,
        extra: { '11111111-1111-4111-8111-11111111d002': 'Asked' },
      },
    ],
  ],
  [
    ['migration', 'candidates-saved', MIGRATION_ID, 'columns'],
    [
      {
        column_id: '11111111-1111-4111-8111-11111111d001',
        label: 'Notes',
        sort_order: 10,
        kind: 'note',
        options: [],
      },
      {
        column_id: '11111111-1111-4111-8111-11111111d002',
        label: 'Status',
        sort_order: 20,
        kind: 'dropdown',
        options: ['Asked', 'Accepted'],
      },
    ],
  ],
  [
    ['migration', 'candidates-saved', EARLIER_MIGRATION_ID],
    [
      {
        candidate_id: '11111111-1111-4111-8111-11111111c101',
        query: 'Old Friend',
        game_uid: null,
        desired_alliance_id: null,
        extra: { '11111111-1111-4111-8111-11111111d101': 'moved in week 2' },
      },
    ],
  ],
  [
    ['migration', 'candidates-saved', EARLIER_MIGRATION_ID, 'columns'],
    [
      {
        column_id: '11111111-1111-4111-8111-11111111d101',
        label: 'Notes',
        sort_order: 10,
        kind: 'note',
        options: [],
      },
    ],
  ],
  [['migration', 'candidates-saved', 'alliances'], []],
  [['migration', 'board'], null],
  [['migration', 'candidates-lookup', { names: ['Nightfall'], uids: [] }], []],
  [['migration', 'candidates-seen', { names: ['Nightfall'], uids: [] }], []],
  [['migration', 'candidates-lookup', { names: ['Old Friend'], uids: [] }], []],
  [['migration', 'candidates-seen', { names: ['Old Friend'], uids: [] }], []],
  [
    ['migration', 'servers', MIGRATION_ID],
    [
      migrationServer(580, {
        tracked_before: 96,
        tracked_after: 88,
        stayed: 84,
        moved_out: 6,
        moved_in: 1,
        unseen_after: 6,
        appeared: 3,
        power_out: 2_900_000_000,
        power_in: 410_000_000,
        top_before: 24,
        top_after: 21,
        top_power_before: 14_800_000_000,
        top_power_after: 13_100_000_000,
      }),
      migrationServer(581, {
        tracked_before: 20,
        tracked_after: 27,
        stayed: 18,
        moved_in: 5,
        unseen_after: 2,
        appeared: 4,
        power_in: 2_400_000_000,
        top_before: 19,
        top_after: 23,
        top_power_before: 11_200_000_000,
        top_power_after: 13_900_000_000,
      }),
      migrationServer(584, {
        tracked_before: 14,
        tracked_after: 12,
        stayed: 11,
        moved_out: 1,
        moved_in: 1,
        unseen_after: 2,
        power_out: 410_000_000,
        power_in: 500_000_000,
        top_before: 17,
        top_after: 17,
        top_power_before: 9_600_000_000,
        top_power_after: 9_700_000_000,
      }),
    ],
  ],
  [
    ['migration', 'flows', MIGRATION_ID],
    [
      { from_server_id: 580, to_server_id: 581, movers: 5, top_movers: 3, power: 2_400_000_000 },
      { from_server_id: 580, to_server_id: 584, movers: 1, top_movers: 1, power: 500_000_000 },
      { from_server_id: 584, to_server_id: 580, movers: 1, top_movers: 0, power: 410_000_000 },
    ],
  ],
  [
    ['migration', 'top', MIGRATION_ID],
    [
      migrationPerson(1, 'Mira', 'moved', [580, 581], [1_160_000_000, 1_190_000_000], [1, 1]),
      migrationPerson(2, 'Kova', 'stayed', [580, 580], [990_000_000, 1_010_000_000], [2, 2]),
      migrationPerson(3, 'Dex', 'unseen_after', [584, null], [870_000_000, null], [3, null]),
      migrationPerson(4, 'Shane', 'appeared', [null, 581], [null, 800_000_000], [null, 4]),
    ],
  ],
  [
    ['migration', 'alliances', MIGRATION_ID],
    [
      {
        external_id: 'aaaa0000000000000000000000000001',
        name: 'Our Alliance',
        code: 'OUR',
        before_server_id: 580,
        after_server_id: 580,
        roster_before_at: ago(4400),
        roster_after_at: ago(60),
        members_before: 94,
        members_after: 90,
        roster_power_before: 38_000_000_000,
        roster_power_after: 36_500_000_000,
        stayed: 86,
        left_alliance: 8,
        left_by_moving: 5,
        joined: 4,
        board_power_before: 38_100_000_000,
        board_power_after: 36_600_000_000,
        board_members_before: 94,
        board_members_after: 90,
      },
      {
        external_id: 'aaaa0000000000000000000000000002',
        name: 'Rival',
        code: 'RVL',
        before_server_id: 580,
        after_server_id: 581,
        roster_before_at: ago(5000),
        roster_after_at: null,
        members_before: 88,
        members_after: null,
        roster_power_before: 30_000_000_000,
        roster_power_after: null,
        stayed: null,
        left_alliance: null,
        left_by_moving: null,
        joined: null,
        board_power_before: 30_200_000_000,
        board_power_after: 31_000_000_000,
        board_members_before: 88,
        board_members_after: 91,
      },
    ],
  ],

  // Detail pages, ids matching the roster above so links work.
  [
    ['player', PLAYER.shane],
    {
      // Non-null because the fixture session is an admin; a member's query
      // returns no row and the whole Subscriptions section stays off (0092).
      subscription: {
        month_card_expires_at: ahead(18),
        vip_level: 9,
        vip_expires_at: ahead(100),
        svip_level: null,
      },
      playerId: PLAYER.shane,
      gameUid: 58001,
      name: 'Shane',
      serverId: 580,
      allianceId: ALLIANCE.ours,
      allianceName: 'HELLBOUND',
      allianceCode: 'CBFW',
      isOwnAlliance: true,
      hqLevel: 30,
      power: 61_200_000,
      kills: 5_400_000,
      lastSeenAt: ago(35),
      onlineState: 'offline',
      offlineSince: ago(180),
      observedAt: ago(35),
      contributions: {
        daily_donation_score: 120_000,
        weekly_donation_score: 860_000,
        duel_daily_score: 44_000,
        duel_weekly_score: 310_000,
        duel_round_score: 1_020_000,
      },
      rank: { assigned: 'R5', computed: 'R1', score: 91.2 },
      growth: {
        growth1d: 0.004,
        growth7d: 0.031,
        power1dAt: ago(60 * 26),
        power7dAt: ago(60 * 24 * 7),
      },
      // The 0069 fallback. Both fixed baselines above are present, so the
      // page should NOT render this tile — which is itself worth seeing.
      recentGrowth: {
        growthSinceLast: 0.018,
        powerPrev: 60_100_000,
        powerPrevAt: ago(60 * 30),
        powerAt: ago(35),
      },
      componentPower: [
        { metric: 'hero_power', power: 21_400_000, rank: 3 },
        { metric: 'troop_power', power: 33_900_000, rank: 1 },
        { metric: 'pet_power', power: 5_900_000, rank: null },
      ],
      // The six components of one profile read, which sum exactly to power
      // (0109), plus an older ranked board reading for heroes and pets: the
      // header takes the value from the newest row and the rank from the
      // newest RANKED one.
      boardRows: [
        { metric: 'army_power', power: 24_300_000, rank: null, captured_at: ago(35) },
        { metric: 'hero_power_total', power: 14_800_000, rank: null, captured_at: ago(35) },
        { metric: 'building_power', power: 9_600_000, rank: null, captured_at: ago(35) },
        { metric: 'science_power', power: 6_900_000, rank: null, captured_at: ago(35) },
        { metric: 'mod_car_power', power: 3_500_000, rank: null, captured_at: ago(35) },
        { metric: 'pet_power_total', power: 2_100_000, rank: null, captured_at: ago(35) },
        { metric: 'hero_power_total', power: 14_600_000, rank: 2, captured_at: ago(60 * 20) },
        { metric: 'pet_power_total', power: 2_100_000, rank: 1, captured_at: ago(60 * 20) },
      ],
      arena: [
        {
          entryId: 'arena-shane-gold',
          league: 1,
          weekStart: ago(60 * 24 * 3),
          capturedAt: ago(60 * 26),
          rank: 14,
          score: 2_310,
          defensePower: 13_900_000,
          lineup: [
            lineupHero(1, 40002, 1, 120, 5, 6_200_000),
            lineupHero(2, 1017, 2, 118, 4, 4_100_000),
            lineupHero(3, 40002, 1, 115, 4, 3_600_000),
          ],
        },
        {
          entryId: 'arena-shane-silver',
          league: 2,
          weekStart: ago(60 * 24 * 3),
          capturedAt: ago(60 * 26),
          rank: 3,
          score: 1_880,
          defensePower: null,
          // An entry whose payload carried no `army`.
          lineup: [],
        },
      ],
      pastNames: [{ name: 'Shayne', lastSeenAt: ago(60 * 24 * 40) }],
    },
  ],
  // The header's own queries (phase B of the player profile).
  [
    ['player-server-rank', PLAYER.shane],
    { rank: 3, total: 412, gapToAbove: 2_400_000, leadOverBelow: 900_000 },
  ],
  [
    ['player-location', PLAYER.shane],
    // Swept 90 minutes ago; the shield ended two days before that.
    { x: 491, y: 444, serverId: 580, capturedAt: ago(90), shieldEndAt: ago(60 * 50) },
  ],
  [
    // 30 days: Shane is one of ours (retention keeps months, 0070).
    ['player-history-window', PLAYER.shane, 30],
    [
      {
        captured_at: ago(60 * 24 * 28),
        power: 55_100_000,
        kills: null,
        source_command: 'server.rank',
      },
      {
        captured_at: ago(60 * 24 * 27),
        power: null,
        kills: 4_950_000,
        source_command: 'kill.rank',
      },
      { captured_at: ago(60 * 5), power: null, kills: 5_400_000, source_command: 'kill.rank' },
      { captured_at: ago(35), power: 61_200_000, kills: null, source_command: 'server.rank' },
    ],
  ],
  [['player-first-seen', PLAYER.shane, ALLIANCE.ours], ago(60 * 24 * 45)],

  // A player known by name and nothing else: no power, no rank, no map read,
  // no boards, no arena. The header has to stand on dashes.
  [
    ['player', PLAYER.dex],
    {
      subscription: null,
      playerId: PLAYER.dex,
      gameUid: 58004,
      name: 'Dex',
      serverId: 580,
      allianceId: null,
      allianceName: null,
      allianceCode: null,
      isOwnAlliance: false,
      hqLevel: null,
      power: null,
      kills: null,
      lastSeenAt: null,
      onlineState: null,
      offlineSince: null,
      observedAt: null,
      contributions: null,
      rank: null,
      growth: null,
      recentGrowth: null,
      componentPower: [],
      boardRows: [],
      arena: [],
      pastNames: [],
    },
  ],
  [['player-server-rank', PLAYER.dex], null],
  [['player-location', PLAYER.dex], null],
  [['player-history-window', PLAYER.dex, 7], []],
  [['player-trend', PLAYER.dex], []],
  [
    ['member-history', PLAYER.shane],
    [
      {
        snapshot_id: 'h1',
        captured_at: ago(60 * 72),
        power: 58_900_000,
        kills: 5_200_000,
        member_rank: 5,
        presence_redacted: false,
        online_state: 'offline',
      },
      {
        snapshot_id: 'h2',
        captured_at: ago(60 * 71),
        power: 58_900_000,
        kills: 5_200_000,
        member_rank: 5,
        presence_redacted: false,
        online_state: 'offline',
      },
      {
        snapshot_id: 'h3',
        captured_at: ago(60 * 48),
        power: 60_100_000,
        kills: 5_310_000,
        member_rank: 5,
        presence_redacted: false,
        online_state: 'online',
      },
      // Captured from outside the alliance: presence is not an observation.
      {
        snapshot_id: 'h4',
        captured_at: ago(60 * 30),
        power: 60_100_000,
        kills: 5_310_000,
        member_rank: 5,
        presence_redacted: true,
        online_state: 'online',
      },
      // Power was not read in this capture.
      {
        snapshot_id: 'h5',
        captured_at: ago(60 * 4),
        power: null,
        kills: 5_400_000,
        member_rank: 5,
        presence_redacted: false,
        online_state: 'offline',
      },
      {
        snapshot_id: 'h6',
        captured_at: ago(35),
        power: 61_200_000,
        kills: 5_400_000,
        member_rank: 5,
        presence_redacted: false,
        online_state: 'offline',
      },
    ],
  ],
  // The same captures member-history shows, as player_power_history rows.
  // Board readings carry a rank; the profile reading (h5, power unread) does
  // not exist here because that capture never wrote a power row.
  [
    ['player-trend', PLAYER.shane],
    [
      {
        captured_at: ago(60 * 72),
        power: 58_900_000,
        hq_level: 30,
        kills: 5_200_000,
        rank: 34,
        source_command: 'server.rank',
        board_size: 100,
      },
      {
        captured_at: ago(60 * 48),
        power: 60_100_000,
        hq_level: 30,
        kills: 5_310_000,
        rank: 33,
        source_command: 'server.rank',
        board_size: 100,
      },
      // Read from the profile card, not a board — no rank to carry.
      {
        captured_at: ago(60 * 30),
        power: 60_100_000,
        hq_level: 30,
        kills: 5_310_000,
        rank: null,
        source_command: 'get.new.user.info',
        board_size: null,
      },
      {
        captured_at: ago(35),
        power: 61_200_000,
        hq_level: 30,
        kills: 5_400_000,
        rank: 32,
        source_command: 'server.rank',
        board_size: 100,
      },
    ],
  ],
  [
    ['alliance', ALLIANCE.ours],
    {
      allianceId: ALLIANCE.ours,
      name: 'HELLBOUND',
      code: 'CBFW',
      serverId: 580,
      power: 4_120_000_000,
      memberCount: 93,
      isOwn: true,
      ownAlliance: true,
      rosterUnredactedSeen: true,
      lastSeenAt: ago(40),
      membersFrom: 'roster',
      rosterCapturedAt: ago(60 * 3),
      rosterComplete: true,
      members: ROSTER.map((row) => ({
        playerId: row.player_id,
        name: row.current_name,
        gameUid: 58000,
        power: row.power,
        hqLevel: row.hq_level,
      })),
      pastNames: [
        { name: 'HELLBOUND', code: 'HELL', lastSeenAt: ago(60 * 24 * 20) },
        { name: 'Hellbound Legion', code: 'HELL', lastSeenAt: ago(60 * 24 * 60) },
        { name: 'Legion', code: null, lastSeenAt: ago(60 * 24 * 94) },
      ],
    },
  ],
  // The alliance page's console header, intro and moves feed (0313, 0314).
  [
    ['alliance-info', ALLIANCE.ours],
    {
      snapshot_id: 'ai-1',
      alliance_id: ALLIANCE.ours,
      server_id: 580,
      external_id: 'ext-ours',
      name: 'HELLBOUND',
      code: 'CBFW',
      power: 4_120_000_000,
      member_count: 93,
      leader_game_uid: 58000,
      intro:
        'Daily players only. Rally at 20:00 UTC.\nAllies:\n565 RBRN / 570 SYNN SYN2 RYSE / 581 IRWF\nNAP with everyone in the top 5 until the season ends.',
      announce: 'Capital Clash signup closes Friday. Shields up before reset.\n581 IRWF',
      language: '391083',
      join_approval: 1,
      min_power: 30_000_000,
      min_hq: 20,
      max_members: 100,
      country: 'TW',
      captured_at: ago(60 * 5),
    },
  ],
  [
    ['alliance-standing', 580],
    [
      { alliance_id: '22222222-2222-4222-8222-2222222222a1', power: 5_320_000_000, code: 'ADET' },
      { alliance_id: ALLIANCE.ours, power: 4_120_000_000, code: 'CBFW' },
      { alliance_id: '22222222-2222-4222-8222-2222222222a2', power: 2_900_000_000, code: 'WLVS' },
      { alliance_id: '22222222-2222-4222-8222-2222222222a3', power: 1_100_000_000, code: 'NOVA' },
    ],
  ],
  [
    ['alliance-power-readings', ALLIANCE.ours],
    [
      { captured_at: ago(60), power: 4_120_000_000 },
      { captured_at: ago(60 * 24 * 4), power: 4_050_000_000 },
      { captured_at: ago(60 * 24 * 8), power: 3_930_000_000 },
    ],
  ],
  [['alliance-leader', 58000], { playerId: PLAYER.shane, name: 'Shane' }],
  [
    ['alliance-tags', [565, 570, 581]],
    [
      { allianceId: ALLIANCE.rival, serverId: 581, code: 'IRWF' },
      { allianceId: '22222222-2222-4222-8222-2222222222b1', serverId: 570, code: 'SYNN' },
    ],
  ],
  [
    ['alliance-moves', ALLIANCE.ours],
    Array.from({ length: 27 }, (_, index) => {
      const direction = index === 6 ? 'relocated' : index % 3 === 1 ? 'out' : 'in';
      const known = index % 4 !== 3;
      return {
        player_id: [PLAYER.shane, PLAYER.mira, PLAYER.kova, PLAYER.dex][index % 4],
        game_uid: 9_700_000_000_000_000 + index,
        player_name: ['Shane', 'Mira', 'Kova', 'Dex', 'A very long player name'][index % 5],
        direction,
        other_alliance_id: known && index % 2 === 0 ? ALLIANCE.rival : null,
        other_alliance_tag: known && index % 2 === 0 ? 'IRWF' : null,
        other_alliance_name: known && index % 2 === 0 ? 'Iron Wolves' : null,
        other_server_id: known ? 581 : null,
        power_at: 180_000_000 - index * 4_300_000,
        observed_at: ago(60 * (5 + index * 31)),
      };
    }),
  ],
  [
    ['server', 580],
    {
      alliances: ALLIANCE_ROWS.filter((row) => row.server_id === 580),
      players: ROSTER.map((row) => ({
        player_id: row.player_id,
        current_name: row.current_name,
        game_uid: 58000,
        hq_level: row.hq_level,
        power: row.power,
        kills: row.kills,
        last_seen_at: row.last_seen_at,
        current_alliance_id: ALLIANCE.ours,
      })),
    },
  ],

  // Admin — Access
  //
  // Typed, unlike most of this file. The five fields below `player_id` were
  // all absent, and an absent `created_at` took down the whole Admin tab:
  // `new Date(undefined)` is an Invalid Date and Intl throws
  // "Invalid time value" on it, while the component's guard tests
  // `=== null`, which undefined is not. FIXTURES is `unknown`-valued by
  // design — it seeds a query cache, so there is no one shape to declare —
  // and nothing caught the gap until the page went white. `satisfies` on
  // this one array puts tsc back in the loop for the row that crashed.
  [
    // Keyed by the viewed alliance (as are the two lists below); null, as this
    // build has no `my-alliances` fixture to name one.
    ['members-admin', null],
    [
      {
        user_id: '33333333-3333-4333-8333-333333333301',
        display_name: 'you',
        role: 'admin',
        game_rank: 'R5',
        player_id: PLAYER.shane,
        email: 'you@example.com',
        last_sign_in_at: ago(14),
        created_at: ago(60 * 24 * 220),
        alliance_role: 'admin',
        other_alliances: 0,
      },
      // In both of our alliances, so Remove means "out of this one", and the
      // button says so instead of offering to delete the account.
      {
        user_id: '33333333-3333-4333-8333-333333333302',
        display_name: 'Mira',
        role: 'officer',
        game_rank: 'R4',
        player_id: PLAYER.mira,
        email: 'mira@example.com',
        last_sign_in_at: ago(90),
        created_at: ago(60 * 24 * 95),
        alliance_role: 'officer',
        other_alliances: 1,
      },
      // Signed in, never linked — the state the history screen has to explain.
      // Also never signed in, for the badge beside the address, and a viewer,
      // so the Remove column has nothing left to take.
      //
      // `created_at` is deliberately NOT null here: `app_users.created_at` is
      // `not null` (0002) and `app_user_directory` reads that column (0201),
      // so a null is an impossible state, and a fixture of an impossible state
      // teaches the UI to handle something it will never be given.
      {
        user_id: '33333333-3333-4333-8333-333333333303',
        display_name: null,
        role: 'viewer',
        game_rank: null,
        player_id: null,
        email: 'newcomer@example.com',
        last_sign_in_at: null,
        created_at: ago(60 * 3),
        alliance_role: 'viewer',
        other_alliances: 0,
      },
    ] satisfies AppUser[],
  ],
  // Admin — Access, "Waiting to join". Unseeded until now, so the section
  // could not be looked at at all.
  //
  // One of the two has no signup date. That one IS reachable —
  // `auth.users.created_at` is nullable — and it is the case the table got
  // wrong: unguarded, `new Date(null)` is the epoch, so the row read
  // "1 Jan 1970" rather than admitting it did not know.
  [
    ['waiting-to-join', null],
    [
      {
        user_id: '33333333-3333-4333-8333-333333333304',
        email: 'asked.nicely@example.com',
        created_at: ago(60 * 30),
      },
      {
        user_id: '33333333-3333-4333-8333-333333333305',
        email: 'no.signup.date@example.com',
        created_at: null,
      },
    ] satisfies Waiting[],
  ],
  [
    ['linkable-players', null],
    ROSTER.map((row) => ({ player_id: row.player_id, current_name: row.current_name })),
  ],
  [
    ['join-codes'],
    [
      {
        code_id: 'jc1',
        code: 'K7MQD-9XRAV',
        grants_role: 'member',
        max_uses: 100,
        used_count: 12,
        expires_at: new Date(NOW + 20 * 86_400_000).toISOString(),
        note: 'alliance chat, 2026-08',
        revoked_at: null,
        created_at: ago(60 * 24 * 3),
      },
      {
        code_id: 'jc2',
        code: 'TRWEY-346HC',
        grants_role: 'officer',
        max_uses: 2,
        used_count: 2,
        expires_at: null,
        note: null,
        revoked_at: null,
        created_at: ago(60 * 24 * 20),
      },
      {
        code_id: 'jc3',
        code: 'PNAUX-K4M7D',
        grants_role: 'member',
        max_uses: null,
        used_count: 4,
        expires_at: null,
        note: 'leaked, killed it',
        revoked_at: ago(60 * 24 * 2),
        created_at: ago(60 * 24 * 30),
      },
    ],
  ],

  // Admin — Alliance
  [['admin-own-alliance'], { alliance_id: ALLIANCE.ours, current_name: 'HELLBOUND' }],
  [
    ['rank-tiers'],
    {
      r3_percent: 20,
      r2_percent: 50,
      offline_hours: 48,
      normalisation: 'percentile',
      weights: { donation: 0.4, duel: 0.6, power_growth: 0 },
      minimums: { enabled: true, donation_weekly: 60000, duel_weekly: 5000000, rule: 'any' },
      season_lab: {
        enabled: false,
        starts_at: '',
        ends_at: '',
        building_id: null,
        low: 0,
        high: 0,
        penalty: 0,
        bonus: 0,
      },
      duel_scoring: 'points',
      duel_daily_minimums: { mon: 0, tue: 0, wed: 0, thu: 0, fri: 0, sat: 0 },
    },
  ],
  [['rank-report'], []],
  ...RANK_REPORT_FIXTURES,
  // One of each state the entry screen draws: captured (no box), typed (a
  // box to correct it), and nothing yet.
  [
    ['week-scores', recentWeeks(new Date(), 1)[0]],
    [
      {
        player_id: PLAYER.dex,
        current_name: 'Dex',
        duel: null,
        duel_typed: null,
        donation: null,
        donation_typed: null,
      },
      {
        player_id: PLAYER.mira,
        current_name: 'Mira',
        duel: 1_850_000,
        duel_typed: true,
        donation: null,
        donation_typed: null,
      },
      {
        player_id: PLAYER.shane,
        current_name: 'Shane',
        duel: 2_400_000,
        duel_typed: false,
        donation: 91_000,
        donation_typed: false,
      },
    ],
  ],

  // The overview's notice block. PINNED ONLY now — the rest are on the Notices
  // board — so a fixture of unpinned rows would show an empty block and look
  // like a bug. The editor's own key (`announcements-admin`) is gone with the
  // settings screen that owned it.
  [
    ['announcements'],
    [
      {
        announcement_id: '44444444-4444-4444-8444-444444444401',
        title: 'Welcome to CBFW dashboard!!',
        body: 'Titles only here. The body opens in a dialog, and every notice is on the **Notices** board.',
        starts_at: null,
        ends_at: null,
        pinned: true,
        visibility: 'member',
        created_at: ago(60 * 24),
      },
    ],
  ],

  // Admin — Catalogue
  [
    ['heroes'],
    new Map([
      [40002, { hero_id: 40002, name: 'Pyro Pup', troop_class: 1, grade: 3, notes: '' }],
      [1017, { hero_id: 1017, name: 'Mia', troop_class: 2, grade: 2, notes: '' }],
    ]),
  ],
  [['heroes-admin'], []],
  [
    ['pets'],
    new Map([
      [101, { pet_id: 101, name: 'Owlet', notes: '', rarity: 1 }],
      [106, { pet_id: 106, name: 'Rex', notes: '', rarity: 4 }],
    ]),
  ],
  [
    ['planner-catalog', 'vehicle', 'maxima'],
    new Map([['0', { subject: '0', name: 'Vehicle', maxLevel: 500, category: null }]]),
  ],
  [
    ['planner-catalog', 'vehicle_part', 'maxima'],
    new Map([
      ['1', { subject: '1', name: 'Engine', maxLevel: 66, category: null }],
      ['2', { subject: '2', name: 'Armor', maxLevel: 66, category: null }],
    ]),
  ],
  [
    ['planner-catalog', 'chip', 'maxima'],
    new Map([
      ['4', { subject: '4', name: '10★ 0/10', maxLevel: 100, category: null }],
      ['5', { subject: '5', name: '10★ 0/10', maxLevel: 100, category: null }],
    ]),
  ],
  [
    ['planner-catalog', 'pet', 'maxima'],
    new Map([
      ['1', { subject: '1', name: null, maxLevel: 60, category: null }],
      ['4', { subject: '4', name: null, maxLevel: 100, category: null }],
    ]),
  ],
  [
    ['account-state', PLAYER.shane],
    {
      capturedAt: '2026-10-05T19:20:34Z',
      heroLevels: { '40002': 108, '1017': 97, '1016': 40 },
      squads: [
        { index: 1, heroes: [40002, 1017] },
        { index: 2, heroes: [] },
      ],
      gear: [
        { equipId: 410100, heroId: 40002, level: 100, promote: 24 },
        { equipId: 410200, heroId: 40002, level: 88, promote: 0 },
      ],
      exclusives: { '40002': 42 },
      vehicleParts: { '1': 35, '2': 34 },
      vehicle: { level: 279, exp: 1200, suit_level: 27 },
      pets: [
        { pet_id: 101, level: 60, breakthrough: 60, training: { '1': 90, '2': 80 } },
        { pet_id: 106, level: 83, breakthrough: 80, training: { '1': 161, '2': 150 } },
      ],
    },
  ],
  [['pets-admin'], []],

  // Admin — Operations
  [
    ['collectors'],
    [
      {
        collector_id: 'c1',
        name: 'win-desktop',
        status: 'healthy',
        version: '0.5.0',
        last_heartbeat_at: ago(0.1),
        last_packet_at: ago(0.4),
        last_sync_at: ago(0.2),
        outbox_depth: 0,
      },
      {
        collector_id: 'c2',
        name: 'spare-laptop',
        status: 'healthy',
        version: '0.4.9',
        last_heartbeat_at: ago(60 * 74),
        last_packet_at: ago(60 * 74),
        last_sync_at: null,
        outbox_depth: 1841,
      },
      {
        collector_id: 'c3',
        name: 'never-started',
        status: 'offline',
        version: null,
        last_heartbeat_at: null,
        last_packet_at: null,
        last_sync_at: null,
        outbox_depth: null,
      },
    ],
  ],
  [
    ['workflow-runs'],
    [
      {
        run_id: 'r1',
        collector_id: 'c1',
        workflow: 'alliance_roster_sweep',
        status: 'succeeded',
        started_at: ago(22),
        finished_at: ago(20),
        error: null,
      },
      {
        run_id: 'r2',
        collector_id: 'c1',
        workflow: 'arena_board_sweep',
        status: 'running',
        started_at: ago(3),
        finished_at: null,
        error: null,
      },
      {
        run_id: 'r3',
        collector_id: 'c2',
        workflow: 'cross_server_rank',
        status: 'failed',
        started_at: ago(60 * 74),
        finished_at: ago(60 * 74),
        error: 'ADB device offline after 3 retries',
      },
    ],
  ],
  [
    ['command-request-shapes'],
    [
      {
        command_request_shape_id: 'q1',
        source_command: 'world.get.new',
        fingerprint: 'c0de11aac0de11aac0de11aac0de11aa',
        sample: {
          _id: 'integer',
          serverId: 'integer',
          viewLvl: 'integer',
          x: 'integer',
          y: 'integer',
        },
        first_seen_at: ago(60 * 24 * 3),
        last_seen_at: ago(30),
      },
    ],
  ],
  [
    ['schema-observations'],
    [
      {
        schema_observation_id: 's1',
        source_command: 'push.battle.round.batch',
        fingerprint: 'a91f4c2d8e77bb01a91f4c2d8e77bb01',
        sample: {
          rounds: [{ atk: { uid: 'integer', power: 'integer' }, result: 'integer' }],
          seq: 'integer',
        },
        seen_count: 4127,
        first_seen_at: ago(60 * 24 * 14),
        last_seen_at: ago(12),
      },
      {
        schema_observation_id: 's2',
        source_command: 'push.world.march.new',
        fingerprint: 'bb0177bb01a91f4c2d8e77bb01a91f4c',
        sample: { march: { id: 'integer', from: 'object', to: 'object' } },
        seen_count: 903,
        first_seen_at: ago(60 * 24 * 12),
        last_seen_at: ago(90),
      },
      {
        schema_observation_id: 's3',
        source_command: 'mori.note.draw',
        fingerprint: '77bb01a91f4c2d8e77bb01a91f4c2d8e',
        sample: { note: { id: 'integer', text: 'string' } },
        seen_count: 12,
        first_seen_at: ago(60 * 48),
        last_seen_at: ago(60 * 13),
      },
    ],
  ],

  // Month cards — unlinked from the nav, reachable at #/month-cards.
  [['monthCards'], []],

  // Hero and pet boards for one player. All four, because they are captured
  // together — and with the hero total ten times its own best, which is the gap
  // the two axes exist for.
  [
    ['component-trend', PLAYER.shane],
    [0, 1, 2, 3, 4].flatMap((step) => {
      const at = ago(60 * 24 * (4 - step));
      return [
        {
          captured_at: at,
          metric: 'hero_power_total',
          metric_label: 'Hero power',
          family: 'hero',
          role: 'total',
          sort_order: 10,
          source_command: 'rank.get.by.range',
          power: 70_000_000 + step * 1_100_000,
          rank: 32 - step,
          unit_name: null,
          unit_grade: null,
          board_size: 150,
        },
        {
          captured_at: at,
          metric: 'hero_power_best',
          metric_label: 'Strongest hero',
          family: 'hero',
          role: 'best',
          sort_order: 30,
          source_command: 'rank.get.by.range',
          power: 7_100_000 + step * 120_000,
          rank: 41 - step,
          unit_name: 'Tristan',
          unit_grade: 3,
          board_size: 150,
        },
        {
          captured_at: at,
          metric: 'pet_power_total',
          metric_label: 'Pet power',
          family: 'pet',
          role: 'total',
          sort_order: 20,
          source_command: 'rank.get.by.range',
          power: 9_400_000 + step * 130_000,
          rank: 13,
          unit_name: null,
          unit_grade: null,
          board_size: 150,
        },
        {
          captured_at: at,
          metric: 'pet_power_best',
          metric_label: 'Strongest pet',
          family: 'pet',
          role: 'best',
          sort_order: 40,
          source_command: 'rank.get.by.range',
          power: 3_100_000 + step * 30_000,
          rank: 19,
          unit_name: 'Zeus',
          unit_grade: null,
          board_size: 150,
        },
        {
          captured_at: at,
          metric: 'migrate_power',
          metric_label: 'Migration power',
          family: 'account',
          role: 'other',
          sort_order: 50,
          source_command: 'get.user.info.multi',
          power: 26_500_000 + step * 140_000,
          rank: null,
          unit_name: null,
          unit_grade: null,
          board_size: null,
        },
        // 0109: the other four components of the profile's six-way power
        // decomposition. No board behind them — rank and board_size null.
        {
          captured_at: at,
          metric: 'building_power',
          metric_label: 'Building power',
          family: 'account',
          role: 'total',
          sort_order: 60,
          source_command: 'get.new.user.info',
          power: 8_100_000 + step * 60_000,
          rank: null,
          unit_name: null,
          unit_grade: null,
          board_size: null,
        },
        {
          captured_at: at,
          metric: 'science_power',
          metric_label: 'Tech power',
          family: 'account',
          role: 'total',
          sort_order: 70,
          source_command: 'get.new.user.info',
          power: 11_200_000 + step * 180_000,
          rank: null,
          unit_name: null,
          unit_grade: null,
          board_size: null,
        },
        {
          captured_at: at,
          metric: 'army_power',
          metric_label: 'Troop power',
          family: 'account',
          role: 'total',
          sort_order: 80,
          source_command: 'get.new.user.info',
          power: 33_900_000 + step * 700_000,
          rank: null,
          unit_name: null,
          unit_grade: null,
          board_size: null,
        },
        {
          captured_at: at,
          metric: 'mod_car_power',
          metric_label: 'Vehicle power',
          family: 'account',
          role: 'total',
          sort_order: 90,
          source_command: 'get.new.user.info',
          power: 3_800_000 + step * 40_000,
          rank: null,
          unit_name: null,
          unit_grade: null,
          board_size: null,
        },
      ];
    }),
  ],

  // What moved at the last rank period. One climber, one who slipped, one who
  // gained without changing band — which is the case the "biggest gain" card exists
  // for — and an officer with no tier at either end.
  [
    ['rank-movement'],
    [
      {
        player_id: PLAYER.mira,
        name: 'Mira',
        period_start: ago(60 * 24 * 3),
        previous_period_start: ago(60 * 24 * 17),
        tier: 'R3',
        previous_tier: 'R2',
        activity_score: 78.4,
        tier_change: 1,
        score_change: 31.2,
      },
      {
        player_id: PLAYER.kova,
        name: 'Kova',
        period_start: ago(60 * 24 * 3),
        previous_period_start: ago(60 * 24 * 17),
        tier: 'R1',
        previous_tier: 'R2',
        activity_score: 12.0,
        tier_change: -1,
        score_change: -22.6,
      },
      {
        player_id: PLAYER.dex,
        name: 'Dex',
        period_start: ago(60 * 24 * 3),
        previous_period_start: ago(60 * 24 * 17),
        tier: 'R2',
        previous_tier: 'R2',
        activity_score: 59.9,
        tier_change: 0,
        score_change: 40.5,
      },
      {
        player_id: PLAYER.shane,
        name: 'Shane',
        period_start: ago(60 * 24 * 3),
        previous_period_start: ago(60 * 24 * 17),
        tier: null,
        previous_tier: null,
        activity_score: 96.2,
        tier_change: null,
        score_change: 4.1,
      },
    ],
  ],

  // Which alliance is ours, for the nav tab that links straight to it.
  [['own-alliance'], { alliance_id: ALLIANCE.ours, name: 'HELLBOUND', code: 'CBFW' }],

  // Our alliance's Overview: the duel days and the fortnight's events, as the
  // two reads return them (features/alliance/overview.ts).
  [
    ['alliance-overview', 'duel', ALLIANCE.ours, OVERVIEW_WINDOW.fromDay],
    [1, 2, 3, 4, 5, 6].map((back) => ({
      game_day: ago(60 * 24 * back).slice(0, 10),
      total: 41_000_000 + back * 3_700_000,
      members_counted: 84,
    })),
  ],
  [
    ['alliance-overview', 'events', OVERVIEW_WINDOW.from],
    [
      ...verdicts('frankie', 3, 61, 20, 0, { damage: 900_000_000 }),
      ...verdicts('capital_clash', 5, 38, 0, 46, { score: 1_200_000 }),
      ...verdicts('season_clash', 8, 52, 30, 2, {}),
    ],
  ],
  [['attendance-kinds-all'], ATTENDANCE_KINDS],

  // The Zombie Siege tab and the overview's siege row (one read for both). This
  // build has no `my-alliances`, so the tab asks under a null alliance and
  // server; the overview under ours.
  [['siege', 'day', null, null], SIEGE_DAY],
  [['siege', 'day', ALLIANCE.ours, null], SIEGE_DAY],
  [
    ['siege', 'reads', null],
    [
      { heldOn: '2026-12-10', capturedAt: '2026-12-10T16:23:00Z' },
      { heldOn: '2026-12-10', capturedAt: '2026-12-10T16:11:00Z' },
      { heldOn: '2026-11-05', capturedAt: '2026-11-05T14:02:00Z' },
    ],
  ],
  [['siege', 'time', null, '2026-12-10'], { startsAt: '2026-12-10T15:30:00Z', endsAt: null }],

  // Settings › Operations › Discord, Messages tab (0410): every message the
  // catalogue offers, one already worded, and the preview of each as it
  // first opens. No `my-alliances` here either: asked under null.
  [['discord-message-catalog', null], DISCORD_CATALOG],
  [['discord-message-settings', null], [DISCORD_DEPARTURES]],
  [
    ['discord-message-preview', null, 'notices', DISCORD_EMPTY_DRAFT, null],
    {
      embeds: [
        {
          title: 'Bear hunt tonight',
          description:
            'Gather at 20:00 UTC by the north gate. Bring your best marchers.\n\n[Read it on the dashboard](https://cbfw.us/#/notices/1)',
        },
      ],
      allowed_mentions: { parse: [] },
    },
  ],
  [
    [
      'discord-message-preview',
      null,
      'departures',
      {
        title: '👋 {name} left',
        body: '{name} ({alliance}) · {power} power\n\n{body}',
        roles: ['300000000000000001'],
        everyone: false,
        color: '#e74c3c',
        username: 'Roster',
        avatar: '',
      },
      null,
    ],
    {
      content: '<@&300000000000000001> 👋 Ann left',
      embeds: [
        {
          title: '👋 Ann left',
          description:
            'Ann (Alpha) · 41,200,000 power\n\n**Ann** is no longer in the alliance roster.\nLast seen in Alpha: 2026-12-20 18:04Z\nPower at the time: 41,200,000',
          color: 15158332,
        },
      ],
      allowed_mentions: { parse: [], roles: ['300000000000000001'] },
      username: 'Roster',
    },
  ],

  // Sheets (0402). No `my-alliances` here either: listed under null.
  [['sheets', 'list', null], SHEETS],
  // The Text studio's saved texts (0416): two, as an officer would keep them.
  [
    ['textSnippets', null],
    [
      {
        snippetId: '41400000-0000-4000-8000-000000000001',
        name: 'Recruiting',
        body: '<align=center><size=36><color=#ff7e30><b>CBFW is recruiting</b></color></size>\nActive, friendly, top 3 on 580</align>',
        updatedAt: '2026-12-20T10:00:00Z',
      },
      {
        snippetId: '41400000-0000-4000-8000-000000000002',
        name: 'Rules',
        body: '<b>1.</b> No attacking allies\n<b>2.</b> <color=red>Shield</color> before Zombie Siege',
        updatedAt: '2026-12-19T10:00:00Z',
      },
    ],
  ],
  [['sheets', 'columns', SHEET.migration], SHEET_COLUMNS.migration],
  [['sheets', 'columns', SHEET.checklist], SHEET_COLUMNS.checklist],
  [['sheets', 'rows', SHEET.migration], MIGRATION_ROWS],
  [['sheets', 'rows', SHEET.checklist], CHECKLIST_ROWS],

  // Trade Shop war teams (0393). No `my-alliances` here either: asked under null.
  [
    ['tradeWar', 'mine', SESSION.userId],
    [{ playerId: PLAYER.shane, gameUid: 958_000_000_101, name: 'Shane' }],
  ],
  [
    ['tradeWar', 'absences', null, TRADE_TODAY],
    [
      { playerId: PLAYER.shane, warDate: TRADE_MONDAY, setByName: 'Shane' },
      { playerId: 'trade-4', warDate: TRADE_MONDAY, setByName: 'Ember' },
      { playerId: 'trade-11', warDate: TRADE_MONDAY, setByName: 'Mira' },
    ],
  ],
  [['tradeWar', 'candidates', null], TRADE_CANDIDATES],
  [
    ['tradeWar', 'plans', null, 1],
    [
      tradePlan('trade-plan-1', 1, 'Monday', true),
      tradePlan('trade-plan-1b', 1, 'Monday, fewer at home', false),
    ],
  ],
  [['tradeWar', 'plans', null, 2], []],
  [['tradeWar', 'plans', null, 3], [tradePlan('trade-plan-3', 3, 'Friday draft', false)]],
  [['tradeWar', 'detail', 'trade-plan-1'], TRADE_MONDAY_PLAN],
  [
    ['tradeWar', 'detail', 'trade-plan-3'],
    { version: 1, draft: { teams: [], seats: [] }, names: new Map() },
  ],
  [
    ['siege', 'online', null, '2026-12-10T15:00:00.000Z', '2026-12-10T17:00:00.000Z'],
    SIEGE_DAY.members.map((member, index) => ({
      player_id: member.playerId,
      hours: index % 3 === 2 ? { '2026-12-10': 1 << 9 } : { '2026-12-10': 1 << 16 },
    })),
  ],

  ...CAPTURE_PLAN_FIXTURES,

  // One alliance's trends. The board readings come in PAIRS — a server board and
  // a cross-server board three minutes apart, same power, different rank — which
  // is the shape 0081 exists for and the only way to see the two rank lines
  // separate rather than sawtooth.
  [
    ['alliance-trends', ALLIANCE.ours],
    {
      board: [0, 1, 2, 3, 4].flatMap((step) => {
        const at = 60 * 24 * (5 - step);
        return [
          {
            captured_at: ago(at),
            server_id: 580,
            power: 17_500_000_000 + step * 90_000_000,
            rank: step < 2 ? 2 : 1,
            member_count: 94,
            board_scope: 'server',
            board_size: 39,
          },
          {
            captured_at: ago(at - 3),
            server_id: 580,
            power: 17_500_000_000 + step * 90_000_000,
            rank: 9 - step,
            member_count: 94,
            board_scope: 'cross_server',
            board_size: 100,
          },
        ];
      }),
      // Six complete captures over ten days, each carrying its tower levels
      // (0342), so the counted level and the start date below have something
      // to act on: a few members cross 30 and one crosses 35 along the way.
      roster: [0, 1, 2, 3, 4, 5].map((step) => {
        const levels = ROSTER.map((_, index) =>
          Math.min(36, 26 + (index % 9) + (step > 2 ? 1 : 0)),
        );
        return {
          captured_at: ago(60 * 24 * 2 * (5 - step)),
          observed_members: levels.length,
          expected_members: levels.length,
          snapshot_complete: true,
          total_power: 17_000_000_000 + step * 150_000_000,
          avg_power: 180_000_000 + step * 1_600_000,
          median_power: 150_000_000 + step * 1_200_000,
          avg_hq_level: levels.reduce((sum, level) => sum + level, 0) / levels.length,
          members_at_hq35: levels.filter((level) => level >= 35).length,
          hq_levels: levels,
          officers: 6,
        };
      }),
      daily: [],
    },
  ],
  // The alliance page's setting, deliberately NOT the defaults: level 30 and a
  // start four days back, so this build shows both doing something. The admin
  // key is the Settings form's own copy.
  [['alliance-trends-setting'], { towerLevel: 30, since: ago(60 * 24 * 4).slice(0, 10) }],
  [['alliance-trends-setting-admin'], { towerLevel: 30, since: ago(60 * 24 * 4).slice(0, 10) }],

  // Against the server, which lives under Activity. Two alliances with five
  // readings each, so the table and the comparison chart both draw.
  [
    ['alliance-compare', 580],
    [
      {
        alliance_id: ALLIANCE.ours,
        name: 'HELLBOUND',
        code: 'CBFW',
        is_own: true,
        member_count: 93,
        readings: 5,
        power_first: 17_500_000_000,
        power_last: 17_860_000_000,
        power_growth: 360_000_000,
        power_growth_pct: 2.06,
        rank_climb: 1,
        rank_first: 2,
        rank_last: 1,
        span_days: 4,
      },
      {
        alliance_id: ALLIANCE.rival,
        name: 'Rivals',
        code: 'RVL',
        is_own: false,
        member_count: 88,
        readings: 5,
        power_first: 17_600_000_000,
        power_last: 17_700_000_000,
        power_growth: 100_000_000,
        power_growth_pct: 0.57,
        rank_climb: -1,
        rank_first: 1,
        rank_last: 2,
        span_days: 4,
      },
    ],
  ],
  [
    ['alliance-history', 580, [ALLIANCE.ours, ALLIANCE.rival].sort()],
    [0, 1, 2, 3, 4].flatMap((step) => [
      {
        alliance_id: ALLIANCE.ours,
        captured_at: ago(60 * 24 * (5 - step)),
        power: 17_500_000_000 + step * 90_000_000,
        name: 'HELLBOUND',
        is_own: true,
      },
      {
        alliance_id: ALLIANCE.rival,
        captured_at: ago(60 * 24 * (5 - step)),
        power: 17_600_000_000 + step * 25_000_000,
        name: 'Rivals',
        is_own: false,
      },
    ]),
  ],

  // The two boards. Enough rows to put the pager on screen (22 unpinned at 20
  // a page), a pinned one above them, and a mix of read and unread — the three
  // things about a board list that can only be judged by looking at it.
  [['board', 'guides', 1, ALL_POSTS], guideBoard(1)],
  [['board', 'guides', 2, ALL_POSTS], guideBoard(2)],
  [['board', 'announcements', 1, ALL_POSTS], noticeBoard()],
  // The shelf, with two guides on it — so the Archived tab shows its badge and
  // its Restore button rather than an empty list.
  [
    ['board', 'guides', 1, { ...ALL_POSTS, status: 'archived' }],
    {
      ...guideBoard(1),
      pinned: [],
      posts: guideBoard(1)
        .posts.slice(0, 2)
        .map((post) => ({ ...post, archivedAt: ago(60 * 24 * 2) })),
      total: 2,
      pageCount: 1,
    },
  ],
  // The server guide (0462). `#/server-guide`; a member sees no draft.
  [['server-guides', 1, ALL_SERVER_GUIDES], serverGuideBoard()],
  [
    ['server-guides', 1, { ...ALL_SERVER_GUIDES, status: 'archived' }],
    { ...serverGuideBoard(), posts: [], total: 0 },
  ],
  ...SERVER_GUIDES.map(
    (row) => [['server-guide', row.server_guide_id], row] as [unknown[], unknown],
  ),
  [['post-categories', 'guides'], GUIDE_CATEGORIES],
  [['post-categories', 'notices'], NOTICE_CATEGORIES],
  // A guide open in the editor (`#/guides/<id>/edit`).
  [
    ['guide-editable', '33333333-3333-4333-8333-333333333399'],
    {
      guide_id: '33333333-3333-4333-8333-333333333399',
      title: 'Start here — what this dashboard is',
      body: ['## What this is', '', 'Everything left of the Guides tab is **observed**.'].join(
        '\n',
      ),
      category_id: GUIDE_CATEGORIES[0]?.id ?? null,
      pinned: true,
      channels: [],
      published_at: ago(60 * 24 * 30),
    },
  ],

  // One post open, so the reader — the body through the safe markup subset, the
  // author line, the back link — can be looked at as well as the list.
  [
    ['post', 'guides', '33333333-3333-4333-8333-333333333399'],
    {
      post: {
        ...guideBoard(1).pinned[0],
        body: [
          '## What this is',
          '',
          'Everything left of the Guides tab is **observed** — the collector saw it in the',
          'game and wrote it down. This tab is the part people *wrote*.',
          '',
          '- Bullets work',
          '  - and nest one level',
          '- `code` too, and 🔥 emoji are just characters',
          '',
          'Links are allowlisted to http(s): https://example.invalid',
          '',
          '![a hero line-up](http://127.0.0.1:54321/storage/v1/object/public/post-images/u/1.png)',
          '',
          'An image from anywhere else stays text:',
          '![nope](https://example.invalid/tracker.png)',
        ].join('\n'),
      },
      author: AUTHORS[PLAYER.shane],
    },
  ],
];

/** The game data browser (0343): two small tables shaped like the client's,
 * so the list, the grid, the row drawer and the name search all draw. The
 * real dump has ~470 tables and the biggest 10,900 rows; this is the shape,
 * not the scale. */
const GAME_TABLE_METAS = [
  {
    name: 'gift',
    client_version: '1645,22513,4220438827',
    columns: ['id', 'name', 'good_id', 'show_type', 'order', 'chat_text'],
    loc_columns: ['name', 'chat_text'],
    row_count: 2,
    chunk_count: 1,
    byte_size: 240,
    dumped_at: ago(3),
  },
  {
    name: 'goods',
    client_version: '1645,22513,4220438827',
    columns: ['id', 'name', 'icon', 'description', 'type', 'lv', 'color', 'use', 'unused'],
    loc_columns: ['name', 'description'],
    row_count: 4,
    chunk_count: 1,
    byte_size: 980,
    dumped_at: ago(3),
  },
  {
    name: 'skill',
    client_version: '1645,22513,4220438827',
    columns: ['id', 'type', 'level', 'name', 'des'],
    loc_columns: ['name', 'des'],
    row_count: 2527,
    chunk_count: 3,
    byte_size: 4_490_000,
    dumped_at: ago(3),
  },
];
const GAME_GOODS_ROWS = {
  '230101': {
    id: 230101,
    name: '300101',
    icon: 'item_book_orange',
    description: '300102',
    type: 7,
    lv: 1,
    color: 5,
    use: [{ kind: 'exp', amount: 5000 }],
    unused: null,
  },
  '230102': {
    id: 230102,
    name: '300103',
    icon: 'item_book_purple',
    description: '300104',
    type: 7,
    lv: 1,
    color: 4,
    use: [{ kind: 'exp', amount: 1000 }],
    unused: null,
  },
  '300003': {
    id: 300003,
    name: '300105',
    icon: 'item_chip_001',
    description: '300106',
    type: 12,
    lv: 0,
    color: 3,
    use: null,
    unused: null,
  },
  '300004': {
    id: 300004,
    name: '300199',
    icon: 'item_chip_002',
    description: '',
    type: 12,
    lv: 0,
    color: 3,
    use: { note: 'a nested table with a very long value that the grid clips to one line of text' },
    unused: null,
  },
};
FIXTURES.push(
  [['game-tables'], GAME_TABLE_METAS],
  [
    ['game-table', 'goods'],
    {
      meta: GAME_TABLE_METAS[1],
      rows: Object.entries(GAME_GOODS_ROWS).map(([id, values]) => ({ id, values })),
      strings: {
        en: {
          '300101': 'Orange Skill Book',
          '300102': 'Grants 5,000 hero EXP.',
          '300103': 'Purple Skill Book',
          '300104': 'Grants 1,000 hero EXP.',
          '300105': 'Vehicle Chip (Rare)',
          '300106': 'Fits a mod vehicle slot.',
        },
        ko: {
          '300101': '오렌지 스킬북',
          '300102': '영웅 EXP 5,000을 얻습니다.',
          '300103': '퍼플 스킬북',
          '300105': '차량 칩 (레어)',
        },
      },
    },
  ],
  [
    ['game-table', 'gift'],
    {
      meta: GAME_TABLE_METAS[0],
      rows: [
        {
          id: '1',
          values: {
            id: 1,
            name: '610001',
            good_id: 230101,
            show_type: 1,
            order: 1,
            chat_text: '610002',
          },
        },
        {
          id: '2',
          values: {
            id: 2,
            name: '610003',
            good_id: 300003,
            show_type: 2,
            order: 2,
            chat_text: null,
          },
        },
      ],
      strings: {
        en: { '610001': 'Starter Gift', '610002': '{0} sent a gift!', '610003': 'Chip Gift' },
        ko: { '610001': '스타터 선물', '610003': '칩 선물' },
      },
    },
  ],
  [
    ['game-names', 'book'],
    [
      {
        table_name: 'goods',
        row_id: '230101',
        name_en: 'Orange Skill Book',
        name_ko: '오렌지 스킬북',
      },
      {
        table_name: 'goods',
        row_id: '230102',
        name_en: 'Purple Skill Book',
        name_ko: '퍼플 스킬북',
      },
    ],
  ],
);

// Settings › Shared › Site values and Operations › Change history (0347): one
// value changed from its default, one left alone, the whole 565-588 group plus
// a stranger, and a short history with one row of each kind an admin meets.
FIXTURES.push(
  [
    ['app_settings', 'site'],
    new Map([
      [
        'site.calendar_default_shown',
        {
          value: ['major', 'recurring', 'season', 'event', 'pass'],
          updatedAt: ago(60 * 5),
          updatedBy: '33333333-3333-4333-8333-333333333301',
        },
      ],
    ]),
  ],
  [
    ['servers', 'all-for-settings'],
    [
      ...Array.from({ length: 24 }, (_, i) => ({ server_id: 565 + i, is_tracked: true })),
      { server_id: 629, is_tracked: false },
    ],
  ],
  [['servers', 'tracked'], Array.from({ length: 24 }, (_, i) => 565 + i)],
  [
    ['settings-history', 'names'],
    new Map([
      ['33333333-3333-4333-8333-333333333301', 'you'],
      ['33333333-3333-4333-8333-333333333302', 'Officer Kim'],
    ]),
  ],
  [
    ['settings-history', 'all'],
    [
      {
        history_id: 4,
        source: 'app_settings',
        alliance_id: null,
        item: 'site.calendar_default_shown',
        old_value: null,
        new_value: ['major', 'recurring', 'season', 'event', 'pass'],
        changed_by: '33333333-3333-4333-8333-333333333301',
        changed_at: ago(60 * 5),
      },
      {
        history_id: 3,
        source: 'tab_visibility',
        alliance_id: null,
        item: 'calendar:member',
        old_value: null,
        new_value: false,
        changed_by: '33333333-3333-4333-8333-333333333302',
        changed_at: ago(60 * 26),
      },
      {
        history_id: 2,
        source: 'servers',
        alliance_id: null,
        item: '629',
        old_value: null,
        new_value: false,
        changed_by: null,
        changed_at: ago(60 * 50),
      },
      {
        history_id: 1,
        source: 'role_permissions',
        alliance_id: null,
        item: 'officer:giftcodes.manage',
        old_value: false,
        new_value: true,
        changed_by: '33333333-3333-4333-8333-333333333301',
        changed_at: ago(60 * 24 * 3),
      },
    ],
  ],
);

// One notice opened on its own page, with a comment in Korean, so the
// Translate controls (0349) can be looked at. The function itself is not
// reachable here: pressing Translate shows the "did not come back" message.
FIXTURES.push(
  [
    ['post', 'announcements', '44444444-4444-4444-8444-444444444401'],
    {
      post: {
        id: '44444444-4444-4444-8444-444444444401',
        title: 'Rally times this week',
        body: 'Capital Clash starts Saturday 20:00 server time. Gather at #580[X:509 Y:391].',
        pinned: true,
        liveAt: ago(60 * 6),
        createdAt: ago(60 * 6),
        updatedAt: ago(60 * 6),
        createdBy: '33333333-3333-4333-8333-333333333301',
        tag: 'member',
        categoryId: '44444444-4444-4444-8444-4444444c0002',
        archivedAt: null,
      },
      author: 'you',
    },
  ],
  [
    ['comments', 'announcements', '44444444-4444-4444-8444-444444444401'],
    {
      threads: [
        {
          comment: {
            id: '55555555-5555-4555-8555-555555555501',
            parentId: null,
            authorId: '33333333-3333-4333-8333-333333333302',
            body: '토요일에 참석할게요!',
            createdAt: ago(60 * 2),
            updatedAt: ago(60 * 2),
            deletedAt: null,
          },
          replies: [],
        },
      ],
      authors: { '33333333-3333-4333-8333-333333333302': 'Officer Kim' },
      viewerId: '33333333-3333-4333-8333-333333333301',
      liveCount: 1,
    },
  ],
  [
    ['board-neighbours', 'announcements', '44444444-4444-4444-8444-444444444401', false],
    { newer: null, older: null },
  ],
);

// A rank table posted from Rank Rebuild (2026-12-02), so the notice markup's
// table can be looked at: built by the real generator from a handful of rows.
const rankNoticeRow = (
  name: string,
  tier: string | null,
  previous: string | null,
  score: number | null,
  change: number | null,
  why: string,
  belowMinimum = false,
): ReportRow => ({
  player_id: name.toLowerCase(),
  name,
  donation_total: score === null ? null : Math.round(score * 11_000),
  duel_total: score === null ? null : Math.round(score * 150_000),
  power_growth: score === null ? null : (score - 50) / 20,
  activity_score: score,
  offline_hours: why.startsWith('offline') ? 52 : 0,
  tier,
  tier_reason: why,
  below_minimum: belowMinimum,
  minimum_missed: belowMinimum ? 'donation' : null,
  lab_level: null,
  lab_adjustment: null,
  duel_scoring: 'points',
  duel_days_met: null,
  duel_days_read: null,
  measured_share: 1,
  computed_at: ago(60 * 24 * 2),
  previous_tier: previous,
  tier_order: tier === null ? null : Number(tier.slice(1)),
  previous_tier_order: previous === null ? null : Number(previous.slice(1)),
  score_change: change,
  why,
});
const RANK_TABLE_NOTICE = rankNotice(
  {
    start: new Date(Date.parse('2026-11-16T02:00:00Z')),
    end: new Date(Date.parse('2026-11-30T02:00:00Z')),
  },
  [
    rankNoticeRow('Mira', 'R3', 'R2', 81.0, 12.3, 'score'),
    rankNoticeRow('Ava', 'R3', 'R3', 90.1, 0.4, 'score'),
    rankNoticeRow('Kova', 'R2', 'R2', 55.2, -3.1, 'score'),
    rankNoticeRow('Shane', 'R1', 'R2', 22.4, -30.9, 'under weekly donation', true),
    rankNoticeRow('Dex', 'R1', 'R1', null, null, 'offline 52h'),
    rankNoticeRow('Blake', null, null, 74.0, null, 'officer — measured, not ranked'),
  ],
);
FIXTURES.push([
  ['post', 'announcements', '44444444-4444-4444-8444-444444444402'],
  {
    post: {
      id: '44444444-4444-4444-8444-444444444402',
      title: RANK_TABLE_NOTICE.title,
      body: RANK_TABLE_NOTICE.body,
      pinned: false,
      liveAt: ago(60),
      createdAt: ago(60),
      updatedAt: ago(60),
      createdBy: '33333333-3333-4333-8333-333333333301',
      tag: 'member',
      categoryId: null,
      archivedAt: null,
    },
    author: 'you',
  },
]);

// Settings › Operations › Discord (one screen since 2026-12-21), keyed by the
// alliance like the screen's own queries. Two webhooks; one message of each
// state the list names — posting, picked but off, on with no channel, off —
// and treasure spots picked down to two servers (2026-12-12), so the server
// ticks have something to show. The log has one of each status.
FIXTURES.push(
  [
    ['discord-channels', null],
    [
      {
        channel: 'reports',
        webhook_url: 'https://discord.com/api/webhooks/0/fixture',
        enabled: true,
        language: null,
        last_delivered_at: ago(30),
        last_error: null,
      },
      {
        channel: 'season4',
        webhook_url: 'https://discord.com/api/webhooks/1/fixture',
        enabled: true,
        language: null,
        last_delivered_at: ago(5),
        last_error: null,
      },
      {
        channel: 'old-alerts',
        webhook_url: 'https://discord.com/api/webhooks/2/fixture',
        enabled: false,
        language: null,
        last_delivered_at: null,
        last_error: 'HTTP 404: Unknown Webhook',
      },
      {
        channel: 'alerts-ko',
        webhook_url: 'https://discord.com/api/webhooks/3/fixture',
        enabled: true,
        language: 'ko',
        last_delivered_at: ago(39),
        last_error: null,
      },
      {
        channel: 'alerts-fr',
        webhook_url: 'https://discord.com/api/webhooks/4/fixture',
        enabled: true,
        language: 'fr',
        last_delivered_at: null,
        last_error: null,
      },
    ],
  ],
  [
    ['discord-routing', null],
    {
      notices: { channel: 'reports', enabled: true },
      departures: { channel: 'reports', enabled: true },
      rank_period: { channel: 'reports', enabled: true },
      shield_alert: { channel: 'season4', enabled: false },
      new_signup: { channel: '', enabled: true },
      treasure_spots: { channel: 'season4', enabled: true, servers: [579, 580] },
    },
  ],
  [
    ['discord-outbox', null],
    [
      {
        notification_id: 3,
        channel: 'season4',
        event: 'treasure_spots',
        language: null,
        title: 'Large Treasure Spots on #580',
        created_at: ago(2),
        delivered_at: null,
        attempts: 0,
        last_error: null,
      },
      {
        notification_id: 2,
        channel: 'old-alerts',
        event: 'departures',
        language: null,
        title: 'Member left the alliance',
        created_at: ago(90),
        delivered_at: null,
        attempts: 5,
        last_error: 'HTTP 404: Unknown Webhook',
      },
      {
        notification_id: 4,
        channel: 'alerts-ko',
        event: 'rank_period',
        language: 'ko',
        title: '랭크 기간 결과',
        created_at: ago(40),
        delivered_at: ago(39),
        attempts: 1,
        last_error: null,
      },
      {
        notification_id: 1,
        channel: 'reports',
        event: 'rank_period',
        language: null,
        title: 'Rank period built',
        created_at: ago(40),
        delivered_at: ago(39),
        attempts: 1,
        last_error: null,
      },
    ],
  ],
);

// Settings › Discord (0411): the alliance's server as the bot read it — roles
// to pick by name, channels under their categories, and the Discord channel
// each of the two webhooks above posts into. Asked a minute ago, so opening a
// picker does not ask again.
FIXTURES.push([
  ['discord-directory', null],
  {
    bot: true,
    guild: { id: '411000000000000100', name: 'CBFW Discord' },
    roles: [
      {
        id: '411000000000000305',
        name: 'R5',
        color: 15844367,
        position: 6,
        managed: false,
        mentionable: true,
      },
      {
        id: '411000000000000304',
        name: 'R4',
        color: 15158332,
        position: 5,
        managed: false,
        mentionable: true,
      },
      {
        id: '411000000000000303',
        name: 'darkwar',
        color: 0,
        position: 4,
        managed: true,
        mentionable: false,
      },
      {
        id: '411000000000000302',
        name: 'Kill-day squad',
        color: 3447003,
        position: 3,
        managed: false,
        mentionable: true,
      },
      {
        id: '411000000000000301',
        name: 'Member',
        color: 0,
        position: 1,
        managed: false,
        mentionable: false,
      },
    ],
    channels: [
      { id: '411000000000000210', name: 'announcements', type: 5, parent_id: null, position: 0 },
      { id: '411000000000000200', name: 'ALERTS', type: 4, parent_id: null, position: 1 },
      {
        id: '411000000000000201',
        name: 'reports',
        type: 0,
        parent_id: '411000000000000200',
        position: 2,
      },
      {
        id: '411000000000000202',
        name: 'kill-day',
        type: 0,
        parent_id: '411000000000000200',
        position: 3,
      },
      { id: '411000000000000220', name: 'SEASON 4', type: 4, parent_id: null, position: 4 },
      {
        id: '411000000000000221',
        name: 'season-4-chat',
        type: 0,
        parent_id: '411000000000000220',
        position: 5,
      },
      {
        id: '411000000000000222',
        name: 'treasure',
        type: 0,
        parent_id: '411000000000000220',
        position: 6,
      },
    ],
    webhooks: { reports: '411000000000000201', season4: '411000000000000222' },
    problem: null,
    error: null,
    asked_at: ago(1),
    read_at: ago(1),
    pending: false,
    invite_url:
      'https://discord.com/oauth2/authorize?client_id=411000000000000001&scope=bot%20applications.commands&permissions=536937472&guild_id=411000000000000100&disable_guild_select=true',
    creates: [],
  },
]);

// Settings › Access › Discord tags (0437): one account linked by an admin, one
// that connected its own Discord, one still to do; and two members with no
// account (0440).
FIXTURES.push([
  ['discord-tags', null],
  {
    accounts: [
      {
        user_id: '33333333-3333-4333-8333-333333333301',
        name: 'Shane',
        email: 'you@example.com',
        characters: ['Shane'],
        discord_id: '436000000000000001',
        discord_name: 'shane',
        source: 'own',
      },
      {
        user_id: '33333333-3333-4333-8333-333333333302',
        name: 'Mira',
        email: 'mira@example.com',
        characters: ['Mira', 'Mira farm'],
        discord_id: '436000000000000002',
        discord_name: 'Mira | CBFW',
        source: 'admin',
      },
      {
        user_id: '33333333-3333-4333-8333-333333333303',
        name: null,
        email: 'newcomer@example.com',
        characters: [],
        discord_id: null,
        discord_name: null,
        source: null,
      },
    ],
    characters: [
      {
        player_id: '33333333-3333-4333-8333-333333333311',
        name: 'Gamer Only',
        discord_id: null,
        discord_name: null,
      },
      {
        player_id: '33333333-3333-4333-8333-333333333312',
        name: 'Mira alt',
        discord_id: '436000000000000002',
        discord_name: 'Mira | CBFW',
      },
    ],
    members: [
      { id: '436000000000000002', name: 'Mira | CBFW', username: 'mira.dw' },
      { id: '436000000000000003', name: 'Newcomer', username: 'newcomer' },
      { id: '436000000000000001', name: 'shane', username: 'shane' },
    ],
    read_at: ago(5),
    error: null,
    pending: false,
  },
]);

// Other dev screens use fixtures scoped to a null active alliance. Only the
// radar demo starts with the officer's current alliance selected.
if (
  globalThis.location?.hash.startsWith('#/kill-day') &&
  (SESSION.role === 'admin' || SESSION.role === 'officer')
) {
  // Align the initial selection before mount. A switch invalidates every
  // query, including the pinned session, in this offline demo.
  setActiveAlliance(ALLIANCE.ours);
  FIXTURES.push([
    ['my-alliances', SESSION.userId],
    [
      {
        alliance_id: ALLIANCE.ours,
        code: 'DEMO',
        name: 'Demo',
        server_id: 580,
        role: SESSION.role,
      },
    ],
  ]);
}
