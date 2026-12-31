import { useEffect, useRef, useState } from 'react';
import { useT } from '../../lib/i18n';
import type { MenuEditRef } from '../../lib/menuOverrides';
import type { NavChild, NavGroup, NavItem } from '../../lib/shellNav';
import { MenuEditControls, ResetMenuButton, editKeys } from './MenuEdit';
import { Icon } from './icons';
import { PHONE_QUERY } from './useFoldedBar';

/** A list opened at the foot of the menu unfolds below the screen: bring it in.
 * Its own line stays in view when the list is taller than the menu. */
function showOpened(button: HTMLElement) {
  requestAnimationFrame(() => {
    button.parentElement?.scrollIntoView?.({ block: 'nearest' });
    button.scrollIntoView?.({ block: 'nearest' });
  });
}

/** Which one list of a level is open: opening one closes the others. It starts
 * on `current`, the list holding the screen shown, and returns there whenever
 * that changes. */
function useOneOpen(current: string | null): [string | null, (key: string) => void] {
  // undefined: nothing clicked yet. null: the open list was clicked shut.
  const [manual, setManual] = useState<string | null | undefined>(undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `current` is the trigger
  useEffect(() => setManual(undefined), [current]);
  const open = manual === undefined ? current : manual;
  return [open, (key) => setManual(open === key ? null : key)];
}

/** A line that folds onto a third level: a Settings group and its settings. */
function Fold({
  child,
  list,
  open,
  onToggle,
}: {
  child: NavChild;
  list: readonly NavChild[];
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <>
      <button
        aria-expanded={open}
        className="shell-sublink"
        onClick={(event) => {
          onToggle();
          if (!open) showOpened(event.currentTarget);
        }}
        type="button"
      >
        {child.label}
        <span aria-hidden="true" className="shell-caret" data-open={open}>
          <Icon name="chevron" size={12} />
        </span>
      </button>
      {open && (
        <ul className="shell-sub">
          {list.map((entry) => (
            <li key={entry.key}>
              <a
                aria-current={entry.current ? 'page' : undefined}
                className="shell-sublink"
                href={entry.href}
              >
                {entry.label}
              </a>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function Entry({
  item,
  collapsed,
  editing = false,
  siblings,
  unfolded,
  onToggle,
}: {
  item: NavItem;
  collapsed: boolean;
  /** Whether this is the menu's one open list. */
  unfolded: boolean;
  onToggle: () => void;
  /** An admin in edit mode: the controls beside each entry it can change. */
  editing?: boolean;
  siblings?: readonly string[];
}) {
  // A screen with subpages is a folder, not a destination: clicking it unfolds
  // or folds its list, and only a subpage in the list navigates. The collapsed
  // rail has no room for a second level, so there the entry is a plain link to
  // the screen's main page.
  const folder = item.children !== undefined && !collapsed;
  const open = folder && unfolded;
  const [openFold, toggleFold] = useOneOpen(
    item.children?.find((child) => child.current)?.key ?? null,
  );
  const inner = (
    <>
      <Icon name={item.icon} />
      <span className="shell-link-label">{item.label}</span>
      {item.children !== undefined && (
        <span aria-hidden="true" className="shell-caret" data-open={open}>
          <Icon name="chevron" size={12} />
        </span>
      )}
    </>
  );
  const childKeys = editKeys(item.children ?? []);
  return (
    <div className={`shell-entry${item.hidden === true ? ' menu-hidden' : ''}`}>
      {folder ? (
        <button
          aria-current={item.current ? 'page' : undefined}
          aria-expanded={open}
          className="shell-link"
          onClick={(event) => {
            onToggle();
            if (!open) showOpened(event.currentTarget);
          }}
          type="button"
        >
          {inner}
        </button>
      ) : (
        <a
          aria-current={item.current ? 'page' : undefined}
          className="shell-link"
          href={item.href}
          // The label is the accessible name either way; the title only gives the
          // collapsed rail something to say on hover.
          title={collapsed ? item.label : undefined}
        >
          {inner}
        </a>
      )}
      {editing && !collapsed && item.edit !== undefined && (
        <MenuEditControls
          edit={item.edit}
          hidden={item.hidden === true}
          label={item.label}
          siblings={siblings}
        />
      )}
      {open && item.children !== undefined && (
        <ul className="shell-sub">
          {item.children.map((child) => (
            <li className={child.hidden === true ? 'menu-hidden' : undefined} key={child.key}>
              {child.fold !== undefined && child.fold.length > 0 ? (
                <Fold
                  child={child}
                  list={child.fold}
                  onToggle={() => toggleFold(child.key)}
                  open={openFold === child.key}
                />
              ) : (
                <a
                  aria-current={child.current ? 'page' : undefined}
                  className="shell-sublink"
                  href={child.href}
                >
                  {child.label}
                </a>
              )}
              {editing && child.edit !== undefined && (
                <MenuEditControls
                  edit={child.edit}
                  hidden={child.hidden === true}
                  label={child.label}
                  siblings={childKeys}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => window.matchMedia?.(PHONE_QUERY).matches ?? false);
  useEffect(() => {
    const query = window.matchMedia?.(PHONE_QUERY);
    if (query === undefined) return;
    const onChange = () => setNarrow(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);
  return narrow;
}

/** The screens, all at once, grouped by what you came to do. */
export function Sidebar({
  groups,
  footer,
  collapsed,
  onCollapse,
  editing = false,
  stored = [],
}: {
  groups: readonly NavGroup[];
  footer: readonly NavItem[];
  collapsed: boolean;
  onCollapse: () => void;
  /** An admin in edit mode (menuOverrides.ts): rename, move and hide entries. */
  editing?: boolean;
  /** The entries an admin has changed, for "Reset the menu". */
  stored?: readonly MenuEditRef[];
}) {
  // The rail is collapsed only on a wide screen; below 56rem the sidebar is a
  // drawer drawn open whatever the stored preference (shell.css), so editing
  // must not wait on a collapse the admin cannot see or undo there.
  const narrow = useNarrow();
  const editable = editing && (!collapsed || narrow);
  const sidebar = useRef<HTMLElement>(null);
  const t = useT();
  const items = [...groups.flatMap((group) => group.items), ...footer];
  const [openKey, toggleOpen] = useOneOpen(
    items.find((item) => item.current && item.children !== undefined)?.key ?? null,
  );
  const here = items
    .map((item) => {
      const child = item.children?.find((entry) => entry.current);
      return `${item.key}:${item.current}:${child?.key}:${child?.fold?.find((entry) => entry.current)?.key}`;
    })
    .join('|');

  // On a phone the list scrolls inside the drawer, and the open screen's tabs
  // can sit below the fold. Bring the one that is open into view when the
  // address changes. `nearest` leaves the list alone when it is already seen.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `here` is the trigger
  useEffect(() => {
    const open = sidebar.current?.querySelector('.shell-sublink[aria-current="page"]');
    const target = open ?? sidebar.current?.querySelector('.shell-link[aria-current="page"]');
    target?.scrollIntoView?.({ block: 'nearest' });
  }, [here]);

  return (
    <aside className="shell-sidebar" ref={sidebar}>
      <a className="shell-brand" href="#/home" title={collapsed ? 'Dark War' : undefined}>
        <span aria-hidden="true" className="shell-mark">
          DW
        </span>
        <span className="shell-brand-name">Dark War</span>
      </a>
      <nav aria-label={t('Screens')} className="shell-nav" data-tour="nav">
        {groups.map((group) => (
          <section aria-label={group.label} className="shell-group" key={group.id}>
            <h2 className="shell-group-label">
              {group.label}
              {editable && group.edit !== undefined && (
                <MenuEditControls
                  canHide={false}
                  edit={group.edit}
                  hidden={false}
                  label={group.label}
                />
              )}
            </h2>
            {group.items.map((item) => (
              <Entry
                collapsed={collapsed && !editable}
                editing={editable}
                item={item}
                key={item.key}
                onToggle={() => toggleOpen(item.key)}
                siblings={editKeys(group.items)}
                unfolded={openKey === item.key}
              />
            ))}
          </section>
        ))}
        {editable && (
          <p className="menu-edit-note">
            Edit mode: names, order and hidden entries are saved for everyone. Event screens are
            arranged from the strip above them. <ResetMenuButton stored={stored} />
          </p>
        )}
      </nav>
      <div className="shell-foot" data-tour="settings-groups">
        {footer.map((item) => (
          <Entry
            collapsed={collapsed && !narrow}
            item={item}
            key={item.key}
            onToggle={() => toggleOpen(item.key)}
            unfolded={openKey === item.key}
          />
        ))}
        <button
          aria-label={collapsed ? t('Expand the sidebar') : t('Collapse the sidebar')}
          className="shell-collapse"
          onClick={onCollapse}
          type="button"
        >
          <Icon name="collapse" />
        </button>
      </div>
    </aside>
  );
}
