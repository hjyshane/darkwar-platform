import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { ViewAsPicker } from '../../components/ViewAs';
import {
  canWriteAnything,
  describe,
  missingIn,
  movedSectionHash,
  sectionSlug,
  usableSectionsIn,
} from '../../lib/adminAccess';
import { fieldsOf } from '../../lib/memberFormulas';
import { usePermissions } from '../../lib/permissions';
import { ADMIN_GROUPS, type AdminGroup, adminHash } from '../../lib/route';
import { replaceHash } from '../../lib/useHash';
import { useActiveAlliance } from '../../lib/useMyAlliances';
import { useSession } from '../../lib/useSession';
import { fetchRoster } from '../roster/RosterPanel';
import { allianceLabel } from '../season/boards';
import { ActivitySetting } from './ActivitySetting';
import { AllianceTrendsSetting } from './AllianceTrendsSetting';
import { CollectorHealth } from './CollectorHealth';
import { DepartedSetting } from './DepartedSetting';
import { DiscordSettings } from './DiscordSettings';
import { DiscoveryInbox } from './DiscoveryInbox';
import { EventGuidesSetting } from './EventGuidesSetting';
import { EventsSetting } from './EventsSetting';
import { FormulaSetting } from './FormulaSetting';
import { GameDataSetting } from './GameDataSetting';
import { HeroesSetting } from './HeroesSetting';
import { JoinCodesSetting } from './JoinCodesSetting';
import { ManualRosterSetting } from './ManualRosterSetting';
import { ManualScoresSetting } from './ManualScoresSetting';
import { MembersSetting } from './MembersSetting';
import { MergeAccountsSetting } from './MergeAccountsSetting';
import { OverviewMetricsSetting } from './OverviewMetricsSetting';
import { OwnAllianceSetting } from './OwnAllianceSetting';
import { ParticipationBarsSetting } from './ParticipationBarsSetting';
import { PermissionsSetting } from './PermissionsSetting';
import { PetsSetting } from './PetsSetting';
import { QueueStatus } from './QueueStatus';
import { RankPeriodsSetting } from './RankPeriodsSetting';
import { RankReportSetting } from './RankReportSetting';
import { RankTiersSetting } from './RankTiersSetting';
import { SeasonBuildingAlertSetting } from './SeasonBuildingAlertSetting';
import { SeasonsSetting } from './SeasonsSetting';
import { ServerClashSetting } from './ServerClashSetting';
import { SettingsHistory } from './SettingsHistory';
import { SettingsSearch } from './SettingsSearch';
import { SiteValuesSetting } from './SiteValuesSetting';
import { TabVisibilitySetting } from './TabVisibilitySetting';
import { TableLayoutSetting } from './TableLayoutSetting';

/** Settings an admin can change without a deploy.
 *
 * One group per screen rather than twelve sections stacked. Stacking meant
 * twelve queries fired to read one setting, and no way to send somebody to
 * the setting you meant — the address said `#/admin` whichever one you were
 * looking at. Only the open group mounts, so only its queries run.
 *
 * The role check here is a courtesy, not the boundary. RLS refuses the write
 * whatever this component renders, and each section reports what the
 * database said rather than hiding the control and leaving a non-admin
 * wondering. Telling someone why they cannot do a thing beats pretending the
 * thing does not exist.
 *
 * What that courtesy says is now per group. It used to be one sentence —
 * "saving needs an admin" — asked once for all five, and it had been wrong
 * since 0045 turned permissions into data: an officer holding
 * `members.manage` may edit members, the permission grid and the rank
 * column, and was told they could not. `lib/adminAccess.ts` holds the map of
 * section to requirement and why each one is shaped the way it is.
 */
export function AdminPage({ group, section }: { group: AdminGroup; section: string | null }) {
  const { data: session } = useSession();
  const { data: permissions } = usePermissions();
  const { active } = useActiveAlliance();
  const role = session?.role;
  const grants = permissions?.grants;
  const missing = missingIn(group, role, grants);
  // One panel per address. Every section in a group used to mount at once,
  // which meant opening Access ran five screens' worth of queries to read one
  // of them — and on a phone the answer you wanted was four scrolls down.
  // An unknown slug falls back to the first section rather than rendering an
  // empty group, the same way an unknown group falls back to the overview.
  // The sections this reader may use, not every section the group has. A form
  // nobody may submit is what made this screen look operable to somebody who
  // could change nothing in it — the courtesy sentence above says why they are
  // absent, and the database would refuse the write regardless.
  const sections = usableSectionsIn(group, role, grants);
  // A section that merged into another (Discord, 2026-12-21) still answers
  // its old address, by moving to the new one without a history entry.
  const moved = movedSectionHash(group, section);
  useEffect(() => {
    if (moved !== null) replaceHash(moved);
  }, [moved]);
  const open = sections.find((entry) => sectionSlug(entry) === section) ?? sections[0];
  const openSlug = open === undefined ? '' : sectionSlug(open);

  return (
    <main className="admin-screen">
      {/* Preview the site as another role (previewRole.ts). At the top of
          Settings because it is an admin's tool; the banner it raises on every
          screen is the way back. */}
      <div className="view-as-bar" data-tour="settings-view-as">
        <ViewAsPicker goHome />
      </div>
      <section aria-labelledby="admin-heading">
        <div className="entity">
          <header className="entity-head">
            <span aria-hidden="true" className="entity-mark">
              ST
            </span>
            <div>
              <h2 id="admin-heading">Settings</h2>
              <p className="entity-meta">
                <span>{ADMIN_GROUPS.find((entry) => entry.group === group)?.label}</span>
                {active !== null && group !== 'catalogue' && (
                  <span>{allianceLabel(active.name, active.code)}</span>
                )}
              </p>
            </div>
          </header>
          {/* No figures under the name (owner, 2026-12-04). There were four:
              the group (a fourth "Display" on a screen already naming it in
              the header and both tab bars), "8 of 8" sections, the alliance
              ("—" until one is chosen) and the role. The two that could say
              something, a missing permission and the alliance, are said in a
              sentence just below. */}
        </div>
        {/* Which alliance these are for (0200). Every group but Shared follows
            the alliance on screen, and with two pinned the same screen showed
            one alliance's grid and the other's columns. Named here so nobody
            has to remember which way the switcher is set. */}
        {active !== null && (
          <p className="subtle">
            {group === 'catalogue' ? (
              <>These are shared by every alliance.</>
            ) : (
              <>
                For <strong>{allianceLabel(active.name, active.code)}</strong> only. Switch alliance
                at the top to change another's; <a href={adminHash('catalogue')}>Shared</a> holds
                what every alliance has in common.
              </>
            )}
          </p>
        )}
        {session?.email == null ? (
          <p className="empty">
            <a href="#/login">Sign in</a> to change these.
          </p>
        ) : (
          missing.length > 0 && (
            <p className="empty">
              You are signed in as <strong>{role}</strong>.{' '}
              {canWriteAnything(group, role, grants)
                ? 'Some of this group needs '
                : 'Changing anything here needs '}
              {missing.map((requirement, index) => (
                <span key={describe(requirement, permissions?.capabilities)}>
                  {index > 0 && (index === missing.length - 1 ? ' and ' : ', ')}
                  <strong>{describe(requirement, permissions?.capabilities)}</strong>
                </span>
              ))}
              . Reading is fine, and the database refuses the write rather than this page.
            </p>
          )
        )}
        {/* Every group's sections this reader may use, by name (2026-11-24). */}
        <SettingsSearch
          sections={ADMIN_GROUPS.flatMap((entry) => usableSectionsIn(entry.group, role, grants))}
        />
        {/* Same markup and the same aria-current as the main nav, so the
            selected state cannot drift between the two bars. */}
        <nav aria-label="Settings groups" className="tabs subtabs" data-tour="settings-groups">
          {ADMIN_GROUPS.map((entry) => (
            <a
              key={entry.group}
              aria-current={entry.group === group ? 'page' : undefined}
              className="tab"
              href={adminHash(entry.group)}
            >
              {entry.label}
            </a>
          ))}
        </nav>
        {/* The sections of this group, one of which is on screen. Same markup
            as the group bar above it, so the two selected states cannot drift
            apart. */}
        <nav
          aria-label={`${group} settings`}
          className="tabs subtabs"
          data-tour="settings-sections"
        >
          {sections.map((entry) => (
            <a
              key={entry.id}
              aria-current={sectionSlug(entry) === openSlug ? 'page' : undefined}
              className="tab"
              href={adminHash(group, sectionSlug(entry))}
            >
              {entry.heading}
            </a>
          ))}
        </nav>
      </section>

      {sections.length === 0 && (
        <section aria-labelledby="admin-none-heading">
          <h2 id="admin-none-heading">Nothing here is yours</h2>
          <p className="empty">
            Every part of this group needs a permission you do not hold, so there is nothing to
            draw. The other groups are still listed above — some of them may have a screen you can
            read.
          </p>
        </section>
      )}

      {sections.length > 0 && group === 'access' && <AccessGroup section={openSlug} />}
      {sections.length > 0 && group === 'alliance' && <AllianceGroup section={openSlug} />}
      {sections.length > 0 && group === 'display' && <DisplayGroup section={openSlug} />}
      {sections.length > 0 && group === 'catalogue' && <CatalogueGroup section={openSlug} />}
      {sections.length > 0 && group === 'operations' && <OperationsGroup section={openSlug} />}
    </main>
  );
}

/** Who is in, and what they may do once they are. */
function AccessGroup({ section }: { section: string }) {
  return (
    <>
      {section === 'members' && (
        <section aria-labelledby="members-heading">
          <h2 id="members-heading">Members</h2>
          <MembersSetting />
        </section>
      )}

      {section === 'join-codes' && (
        <section aria-labelledby="join-codes-heading">
          <h2 id="join-codes-heading">Invitations</h2>
          <JoinCodesSetting />
        </section>
      )}

      {/* Not on the roster. A departure is administrative tidying-up, and
          showing it where the whole alliance reads the member table turns it
          into an announcement nobody asked for. */}
      {section === 'departed' && (
        <section aria-labelledby="departed-heading">
          <h2 id="departed-heading">Left the alliance</h2>
          <DepartedSetting />
        </section>
      )}

      {section === 'merge-accounts' && (
        <section aria-labelledby="merge-accounts-heading">
          <h2 id="merge-accounts-heading">Merge accounts</h2>
          <MergeAccountsSetting />
        </section>
      )}

      {/* Beside the member table rather than on the roster, for the same
          reason departures are: this is a record of who is paying attention,
          and putting it where the whole alliance reads turns a nudge into a
          public league table of effort. */}
      {section === 'activity' && (
        <section aria-labelledby="activity-heading">
          <h2 id="activity-heading">Activity this week</h2>
          <ActivitySetting />
        </section>
      )}

      {section === 'permissions' && (
        <section aria-labelledby="permissions-heading">
          <h2 id="permissions-heading">Permissions</h2>
          <PermissionsSetting />
        </section>
      )}
    </>
  );
}

/** Facts about our own alliance, and how it grades people. */
function AllianceGroup({ section }: { section: string }) {
  return (
    <>
      {section === 'rank-tiers' && (
        <section aria-labelledby="rank-tiers-heading">
          <h2 id="rank-tiers-heading">How ranks are decided</h2>
          <RankTiersSetting />
        </section>
      )}

      {section === 'rank-report' && (
        <section aria-labelledby="rank-report-heading">
          <h2 id="rank-report-heading">Rank changes</h2>
          <RankReportSetting />
        </section>
      )}

      {section === 'rank-periods' && (
        <section aria-labelledby="rank-periods-heading">
          <h2 id="rank-periods-heading">Rank periods</h2>
          <RankPeriodsSetting />
        </section>
      )}

      {section === 'manual-scores' && (
        <section aria-labelledby="manual-scores-heading">
          <h2 id="manual-scores-heading">Scores by hand</h2>
          <ManualScoresSetting />
        </section>
      )}

      {section === 'manual-roster' && (
        <section aria-labelledby="manual-roster-heading">
          <h2 id="manual-roster-heading">Roster by hand</h2>
          <ManualRosterSetting />
        </section>
      )}
    </>
  );
}

/** What the dashboard puts in front of everybody else. */
function DisplayGroup({ section }: { section: string }) {
  // A member formula runs on one member, so the preview needs one. Same
  // query the Members tab runs, so the preview cannot drift from the rows
  // the formula will actually meet. The roster comes back strongest first,
  // and the strongest member is the row most likely to have every figure
  // filled in — previewing against somebody with three nulls says "unknown"
  // and teaches nothing.
  //
  // It lives here rather than on the page because opening Access is no
  // reason to fetch a hundred members.
  const { data: roster } = useQuery({ queryKey: ['roster'], queryFn: fetchRoster });
  const sample = roster?.[0] ?? null;

  return (
    <>
      {section === 'metrics' && (
        <section aria-labelledby="metrics-heading">
          <h2 id="metrics-heading">Overview figures</h2>
          <OverviewMetricsSetting />
        </section>
      )}

      {section === 'season-building-alert' && (
        <section aria-labelledby="season-building-alert-heading">
          <h2 id="season-building-alert-heading">Season building alert</h2>
          <SeasonBuildingAlertSetting />
        </section>
      )}

      {section === 'alliance-page' && (
        <section aria-labelledby="alliance-page-heading">
          <h2 id="alliance-page-heading">Alliance page</h2>
          <AllianceTrendsSetting />
        </section>
      )}

      {section === 'participation-bars' && (
        <section aria-labelledby="participation-bars-heading">
          <h2 id="participation-bars-heading">Participation score bars</h2>
          <ParticipationBarsSetting />
        </section>
      )}

      {section === 'formulas' && (
        <section aria-labelledby="formulas-heading">
          <h2 id="formulas-heading">Member columns</h2>
          <FormulaSetting
            sampleName={sample?.current_name ?? null}
            values={sample === null ? {} : fieldsOf(sample)}
          />
        </section>
      )}

      {section === 'tab-visibility' && (
        <section aria-labelledby="tab-visibility-heading">
          <h2 id="tab-visibility-heading">Tab visibility</h2>
          <TabVisibilitySetting />
        </section>
      )}

      {section === 'table-layout' && (
        <section aria-labelledby="table-layout-heading">
          <h2 id="table-layout-heading">Table columns</h2>
          <TableLayoutSetting />
        </section>
      )}

      {/* Notices used to be edited here. Writing one is not configuring the
          dashboard, so it moved to the board it appears on (`#/notices`), where
          the draft sits among the notices it will join. */}
      {section === 'notices' && (
        <section aria-labelledby="notices-heading">
          <h2 id="notices-heading">Notices</h2>
          <p className="subtle">
            Posting and editing notices moved to the <a href="#/notices">Notices board</a>, which
            shows expired ones too.
          </p>
        </section>
      )}
    </>
  );
}

/** The alliance on screen's Discord: its webhooks, its routing and what was
 *  sent. Collector health and unrecognized commands used to sit here too; they
 *  describe the one set of machines every alliance shares, so since 0200 they
 *  are under Shared.
 */
function OperationsGroup({ section }: { section: string }) {
  return (
    <>
      {/* In Operations rather than Access, even though it holds a credential:
          what it configures is what the alliance's Discord is told. One screen
          since 2026-12-21: which messages go where, how they read, the
          webhooks and what was sent, in three tabs. */}
      {section === 'discord' && (
        <section aria-labelledby="discord-heading">
          <h2 id="discord-heading">Discord</h2>
          <DiscordSettings />
        </section>
      )}

      {section === 'settings-history' && (
        <section aria-labelledby="settings-history-heading">
          <h2 id="settings-history-heading">Change history</h2>
          <SettingsHistory />
        </section>
      )}

      {section === 'server-clash' && (
        <section aria-labelledby="server-clash-heading">
          <h2 id="server-clash-heading">Server clash data</h2>
          <ServerClashSetting />
        </section>
      )}
    </>
  );
}

/** What every alliance shares (0200): the catalogue — reference data somebody
 *  types in, not settings that change behaviour, as HeroesSetting's own
 *  docstring draws the line — and the install itself: which alliances are
 *  ours, and the one set of machines collecting for all of them. */
function CatalogueGroup({ section }: { section: string }) {
  return (
    <>
      {section === 'queue' && (
        <section aria-labelledby="queue-heading">
          <h2 id="queue-heading">Upload queue</h2>
          <QueueStatus />
        </section>
      )}

      {section === 'site-values' && (
        <section aria-labelledby="site-values-heading">
          <h2 id="site-values-heading">Site values</h2>
          <SiteValuesSetting />
        </section>
      )}

      {section === 'heroes' && (
        <section aria-labelledby="heroes-heading">
          <h2 id="heroes-heading">Heroes</h2>
          <HeroesSetting />
        </section>
      )}

      {section === 'pets' && (
        <section aria-labelledby="pets-heading">
          <h2 id="pets-heading">Pets</h2>
          <PetsSetting />
        </section>
      )}

      {section === 'seasons' && (
        <section aria-labelledby="seasons-heading">
          <h2 id="seasons-heading">Seasons</h2>
          <SeasonsSetting />
        </section>
      )}

      {section === 'events' && (
        <section aria-labelledby="events-heading">
          <h2 id="events-heading">Events</h2>
          <EventsSetting />
        </section>
      )}

      {section === 'game-data' && (
        <section aria-labelledby="game-data-heading" className="gd-section">
          <h2 id="game-data-heading">Game data tables</h2>
          <GameDataSetting />
        </section>
      )}

      {section === 'event-guides' && (
        <section aria-labelledby="event-guides-heading">
          <h2 id="event-guides-heading">Event guides</h2>
          <EventGuidesSetting />
        </section>
      )}

      {section === 'own-alliance' && (
        <section aria-labelledby="own-alliance-heading">
          <h2 id="own-alliance-heading">Our alliances</h2>
          <OwnAllianceSetting />
        </section>
      )}

      {section === 'collectors' && (
        <section aria-labelledby="collectors-heading">
          {/* Not "Collectors": the section holds two tables and the first of
            them is already called that, so the same word twice running was
            the first thing visible on the screen. */}
          <h2 id="collectors-heading">Collector health</h2>
          <CollectorHealth />
        </section>
      )}

      {section === 'discovery' && (
        <section aria-labelledby="discovery-heading">
          <h2 id="discovery-heading">Unrecognized commands</h2>
          <DiscoveryInbox />
        </section>
      )}
    </>
  );
}
