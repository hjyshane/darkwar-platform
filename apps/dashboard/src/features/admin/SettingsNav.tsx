import { useEffect, useState } from 'react';
import { Icon } from '../../components/shell/icons';
import { type AdminSection, sectionSlug } from '../../lib/adminAccess';
import { ADMIN_GROUPS, type AdminGroup, adminHash } from '../../lib/route';

/** Where every setting is: the groups, each opening onto its own screens as a
 * list (owner, 2026-12-22). It was two rows of tabs, and on a phone both ran
 * off the side of the screen, so neither showed what was there to pick.
 *
 * Beside the setting on a wide screen; on a phone, behind one button that says
 * where you are. One group is open at a time, the one on screen to begin with. */
export function SettingsNav({
  group,
  openSlug,
  sectionsOf,
}: {
  group: AdminGroup;
  openSlug: string;
  /** The sections of a group this reader may use. */
  sectionsOf: (group: AdminGroup) => readonly AdminSection[];
}) {
  const [unfolded, setUnfolded] = useState<AdminGroup | null>(group);
  const [shown, setShown] = useState(false);

  // Arriving somewhere, from here or from the search box, opens its group and
  // puts the phone's list away.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the address is the trigger
  useEffect(() => {
    setUnfolded(group);
    setShown(false);
  }, [group, openSlug]);

  const groupLabel = ADMIN_GROUPS.find((entry) => entry.group === group)?.label ?? '';
  const heading = sectionsOf(group).find((entry) => sectionSlug(entry) === openSlug)?.heading;

  return (
    <nav
      aria-label="Settings"
      className={shown ? 'settings-nav settings-nav--shown' : 'settings-nav'}
    >
      <button
        aria-controls="settings-nav-groups"
        aria-expanded={shown}
        className="settings-nav__here"
        data-tour="settings-groups"
        onClick={() => setShown(!shown)}
        type="button"
      >
        <span>
          <span className="subtle">{groupLabel}</span>
          {heading !== undefined && ` › ${heading}`}
        </span>
        <Icon name="chevron" />
      </button>
      <ul className="settings-nav__groups" data-tour="settings-groups" id="settings-nav-groups">
        {ADMIN_GROUPS.map((entry) => {
          const sections = sectionsOf(entry.group);
          // Nothing in it for this reader: the group's own page says why.
          if (sections.length === 0) {
            return (
              <li key={entry.group}>
                <a
                  aria-current={entry.group === group ? 'page' : undefined}
                  className="settings-nav__group"
                  href={adminHash(entry.group)}
                >
                  {entry.label}
                </a>
              </li>
            );
          }
          const open = unfolded === entry.group;
          return (
            <li key={entry.group}>
              <button
                aria-expanded={open}
                className="settings-nav__group"
                onClick={() => setUnfolded(open ? null : entry.group)}
                type="button"
              >
                {entry.label}
                <Icon name="chevron" />
              </button>
              {open && (
                <ul data-tour="settings-sections">
                  {sections.map((section) => {
                    const slug = sectionSlug(section);
                    return (
                      <li key={section.id}>
                        <a
                          aria-current={
                            entry.group === group && slug === openSlug ? 'page' : undefined
                          }
                          href={adminHash(entry.group, slug)}
                          // Also when it is the one already on screen, which
                          // changes no address.
                          onClick={() => setShown(false)}
                        >
                          {section.heading}
                        </a>
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
