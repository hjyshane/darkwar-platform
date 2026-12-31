import { describe, expect, it } from 'vitest';
import {
  ALLIANCE_VIEWS,
  HIVE,
  MEMBERS,
  PLANNER,
  accountTabFromHash,
  allianceHash,
  allianceIdFromHash,
  allianceViewFromHash,
  calculatorTabFromHash,
  giftInviteSecretFromHash,
  landsOnSection,
  plannerKindFromHash,
  routeFromHash,
} from '../src/lib/route';
import { type NavContext, type NavItem, buildNav } from '../src/lib/shellNav';

const UUID = '22222222-2222-4222-8222-222222222201';

describe('tab addresses', () => {
  it('keeps every bare address on its screen, and on its first tab', () => {
    expect(routeFromHash('#/members')).toBe('members');
    expect(MEMBERS.fromHash('#/members')).toBe('settled');
    expect(routeFromHash('#/hive')).toBe('hive');
    expect(HIVE.fromHash('#/hive')).toBe('plan');
    expect(routeFromHash('#/planner')).toBe('planner');
    expect(PLANNER.fromHash('#/planner')).toBe('raise');
  });

  it('gives each tab an address that comes back as the same screen and tab', () => {
    for (const tab of MEMBERS.tabs) {
      expect(routeFromHash(MEMBERS.hash(tab.id))).toBe('members');
      expect(MEMBERS.fromHash(MEMBERS.hash(tab.id))).toBe(tab.id);
    }
    for (const tab of HIVE.tabs) {
      expect(routeFromHash(HIVE.hash(tab.id))).toBe('hive');
      expect(HIVE.fromHash(HIVE.hash(tab.id))).toBe(tab.id);
    }
    for (const tab of PLANNER.tabs) {
      expect(routeFromHash(PLANNER.hash(tab.id))).toBe('planner');
      expect(PLANNER.fromHash(PLANNER.hash(tab.id))).toBe(tab.id);
    }
  });

  it('writes the first tab as the bare address', () => {
    expect(MEMBERS.hash('settled')).toBe('#/members');
    expect(MEMBERS.hash('running')).toBe('#/members/running');
    expect(HIVE.hash('plan')).toBe('#/hive');
  });

  it('does not take an unknown tab for the screen', () => {
    expect(routeFromHash('#/hive/nope')).toBe('overview');
    expect(routeFromHash('#/planner/nope')).toBe('overview');
  });

  it('puts an alliance view after its id, and still finds the id', () => {
    for (const view of ALLIANCE_VIEWS) {
      const hash = allianceHash(UUID, view.id);
      expect(routeFromHash(hash)).toBe('alliance');
      expect(allianceIdFromHash(hash)).toBe(UUID);
      expect(allianceViewFromHash(hash)).toBe(view.id);
    }
    // Only the address with no view is bare: Members is written out like the
    // rest. The bare one names no view, and the page opens on its own first.
    expect(allianceHash(UUID)).toBe(`#/alliance/${UUID}`);
    expect(allianceHash(UUID, 'members')).toBe(`#/alliance/${UUID}/members`);
    expect(allianceHash(UUID, 'overview')).toBe(`#/alliance/${UUID}/overview`);
    expect(allianceViewFromHash(`#/alliance/${UUID}`)).toBeNull();
    expect(allianceViewFromHash('#/members')).toBeNull();
  });

  it('lists the alliance views in the order the page draws them', () => {
    expect(ALLIANCE_VIEWS.map((view) => [view.id, view.label])).toEqual([
      ['overview', 'Overview'],
      ['members', 'Members'],
      ['moves', 'Moves'],
      ['activity', 'Activity'],
      ['names', 'Also known as'],
    ]);
  });

  it('sends the retired Power, Ranking and Against the server addresses to Activity, which took them over', () => {
    for (const retired of ['power', 'board', 'compare']) {
      const hash = `#/alliance/${UUID}/${retired}`;
      expect(ALLIANCE_VIEWS.map((view) => view.id as string)).not.toContain(retired);
      expect(routeFromHash(hash)).toBe('alliance');
      expect(allianceIdFromHash(hash)).toBe(UUID);
      expect(allianceViewFromHash(hash)).toBe('activity');
    }
    // An address nobody ever handed out is still not the alliance page.
    expect(routeFromHash(`#/alliance/${UUID}/nope`)).toBe('overview');
    expect(allianceViewFromHash(`#/alliance/${UUID}/nope`)).toBeNull();
  });
});

const base = (over: Partial<NavContext> = {}): NavContext => ({
  route: 'overview',
  allianceId: null,
  own: { alliance_id: UUID, label: 'CBFW' },
  mayViewMembers: true,
  isAdmin: false,
  // An officer: the member menu, plus Alarms under the alliance (2026-11-19).
  isOfficer: true,
  seasonNames: {},
  ...over,
});

/** An admin: the same menu, and the Admin menu under it. */
const admin = (over: Partial<NavContext> = {}): NavContext => base({ isAdmin: true, ...over });

const entry = (ctx: NavContext, group: string, label: string): NavItem | undefined =>
  buildNav(ctx)
    .find((candidate) => candidate.id === group)
    ?.items.find((candidate) => candidate.label === label);

/** A screen filed under an entry: its own tabs are not drawn in the sidebar,
 * but are kept on the child for Ctrl+K. */
const filed = (ctx: NavContext, group: string, under: string, label: string) =>
  entry(ctx, group, under)?.children?.find((child) => child.label === label);

/** Our alliance's page, the first screen under its entry (2026-11-08). */
const ownPage = (ctx: NavContext) => filed(ctx, 'watch', 'CBFW', 'Overview');

describe('sidebar tabs for the alliance screens', () => {
  it('keeps the two ranking tabs on Members, in the Roster of the admin, marking the open one', () => {
    const ctx = admin({ route: 'members', tabs: { members: 'running' } });
    const members = filed(ctx, 'admin', 'Roster', 'Members');

    expect(members).toMatchObject({ href: '#/members', screen: true, current: true });
    expect(members?.tabs?.map((tab) => [tab.label, tab.href, tab.current])).toEqual([
      ['Last ranking', '#/members', false],
      ['This ranking · weekly', '#/members/running', true],
    ]);
    // The bare address is the first tab.
    expect(
      filed(admin({ route: 'members' }), 'admin', 'Roster', 'Members')
        ?.tabs?.filter((tab) => tab.current)
        .map((tab) => tab.label),
    ).toEqual(['Last ranking']);
    // Members is no longer under our alliance's entry, for anybody.
    expect(filed(ctx, 'watch', 'CBFW', 'Members')).toBeUndefined();
    expect(filed(base({ route: 'members' }), 'watch', 'CBFW', 'Members')).toBeUndefined();
  });

  it('keeps the hive steps on Hive, a screen under the alliance, for a planner only (2026-11-24)', () => {
    // A member (the Merchant tester that once stood beside Hive for officers
    // was archived on 2026-12-11).
    const hive = (mayPlanHive: boolean | undefined, tab?: 'people') =>
      filed(
        base({ route: 'hive', mayPlanHive, tabs: { hive: tab }, isOfficer: false }),
        'watch',
        'CBFW',
        'Hive',
      );

    // The steps are the screen's own tabs now: the page draws them, the
    // sidebar keeps them for Ctrl+K.
    expect(hive(true, 'people')?.tabs?.map((c) => [c.label, c.href, c.current])).toEqual([
      ['Plan', '#/hive', false],
      ['Draw the shape', '#/hive/shape', false],
      ['Who goes where', '#/hive/people', true],
    ]);
    // The bare address is the plan.
    expect(
      hive(true)
        ?.tabs?.filter((c) => c.current)
        .map((c) => c.label),
    ).toEqual(['Plan']);
    // Everybody else sees the plan and nothing else: the screen, with no steps.
    expect(hive(false)).toMatchObject({ href: '#/hive', current: true, screen: true });
    expect(hive(false)?.tabs).toBeUndefined();
    expect(hive(undefined)).toMatchObject({ href: '#/hive', current: true, screen: true });
    expect(hive(undefined)?.tabs).toBeUndefined();
    // Hive is a screen under our alliance's entry, not an entry of its own.
    const planner = base({ route: 'hive', mayPlanHive: true });
    expect(entry(planner, 'watch', 'Hive')).toBeUndefined();
    expect(entry(planner, 'watch', 'CBFW')?.current).toBe(true);
  });

  it('files the planner and calculator pages under Tools, which was Calculator', () => {
    const under = (ctx: NavContext) =>
      buildNav(ctx)
        .flatMap((group) => group.items)
        .find((item) => item.label === 'Tools');
    for (const ctx of [base({ route: 'planner' }), admin({ route: 'planner' })]) {
      const entry = under(ctx);
      expect(entry?.current).toBe(true);
      expect(entry?.children?.map((child) => [child.label, child.href, child.current])).toEqual([
        ['Upgrade cost', '#/calculator', false],
        ['Resource wait time', '#/calculator/wait', false],
        ['Virus resistance', '#/calculator/resistance', false],
        ['T11 Planner', '#/calculator/t11', false],
        ['Planner', '#/planner', true],
        ['Siege simulator', '#/siege-sim', false],
        ['Merchant builder', '#/merchant-builder', false],
        ['Capture plan', '#/capture-plan', false],
        ['Kill day radar', '#/kill-day', false],
        ['Text studio', '#/text-studio', false],
      ]);
    }
    // The siege simulator is filed there too (0385), and keeps Tools current.
    const siege = under(base({ route: 'siegeSim' }));
    expect(siege?.current).toBe(true);
    expect(siege?.children?.filter((child) => child.current).map((child) => child.href)).toEqual([
      '#/siege-sim',
    ]);
    expect(routeFromHash('#/siege-sim')).toBe('siegeSim');
    // So is the Merchant builder (2026-12-11); its first address still lands.
    const builder = under(base({ route: 'tradeShop' }));
    expect(builder?.current).toBe(true);
    expect(builder?.children?.filter((child) => child.current).map((child) => child.href)).toEqual([
      '#/merchant-builder',
    ]);
    expect(routeFromHash('#/merchant-builder')).toBe('tradeShop');
    expect(routeFromHash('#/trade-shop')).toBe('tradeShop');
    // The Kill day radar (2026-12-23), where its push alerts open.
    const radar = under(base({ route: 'killDay' }));
    expect(radar?.current).toBe(true);
    expect(radar?.children?.filter((child) => child.current).map((child) => child.href)).toEqual([
      '#/kill-day',
    ]);
    expect(routeFromHash('#/kill-day')).toBe('killDay');
    // And the Text studio (2026-12-21).
    const studio = under(base({ route: 'textStudio' }));
    expect(studio?.current).toBe(true);
    expect(studio?.children?.filter((child) => child.current).map((child) => child.href)).toEqual([
      '#/text-studio',
    ]);
    expect(routeFromHash('#/text-studio')).toBe('textStudio');
    const wait = under(base({ route: 'calculator', tabs: { calculator: 'wait' } }));
    expect(wait?.children?.filter((child) => child.current).map((child) => child.label)).toEqual([
      'Resource wait time',
    ]);
    expect(routeFromHash('#/calculator/wait')).toBe('calculator');
    expect(calculatorTabFromHash('#/calculator/wait')).toBe('wait');
    const t11 = under(base({ route: 'calculator', tabs: { calculator: 't11' } }));
    expect(t11?.current).toBe(true);
    expect(t11?.children?.filter((child) => child.current)).toMatchObject([
      { label: 'T11 Planner', href: '#/calculator/t11' },
    ]);
    expect(routeFromHash('#/calculator/t11')).toBe('calculator');
    expect(routeFromHash('#/calculator/t11?mode=repair')).toBe('calculator');
    expect(calculatorTabFromHash('#/calculator/t11?mode=repair')).toBe('t11');
    expect(calculatorTabFromHash('#/calculator?kind=chip&subject=4')).toBe('cost');
    expect(routeFromHash('#/calculator/nope')).toBe('overview');
  });

  it('opens the one planner page from the two pages it used to have', () => {
    for (const old of ['settings', 'upgrades']) {
      expect(routeFromHash(`#/planner/${old}`)).toBe('planner');
      expect(PLANNER.fromHash(`#/planner/${old}`)).toBe('raise');
    }
    expect(PLANNER.tabs.map((tab) => tab.id)).toEqual(['raise']);
    expect(routeFromHash('#/account/plans')).toBe('account');
  });

  it('opens My account on the tab its address names, and only those two', () => {
    expect(routeFromHash('#/account/gift-key')).toBe('account');
    expect(accountTabFromHash('#/account/gift-key')).toBe('account');
    expect(accountTabFromHash('#/account/plans')).toBe('plans');
    expect(accountTabFromHash('#/account')).toBeNull();
    expect(accountTabFromHash('#/account/posts')).toBeNull();
  });

  it('reopens Manage account when the game hands a phone back mid-QR', () => {
    // GiftKeyQr's resume rides on whichever account address the QR was opened from.
    expect(accountTabFromHash('#/account/gift-key?qr=abc&qrstore=vn')).toBe('account');
    expect(accountTabFromHash('#/account?qr=abc&qrstore=global')).toBe('account');
    expect(accountTabFromHash('#/account?other=1')).toBeNull();
    expect(accountTabFromHash('#/account/plans?qr=abc')).toBe('plans');
    expect(landsOnSection('#/account/gift-key?qr=abc')).toBe(true);
  });

  it('lets only the gift-key link keep its scroll, so the shell does not undo the landing', () => {
    expect(landsOnSection('#/account/gift-key')).toBe(true);
    expect(landsOnSection('#/account/plans')).toBe(false);
    expect(landsOnSection('#/account')).toBe(false);
    expect(landsOnSection('#/gift-codes')).toBe(false);
  });

  it('opens an invite link signed out, with the page query after it', () => {
    const secret = 'a'.repeat(64);
    expect(routeFromHash(`#/gift-invite/${secret}`)).toBe('giftInvite');
    expect(routeFromHash(`#/gift-invite/${secret}?qr=x`)).toBe('giftInvite');
    expect(giftInviteSecretFromHash(`#/gift-invite/${secret}?qr=x`)).toBe(secret);
    expect(giftInviteSecretFromHash('#/gift-invite/short')).toBeNull();
    expect(routeFromHash('#/gift-invite/short')).not.toBe('giftInvite');
  });

  it('sends the five old per-kind planner addresses to What to raise', () => {
    for (const kind of ['building', 'research', 'heroes', 'vehicle', 'pets']) {
      expect(routeFromHash(`#/planner/${kind}`)).toBe('planner');
      expect(PLANNER.fromHash(`#/planner/${kind}`)).toBe('raise');
      expect(plannerKindFromHash(`#/planner/${kind}`)).toBe(kind);
    }
    expect(plannerKindFromHash('#/planner/settings')).toBeNull();
    expect(plannerKindFromHash('#/planner')).toBeNull();
  });

  it("keeps our alliance views on the entry's Overview, but not past names, which depend on its data", () => {
    const page = ownPage(
      base({ route: 'alliance', allianceId: UUID, tabs: { alliance: 'activity' } }),
    );

    expect(page?.href).toBe(`#/alliance/${UUID}`);
    expect(page?.tabs?.map((tab) => [tab.label, tab.href])).toEqual([
      ['Overview', `#/alliance/${UUID}/overview`],
      ['Members', `#/alliance/${UUID}/members`],
      ['Activity', `#/alliance/${UUID}/activity`],
    ]);
    expect(page?.tabs?.filter((tab) => tab.current).map((tab) => tab.href)).toEqual([
      `#/alliance/${UUID}/activity`,
    ]);
  });

  it('keeps Moves for an admin only, after Members', () => {
    const page = ownPage(
      admin({ route: 'alliance', allianceId: UUID, tabs: { alliance: 'moves' } }),
    );

    expect(page?.tabs?.map((tab) => tab.label)).toEqual([
      'Overview',
      'Members',
      'Moves',
      'Activity',
    ]);
    expect(page?.tabs?.filter((tab) => tab.current).map((tab) => tab.href)).toEqual([
      `#/alliance/${UUID}/moves`,
    ]);
    for (const ctx of [base(), base({ isOfficer: false })]) {
      expect(ownPage(ctx)).toBeDefined();
      expect(ownPage(ctx)?.tabs?.map((tab) => tab.label)).not.toContain('Moves');
    }
  });

  it('marks Overview for the bare address of our own page, and Activity for the retired one', () => {
    const marked = (hash: string) =>
      ownPage(
        base({
          route: routeFromHash(hash),
          allianceId: allianceIdFromHash(hash),
          tabs: { alliance: allianceViewFromHash(hash) ?? undefined },
        }),
      )
        ?.tabs?.filter((tab) => tab.current)
        .map((tab) => tab.label);

    expect(marked(`#/alliance/${UUID}`)).toEqual(['Overview']);
    expect(marked(`#/alliance/${UUID}/members`)).toEqual(['Members']);
    expect(marked(`#/alliance/${UUID}/power`)).toEqual(['Activity']);
    expect(marked(`#/alliance/${UUID}/board`)).toEqual(['Activity']);
    expect(marked(`#/alliance/${UUID}/compare`)).toEqual(['Activity']);
    // Somebody else's page marks nothing of ours.
    expect(marked('#/alliance/33333333-3333-4333-8333-333333333301/members')).toEqual([]);
  });

  it('marks no alliance view while another screen is open', () => {
    const page = ownPage(base({ route: 'overview' }));

    expect(page).toBeDefined();
    expect(page?.current).toBe(false);
    expect(page?.tabs?.some((tab) => tab.current)).toBe(false);
  });
});

describe('the Merchant tester, archived on 2026-12-11', () => {
  // It stood beside Hive for officers from 2026-11-20 (moved 2026-11-24); Tools
  // › Merchant builder does its job now. No line for anybody, but the address
  // still opens the page.
  it('has no line for anybody', () => {
    for (const over of [
      { isOfficer: true },
      { isOfficer: false, isAdmin: true },
      { isOfficer: false },
      { isOfficer: true, isCommunity: true },
    ]) {
      const every = buildNav(base(over))
        .flatMap((group) => group.items)
        .flatMap((item) => [item.label, ...(item.children ?? []).map((c) => c.label)]);
      expect(every).not.toContain('Merchant tester');
    }
  });

  it('still opens at its address', () => {
    expect(routeFromHash('#/base-placement')).toBe('basePlacement');
  });
});
