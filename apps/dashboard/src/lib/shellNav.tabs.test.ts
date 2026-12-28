import { describe, expect, test } from 'vitest';
import { type NavContext, type NavItem, breadcrumb, buildNav, paletteEntries } from './shellNav';

// Changed on 2026-11-24 (owner): the member menu is Home, the alliance, Tools,
// Guides, Map. Hive is a screen under the alliance, right after Overview, and
// no longer an entry beside it; the Merchant tester follows it for officers and
// admins; Calculator is labelled Tools and "Event guide" is "Game guide"; the
// event screens are two captioned runs, Events then Seasons.
//
// An officer: since 2026-11-19 that is the member menu, plus Alarms (and, since
// 2026-11-24, the Merchant tester) under the alliance. The screens the menu
// leaves out are the admin's (`admin` below).
//
// Changed on 2026-12-11 (owner): Trade Shop is a tool, the Merchant builder
// under Tools, and the Merchant tester it replaces is archived — no line.
const base: NavContext = {
  route: 'overview',
  allianceId: null,
  own: null,
  mayViewMembers: true,
  isAdmin: false,
  isOfficer: true,
  seasonNames: {},
};

const admin: NavContext = { ...base, isAdmin: true };

const OWN = { alliance_id: '22222222-2222-4222-8222-222222222201', label: 'CBFW' };

/** The screens behind Events, as an officer is offered them: the tabs of the
 * one Events line (2026-12-04), in the strip's order, the season last. */
const EVENT_SCREENS = [
  'Black Gold',
  'Frankie',
  'Capital Clash',
  'Server Clash',
  'Zombie Siege',
  'Participation',
  'Alarms',
  'Season 3',
];

/** What an officer finds under the alliance after its own page (2026-11-24):
 * the hive plan, then one Events line (2026-12-04). The Merchant tester stood
 * between them until it was archived on 2026-12-11. */
const FILED = ['Hive', 'Events'];

const labels = (ctx: NavContext) => buildNav(ctx).flatMap((g) => g.items.map((i) => i.label));
const item = (ctx: NavContext, label: string): NavItem | undefined =>
  buildNav(ctx)
    .flatMap((g) => g.items)
    .find((i) => i.label === label);
const childLabels = (ctx: NavContext, label: string) =>
  (item(ctx, label)?.children ?? []).map((c) => c.label);
const child = (ctx: NavContext, label: string, under: string) =>
  item(ctx, label)?.children?.find((c) => c.label === under);
/** The event screens behind the Events line under an entry. */
const eventTabs = (ctx: NavContext, label: string) =>
  child(ctx, label, 'Events')?.tabs?.map((tab) => tab.label);

describe('buildNav tab visibility (0295)', () => {
  test('without rules every tab the role is entitled to is drawn', () => {
    expect(childLabels(admin, 'Servers')).toContain('Migration');
    expect(labels(admin)).toContain('Map');
    expect(childLabels(admin, 'Guides')).toContain('Notices');
    // The officer's menu has the same two, and no Migration to hide.
    expect(labels(base)).toContain('Map');
    expect(childLabels(base, 'Guides')).toContain('Notices');
  });

  test('a hidden tab leaves the sidebar, the rest stay', () => {
    const hidden: NavContext = {
      ...admin,
      tabShown: (tab) => tab !== 'migration' && tab !== 'notices',
    };
    expect(childLabels(hidden, 'Servers')).toEqual(['Server overview', 'Rankings']);
    expect(childLabels(hidden, 'Guides')).toEqual([
      'Alliance guides',
      'Server guide',
      'Game guide',
    ]);
    expect(labels(hidden)).toContain('Guides');
    // Guides opens its first screen, which is no longer Notices.
    expect(item(hidden, 'Guides')?.href).toBe('#/guides');
  });

  test('a rule never shows what the role gate withholds', () => {
    // The Admin menu is the admin's: showing every tab does not hand an officer
    // Migration, or any other screen in it. The officer's own group holds
    // Members and nothing of the admin's.
    const officer = { ...base, tabShown: () => true };
    expect(buildNav(officer).map((g) => g.id)).toEqual(['watch', 'officer']);
    expect(buildNav(officer)[1]?.items.map((i) => i.label)).toEqual(['Members']);
    expect(labels(officer)).not.toContain('Servers');
    expect(buildNav(officer).flatMap((g) => g.items.flatMap((i) => i.children ?? []))).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ label: 'Migration' })]),
    );
  });
});

describe('buildNav hierarchy (2026-11-19, regrouped 2026-11-24)', () => {
  const withOwn: NavContext = { ...base, own: OWN };
  const adminOwn: NavContext = { ...withOwn, isAdmin: true };

  const ownPage = (ctx: NavContext) => child(ctx, 'CBFW', 'Overview');

  test("the alliance page is the entry's Overview, its views kept as tabs, with Hive and the events after it", () => {
    expect(childLabels(withOwn, 'CBFW')).toEqual(['Overview', ...FILED]);
    expect(eventTabs(withOwn, 'CBFW')).toEqual(EVENT_SCREENS);
    expect(item(withOwn, 'CBFW')?.href).toBe(`#/alliance/${OWN.alliance_id}`);
    expect(ownPage(withOwn)?.href).toBe(`#/alliance/${OWN.alliance_id}`);
    // Every view but past names (whether there are any is a fact about the
    // data), in the page's order: the page's own Overview tab first. Moves is
    // the admins'.
    expect(ownPage(withOwn)?.tabs?.map((t) => t.label)).toEqual([
      'Overview',
      'Members',
      'Activity',
    ]);
    expect(ownPage(adminOwn)?.tabs?.map((t) => t.label)).toEqual([
      'Overview',
      'Members',
      'Moves',
      'Activity',
    ]);
    // Every view is written out in its address, Members included.
    expect(ownPage(withOwn)?.tabs?.find((t) => t.label === 'Activity')?.href).toBe(
      `#/alliance/${OWN.alliance_id}/activity`,
    );
    expect(ownPage(withOwn)?.tabs?.find((t) => t.label === 'Members')?.href).toBe(
      `#/alliance/${OWN.alliance_id}/members`,
    );
    // Power and towers is no longer a view of its own.
    expect(ownPage(adminOwn)?.tabs?.map((t) => t.label)).not.toContain('Power and towers');
    // The landing screen is the admin's "Server overview" and nothing more; an
    // officer's menu has no entry called Overview.
    expect(labels(withOwn)).not.toContain('Overview');
    expect(child(adminOwn, 'Servers', 'Server overview')).toMatchObject({
      href: '#/',
      screen: true,
    });
    expect(child(adminOwn, 'Servers', 'Server overview')?.tabs).toBeUndefined();
  });

  test('the entry and its Overview are current on our own alliance page, with the view marked', () => {
    const onActivity: NavContext = {
      ...adminOwn,
      route: 'alliance',
      allianceId: OWN.alliance_id,
      tabs: { alliance: 'activity' },
    };
    expect(item(onActivity, 'CBFW')?.current).toBe(true);
    expect(ownPage(onActivity)?.current).toBe(true);
    expect(
      ownPage(onActivity)
        ?.tabs?.filter((t) => t.current)
        .map((t) => t.label),
    ).toEqual(['Activity']);
    // The landing screen is not the alliance's Overview.
    expect(item(onActivity, 'Servers')?.current).toBe(false);
    expect(child(onActivity, 'Servers', 'Server overview')?.current).toBe(false);
    // The bare address names no view: our own page opens on Overview.
    const bare: NavContext = { ...onActivity, tabs: {} };
    expect(
      ownPage(bare)
        ?.tabs?.filter((t) => t.current)
        .map((t) => t.label),
    ).toEqual(['Overview']);
    // Somebody else's alliance page is not ours.
    const other = { ...onActivity, allianceId: 'not-ours' };
    expect(item(other, 'CBFW')?.current).toBe(false);
    expect(ownPage(other)?.current).toBe(false);
    expect(ownPage(other)?.tabs?.some((t) => t.current)).toBe(false);
  });

  test('Hive is under the alliance entry, Members is in the officer’s own group, and Events is one line', () => {
    expect(labels(withOwn)).toEqual(['Home', 'CBFW', 'Tools', 'Guides', 'Map', 'Members']);
    // Members is the Officer menu's, not the Menu's.
    expect(buildNav(withOwn)[0]?.items.map((i) => i.label)).not.toContain('Members');
    expect(labels(withOwn)).not.toContain('Events');
    // Hive is not an entry any more (2026-11-24): it is the alliance's second
    // screen, right after its page.
    expect(labels(withOwn)).not.toContain('Hive');
    expect(labels(adminOwn)).not.toContain('Hive');
    for (const ctx of [withOwn, adminOwn]) {
      expect(childLabels(ctx, 'CBFW').slice(0, 2)).toEqual(['Overview', 'Hive']);
      expect(child(ctx, 'CBFW', 'Hive')).toMatchObject({ href: '#/hive', screen: true });
    }
    // Members is not filed under the alliance.
    expect(childLabels(withOwn, 'CBFW')).not.toContain('Members');
    expect(childLabels(adminOwn, 'CBFW')).not.toContain('Members');
    // The event screens are ONE line since 2026-12-04, opening the first of
    // them; the page's strip lists the rest, and the line keeps them as tabs.
    for (const ctx of [withOwn, adminOwn]) {
      expect(child(ctx, 'CBFW', 'Events')).toMatchObject({ href: '#/black-gold', screen: true });
      for (const screen of EVENT_SCREENS) expect(childLabels(ctx, 'CBFW')).not.toContain(screen);
    }
    expect(eventTabs(adminOwn, 'CBFW')?.slice(-2)).toEqual(['Season 3', 'Season 2']);
    // Members is in the admin's Roster.
    expect(childLabels(adminOwn, 'Roster')).toContain('Members');
    expect(child(adminOwn, 'Roster', 'Members')?.href).toBe('#/members');
    // The planner is archived (2026-11-12).
    expect(labels(adminOwn)).not.toContain('Planner');
  });

  test('each entry opens the first screen the reader may see', () => {
    expect(item(withOwn, 'CBFW')?.href).toBe(`#/alliance/${OWN.alliance_id}`);
    // Without the page (hidden), Hive, which is next (2026-11-24); without
    // that too, the first of the event screens.
    const noPage = { ...withOwn, tabShown: (tab: string) => tab !== 'alliance' };
    expect(item(noPage, 'CBFW')?.href).toBe('#/hive');
    const eventsOnly = {
      ...withOwn,
      tabShown: (tab: string) => !['alliance', 'hive'].includes(tab),
    };
    expect(item(eventsOnly, 'CBFW')?.href).toBe('#/black-gold');
    // The roster no longer changes what the alliance entry holds.
    const noRoster = { ...withOwn, mayViewMembers: false };
    expect(childLabels(noRoster, 'CBFW')).toEqual(['Overview', ...FILED]);
    // It decides the admin's Roster: Members needs `members.view`, and not
    // before the grid has answered, either.
    const codes: NavContext = { ...adminOwn, mayManageGiftCodes: true };
    expect(childLabels(codes, 'Roster')).toEqual(['Members', 'Gift codes']);
    expect(item(codes, 'Roster')?.href).toBe('#/members');
    expect(childLabels({ ...codes, mayViewMembers: false }, 'Roster')).toEqual(['Gift codes']);
    expect(item({ ...codes, mayViewMembers: false }, 'Roster')?.href).toBe('#/gift-codes');
    expect(childLabels({ ...codes, mayViewMembers: undefined }, 'Roster')).not.toContain('Members');
    // With neither, Roster is not drawn rather than left empty.
    expect(labels({ ...adminOwn, mayViewMembers: false })).not.toContain('Roster');
  });

  test('the entry is drawn before the alliance is known, under a plain name', () => {
    // The page's address is the uuid, so it waits; Hive and the event screens
    // do not, so the entry opens Hive (2026-11-24).
    expect(labels(base)).not.toContain('CBFW');
    expect(childLabels(base, 'Alliance')).toEqual(FILED);
    expect(item(base, 'Alliance')?.href).toBe('#/hive');
    expect(eventTabs(base, 'Alliance')).toEqual(EVENT_SCREENS);
  });

  test('the entry is current on any screen under it', () => {
    for (const route of [
      'events',
      'blackMoney',
      'frankie',
      'capitalClash',
      'serverClash',
      'zombieSiege',
      'participation',
      'alarms',
      'season',
    ] as const) {
      expect(item({ ...withOwn, route }, 'CBFW')?.current).toBe(true);
    }
    // The Events line is current on each of them, and the bare `#/events`
    // address opens the first.
    expect(child({ ...withOwn, route: 'frankie' }, 'CBFW', 'Events')?.current).toBe(true);
    expect(
      child({ ...withOwn, route: 'events' }, 'CBFW', 'Events')
        ?.tabs?.filter((tab) => tab.current)
        .map((tab) => tab.label),
    ).toEqual(['Black Gold']);
    // Hive is one of them since 2026-11-24; Members is not under the alliance
    // at all. The archived Merchant tester (2026-12-11) has no line, so its
    // page marks nothing; the Merchant builder is a Tools screen.
    expect(item({ ...withOwn, route: 'hive' }, 'CBFW')?.current).toBe(true);
    expect(child({ ...withOwn, route: 'hive' }, 'CBFW', 'Hive')?.current).toBe(true);
    expect(item({ ...withOwn, route: 'basePlacement' }, 'CBFW')?.current).toBe(false);
    expect(item({ ...withOwn, route: 'tradeShop' }, 'Tools')?.current).toBe(true);
    expect(item({ ...withOwn, route: 'tradeShop' }, 'CBFW')?.current).toBe(false);
    expect(item({ ...withOwn, route: 'capturePlan' }, 'Tools')?.current).toBe(true);
    expect(item({ ...adminOwn, route: 'members' }, 'CBFW')?.current).toBe(false);
    expect(item({ ...adminOwn, route: 'members' }, 'Roster')?.current).toBe(true);
    expect(item({ ...withOwn, route: 'planner' }, 'CBFW')?.current).toBe(false);
    expect(item({ ...withOwn, route: 'overview' }, 'CBFW')?.current).toBe(false);
  });

  test('files Sheets under Tools, for holders of sheets.manage only (0402)', () => {
    const officer = { ...withOwn, isOfficer: true, mayManageSheets: true };
    expect(childLabels(officer, 'Tools')).toContain('Sheets');
    expect(childLabels(officer, 'CBFW')).not.toContain('Sheets');
    expect(item({ ...officer, route: 'sheets' }, 'Tools')?.current).toBe(true);
    expect(child({ ...officer, route: 'sheets' }, 'Tools', 'Sheets')?.current).toBe(true);
    expect(item({ ...officer, route: 'sheets' }, 'CBFW')?.current).toBe(false);
    // A member, and anybody while the grid has not answered, is not offered it.
    expect(childLabels({ ...withOwn, mayManageSheets: false }, 'Tools')).not.toContain('Sheets');
    expect(childLabels({ ...withOwn, mayManageSheets: undefined }, 'Tools')).not.toContain(
      'Sheets',
    );
  });

  test('an admin can still hide each screen (0295)', () => {
    const noHive = { ...withOwn, tabShown: (tab: string) => tab !== 'hive' };
    // "Hive" hides the hive plan; the entries are the same five, since Hive is
    // not one of them (2026-11-24).
    expect(labels(noHive)).toEqual(['Home', 'CBFW', 'Tools', 'Guides', 'Map', 'Members']);
    expect(childLabels(noHive, 'CBFW')).toEqual(['Overview', 'Events']);
    // "Our alliance" hides the page.
    const noPage = { ...withOwn, tabShown: (tab: string) => tab !== 'alliance' };
    expect(childLabels(noPage, 'CBFW')).toEqual(FILED);
    // "Events" hides every event screen together, and so the line.
    const noEvents = { ...withOwn, tabShown: (tab: string) => tab !== 'events' };
    expect(childLabels(noEvents, 'CBFW')).toEqual(['Overview', 'Hive']);
    // Members leaves the admin's Roster.
    const noMembers = {
      ...adminOwn,
      mayManageGiftCodes: true,
      tabShown: (tab: string) => tab !== 'members',
    };
    expect(childLabels(noMembers, 'Roster')).toEqual(['Gift codes']);
    // Hiding every screen removes the entry rather than leaving it empty. Hive
    // is one of its screens now, so it takes all three.
    const hiveLeft = {
      ...withOwn,
      tabShown: (tab: string) => !['alliance', 'events'].includes(tab),
    };
    expect(childLabels(hiveLeft, 'CBFW')).toEqual(['Hive']);
    const none = {
      ...withOwn,
      tabShown: (tab: string) => !['alliance', 'hive', 'events'].includes(tab),
    };
    expect(labels(none)).not.toContain('CBFW');
    expect(labels(none)).not.toContain('Alliance');
  });

  test('a community account gets neither the entry nor the page', () => {
    const community = { ...withOwn, isCommunity: true };
    expect(labels(community)).not.toContain('CBFW');
    expect(labels(community)).toContain('Tools');
  });

  test('the top bar names the filed screen', () => {
    const onHive: NavContext = { ...withOwn, route: 'hive' };
    // Hive is filed under the alliance since 2026-11-24.
    expect(breadcrumb(buildNav(onHive), [], 'hive')).toEqual(['Menu', 'CBFW', 'Hive']);
    const onPage: NavContext = { ...withOwn, route: 'alliance', allianceId: OWN.alliance_id };
    expect(breadcrumb(buildNav(onPage), [], 'alliance')).toEqual(['Menu', 'CBFW', 'Overview']);
    // The page's entry is called Overview, which is also its first tab: on any
    // other tab the bar names that tab, not one you are not on.
    const onMembers: NavContext = { ...onPage, tabs: { alliance: 'members' } };
    expect(breadcrumb(buildNav(onMembers), [], 'alliance')).toEqual(['Menu', 'CBFW', 'Members']);
    const onActivity: NavContext = { ...onPage, tabs: { alliance: 'activity' } };
    expect(breadcrumb(buildNav(onActivity), [], 'alliance')).toEqual(['Menu', 'CBFW', 'Activity']);
    // Events is one line for eight screens: the bar names the screen, which
    // on a phone is all it shows.
    const onGold: NavContext = { ...withOwn, route: 'blackMoney' };
    expect(breadcrumb(buildNav(onGold), [], 'blackMoney')).toEqual(['Menu', 'CBFW', 'Black Gold']);
    const onSeason: NavContext = { ...withOwn, route: 'season' };
    expect(breadcrumb(buildNav(onSeason), [], 'season')).toEqual(['Menu', 'CBFW', 'Season 3']);
    // A screen's own tabs are not named: the page shows them.
    const onDuel: NavContext = { ...withOwn, route: 'eventGuide', eventGuideTab: 'duel' };
    expect(breadcrumb(buildNav(onDuel), [], 'eventGuide')).toEqual([
      'Menu',
      'Guides',
      'Game guide',
    ]);
    const onArena: NavContext = { ...adminOwn, route: 'arena', mayViewArena: true };
    expect(breadcrumb(buildNav(onArena), [], 'arena')).toEqual([
      'Admin menu',
      'Servers',
      'Rankings',
    ]);
  });

  test('Ctrl+K still finds the event screens, the hive steps and each screen’s tabs', () => {
    const planner = { ...adminOwn, mayPlanHive: true };
    const found = paletteEntries(buildNav(planner).flatMap((g) => g.items)).map((e) => e.label);
    expect(found).toContain('CBFW › Events');
    expect(found).toContain('CBFW › Events › Black Gold');
    expect(found).toContain('CBFW › Events › Season 2');
    expect(found).toContain('CBFW › Hive');
    expect(found).toContain('CBFW › Hive › Draw the shape');
    expect(found).not.toContain('Hive › Draw the shape');
    expect(found).toContain('Roster › Members › This ranking · weekly');
    expect(found).toContain('CBFW › Overview › Activity');
    expect(found).toContain('CBFW › Overview › Moves');
    expect(found).toContain('Guides › Game guide › Alliance Duel');
    expect(found).toContain('Servers › Rankings › Player Ranking');
    expect(found).not.toContain('CBFW › Overview › Power and towers');
    // Not a planner: the hive has no tabs to find. Not an admin: no Season 2,
    // no Moves, and nothing from the Admin menu.
    const reader = paletteEntries(buildNav(withOwn).flatMap((g) => g.items)).map((e) => e.label);
    expect(reader).toContain('CBFW › Events › Black Gold');
    expect(reader).toContain('CBFW › Overview › Activity');
    expect(reader).toContain('CBFW › Hive');
    expect(reader).not.toContain('CBFW › Hive › Draw the shape');
    expect(reader).not.toContain('CBFW › Events › Season 2');
    expect(reader).not.toContain('CBFW › Overview › Moves');
    expect(reader).not.toContain('Roster › Members › This ranking · weekly');
  });
});
