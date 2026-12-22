// The first-visit guides (2026-12-04): a short walk through the frame on a
// member's first visit, and one per screen the first time it is opened.
//
// Each step points at a REAL element: the guide dims the page, cuts a hole
// around that element and puts its card beside it. It used to be a card in the
// content flow that described things somewhere else on the screen ("the menu
// on the left", "the strip under the top bar"), and one of those descriptions
// had gone out of date without anybody noticing, because nothing tied the
// words to the thing.
//
// What ties them now is the `data-tour` attribute. A step names one or more
// anchors; the element carrying `data-tour="<anchor>"` is what gets
// highlighted. `tour.test.ts` checks that every anchor named here is written on
// some element in the source, so renaming or deleting the element fails a test
// instead of quietly dropping a step.
//
// Pure functions and data only; `components/shell/Tour.tsx` draws it.

import { type Route, inEventsHub, isRankingRoute } from './route';

export interface TourStep {
  /** The `data-tour` values to highlight, in order of preference: the first
   * one on screen wins. The menu, for instance, is the sidebar on a wide
   * screen and the menu button on a phone, where the sidebar is a closed
   * drawer. A step none of whose anchors is on screen is left out. */
  anchor: readonly string[];
  title: string;
  body: string;
}

export interface Guide {
  /** What "seen" is stored under. Never reuse one for a different screen. */
  id: string;
  /** Raise it when the guide changes enough that readers should see it again. */
  version: number;
  steps: readonly TourStep[];
}

/** The frame around every screen: shown once, before the first screen's own. */
export const SHELL_GUIDE: Guide = {
  id: 'shell',
  version: 2,
  steps: [
    {
      anchor: ['nav', 'menu-button'],
      title: 'The menu',
      body: 'Every screen is in the menu: Home, your alliance, Tools, Guides and Map. An entry with several screens unfolds to list them when you open it. On a phone, the menu opens from the ☰ button.',
    },
    {
      // Whoever may read the rankings: the box finds people too (0366).
      anchor: ['find-people'],
      title: 'Find a screen, player or alliance',
      body: 'Press Ctrl K (⌘ K on a Mac), or this box, and type the name of a screen, a player or an alliance to go straight there. A player is found by an old name or a game UID too.',
    },
    {
      // A community account reads no players: screens only.
      anchor: ['find'],
      title: 'Jump to any screen',
      body: 'Press Ctrl K (⌘ K on a Mac), or this box, and type the name of a screen to go straight there.',
    },
    {
      anchor: ['status'],
      title: 'Game time at a glance',
      body: "The server's clock, the current season, and the next event your alliance has on, counting down.",
    },
    {
      anchor: ['sync'],
      title: 'Is data still arriving?',
      body: 'Real-time sync means the collector is sending data now. If it says stopped, every figure is as of the last time it checked in; point at it to see when.',
    },
    {
      anchor: ['language', 'more'],
      title: 'Your language',
      body: "The site speaks nine languages. Names of the game's events and features, such as Black Gold or Hive, stay in English.",
    },
    {
      anchor: ['guide-button', 'more'],
      title: 'A guide on every screen',
      body: 'The first time you open a screen, a short guide like this one points out what matters on it. Press ? to see the guide for the screen you are on again; on a phone it is in the ⋯ menu.',
    },
  ],
};

// ----------------------------------------------------------------- screens
//
// Only what a newcomer needs on each screen: two to five steps, in the order
// the screen draws them. A step whose element a reader does not get (an
// officer's control, a panel that needs data) is left out for that reader.

/** Steps more than one screen shares, written once so they read the same. */
const TABLE_SEARCH: TourStep = {
  anchor: ['table-search'],
  title: 'Find someone',
  body: 'Type part of a name to narrow the list. Once you have starred some with ☆, the ★ button shows only those.',
};

const SERVER_FILTER: TourStep = {
  anchor: ['server-filter'],
  title: 'One server at a time',
  body: 'Pick a server to see only its entries; All brings everyone back.',
};

const BY_EVENT: TourStep = {
  anchor: ['board-by-event'],
  title: 'By event',
  body: 'One row per event on record, with how many members took part.',
};

/** The strip above every alliance event screen: once, not once per screen. */
export const EVENTS_STRIP_GUIDE: Guide = {
  id: 'events-strip',
  version: 1,
  steps: [
    {
      anchor: ['events-strip'],
      title: "The alliance's events",
      body: 'Black Gold, Frankie, the clashes and the season each have a screen of their own. Switch between them here.',
    },
  ],
};

/** The row above the three ranking boards. */
export const RANKING_BOARDS_GUIDE: Guide = {
  id: 'ranking-boards',
  version: 1,
  steps: [
    {
      anchor: ['ranking-boards'],
      title: 'Ranking boards',
      body: 'Alliances, players across the servers and, for members, the arena: each is a board of its own. Switch between them here.',
    },
  ],
};

const CLASH_STEPS: readonly TourStep[] = [
  BY_EVENT,
  {
    anchor: ['board-by-member'],
    title: 'By member',
    body: '✓ took part, ✗ was not there, and ? is not known, which never counts as an absence. Press a heading to sort; the note under the table says how each column is read.',
  },
];

/** One guide per screen, keyed by route. A screen with none simply has none:
 * the guide button then replays the frame's. */
export const PAGE_GUIDES: Partial<Record<Route, Guide>> = {
  home: {
    id: 'home',
    version: 1,
    steps: [
      {
        anchor: ['home-head'],
        title: 'Your character',
        body: 'The character linked to your account, and its server.',
      },
      {
        anchor: ['home-hive'],
        title: 'Your hive tile',
        body: "Where your base goes in the live hive plan. Copy coordinates puts it on your clipboard in the game's own form; See the plan shows the whole formation.",
      },
      {
        anchor: ['home-week'],
        title: 'Today and tomorrow',
        body: 'What is on today and tomorrow, in server time and yours. Black Gold names your team and your objective.',
      },
      {
        anchor: ['home-officers'],
        title: 'From your officers',
        body: 'Guides your officers pinned for everyone. Notices they pin sit at the top of this page.',
      },
    ],
  },
  members: {
    id: 'members',
    version: 1,
    steps: [
      {
        anchor: ['members-tabs'],
        title: 'Two rankings',
        body: "Last ranking is the last finished period, with each member's rank and score. This ranking · weekly is the period still running, from the weekly readings, for seeing where you stand before it ends.",
      },
      TABLE_SEARCH,
      {
        anchor: ['members-table'],
        title: 'The roster',
        body: "Press a column heading to sort by it. A name opens that member's page, and ☆ adds them to your favourites.",
      },
    ],
  },
  alliance: {
    id: 'alliance',
    version: 1,
    steps: [
      {
        anchor: ['alliance-head'],
        title: 'The alliance at a glance',
        body: 'Its server, power and other figures, and when it was last seen. ☆ beside the name keeps it in your favourites.',
      },
      {
        anchor: ['alliance-views'],
        title: 'Views',
        body: 'Members, Activity and the rest are views of this one alliance. Your own alliance opens on its Overview.',
      },
    ],
  },
  player: {
    id: 'player',
    version: 1,
    steps: [
      {
        anchor: ['player-head'],
        title: 'The player at a glance',
        body: 'Server, alliance, power, rank and when they were last seen. A known coordinate opens a small map; ☆ keeps the player in your favourites.',
      },
      {
        anchor: ['player-views'],
        title: 'Views',
        body: 'Growth comes first. Other views appear only when there is something to show, so a player we know little about has fewer.',
      },
      {
        anchor: ['player-growth'],
        title: 'Growth',
        body: 'Power over time, from every reading the collector has taken.',
      },
    ],
  },
  rankings: {
    id: 'rankings',
    version: 1,
    steps: [
      SERVER_FILTER,
      TABLE_SEARCH,
      {
        anchor: ['rankings-table'],
        title: 'Every alliance seen',
        body: "Ranked by power. A name opens the alliance's page; a server number opens that server's.",
      },
    ],
  },
  crossRankings: {
    id: 'crossRankings',
    version: 1,
    steps: [
      {
        anchor: ['cross-metric'],
        title: 'What to rank by',
        body: 'Power, kills, hero power and the rest are separate boards. Pick one; a name opens the player, a tag the alliance.',
      },
      SERVER_FILTER,
      TABLE_SEARCH,
    ],
  },
  arena: {
    id: 'arena',
    version: 1,
    steps: [
      {
        anchor: ['arena-leagues'],
        title: 'Leagues',
        body: 'One board per league, each saying how old its reading is.',
      },
      {
        anchor: ['lineup-legend'],
        title: 'Lineups',
        body: 'The key to the squad marks in each row: which mark is which troop type.',
      },
      TABLE_SEARCH,
    ],
  },
  map: {
    id: 'map',
    version: 1,
    steps: [
      {
        anchor: ['map-canvas'],
        title: 'The map',
        body: 'Each dot is a base seen in a sweep, coloured by its alliance. Drag to move, use the wheel or +/− to zoom, and click a base to copy its coordinate.',
      },
      {
        anchor: ['map-bar'],
        title: 'Modes and layers',
        body: 'Switch between the whole map, territory, the hive plan and plunder, and turn trucks, missions, treasure and shielded bases on or off.',
      },
      {
        anchor: ['map-server'],
        title: 'Which server',
        body: 'Choose the server here. Beside it: how many bases and alliances it has, and how old the last sweep is.',
      },
      {
        anchor: ['map-panels'],
        title: 'Side panel',
        body: 'Atlas ranks the alliances on this server; Trucks, Missions and Treasure list what is worth going for; Moves lists bases that moved.',
      },
      {
        anchor: ['map-filters'],
        title: 'Find a base',
        body: 'Search for a player, an alliance or an X:Y coordinate, and narrow the map by shield, HQ level and power.',
      },
    ],
  },
  hive: {
    id: 'hive',
    version: 1,
    steps: [
      {
        anchor: ['hive-mine'],
        title: 'Your tile',
        body: 'Where your base goes in this formation, as a coordinate. If it says your account is not linked, link your character under My account.',
      },
      {
        anchor: ['hive-picker'],
        title: 'Server and formation',
        body: 'Pick the server and the formation to look at.',
      },
      {
        anchor: ['hive-plan'],
        title: 'The plan',
        body: 'Every tile and who stands on it. Drag and zoom the picture; the list beside it says the same in words, and Copy the list puts it on your clipboard.',
      },
      {
        anchor: ['hive-tabs'],
        title: 'Planning',
        body: 'Plan is what members see. Draw the shape sets which tiles the formation uses, and Who goes where puts members on them.',
      },
    ],
  },
  blackMoney: {
    id: 'blackMoney',
    version: 1,
    steps: [
      {
        anchor: ['bg-map'],
        title: 'The battlefield',
        body: 'Open this for the map of the battlefield and what each objective is worth.',
      },
      {
        anchor: ['bg-plan'],
        title: 'Battle plan',
        body: 'Which team and objective you have in the next battle. Officers write the plan here.',
      },
      {
        anchor: ['bg-history'],
        title: 'Battles so far',
        body: 'Every battle with both teams. Press a team to see who was listed and who actually played.',
      },
    ],
  },
  frankie: {
    id: 'frankie',
    version: 1,
    steps: [
      BY_EVENT,
      {
        anchor: ['board-by-member'],
        title: 'By member',
        body: "Each member's damage to the boss in every event; ● marks someone who hit it in fewer than half. Press a heading to sort, and point at a figure for the exact number.",
      },
    ],
  },
  capitalClash: { id: 'capitalClash', version: 1, steps: CLASH_STEPS },
  serverClash: { id: 'serverClash', version: 1, steps: CLASH_STEPS },
  participation: {
    id: 'participation',
    version: 1,
    steps: [
      {
        anchor: ['participation-views'],
        title: 'Report or record',
        body: 'Report shows who took part. Record attendance is where you mark it by hand.',
      },
      {
        anchor: ['participation-period'],
        title: 'Period',
        body: 'Choose the stretch to count: this season, the last one, a round, a week, or dates of your own.',
      },
      {
        anchor: ['participation-board'],
        title: 'Who took part',
        body: 'Every member against every event in that period. Daily, Events and Season events split it three ways; press a heading to sort.',
      },
    ],
  },
  alarms: {
    id: 'alarms',
    version: 1,
    steps: [
      {
        anchor: ['alarms-toolbar'],
        title: 'Your time zone',
        body: 'Times on this screen are in the zone chosen here, kept for this browser. Entries are added from here too.',
      },
      {
        anchor: ['alarms-list'],
        title: 'What is coming',
        body: 'Every event in the next 14 days and the Discord alarms set for it. Each chip says when an alarm goes out and whether it has been sent.',
      },
      {
        anchor: ['alarms-boards'],
        title: 'Boards',
        body: "A board sets which Discord channel an event's alarms go to and how long before it they fire. A change reaches entries filed after it.",
      },
    ],
  },
  season: {
    id: 'season',
    version: 1,
    steps: [
      {
        anchor: ['season-tabs'],
        title: "The season's boards",
        body: 'Buildings, Score and Force, one at a time.',
      },
      {
        anchor: ['season-board'],
        title: 'Reading the board',
        body: 'Read the note under the table: on Buildings a dash means the collector has not seen that building yet, not that it is unbuilt.',
      },
    ],
  },
  calendar: {
    id: 'calendar',
    version: 1,
    steps: [
      {
        anchor: ['calendar-controls'],
        title: 'Views and filters',
        body: 'Month, week, day or a list. The buttons beside them show or hide each kind of event.',
      },
      {
        anchor: ['calendar-legend'],
        title: 'Reading the bars',
        body: 'Each colour is a kind of event. Click a date to open that day, and an event for its details.',
      },
    ],
  },
  eventGuide: {
    id: 'eventGuide',
    version: 1,
    steps: [
      {
        anchor: ['guide-times'],
        title: 'Our next times',
        body: "The alliance's next siege, Frankie and Black Gold, as read from the game.",
      },
      {
        anchor: ['guide-tabs'],
        title: 'Sections',
        body: 'Now is what runs at this hour. The other tabs are the full lists: alliance events, Survival Preparedness and Alliance Duel.',
      },
      {
        anchor: ['guide-now'],
        title: 'What scores now',
        body: 'What Survival Preparedness scores in this slot. ★ marks the actions that score the most for what they cost.',
      },
    ],
  },
  shopValue: {
    id: 'shopValue',
    version: 1,
    steps: [
      {
        anchor: ['shop-tabs'],
        title: 'What to compare',
        body: 'Packs, the Ruby shop, and what each item is worth, which every figure here is built on.',
      },
      {
        anchor: ['shop-filters'],
        title: 'Narrow the list',
        body: 'Show one kind of pack, search by name, or set a price.',
      },
      {
        anchor: ['shop-table'],
        title: 'Value per dollar',
        body: "Press a heading to sort. Press a pack's name to see what is in it.",
      },
    ],
  },
  calculator: {
    id: 'calculator',
    version: 1,
    steps: [
      {
        anchor: ['calc-form'],
        title: 'What to work out',
        body: 'Pick a building, research or other upgrade and the levels to go from and to. Your buffs change the time and the cost.',
      },
      {
        anchor: ['calc-link'],
        title: 'Share it',
        body: 'The whole calculation is in the address. Copy link and send it, and the other person sees the same figures.',
      },
    ],
  },
  planner: {
    id: 'planner',
    version: 1,
    steps: [
      {
        anchor: ['planner-account'],
        title: 'Whose plan',
        body: 'Choose the character to plan for, or enter one by hand.',
      },
      {
        anchor: ['planner-settings'],
        title: 'Buffs and stock',
        body: 'The buffs you have on top of the base ones, and what you already hold. Every figure below counts them.',
      },
      {
        anchor: ['planner-goals'],
        title: 'What to raise',
        body: 'Pick buildings, research, heroes, the vehicle or pets and the level to reach, and save the plan under a name. What it takes appears below.',
      },
    ],
  },
  account: {
    id: 'account',
    version: 1,
    steps: [
      {
        anchor: ['account-tabs'],
        title: 'Your account',
        body: 'Your posts, comments, favourites and saved plans. My character links the game character this site shows as you; Manage account has your email, password and Gift Center key.',
      },
    ],
  },
  giftCodes: {
    id: 'giftCodes',
    version: 1,
    steps: [
      {
        anchor: ['gift-sender'],
        title: 'The sender',
        body: 'Whether the sender is running, and the switches that let it claim new codes by itself.',
      },
      {
        anchor: ['gift-add'],
        title: 'Add a code',
        body: 'Type a code exactly as the game gives it: letters, digits and case must match.',
      },
      {
        anchor: ['gift-codes'],
        title: 'Codes',
        body: 'Claim only queues a code for the roster; the sender then redeems it one member at a time, slowly.',
      },
      {
        anchor: ['gift-members'],
        title: 'Members',
        body: 'Who has which code. Leave someone out, or claim for just the members you select.',
      },
    ],
  },
  migration: {
    id: 'migration',
    version: 1,
    steps: [
      {
        anchor: ['migration-tabs'],
        title: 'Views',
        body: 'Servers is where it starts. The other tabs follow the movers, the candidates, the top boards and the seat rules.',
      },
    ],
  },
  overview: {
    id: 'overview',
    version: 1,
    steps: [
      {
        anchor: ['overview-head'],
        title: 'The alliance',
        body: "The alliance's own figures, the ones an admin chose to show here.",
      },
      {
        anchor: ['overview-servers'],
        title: 'Scanned servers',
        body: 'Every server the collector has read. Open one for its alliances and players.',
      },
    ],
  },
  admin: {
    id: 'admin',
    version: 1,
    steps: [
      {
        anchor: ['settings-search'],
        title: 'Find a setting',
        body: 'Type what you are looking for; only the settings you may change are listed.',
      },
      {
        anchor: ['settings-groups'],
        title: 'Groups',
        body: 'Settings are filed by what you came to do: access, the alliance, the display, operations, and what every alliance shares.',
      },
      {
        anchor: ['settings-sections'],
        title: 'Sections',
        body: 'The settings in this group, one screen each.',
      },
      {
        anchor: ['settings-view-as'],
        title: 'View as',
        body: 'See the site as another role does, to check what they can open. A banner on every screen brings you back.',
      },
    ],
  },
};

/** The guides a screen opens, in order: the strip above it, then its own. */
export function guidesFor(route: Route): Guide[] {
  const shared = inEventsHub(route)
    ? [EVENTS_STRIP_GUIDE]
    : isRankingRoute(route)
      ? [RANKING_BOARDS_GUIDE]
      : [];
  const own = PAGE_GUIDES[route];
  return own === undefined ? shared : [...shared, own];
}

/** Every guide, for the i18n key list and the anchor test. */
export function allGuides(): Guide[] {
  return [
    SHELL_GUIDE,
    EVENTS_STRIP_GUIDE,
    RANKING_BOARDS_GUIDE,
    ...new Set(Object.values(PAGE_GUIDES).filter((g): g is Guide => g !== undefined)),
  ];
}

// ----------------------------------------------------------------- seen

/** Which guides a reader has finished, at which version, and whether they
 * turned the automatic ones off.
 *
 * Kept in localStorage, per browser: a guide is a convenience, not state worth
 * a table. Storage can throw (private window, blocked site data); then the
 * copy in memory still keeps a guide from showing twice in one visit, and it
 * shows again next visit, which is the safe direction to fail. */
export interface Seen {
  off: boolean;
  done: Readonly<Record<string, number>>;
}

const KEY = 'dw-guides';
export const NOTHING_SEEN: Seen = { off: false, done: {} };

type Store = Pick<Storage, 'getItem' | 'setItem'>;

export function parseSeen(raw: string | null): Seen {
  if (raw === null) return NOTHING_SEEN;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return NOTHING_SEEN;
    const { off, done } = value as { off?: unknown; done?: unknown };
    const versions: Record<string, number> = {};
    if (typeof done === 'object' && done !== null) {
      for (const [id, version] of Object.entries(done)) {
        if (typeof version === 'number') versions[id] = version;
      }
    }
    return { off: off === true, done: versions };
  } catch {
    return NOTHING_SEEN;
  }
}

/** Whether the guide should open by itself. */
export function isDue(seen: Seen, guide: Guide): boolean {
  return !seen.off && (seen.done[guide.id] ?? 0) < guide.version;
}

export function markDone(seen: Seen, guide: Guide): Seen {
  return { ...seen, done: { ...seen.done, [guide.id]: guide.version } };
}

export function turnOff(seen: Seen): Seen {
  return { ...seen, off: true };
}

/** What opens on arriving at `route`, as runs of guides: the frame's alone
 * first if it is still due, then the screen's (its strip's and its own, as one
 * walk). Guides already done are left out, and so is an empty run. */
export function dueGuides(seen: Seen, route: Route): Guide[][] {
  return [[SHELL_GUIDE], guidesFor(route)]
    .map((run) => run.filter((guide) => isDue(seen, guide)))
    .filter((run) => run.length > 0);
}

let memory: Seen = NOTHING_SEEN;

function store(): Store | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readSeen(storage: Store | null = store()): Seen {
  let stored = NOTHING_SEEN;
  try {
    stored = parseSeen(storage?.getItem(KEY) ?? null);
  } catch {
    // Blocked storage reads as nothing seen; memory below still counts.
  }
  return {
    off: stored.off || memory.off,
    done: { ...stored.done, ...memory.done },
  };
}

export function writeSeen(seen: Seen, storage: Store | null = store()): void {
  memory = seen;
  try {
    storage?.setItem(KEY, JSON.stringify(seen));
  } catch {
    // The guide comes back next visit; nothing worse.
  }
}

/** For tests: forget what this page load has seen. */
export function resetSeenMemory(): void {
  memory = NOTHING_SEEN;
}

// ----------------------------------------------------------------- geometry

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

/** Whether an element's box can be highlighted: it has a size and is not off
 * to one side (a closed drawer sits at `translateX(-100%)`). Above or below
 * the viewport is fine; the guide scrolls it into view. */
export function isOnScreen(box: Box, viewport: Size): boolean {
  return box.width > 0 && box.height > 0 && box.left + box.width > 0 && box.left < viewport.width;
}

/** The part of `box` inside the viewport, grown by `pad` on every side and
 * kept `inset` from the edges, so the ring around a full-height sidebar is
 * still drawn. Null when nothing of it is in view. */
export function clipToViewport(box: Box, viewport: Size, pad = 6, inset = 2): Box | null {
  const left = Math.max(inset, box.left - pad);
  const top = Math.max(inset, box.top - pad);
  const right = Math.min(viewport.width - inset, box.left + box.width + pad);
  const bottom = Math.min(viewport.height - inset, box.top + box.height + pad);
  if (right <= left || bottom <= top) return null;
  return { left, top, width: right - left, height: bottom - top };
}

export type Side = 'below' | 'above' | 'right' | 'left' | 'over';

/** Where the card goes: beside the highlighted box on the first side with
 * room for it, and kept inside the viewport along that side. A tall box (the
 * sidebar) tries its right first; anything else tries below first. When no
 * side has room (the box fills the screen, or there is none) the card sits at
 * the bottom of the viewport, over the page. */
export function placeCard(
  anchor: Box | null,
  card: Size,
  viewport: Size,
  gap = 12,
  margin = 12,
): { left: number; top: number; side: Side } {
  const clampX = (x: number) => Math.max(margin, Math.min(x, viewport.width - card.width - margin));
  const clampY = (y: number) =>
    Math.max(margin, Math.min(y, viewport.height - card.height - margin));
  if (anchor !== null) {
    const right = anchor.left + anchor.width;
    const bottom = anchor.top + anchor.height;
    const centreX = clampX(anchor.left + anchor.width / 2 - card.width / 2);
    const centreY = clampY(anchor.top + anchor.height / 2 - card.height / 2);
    const sides: Record<Exclude<Side, 'over'>, { left: number; top: number; fits: boolean }> = {
      below: {
        left: centreX,
        top: bottom + gap,
        fits: bottom + gap + card.height <= viewport.height - margin,
      },
      above: {
        left: centreX,
        top: anchor.top - gap - card.height,
        fits: anchor.top - gap - card.height >= margin,
      },
      right: {
        left: right + gap,
        top: centreY,
        fits: right + gap + card.width <= viewport.width - margin,
      },
      left: {
        left: anchor.left - gap - card.width,
        top: centreY,
        fits: anchor.left - gap - card.width >= margin,
      },
    };
    const order: Exclude<Side, 'over'>[] =
      anchor.height > anchor.width
        ? ['right', 'left', 'below', 'above']
        : ['below', 'above', 'right', 'left'];
    for (const side of order) {
      const place = sides[side];
      if (place.fits) return { left: place.left, top: place.top, side };
    }
  }
  return {
    left: clampX(viewport.width / 2 - card.width / 2),
    top:
      anchor === null
        ? clampY(viewport.height / 2 - card.height / 2)
        : clampY(Number.POSITIVE_INFINITY),
    side: 'over',
  };
}

/** The step after `index` among `count`, or null when `index` was the last. */
export function nextStep(index: number, count: number): number | null {
  return index + 1 < count ? index + 1 : null;
}
