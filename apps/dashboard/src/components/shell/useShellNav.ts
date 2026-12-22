import { useEffect, useState } from 'react';
import { mayOpenSettings, usableSectionsIn } from '../../lib/adminAccess';
import { useEditMode } from '../../lib/editMode';
import { useT } from '../../lib/i18n';
import { type MenuEditRef, storedMenuRefs } from '../../lib/menuOverrides';
import { isAllowed, usePermissions } from '../../lib/permissions';
import {
  HIVE,
  MEMBERS,
  type Route,
  adminGroupFromHash,
  adminSectionFromHash,
  allianceViewFromHash,
  calculatorTabFromHash,
  eventGuideTabFromHash,
} from '../../lib/route';
import { FALLBACK_SEASONS, currentSeason, pastSeason, useSeasons } from '../../lib/seasons';
import { type NavGroup, type NavItem, breadcrumb, buildFooter, buildNav } from '../../lib/shellNav';
import { isTabShown, useTabVisibility } from '../../lib/tabVisibility';
import { useUiOverrides } from '../../lib/uiOverrides';
import { useOwnAlliance } from '../../lib/useOwnAlliance';
import { useSession } from '../../lib/useSession';

/** The sidebar's groups for the screen being shown, with the gates the old tab
 * bars carried: Members needs `members.view`, Migration is for officers,
 * Season 2 for admins, and an admin can hide any tab from a role (0295). Hiding
 * an entry withholds nothing; RLS does that. */
export function useShellNav(
  route: Route,
  allianceId: string | null,
  hash: string,
): {
  groups: NavGroup[];
  footer: NavItem[];
  crumbs: string[];
  /** An admin in edit mode, arranging the menu. */
  editingMenu: boolean;
  /** The menu entries an admin has changed, for "Reset the menu". */
  storedMenu: MenuEditRef[];
  /** Whether Ctrl K looks up players and alliances: for the roles that may
   * read them (0065's member_read), so nobody is offered a search RLS empties. */
  findsPeople: boolean;
} {
  const { data: session } = useSession();
  const { data: ownAlliance } = useOwnAlliance();
  const { data: permissions, isPending } = usePermissions();
  const seasons = useSeasons();
  const overrides = useUiOverrides();
  const tabRules = useTabVisibility();
  const t = useT();

  const isAdmin = session?.role === 'admin';
  const { editing } = useEditMode();
  const editingMenu = editing && isAdmin;
  const now = new Date();
  const list = seasons.data ?? FALLBACK_SEASONS;
  const groups = buildNav({
    route,
    allianceId,
    own:
      ownAlliance == null
        ? null
        : {
            alliance_id: ownAlliance.alliance_id,
            label: ownAlliance.code ?? ownAlliance.name ?? 'Alliance',
          },
    mayViewMembers: isPending
      ? undefined
      : isAllowed(permissions?.grants, session?.role, 'members.view'),
    isAdmin,
    isOfficer: isAdmin || session?.role === 'officer',
    isCommunity: session?.role === 'community',
    eventGuideTab: eventGuideTabFromHash(hash),
    tabs: {
      members: MEMBERS.fromHash(hash),
      hive: HIVE.fromHash(hash),
      calculator: calculatorTabFromHash(hash),
      alliance: allianceViewFromHash(hash) ?? undefined,
    },
    mayPlanHive: isPending ? undefined : isAllowed(permissions?.grants, session?.role, 'hive.plan'),
    mayViewArena: isPending
      ? undefined
      : isAllowed(permissions?.grants, session?.role, 'arena.view'),
    mayManageGiftCodes: isPending
      ? undefined
      : isAllowed(permissions?.grants, session?.role, 'giftcodes.manage'),
    mayManageSheets: isPending
      ? undefined
      : isAllowed(permissions?.grants, session?.role, 'sheets.manage'),
    overrides,
    showHiddenMenu: editingMenu,
    tabShown: (tab) => isTabShown(tabRules, tab, session?.role),
    t,
    seasonNames: {
      '#/season': currentSeason(list, now)?.name,
      '#/season2': pastSeason(list, now)?.name,
    },
  });
  // Always there for an admin. A member or officer who has opened Settings from
  // a link gets it while they are in it: it is the only list of what is there.
  const footer = buildFooter(
    route,
    isAdmin || (route === 'admin' && mayOpenSettings(session?.role)),
    {
      group: adminGroupFromHash(hash) ?? 'access',
      section: adminSectionFromHash(hash),
      sectionsOf: (group) => usableSectionsIn(group, session?.role, permissions?.grants),
    },
    t,
  );
  return {
    groups,
    footer,
    crumbs: breadcrumb(groups, footer, route, t),
    editingMenu,
    storedMenu: editingMenu ? storedMenuRefs(groups, overrides) : [],
    findsPeople:
      session?.role === 'member' || session?.role === 'officer' || session?.role === 'admin',
  };
}

/** The current time, refreshed on an interval: the top bar's clock. */
export function useNow(everyMs: number): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), everyMs);
    return () => window.clearInterval(timer);
  }, [everyMs]);
  return now;
}
