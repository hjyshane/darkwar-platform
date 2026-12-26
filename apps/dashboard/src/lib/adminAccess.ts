import { type AppRole, type Capability, type RolePermission, isAllowed } from './permissions';
import type { AdminGroup } from './route';

/** What each settings section needs, mirroring the policy that guards it.
 *
 * The page used to ask one question — `role === 'admin'` — and tell everyone
 * else "saving needs an admin". That has been wrong since 0045 made
 * permissions data: an officer granted `members.manage` can edit the member
 * table, the permission grid and the rank column, and the banner told them
 * they could not. It was also wrong in the other direction, since it implied
 * an admin-shaped answer covered all five groups.
 *
 * Two shapes of requirement, because the schema really does have two:
 *
 *   capability   the 0045 registry, editable in the Permissions grid.
 *   role         `join_codes` and `notification_channels` still spell out
 *                `current_app_role() = 'admin'` in their own policies. They
 *                are named honestly here rather than dressed up as a
 *                capability that does not exist — a capability with no
 *                policy behind it is a switch that does nothing.
 *
 * Nothing here reads `game_rank`, and nothing should: 0045 keeps R1-R5 as a
 * label precisely so a promotion in the game cannot hand out write access to
 * this app.
 *
 * This is still not the boundary. RLS refuses the write whatever this file
 * says, and every section reports what the database answered. What this buys
 * is a true sentence instead of a false one.
 */
export type AdminRequirement =
  | { kind: 'capability'; capability: string }
  | { kind: 'role'; role: AppRole }
  /** Either will do: a screen whose tabs answer to different policies
   *  (Discord: wording by capability, webhooks by role). */
  | { kind: 'anyOf'; of: readonly AdminRequirement[] };

export interface AdminSection {
  group: AdminGroup;
  /** Matches the `aria-labelledby` id already on the section. */
  id: string;
  heading: string;
  /** Other words the settings search should find it by: what a section was
   *  called before it merged, or what it holds that its heading does not say. */
  keywords?: string;
  /** Null for a section that only reads — refusing to show it would be
   *  hiding information the viewer is allowed to have. */
  requires: AdminRequirement | null;
}

/** The slug an address uses for a section, derived from the heading id it
 * already carries (`members-heading` -> `members`).
 *
 * Derived rather than stored as a second field, so a section cannot end up
 * with an id and a slug that disagree — the id is already the thing the
 * `aria-labelledby` on the panel uses. */
export function sectionSlug(section: AdminSection): string {
  return section.id.replace(/-heading$/, '');
}

const capability = (name: string): AdminRequirement => ({ kind: 'capability', capability: name });
const adminOnly: AdminRequirement = { kind: 'role', role: 'admin' };

export const ADMIN_SECTIONS: readonly AdminSection[] = [
  // app_users, role_permissions, player_ranks, player_claims -> members.manage
  {
    group: 'access',
    id: 'members-heading',
    heading: 'Members',
    requires: capability('members.manage'),
  },
  // discord_tag_board(), set_discord_tag() (0437) and set_discord_character_tag() (0440)
  // -> members.manage.
  {
    group: 'access',
    id: 'discord-tags-heading',
    heading: 'Discord tags',
    keywords: 'mention link account user id',
    requires: capability('members.manage'),
  },
  // join_codes still keys on the role directly (0021), not a capability.
  { group: 'access', id: 'join-codes-heading', heading: 'Invitations', requires: adminOnly },
  { group: 'access', id: 'departed-heading', heading: 'Left the alliance', requires: null },
  // merge_game_account() is admin-only (0404): it decides which account a
  // character's game scan opens.
  { group: 'access', id: 'merge-accounts-heading', heading: 'Merge accounts', requires: adminOnly },
  // activity_events, activity_scores -> members.manage. Read-only, but the
  // requirement is named rather than left null: `null` here means "showing
  // this to anyone who can reach the page is fine", and a table of who has
  // been paying attention is not that. The view enforces it either way.
  {
    group: 'access',
    id: 'activity-heading',
    heading: 'Activity this week',
    requires: capability('members.manage'),
  },
  {
    group: 'access',
    id: 'permissions-heading',
    heading: 'Permissions',
    requires: capability('members.manage'),
  },

  // alliance_setting('rank_tiers') -> settings.write, in the alliance on screen
  {
    group: 'alliance',
    id: 'rank-tiers-heading',
    heading: 'How ranks are decided',
    requires: capability('settings.write'),
  },
  // build_rank_period() is officer-gated (0112) and refuses the service key
  // outright; reading the report needs nothing beyond being signed in. A
  // member who reaches the Rebuild button gets the function's own 42501, not
  // a wrong rebuild.
  { group: 'alliance', id: 'rank-report-heading', heading: 'Rank changes', requires: null },
  // save_rank_period_override() / delete_rank_period_override() -> settings.write
  // (0316), the same gate as the tier settings a period's length sits beside.
  {
    group: 'alliance',
    id: 'rank-periods-heading',
    heading: 'Rank periods',
    requires: capability('settings.write'),
  },
  // enter_weekly_scores(), set_roster_membership() -> data.enter (0176).
  // Officers hold it: the collector going down is not something to route
  // through an admin.
  {
    group: 'alliance',
    id: 'manual-scores-heading',
    heading: 'Scores by hand',
    requires: capability('data.enter'),
  },
  {
    group: 'alliance',
    id: 'manual-roster-heading',
    heading: 'Roster by hand',
    requires: capability('data.enter'),
  },

  {
    group: 'display',
    id: 'metrics-heading',
    heading: 'Overview figures',
    requires: capability('settings.write'),
  },
  {
    group: 'display',
    id: 'formulas-heading',
    heading: 'Member columns',
    requires: capability('settings.write'),
  },
  {
    group: 'display',
    id: 'table-layout-heading',
    heading: 'Table columns',
    requires: capability('settings.write'),
  },
  {
    group: 'display',
    id: 'season-building-alert-heading',
    heading: 'Season building alert',
    requires: capability('settings.write'),
  },
  // alliance_trends, through save_alliance_setting (0342).
  {
    group: 'display',
    id: 'alliance-page-heading',
    heading: 'Alliance page',
    requires: capability('settings.write'),
  },
  {
    group: 'display',
    id: 'participation-bars-heading',
    heading: 'Participation score bars',
    requires: capability('settings.write'),
  },
  // tab_visibility -> an admin, spelled as a role in its policies (0295).
  {
    group: 'display',
    id: 'tab-visibility-heading',
    heading: 'Tab visibility',
    requires: adminOnly,
  },
  { group: 'display', id: 'notices-heading', heading: 'Notices', requires: null },

  // SHARED BY EVERY ALLIANCE (0200) — the group id is still `catalogue`.
  // Everything above follows the alliance on screen; everything below is the
  // same whichever one that is. The catalogue is a fact about the game.
  // heroes, pets -> catalogue.write
  // The settings registry (lib/settings/registry.ts) and the server group.
  // Written straight to app_settings, which only an admin may (0032).
  { group: 'catalogue', id: 'site-values-heading', heading: 'Site values', requires: adminOnly },
  {
    group: 'catalogue',
    id: 'heroes-heading',
    heading: 'Heroes',
    requires: capability('catalogue.write'),
  },
  {
    group: 'catalogue',
    id: 'pets-heading',
    heading: 'Pets',
    requires: capability('catalogue.write'),
  },
  // Shared by every alliance: a season and its building names are facts about the game.
  {
    group: 'catalogue',
    id: 'seasons-heading',
    heading: 'Seasons',
    requires: capability('catalogue.write'),
  },
  // Shared by every alliance, like the catalogues: an event is a fact about the game.
  {
    group: 'catalogue',
    id: 'events-heading',
    heading: 'Events',
    requires: capability('catalogue.write'),
  },
  // event_guides, event_guide_sections, game_event_score_items (0310) ->
  // guide.write / guide.edit / guide.delete, the 0078 board's own grid: a
  // guide is writing, not reference data, so it is not behind catalogue.write.
  {
    group: 'catalogue',
    id: 'event-guides-heading',
    heading: 'Event guides',
    requires: capability('guide.write'),
  },

  // game_datatables and its pieces (0343): the client's own files, read by
  // admins only, written by `dw-collector game-dump` with the service key.
  { group: 'catalogue', id: 'game-data-heading', heading: 'Game data tables', requires: adminOnly },
  // Which alliances are ours: the install, not any one of them. An admin's,
  // because it decides whose data every other screen shows.
  { group: 'catalogue', id: 'own-alliance-heading', heading: 'Our alliances', requires: adminOnly },
  // The collector writes these with the service key; there is no cloud-side
  // control, so they answer questions rather than offering buttons. One set of
  // machines captures for every alliance.
  { group: 'catalogue', id: 'collectors-heading', heading: 'Collector health', requires: null },
  {
    group: 'catalogue',
    id: 'discovery-heading',
    heading: 'Unrecognized commands',
    requires: null,
  },

  // One screen since 2026-12-21, in three tabs that answer to different
  // policies. Messages: discord_message_settings and its RPCs, by
  // discord.messages (0410, officers and admins by default); where a message
  // goes is shown to them and changed by an admin. Channels and Log:
  // notification_channels and the outbox, admin_all on the role (0076),
  // scoped to the alliance on screen (0199, 0200).
  {
    group: 'operations',
    id: 'discord-heading',
    heading: 'Discord',
    keywords: 'notifications messages webhooks channels log mentions roles',
    requires: { kind: 'anyOf', of: [capability('discord.messages'), adminOnly] },
  },
  // collector_heartbeats and refresh_jobs are officer-readable (0006); the panel is an
  // admin's, in Settings, since it is about the machines rather than the alliance.
  // server_clash_compare (0345): admins only, the function raises for anyone else.
  {
    group: 'operations',
    id: 'server-clash-heading',
    heading: 'Server clash data',
    requires: adminOnly,
  },
  {
    group: 'operations',
    id: 'queue-heading',
    heading: 'Upload queue',
    requires: adminOnly,
  },
  // settings_history (0347) is readable by admins only.
  {
    group: 'operations',
    id: 'settings-history-heading',
    heading: 'Change history',
    requires: adminOnly,
  },
];

/** Sections that merged into another: the old address, and where it opens
 *  now. A bookmark or a link in a runbook still lands on the right tab. */
const MOVED_SECTIONS: Readonly<Record<string, string>> = {
  'operations/notifications': 'operations/discord?tab=channels',
  'operations/discord-messages': 'operations/discord?tab=messages',
};

/** The address a moved section opens at now, or null when it did not move. */
export function movedSectionHash(group: AdminGroup, section: string | null): string | null {
  const to = section === null ? undefined : MOVED_SECTIONS[`${group}/${section}`];
  return to === undefined ? null : `#/admin/${to}`;
}

export function sectionsIn(group: AdminGroup): readonly AdminSection[] {
  return ADMIN_SECTIONS.filter((section) => section.group === group);
}

/** Whether the viewer's role satisfies a requirement.
 *
 * A missing grant row is a denial: a permission nobody granted and one
 * somebody revoked are the same answer.
 */
export function holds(
  requirement: AdminRequirement | null,
  role: AppRole | null | undefined,
  grants: readonly RolePermission[] | undefined,
): boolean {
  if (requirement === null) {
    return true;
  }
  if (requirement.kind === 'role') {
    return role === requirement.role;
  }
  if (requirement.kind === 'anyOf') {
    return requirement.of.some((each) => holds(each, role, grants));
  }
  return isAllowed(grants, role, requirement.capability);
}

/** What to call a requirement on screen.
 *
 * Capability labels come from the database rather than from a second copy
 * here, so renaming one in the registry renames it on this page too. The
 * capability string is the fallback: an unlabelled capability is a bug in the
 * registry, and showing its name is more useful than showing nothing.
 */
export function describe(
  requirement: AdminRequirement,
  capabilities: readonly Capability[] | undefined,
): string {
  if (requirement.kind === 'role') {
    return `the ${requirement.role} role`;
  }
  if (requirement.kind === 'anyOf') {
    return requirement.of.map((each) => describe(each, capabilities)).join(' or ');
  }
  const found = capabilities?.find((entry) => entry.capability === requirement.capability);
  return `"${found?.label ?? requirement.capability}"`;
}

/** The distinct things this group needs that the viewer does not have.
 *
 * Distinct, because Access asks for `members.manage` twice and naming it
 * twice in one sentence reads like a fault in the page.
 */
export function missingIn(
  group: AdminGroup,
  role: AppRole | null | undefined,
  grants: readonly RolePermission[] | undefined,
): readonly AdminRequirement[] {
  const missing: AdminRequirement[] = [];
  for (const section of sectionsIn(group)) {
    const requirement = section.requires;
    if (requirement === null || holds(requirement, role, grants)) {
      continue;
    }
    const already = missing.some((entry) => JSON.stringify(entry) === JSON.stringify(requirement));
    if (!already) {
      missing.push(requirement);
    }
  }
  return missing;
}

/** Whether the group holds anything at all the viewer may change.
 *
 * Used to mark the tab, not to remove it. A group that is entirely read-only
 * for you is still worth reading — Operations is read-only for everybody
 * except its one Discord section — and hiding it would answer "where did
 * Catalogue go" with silence.
 */
export function canWriteAnything(
  group: AdminGroup,
  role: AppRole | null | undefined,
  grants: readonly RolePermission[] | undefined,
): boolean {
  return sectionsIn(group).some(
    (section) => section.requires !== null && holds(section.requires, role, grants),
  );
}

/** Who may open the settings area at all.
 *
 * Member and above. Not a boundary — RLS is, and every section below already
 * reports what the database said — but a `viewer` who types `#/admin` was
 * being shown five groups of forms for an alliance they have not been admitted
 * to, and reading that screen as "I am nearly in" is a fair reading of it.
 * A signed-in account with no role yet has one thing to do, and it is on the
 * sign-in page, not here.
 */
export function mayOpenSettings(role: AppRole | null | undefined): boolean {
  return role === 'member' || role === 'officer' || role === 'admin';
}

/** The sections of a group this reader may actually use.
 *
 * A section with no requirement is usable by anyone who got this far: those
 * are the read-only screens — who left, the rank report, where notices moved —
 * and they are the reason a group stays visible when its forms are not.
 *
 * This DOES remove things, unlike `canWriteAnything`, which only marks them.
 * The difference is what the two answer: that one says "is any of this yours",
 * used to word a sentence; this one decides whether a form is drawn. Drawing a
 * form nobody may submit is what made the settings screen look operable to a
 * reader who could change nothing in it.
 */
export function usableSectionsIn(
  group: AdminGroup,
  role: AppRole | null | undefined,
  grants: readonly RolePermission[] | undefined,
): readonly AdminSection[] {
  return sectionsIn(group).filter((section) => holds(section.requires, role, grants));
}
