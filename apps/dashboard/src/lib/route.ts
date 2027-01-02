// Not a router — a gate plus a tab bar.
//
// The month-card page is deliberately unlinked from the dashboard: you get
// there by typing the address. The address is NOT the security boundary
// (RLS on player_month_cards is; a non-admin who finds the URL sees an
// empty page) — keeping it out of the navigation just keeps finance out of
// the room where gameplay is discussed.
//
// The gameplay screens ARE linked, one route each. They were a single
// stacked page, which meant every visit fetched four panels to read one and
// scrolled past three to reach the fourth. Splitting them also gives the
// spec's eventual ten tabs (FR-UI-004) somewhere to land.
//
// Hash-based so it works on any static host with zero rewrite config.

// Which screens exist, their addresses and what each is allowed: routeTable.ts.
// This file keeps what a table of strings cannot say: the addresses that carry
// an id or a sub-tab, and the sidebar's lists and their order.
import { ADDRESS_TO_ROUTE, type NavSection, type Route, routeDef } from './routeTable';

export type { NavSection, Route } from './routeTable';

/** Settings is one route with several screens under it.
 *
 * Twelve settings on one page meant twelve queries on every visit and no way
 * to link somebody to one of them. The groups are named after what an admin
 * came to do, not after the tables underneath — Heroes and Pets are a
 * catalogue somebody types into, which is why they are not "settings".
 */
export type AdminGroup = 'access' | 'alliance' | 'display' | 'catalogue' | 'operations';

export const ADMIN_GROUPS: ReadonlyArray<{ group: AdminGroup; label: string }> = [
  { group: 'access', label: 'Access' },
  { group: 'alliance', label: 'Alliance' },
  { group: 'display', label: 'Display' },
  { group: 'operations', label: 'Operations' },
  // The id stays `catalogue` so old links keep working; since 0200 it holds
  // everything every alliance shares, the catalogue included.
  { group: 'catalogue', label: 'Shared' },
];

// Built from the list above so a new group is one edit, not two that can
// disagree. A group this does not name falls through to the landing screen,
// the same as `#/arena/extra` — an invented address should not silently
// render Access and look like it worked.
// Two levels now: the group, and optionally which of its sections is open.
// Each settings group held five stacked panels and every one of them queried
// on mount; a section at a time means one address per screen, which is also
// what makes a link to a particular setting possible.
// A section may carry its own state after `?` (the game data browser's table
// and row, 0343); the route ignores it, and `lib/gameTables.ts` reads it.
const ADMIN_HASH = new RegExp(
  `^#/admin(?:/(${ADMIN_GROUPS.map((g) => g.group).join('|')})(?:/([a-z0-9-]+))?)?(?:[?][^#]*)?$`,
);

/** The group an `#/admin/...` address names, or null for any other address.
 *
 * Bare `#/admin` is Access: that address predates the groups and is in
 * people's history and in the nav. */
export function adminGroupFromHash(hash: string): AdminGroup | null {
  const match = ADMIN_HASH.exec(hash);
  return match === null ? null : ((match[1] as AdminGroup | undefined) ?? 'access');
}

/** Which section of the group the address names, or null for "the first one".
 *
 * Null rather than a default here on purpose: this file knows the shape of an
 * address, and which section a group starts with is a fact about the settings
 * list. `AdminPage` fills it in from there. */
export function adminSectionFromHash(hash: string): string | null {
  const match = ADMIN_HASH.exec(hash);
  return match?.[2] ?? null;
}

export function adminHash(group: AdminGroup, section?: string): string {
  return section === undefined ? `#/admin/${group}` : `#/admin/${group}/${section}`;
}

// The one address that carries a value. Digits only: a server id is a
// number, and anything else falls through to the landing screen rather than
// reaching a query.
/** The event guide's tabs, in the order they are drawn. It is one screen, so
 * the page itself does not stack four long panels; each tab has an address of
 * its own so the sidebar and a link can land on one. */
export type EventGuideTab = 'today' | 'events' | 'survival' | 'duel';

export const EVENT_GUIDE_TABS: ReadonlyArray<{ id: EventGuideTab; label: string }> = [
  // Only what is on today, at this hour: the first screen. The long lists are
  // the tabs after it.
  { id: 'today', label: 'Now' },
  { id: 'events', label: 'Alliance events' },
  { id: 'survival', label: 'Survival Preparedness' },
  { id: 'duel', label: 'Alliance Duel' },
];

/** Whether an event guide tab is shown to this reader. A community account
 * (0282) is outside the alliance: it does not get the times our alliance
 * chose. The guide's own lists are the same for all. */
export function isEventGuideTabOpen(id: EventGuideTab, isCommunity: boolean): boolean {
  return !isCommunity || id !== 'events';
}

const EVENT_GUIDE_HASH = new RegExp(
  `^#/event-guide(?:/(${EVENT_GUIDE_TABS.map((tab) => tab.id).join('|')}))?$`,
);

/** The tab an `#/event-guide/...` address names; bare `#/event-guide` is the
 * first. An unknown segment is not a route at all (it falls to the overview). */
export function eventGuideTabFromHash(hash: string): EventGuideTab {
  return (EVENT_GUIDE_HASH.exec(hash)?.[1] as EventGuideTab | undefined) ?? 'today';
}

export function eventGuideHash(tab: EventGuideTab): string {
  return tab === 'today' ? '#/event-guide' : `#/event-guide/${tab}`;
}

/** A screen whose tabs each have an address: `base` for the first, `base/<id>`
 * for the rest. The first tab is the bare address, so every link made before the
 * tabs had addresses still lands where it did. */
function tabbed<T extends string>(
  base: string,
  tabs: ReadonlyArray<{ id: T; label: string }>,
  // Addresses an earlier layout handed out, each now pointing at the tab that
  // took over its content, so a link made then still lands somewhere sensible.
  aliases: Readonly<Record<string, T>> = {},
) {
  const names = [...tabs.map((tab) => tab.id as string), ...Object.keys(aliases)];
  const pattern = new RegExp(`^${base}(?:/(${names.join('|')}))?$`);
  const first = tabs[0]?.id as T;
  return {
    tabs,
    matches: (hash: string) => pattern.test(hash),
    fromHash: (hash: string): T => {
      const named = pattern.exec(hash)?.[1];
      if (named === undefined) return first;
      return aliases[named] ?? (named as T);
    },
    /** The segment as written, for an alias that carries more than the tab. */
    segment: (hash: string): string | null => pattern.exec(hash)?.[1] ?? null,
    hash: (tab: T): string => (tab === first ? base : `${base}/${tab}`),
  };
}

export type MembersTab = 'settled' | 'running';
export const MEMBERS = tabbed<MembersTab>('#/members', [
  { id: 'settled', label: 'Last ranking' },
  { id: 'running', label: 'This ranking · weekly' },
]);

export type HiveTab = 'plan' | 'shape' | 'people';
export const HIVE = tabbed<HiveTab>('#/hive', [
  { id: 'plan', label: 'Plan' },
  { id: 'shape', label: 'Draw the shape' },
  { id: 'people', label: 'Who goes where' },
]);

/** Starting a new formation: a page of the hive screen reached by a button,
 * not a tab. It is done once a move rather than switched between, so it has
 * no place in the tab bar or the sidebar — but it has an address, so the back
 * button leaves it. */
export const HIVE_NEW = '#/hive/new';

/** My account, opened on its Plans tab: where the planner sends a reader who
 * has just saved one (0341). */
export const ACCOUNT_PLANS = '#/account/plans';

/** My account, opened on Manage account at its Gift Center key section: the
 * link officers share so members scan the store QR there (0357). */
export const ACCOUNT_GIFT_KEY = '#/account/gift-key';

/** My account, opened on Manage account at Sign in with the game: where the
 * notice of a new sign-in leads (0449). */
export const ACCOUNT_SIGN_IN = '#/account/sign-in';

/** Addresses of a section of My account, and the heading each lands on. */
const ACCOUNT_SECTIONS: Record<string, string> = {
  [ACCOUNT_GIFT_KEY]: 'gift-key-heading',
  [ACCOUNT_SIGN_IN]: 'game-sign-in-heading',
};

/** The account's messages (0419). A push of one opens here. */
export const MESSAGES = '#/messages';

/** The account tab an address opens, or null for the page's default. Only two
 * of its tabs have an address. */
export function accountTabFromHash(fullHash: string): 'plans' | 'account' | null {
  const at = fullHash.indexOf('?');
  const hash = at < 0 ? fullHash : fullHash.slice(0, at);
  if (hash === ACCOUNT_PLANS) return 'plans';
  if (hash in ACCOUNT_SECTIONS) return 'account';
  // Back from the game with a store QR still to finish (GiftKeyQr's resume,
  // `?qr=…`): that QR is on Manage account, whichever address opened it.
  if (hash === '#/account' && at >= 0 && new URLSearchParams(fullHash.slice(at + 1)).has('qr')) {
    return 'account';
  }
  return null;
}

/** An address that lands on a section of its page rather than its top. The page
 * scrolls there itself once the section has rendered; the shell must not reset
 * the scroll to the top for it (AppShell), or the landing is undone. */
export function landsOnSection(fullHash: string): boolean {
  return sectionHeading(fullHash) !== null;
}

/** The id of the heading such an address lands on, or null for a whole page. */
export function sectionHeading(fullHash: string): string | null {
  const at = fullHash.indexOf('?');
  return ACCOUNT_SECTIONS[at < 0 ? fullHash : fullHash.slice(0, at)] ?? null;
}

/** The planner is ONE page since 2026-11-20 (owner): stock and buffs sit at its
 * head instead of on a Settings page, and Next upgrades is no longer shown.
 * Every address it has ever handed out still opens it. */
export type PlannerTab = 'raise';
export const PLANNER = tabbed<PlannerTab>('#/planner', [{ id: 'raise', label: 'What to raise' }], {
  // The two pages it had until 2026-11-20.
  settings: 'raise',
  upgrades: 'raise',
  // The five addresses the first layout had (one per kind of thing to raise).
  building: 'raise',
  research: 'raise',
  heroes: 'raise',
  vehicle: 'raise',
  pets: 'raise',
});

/** The calculator's pages: what a range of upgrades costs, how long a
 * resource takes to reach an amount at its hourly output, and what a season
 * monster does to a march short of virus resistance (owner, 2026-11-20). The
 * wait page sat on the season board as "Wait Calculator" until 2026-11-20; it
 * is arithmetic on three typed figures and belongs to no season. The cost page
 * keeps its state in a query on the bare address (`#/calculator?kind=…`).
 * T11 growth planning shares the calculator route and its access rules. */
export type CalculatorTab = 'cost' | 'wait' | 'resistance' | 't11';
export const CALCULATOR = tabbed<CalculatorTab>('#/calculator', [
  { id: 'cost', label: 'Upgrade cost' },
  { id: 'wait', label: 'Resource wait time' },
  { id: 'resistance', label: 'Virus resistance' },
  { id: 't11', label: 'T11 Planner' },
]);

/** The tab an address names, whatever query rides on it. */
export function calculatorTabFromHash(fullHash: string): CalculatorTab {
  const at = fullHash.indexOf('?');
  return CALCULATOR.fromHash(at < 0 ? fullHash : fullHash.slice(0, at));
}

/** Which kind of thing to raise a planner address names: only the old
 * per-kind addresses name one. */
export function plannerKindFromHash(hash: string): string | null {
  const named = PLANNER.segment(hash);
  return named !== null && ['building', 'research', 'heroes', 'vehicle', 'pets'].includes(named)
    ? named
    : null;
}

/** An alliance page's views. Which of them a given alliance offers depends on
 * its data (past names, whether it is ours), so the page filters this list; the
 * sidebar lists the ones every alliance of ours has. */
export type AllianceView = 'overview' | 'members' | 'moves' | 'activity' | 'names';
export const ALLIANCE_VIEWS: ReadonlyArray<{ id: AllianceView; label: string }> = [
  // Ours only (owner, 2026-11-19): the duel and the last fortnight's alliance
  // events. It is what our own page opens on; anybody else's opens on Members.
  { id: 'overview', label: 'Overview' },
  { id: 'members', label: 'Members' },
  // Who joined from where and who left to where, as far as we observed it
  // (alliance_moves, 0314). Offered to admins only (owner, 2026-11-19); the
  // RPC still decides who may read which alliance's.
  { id: 'moves', label: 'Moves' },
  // Everything measured over time, on one view (owner, 2026-11-20): donation
  // and duel totals, power and towers, the ranking board, and the alliance
  // against its server. Power was a view of its own until 2026-11-19; Ranking
  // and Against the server until the day after.
  { id: 'activity', label: 'Activity' },
  { id: 'names', label: 'Also known as' },
];

/** Views that were folded into another: the address still lands. */
const RETIRED_ALLIANCE_VIEWS: Readonly<Record<string, AllianceView>> = {
  power: 'activity',
  board: 'activity',
  compare: 'activity',
};

const SERVER_HASH = /^#\/server\/(\d+)$/;

// `#/map` opens on the most recently swept server; `#/map/581` opens on one,
// so a link can point somebody at the ground being fought over this week.
const MAP_HASH = /^#\/map(?:\/(\d+))?$/;

// A player and an alliance are addressed by their uuid rather than a name:
// names change (player_names exists for that reason) and are not unique
// across servers. Matched strictly, so a malformed id falls through to the
// landing screen instead of reaching a query as a string.
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const PLAYER_HASH = new RegExp(`^#/player/(${UUID})$`, 'i');
const ALLIANCE_HASH = new RegExp(
  `^#/alliance/(${UUID})(?:/(${[
    ...ALLIANCE_VIEWS.map((view) => view.id),
    ...Object.keys(RETIRED_ALLIANCE_VIEWS),
  ].join('|')}))?$`,
  'i',
);
// One post, on either board. Both are `#/<board>/<uuid>` so a member can send
// somebody a link to the thing itself rather than to the list it is on.
const GUIDE_HASH = new RegExp(`^#/guides/(${UUID})$`, 'i');
const NOTICE_HASH = new RegExp(`^#/notices/(${UUID})$`, 'i');
// Writing one: `#/<board>/new`, or `#/<board>/<uuid>/edit`. Their own
// addresses rather than a form under the post, so the editor gets the whole
// screen and the post it replaces is not drawn above it a second time.
const GUIDE_EDIT_HASH = new RegExp(`^#/guides/(?:new|(${UUID})/edit)$`, 'i');
const NOTICE_EDIT_HASH = new RegExp(`^#/notices/(?:new|(${UUID})/edit)$`, 'i');

// The server guide (0462): the list, `/new`, `/<uuid>` or `/<uuid>/edit`. All
// one route, so every one of its addresses follows the page's own access.
const SERVER_GUIDE_HASH = new RegExp(`^#/server-guide(?:/(?:new|(${UUID})(/edit)?))?$`, 'i');

export function routeFromHash(fullHash: string): Route {
  // A query (`#/calculator?kind=…`, the calculator's state) rides on an
  // address without changing which screen it is; the screen reads it itself.
  const at = fullHash.indexOf('?');
  const hash = at < 0 ? fullHash : fullHash.slice(0, at);
  if (ADMIN_HASH.test(hash)) {
    return 'admin';
  }
  if (hash === '#/kill-day/history') return 'killDay';
  if (EVENT_GUIDE_HASH.test(hash)) {
    return 'eventGuide';
  }
  if (MEMBERS.matches(hash)) {
    return 'members';
  }
  if (GIFT_INVITE_HASH.test(hash)) {
    return 'giftInvite';
  }
  if (HIVE.matches(hash) || hash === HIVE_NEW) {
    return 'hive';
  }
  if (PLANNER.matches(hash)) {
    return 'planner';
  }
  if (CALCULATOR.matches(hash)) {
    return 'calculator';
  }
  if (SERVER_HASH.test(hash)) {
    return 'server';
  }
  if (MAP_HASH.test(hash)) {
    return 'map';
  }
  if (PLAYER_HASH.test(hash)) {
    return 'player';
  }
  if (ALLIANCE_HASH.test(hash)) {
    return 'alliance';
  }
  if (GUIDE_HASH.test(hash) || GUIDE_EDIT_HASH.test(hash)) {
    return 'guide';
  }
  if (NOTICE_HASH.test(hash) || NOTICE_EDIT_HASH.test(hash)) {
    return 'notice';
  }
  if (SERVER_GUIDE_HASH.test(hash)) {
    return 'serverGuide';
  }
  return ADDRESS_TO_ROUTE.get(hash) ?? 'overview';
}

/** The player a `#/player/<uuid>` address names, or null for any other. */
export function playerIdFromHash(hash: string): string | null {
  return PLAYER_HASH.exec(hash)?.[1] ?? null;
}

/** An invite link for linking a gift key signed out (0363): `#/gift-invite/`
 * and the 64-hex secret, optionally followed by `?...` the page itself reads. */
const GIFT_INVITE_HASH = /^#\/gift-invite\/([0-9a-f]{64})$/;

/** The secret an invite address carries, or null for any other address. */
export function giftInviteSecretFromHash(fullHash: string): string | null {
  const at = fullHash.indexOf('?');
  const hash = at < 0 ? fullHash : fullHash.slice(0, at);
  return GIFT_INVITE_HASH.exec(hash)?.[1] ?? null;
}

/** The address an invite secret opens. */
export function giftInviteHash(secret: string): string {
  return `#/gift-invite/${secret}`;
}

/** The alliance an `#/alliance/<uuid>` address names, or null. */
export function allianceIdFromHash(hash: string): string | null {
  return ALLIANCE_HASH.exec(hash)?.[1] ?? null;
}

export function playerHash(playerId: string): string {
  return `#/player/${playerId}`;
}

export function guideIdFromHash(hash: string): string | null {
  return GUIDE_HASH.exec(hash)?.[1] ?? null;
}

export function noticeIdFromHash(hash: string): string | null {
  return NOTICE_HASH.exec(hash)?.[1] ?? null;
}

export function guideHash(guideId: string): string {
  return `#/guides/${guideId}`;
}

export function noticeHash(noticeId: string): string {
  return `#/notices/${noticeId}`;
}

/** What an editor address asks for: a new post (`id` null) or an existing one;
 * null when the address is not an editor's. */
export interface EditTarget {
  id: string | null;
}

export function guideEditFromHash(hash: string): EditTarget | null {
  const match = GUIDE_EDIT_HASH.exec(hash);
  return match === null ? null : { id: match[1] ?? null };
}

export function noticeEditFromHash(hash: string): EditTarget | null {
  const match = NOTICE_EDIT_HASH.exec(hash);
  return match === null ? null : { id: match[1] ?? null };
}

/** What a server guide address asks for: the list (no id), one guide, or its
 * editor (`id` null for a new one). */
export function serverGuideFromHash(hash: string): { id: string | null; edit: boolean } {
  const match = SERVER_GUIDE_HASH.exec(hash);
  const id = match?.[1] ?? null;
  return { id, edit: match?.[2] !== undefined || (id === null && /\/new$/i.test(hash)) };
}

export function serverGuideHash(id: string): string {
  return `#/server-guide/${id}`;
}

export function serverGuideEditHash(id?: string): string {
  return id === undefined ? '#/server-guide/new' : `#/server-guide/${id}/edit`;
}

/** The editor for a guide, or for a new one when no id is given. */
export function guideEditHash(guideId?: string): string {
  return guideId === undefined ? '#/guides/new' : `#/guides/${guideId}/edit`;
}

export function noticeEditHash(noticeId?: string): string {
  return noticeId === undefined ? '#/notices/new' : `#/notices/${noticeId}/edit`;
}

/** An alliance's address, and with a view one of its tabs. Members, the page's
 * first view, is the bare address. */
export function allianceHash(allianceId: string, view?: AllianceView): string {
  // The bare address is the page's own first view: Overview on ours, Members
  // on anybody else's. A named view is always written out, Members included.
  return view === undefined ? `#/alliance/${allianceId}` : `#/alliance/${allianceId}/${view}`;
}

/** The view an `#/alliance/<uuid>/...` address names; null for the bare one,
 * which the page opens on its first view. */
export function allianceViewFromHash(hash: string): AllianceView | null {
  const named = ALLIANCE_HASH.exec(hash)?.[2]?.toLowerCase();
  if (named === undefined) return null;
  return RETIRED_ALLIANCE_VIEWS[named] ?? (named as AllianceView);
}

/** The server a `#/server/580` address names, or null for any other. */
export function serverIdFromHash(hash: string): number | null {
  const match = SERVER_HASH.exec(hash);
  return match === null ? null : Number(match[1]);
}

export function serverHash(serverId: number): string {
  return `#/server/${serverId}`;
}

/** The server a `#/map/581` address names, or null for bare `#/map`. */
export function mapServerIdFromHash(hash: string): number | null {
  const match = MAP_HASH.exec(hash);
  return match?.[1] === undefined ? null : Number(match[1]);
}

export function mapHash(serverId?: number): string {
  return serverId === undefined ? '#/map' : `#/map/${serverId}`;
}

/** A tab in any of the navigation rows. Month-cards is in none of them
 * (unlinked above), and login is an account action rather than a screen. */
export interface NavTab {
  route: Route;
  hash: string;
  label: string;
}

/** Which top-level tab a screen sits under.
 *
 * FIVE TOP TABS, each a group with its own second row, because fourteen
 * top-level tabs wrapped to three lines on a phone and put a board nobody opens
 * weekly beside the ones read every day. The addresses did not move — every
 * link anybody has already sent still lands on the same screen — only where
 * the tab for it sits.
 *
 *   overview   the landing screen, and the cross-server boards read against it
 *   alliance   our own alliance's entry — its page ("Overview"), roster, hive
 *              plan, season boards, Black Gold and participation under it —
 *              plus the planner and gift codes beside it
 *   map        on its own: one player at a time, and nothing else is like it
 *   events     what the game offers: the calendar and the shops
 *   boards     what the alliance writes to itself: notices and guides
 */

/** The top row. Our own alliance's tab is not here — its address carries a
 * uuid only a query knows — and `App.tsx` injects it straight after Overview. */
export const NAV_TABS: ReadonlyArray<NavTab & { section: NavSection }> = [
  { route: 'overview', hash: '#/', label: 'Overview', section: 'overview' },
  { route: 'map', hash: '#/map', label: 'Map', section: 'map' },
  // The game's own calendar: the alliance's events moved under its own tab
  // (2026-10-03); the Schedule board became the Alarms tab under Events.
  // Opens on the event guide, not the calendar: an admin can hide the calendar
  // from a role in Settings → Tab visibility (0295), and the top tab must not
  // land a member on a screen that says it is hidden. (2026-11-18)
  { route: 'eventGuide', hash: '#/event-guide', label: 'Events', section: 'events' },
  { route: 'notices', hash: '#/notices', label: 'Boards', section: 'boards' },
];

/** Overview's second row. The landing screen stays the landing screen; the
 * cross-server boards moved under it because they answer its question — how
 * are we doing — across the whole group rather than for us alone. */
export const OVERVIEW_TABS: ReadonlyArray<NavTab> = [
  { route: 'overview', hash: '#/', label: 'Overview' },
  { route: 'rankings', hash: '#/rankings', label: 'Cross-Server Ranking' },
  // Beside the rankings because it asks the same group-wide question, read
  // across one instant: who went where when the servers opened to moves.
  // Filtered to officers and admins in `App.tsx` (0191).
  { route: 'migration', hash: '#/migration', label: 'Migration' },
];

/** The screens UNDER our alliance's own entry (2026-11-08), after the alliance
 * page itself: the roster, the hive plan and the event boards. The entry is
 * named after the alliance (its code, from the alliances table) and opens the
 * first screen the reader may see; the sidebar lists the rest beneath it. Each
 * keeps its own address and its own in-page tab strip — Members' two rankings,
 * Hive's three steps, the Events hub strip — so nothing a link points at moved.
 *
 * The alliance page is not on this list because its address carries a uuid
 * only a query knows; `shellNav.ts` puts it first, as "Overview", with the
 * page's views (`ALLIANCE_VIEWS`) as its tabs. Before this these three sat
 * BESIDE the entry, and the entry's children were the page's views.
 *
 * The season boards, Black Gold and Participation moved here from Events on
 * 2026-10-03: they are how OUR members did, which is this tab's question.
 * Season 2 is filtered to admins in `App.tsx`. Members needs `members.view`
 * (`shellNav.ts`). */
export const OWN_ALLIANCE_TABS: ReadonlyArray<NavTab> = [
  { route: 'members', hash: '#/members', label: 'Members' },
  // Our alliance's plan, drawn on the map, read by every member on move day.
  { route: 'hive', hash: '#/hive', label: 'Hive' },
  // Black Gold, Frankie, Participation and the season boards, behind one
  // entry (2026-10-11). Each keeps its own address, so every link still lands;
  // the entry opens the first and the strip above the page lists the rest.
  { route: 'events', hash: '#/events', label: 'Events' },
];

/** The rest of the Alliance group, beside the alliance's own entry: tools for
 * one of its members rather than boards about all of them. */
//
// THE PLANNER HAS NO ENTRY OF ITS OWN. It was archived on 2026-11-12 and came
// back on 2026-11-20 (owner) filed under Calculator, beside the wait-time page:
// `calculatorChildren` in `shellNav.ts`.
export const ALLIANCE_TABS: ReadonlyArray<NavTab> = [
  // What a range costs with no account open, with the state in the address so
  // the link can be passed around.
  { route: 'calculator', hash: '#/calculator', label: 'Calculator' },
  // Officer-only (0251): queues gift codes to be claimed for the alliance.
  // Filtered in `shellNav.ts` on `giftcodes.manage`.
  { route: 'giftCodes', hash: '#/gift-codes', label: 'Gift codes' },
];

/** The screens behind the Events entry, in the order they are drawn. Each is
 * a page of its own with its own address; the hub is the tab strip above them
 * and the one sidebar entry. `events` itself is the bare address and opens the
 * first. Season 2 is for admins only (`shellNav.ts`), and the season's own name
 * comes from the seasons table. */
export const EVENTS_HUB_TABS: ReadonlyArray<NavTab> = [
  { route: 'blackMoney', hash: '#/black-gold', label: 'Black Gold' },
  // Each member's Frankie (Bio-Mutant) damage per event and the trend (0277).
  { route: 'frankie', hash: '#/frankie', label: 'Frankie' },
  // Capital Clash and Server Clash the same way: who took part, the score and
  // how it moves (0290).
  { route: 'capitalClash', hash: '#/capital-clash', label: 'Capital Clash' },
  { route: 'serverClash', hash: '#/server-clash', label: 'Server Clash' },
  // Each member's siege score and whether they were seen online (0383).
  { route: 'zombieSiege', hash: '#/zombie-siege', label: 'Zombie Siege' },
  // Every member against every event, plus the ones only an officer can
  // record (0204). Member-only at the policy level, so no capability gate.
  { route: 'participation', hash: '#/participation', label: 'Participation' },
  // Each upcoming event's Discord alarms, and what they sent (spec 2026-11-14
  // §8). Readable with `schedule.view`; edited with `schedule.manage`, which
  // the page checks to decide whether to offer its controls.
  { route: 'alarms', hash: '#/alarms', label: 'Alarms' },
  { route: 'season', hash: '#/season', label: 'Season 3' },
  { route: 'season2', hash: '#/season2', label: 'Season 2' },
];

/** Whether a reader is offered one of the Events screens, in the strip and in
 * the sidebar. Season 2 is for admins; Alarms is for officers and admins
 * (owner, 2026-11-19): a member has no alarm to set. Hides an entry and
 * withholds nothing — the address still opens, and RLS decides what it shows. */
export function eventsTabOffered(
  route: Route,
  who: { isAdmin: boolean; isOfficer: boolean },
): boolean {
  if (route === 'season2') return who.isAdmin;
  if (route === 'alarms') return who.isAdmin || who.isOfficer;
  return true;
}

/** Is this route one of the screens behind the Events entry? */
export function inEventsHub(route: Route): boolean {
  return route === 'events' || EVENTS_HUB_TABS.some((tab) => tab.route === route);
}

/** Events' second row: what the game itself has announced (0208). */
export const EVENT_TABS: ReadonlyArray<NavTab> = [
  { route: 'calendar', hash: '#/calendar', label: 'Game calendar' },
  // What each event is and what scores in it (0248): the game's own lists.
  { route: 'eventGuide', hash: '#/event-guide', label: 'Game guide' },
  // What packs and Ruby-shop entries are worth (0215). Member-only at the
  // policy level, so no gate.
  { route: 'shopValue', hash: '#/shop-value', label: 'Shop value' },
];

/** Boards' second row: what the alliance writes for itself. */
export const BOARD_TABS: ReadonlyArray<NavTab> = [
  { route: 'notices', hash: '#/notices', label: 'Notices' },
  { route: 'guides', hash: '#/guides', label: 'Guides' },
];

/** The top tab a route belongs to, or null for screens that belong to none
 * (a player, another alliance, a server, settings, the account page).
 *
 * Our own alliance's page is decided by the caller, which knows the uuid; a
 * plain `alliance` route here is somebody else's. */
export function navSection(route: Route): NavSection | null {
  return routeDef(route).section;
}

/** The three boards behind Cross-Server Ranking — a third row, under Overview's.
 *
 * Their addresses do not change. Grouping them is a navigation decision, and
 * rewriting `#/cross-server` to `#/rankings/players` would break every link
 * anybody has already sent and buy nothing — the capability gate on Arena
 * (0064) keys on the route, not on where the tab sits.
 */
export const RANKING_TABS: ReadonlyArray<{ route: Route; hash: string; label: string }> = [
  { route: 'rankings', hash: '#/rankings', label: 'Alliance Ranking' },
  // Renamed from "Cross-Server": beside "Alliance Ranking" the old name said
  // which servers rather than which subject, and both boards are cross-server.
  { route: 'crossRankings', hash: '#/cross-server', label: 'Player Ranking' },
  { route: 'arena', hash: '#/arena', label: 'Arena' },
];

/** Whether a route sits behind the Cross-Server Ranking tab. */
export function isRankingRoute(route: Route): boolean {
  return RANKING_TABS.some((tab) => tab.route === route);
}

/** Screens that render without the tab bar — and without the members-only wall.
 *
 * TWO EFFECTS, ONE FLAG, and the second is the one that matters. `App.tsx`
 * computes `walled` as `!standalone && not a member`, so adding a route here
 * makes it PUBLIC. That is deliberate for all four:
 *
 *   login          the way in; walling it would wall the wall's own link
 *   monthCards     unlinked rather than hidden; RLS withholds the rows
 *   terms/privacy  must be readable signed out — Google and Discord fetch
 *                  them with no session when approving the sign-in buttons,
 *                  and a person deciding whether to hand over their email
 *                  address cannot be asked to sign in first to find out what
 *                  happens to it
 *
 * Declared per route in routeTable.ts (`standalone`), and asserted in
 * route.test.ts: a fifth route added by habit is a screen quietly published.
 */
export function isStandaloneRoute(route: Route): boolean {
  return routeDef(route).standalone === true;
}
