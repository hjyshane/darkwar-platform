import { describe, expect, it } from 'vitest';
// The tabs a screen keeps for Ctrl+K, and the rows the palette makes of them.
//
// Changed on 2026-11-24: "Event guide" is labelled "Game guide" (its addresses
// are the same), and Hive is no longer an entry with its steps beneath it but
// a screen under the alliance, found as `CBFW › Hive › Draw the shape`. The
// entry with tabs of its own is now Tools (Calculator until that day).
import { sectionsIn, usableSectionsIn } from '../src/lib/adminAccess';
import type { AdminGroup } from '../src/lib/route';
import {
  type NavChild,
  type NavContext,
  type NavItem,
  buildFooter,
  buildNav,
  paletteEntries,
} from '../src/lib/shellNav';

const base = (over: Partial<NavContext> = {}): NavContext => ({
  route: 'overview',
  allianceId: null,
  own: { alliance_id: 'a1', label: 'CBFW' },
  mayViewMembers: true,
  isAdmin: false,
  // An officer: the member menu, plus Alarms under the alliance (2026-11-19).
  isOfficer: true,
  seasonNames: {},
  ...over,
});

/** An admin: the same menu, and the Admin menu under it. */
const admin = (over: Partial<NavContext> = {}): NavContext =>
  base({ isAdmin: true, mayManageGiftCodes: true, ...over });

const item = (ctx: NavContext, group: string, label: string): NavItem | undefined =>
  buildNav(ctx)
    .find((entry) => entry.id === group)
    ?.items.find((entry) => entry.label === label);

/** A screen filed under an entry. The sidebar does not draw its tabs (the page
 * carries its own strip); they are kept on it, in `tabs`, for Ctrl+K. */
const filed = (
  ctx: NavContext,
  group: string,
  label: string,
  screen: string,
): NavChild | undefined =>
  item(ctx, group, label)?.children?.find((child) => child.label === screen);

describe('sidebar tabs: game guide (called Event guide until 2026-11-24)', () => {
  const guideOf = (ctx: NavContext) => filed(ctx, 'watch', 'Guides', 'Game guide');

  it('files the Game guide under Guides as a screen, keeping its four tabs, each with its own address', () => {
    const guide = guideOf(base({ route: 'eventGuide' }));

    expect(guide).toMatchObject({ href: '#/event-guide', screen: true, current: true });
    expect(guide?.tabs?.map((tab) => [tab.label, tab.href])).toEqual([
      ['Now', '#/event-guide'],
      ['Alliance events', '#/event-guide/events'],
      ['Survival Preparedness', '#/event-guide/survival'],
      ['Alliance Duel', '#/event-guide/duel'],
    ]);
    // The same for a member and an admin: it is one menu.
    for (const ctx of [base({ isOfficer: false }), admin()]) {
      expect(guideOf(ctx)?.tabs?.map((tab) => tab.label)).toEqual(
        guide?.tabs?.map((tab) => tab.label),
      );
    }
  });

  it('marks the Game guide tab in the address, and the first when it names none', () => {
    const current = (tab?: 'duel') =>
      guideOf(base({ route: 'eventGuide', eventGuideTab: tab }))
        ?.tabs?.filter((entry) => entry.current)
        .map((entry) => entry.label);

    expect(current('duel')).toEqual(['Alliance Duel']);
    expect(current()).toEqual(['Now']);
  });

  it('marks no Game guide tab when another screen is open', () => {
    const guide = guideOf(base({ route: 'calendar' }));

    expect(guide?.current).toBe(false);
    expect(guide?.tabs?.some((tab) => tab.current)).toBe(false);
  });

  it('gives no other screen tabs', () => {
    expect(filed(base(), 'watch', 'Guides', 'Notices')).toMatchObject({ href: '#/notices' });
    expect(filed(base(), 'watch', 'Guides', 'Notices')?.tabs).toBeUndefined();
    expect(filed(base(), 'watch', 'Guides', 'Alliance guides')?.tabs).toBeUndefined();
    const calendar = filed(admin(), 'admin', 'Game data', 'Game calendar');
    expect(calendar).toMatchObject({ href: '#/calendar', screen: true });
    expect(calendar?.tabs).toBeUndefined();
    expect(filed(admin(), 'admin', 'Game data', 'Shop value')?.tabs).toBeUndefined();
  });

  it('lists a community account the Game guide tabs as children, without the one that is about our alliance', () => {
    const guide = item(
      base({ isCommunity: true, route: 'eventGuide', eventGuideTab: 'duel' }),
      'events',
      'Game guide',
    );

    expect(guide?.children?.map((child) => [child.label, child.href, child.current])).toEqual([
      ['Now', '#/event-guide', false],
      ['Survival Preparedness', '#/event-guide/survival', false],
      ['Alliance Duel', '#/event-guide/duel', true],
    ]);
    expect(item(base({ isCommunity: true }), 'events', 'Game calendar')?.children).toBeUndefined();
  });
});

describe('sidebar tabs: rankings', () => {
  it('keeps the boards on the admin’s Rankings, and Arena only for a reader who may see it', () => {
    const labelsFor = (mayViewArena: boolean | undefined) =>
      filed(admin({ route: 'rankings', mayViewArena }), 'admin', 'Servers', 'Rankings')?.tabs?.map(
        (tab) => tab.label,
      );

    expect(labelsFor(true)).toEqual(['Alliance Ranking', 'Player Ranking', 'Arena']);
    expect(labelsFor(false)).toEqual(['Alliance Ranking', 'Player Ranking']);
    // Not before it is known: an entry that arrives and is taken away is worse.
    expect(labelsFor(undefined)).toEqual(['Alliance Ranking', 'Player Ranking']);
    // An officer has no Rankings entry at all.
    expect(
      item(base({ route: 'rankings', mayViewArena: true }), 'admin', 'Servers'),
    ).toBeUndefined();
    expect(
      item(base({ route: 'rankings', mayViewArena: true }), 'watch', 'Rankings'),
    ).toBeUndefined();
  });

  it('marks the board that is open', () => {
    const ctx = admin({ route: 'crossRankings', mayViewArena: true });
    const rankings = filed(ctx, 'admin', 'Servers', 'Rankings');

    expect(item(ctx, 'admin', 'Servers')?.current).toBe(true);
    expect(rankings?.current).toBe(true);
    expect(rankings?.tabs?.filter((tab) => tab.current).map((tab) => tab.label)).toEqual([
      'Player Ranking',
    ]);
    expect(rankings?.tabs?.map((tab) => tab.href)).toEqual([
      '#/rankings',
      '#/cross-server',
      '#/arena',
    ]);
  });

  it('lists a community account the boards as children of Rankings', () => {
    const rankings = (mayViewArena: boolean | undefined) =>
      item(base({ isCommunity: true, route: 'crossRankings', mayViewArena }), 'watch', 'Rankings');

    expect(rankings(true)?.current).toBe(true);
    expect(rankings(true)?.children?.map((child) => [child.label, child.current])).toEqual([
      ['Alliance Ranking', false],
      ['Player Ranking', true],
      ['Arena', false],
    ]);
    expect(rankings(undefined)?.children?.map((child) => child.label)).toEqual([
      'Alliance Ranking',
      'Player Ranking',
    ]);
  });
});

// Changed on 2026-12-22 (owner): Settings unfolds in the sidebar like the other
// entries, its groups onto their settings. The page's own list is gone.
describe('settings: its groups, each onto its settings', () => {
  const footer = (route: 'admin' | 'overview', group: AdminGroup, section: string | null = null) =>
    buildFooter(route, true, { group, section, sectionsOf: sectionsIn });
  const settings = (...at: Parameters<typeof footer>) =>
    footer(...at).find((entry) => entry.label === 'Settings');
  const marked = (...at: Parameters<typeof footer>) =>
    settings(...at)?.children?.flatMap((group) => [
      ...(group.current ? [group.label] : []),
      ...(group.fold ?? []).filter((entry) => entry.current).map((entry) => entry.label),
    ]);

  it('lists the five groups, Access first', () => {
    expect(settings('admin', 'access')?.children?.map((group) => group.label)).toEqual([
      'Access',
      'Alliance',
      'Display',
      'Operations',
      'Shared',
    ]);
  });

  it('marks the setting in the address, the first where it names none it knows', () => {
    expect(marked('admin', 'access', 'departed')).toEqual(['Access', 'Left the alliance']);
    expect(marked('admin', 'access')).toEqual(['Access', 'Members']);
    expect(marked('admin', 'access', 'nowhere')).toEqual(['Access', 'Members']);
    expect(marked('overview', 'access')).toEqual([]);
  });

  it('puts every group and setting in Ctrl+K', () => {
    const found = paletteEntries(footer('overview', 'access')).map((entry) => [
      entry.label,
      entry.href,
    ]);
    expect(found).toContainEqual(['Settings › Display', '#/admin/display']);
    expect(found).toContainEqual(['Settings › Shared › Heroes', '#/admin/catalogue/heroes']);
  });

  it('leaves out a group with nothing in it for the reader', () => {
    const at = {
      group: 'access' as const,
      section: null,
      sectionsOf: (group: AdminGroup) => usableSectionsIn(group, 'member', []),
    };
    const listed = buildFooter('admin', true, at).find((entry) => entry.label === 'Settings');
    expect(
      listed?.children?.map((group) => [group.label, group.fold?.map((entry) => entry.label)]),
    ).toEqual([
      ['Access', ['Left the alliance']],
      ['Alliance', ['Rank changes']],
      ['Display', ['Notices']],
      ['Shared', ['Collector health', 'Unrecognized commands']],
    ]);
  });

  it('is absent when it is not to be shown', () => {
    const at = { group: 'access' as const, section: null, sectionsOf: sectionsIn };
    expect(buildFooter('admin', false, at).some((entry) => entry.label === 'Settings')).toBe(false);
  });
});

describe('palette entries', () => {
  it('lists each tab after its screen as "Entry › Screen › Tab", with the entry\'s icon and the tab\'s address', () => {
    const entries = paletteEntries(
      buildNav(base({ route: 'eventGuide', eventGuideTab: 'duel' })).flatMap(
        (group) => group.items,
      ),
    );
    const screen = entries.find((entry) => entry.label === 'Guides › Game guide');
    const duel = entries.find((entry) => entry.label === 'Guides › Game guide › Alliance Duel');

    expect(screen).toMatchObject({ href: '#/event-guide', icon: 'guides', current: true });
    expect(duel).toMatchObject({ href: '#/event-guide/duel', icon: 'guides', current: true });
    expect(entries.findIndex((entry) => entry.label === 'Guides')).toBeLessThan(
      entries.findIndex((entry) => entry === screen),
    );
    expect(entries.findIndex((entry) => entry === screen)).toBeLessThan(
      entries.findIndex((entry) => entry === duel),
    );
    // Only the open tab is marked.
    expect(
      entries.find((entry) => entry.label === 'Guides › Game guide › Alliance events')?.current,
    ).toBe(false);
  });

  it('lists an entry’s own tabs as "Screen › Tab", and the hive steps after the alliance and Hive', () => {
    // Tools is the entry whose children are its own tabs.
    const tools = paletteEntries(
      buildNav(base({ route: 'calculator', tabs: { calculator: 'wait' } })).flatMap(
        (group) => group.items,
      ),
    );

    expect(tools.find((entry) => entry.label === 'Tools › Resource wait time')).toMatchObject({
      href: '#/calculator/wait',
      icon: 'calculator',
      current: true,
    });

    // Hive was such an entry until 2026-11-24. It is a screen under the
    // alliance now, so its steps are three deep and take the alliance's icon.
    const entries = paletteEntries(
      buildNav(base({ route: 'hive', mayPlanHive: true, tabs: { hive: 'shape' } })).flatMap(
        (group) => group.items,
      ),
    );

    expect(entries.find((entry) => entry.label === 'CBFW › Hive › Draw the shape')).toMatchObject({
      href: '#/hive/shape',
      icon: 'alliance',
      current: true,
    });
    expect(entries.find((entry) => entry.label === 'CBFW › Hive')).toMatchObject({
      href: '#/hive',
      icon: 'alliance',
      current: true,
    });
    expect(entries.find((entry) => entry.label === 'Hive › Draw the shape')).toBeUndefined();
  });

  it('leaves a screen without tabs as it is', () => {
    // A member, who does not plan the hive.
    const items = buildNav(base({ isOfficer: false })).flatMap((group) => group.items);
    const entries = paletteEntries(items);

    for (const label of ['Home', 'Map']) {
      const entry = items.find((candidate) => candidate.label === label);
      expect(entry).toBeDefined();
      expect(entries.find((candidate) => candidate.label === label)).toBe(entry);
      expect(entries.filter((candidate) => candidate.label.startsWith(`${label} ›`))).toEqual([]);
    }
    // Hive, a screen under the alliance since 2026-11-24, is one row for a
    // reader with no steps to plan: nothing beneath it, and no entry of its own.
    expect(entries.filter((candidate) => candidate.label === 'CBFW › Hive')).toHaveLength(1);
    expect(entries.filter((candidate) => candidate.label.startsWith('CBFW › Hive ›'))).toEqual([]);
    expect(entries.find((candidate) => candidate.label === 'Hive')).toBeUndefined();
  });

  it('gives every row its own key, though a first tab shares its screen address', () => {
    const entries = paletteEntries(
      buildNav(admin({ mayViewArena: true, mayPlanHive: true })).flatMap((group) => group.items),
    );

    // Rankings and its first board, Members and its first ranking, the event
    // guide and Now: each pair shares an address.
    expect(entries.filter((entry) => entry.href === '#/rankings').length).toBeGreaterThan(1);
    expect(entries.filter((entry) => entry.href === '#/members').length).toBeGreaterThan(1);
    expect(new Set(entries.map((entry) => entry.key)).size).toBe(entries.length);
  });
});
