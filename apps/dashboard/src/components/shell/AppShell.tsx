import { type MouseEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { useT } from '../../lib/i18n';
import { type Route, landsOnSection } from '../../lib/route';
import { paletteEntries } from '../../lib/shellNav';
import { CommandPalette } from './CommandPalette';
import { Sidebar } from './Sidebar';
import { StatusLine } from './StatusLine';
import { Tour } from './Tour';
import { Icon } from './icons';
import { useEdgeSwipe } from './useEdgeSwipe';
import { useFoldedBar } from './useFoldedBar';
import { useShellNav } from './useShellNav';

const KEY = 'dw-sidebar';
const SITE_NAME = 'Dark War dashboard';

function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(KEY) === 'collapsed';
  } catch {
    return false;
  }
}

function storeCollapsed(collapsed: boolean): void {
  try {
    window.localStorage.setItem(KEY, collapsed ? 'collapsed' : 'open');
  } catch {
    // A private window or blocked storage: the choice just does not stick.
  }
}

/** The frame around every member screen: a sidebar on the left, a top bar over
 * the content, and the content itself.
 *
 * Pages keep rendering their own `<main>`; this only supplies what is around
 * it, which is why the screens did not have to change. The controls that used
 * to sit in the title row (sync badge, refresh, account, sign out, theme) come
 * in as `controls` and keep their own behaviour.
 *
 * Below 900px the sidebar is a drawer behind a menu button, because a 220px
 * column beside a phone-width table is the layout the old header's scrolling
 * tab row existed to avoid.
 *
 * Below 900px the controls go behind a ⋯ button too (2026-12-04). They used
 * to wrap onto two rows of their own under the breadcrumb, and with the bar
 * sticky that was 131px of a 812px phone held on every screen, for buttons
 * (sign out, edit pages, theme) a phone reaches for once a month. `status`
 * stays in the bar: whether data is arriving is worth a glance on every
 * screen. Wider, the controls sit in the bar while they fit on its one row
 * and go behind the same ⋯ when they do not (useFoldedBar); on a wide screen
 * the ⋯ button is never drawn. */
export function AppShell({
  route,
  allianceId,
  hash,
  status,
  controls,
  children,
}: {
  route: Route;
  allianceId: string | null;
  /** The address, for the tabs the sidebar lists under the open screen. */
  hash: string;
  /** Kept in the bar at every width. */
  status?: ReactNode;
  /** In the bar when there is room on its one row, behind the ⋯ button when
   * there is not (always on a phone). */
  controls: ReactNode;
  children: ReactNode;
}) {
  const { groups, footer, crumbs, editingMenu, storedMenu, findsPeople } = useShellNav(
    route,
    allianceId,
    hash,
  );
  const t = useT();
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [drawer, setDrawer] = useState(false);
  const [palette, setPalette] = useState(false);
  const [more, setMore] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  useEdgeSwipe(frame, drawer, setDrawer);
  const bar = useRef<HTMLElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const moreButton = useRef<HTMLButtonElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  // The controls fold behind ⋯ whenever they do not fit; coming back into the
  // bar, an open panel has nothing left to be.
  useFoldedBar(bar, () => setMore(false));
  // Pressing the guide button: Tour opens this screen's guide again.
  const [replay, setReplay] = useState(0);

  // A hash change is navigation: the drawer has done its job.
  // The whole address: another setting is the same route.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the address is the trigger
  useEffect(() => setDrawer(false), [hash, allianceId]);

  // The keyboard goes with the drawer: into it when it opens, and back to its
  // button when it closes, unless the reader has moved on by then.
  useEffect(() => {
    if (!drawer) return;
    const side = frame.current?.querySelector<HTMLElement>('.shell-sidebar');
    side?.querySelector<HTMLElement>('a, button')?.focus({ preventScroll: true });
    return () => {
      if (side?.contains(document.activeElement)) {
        menuButton.current?.focus({ preventScroll: true });
      }
    };
  }, [drawer]);

  // The tab, the history list and a screen reader all name the page by this.
  const title = [...crumbs].reverse().join(' · ');
  useEffect(() => {
    document.title = title === '' ? SITE_NAME : `${title} · ${SITE_NAME}`;
    return () => {
      document.title = SITE_NAME;
    };
  }, [title]);

  // So has the ⋯ panel, including when the change came from a link inside it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the address is the trigger
  useEffect(() => setMore(false), [hash]);

  // A press anywhere outside the panel and its button closes it, as a menu
  // does. Only listened for while it is open.
  useEffect(() => {
    if (!more) return;
    const onPointer = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || end.current?.contains(event.target) !== true) {
        setMore(false);
      }
    };
    document.addEventListener('pointerdown', onPointer);
    return () => document.removeEventListener('pointerdown', onPointer);
  }, [more]);

  // A button or link in the panel has done what it was pressed for, so the
  // panel closes. Not the theme toggle, which cycles and is pressed until it
  // lands where wanted, and not a select, whose value is chosen in a picker of
  // its own. On a desktop there is no panel and this sets false to false.
  const closeAfterChoice = (event: MouseEvent<HTMLDivElement>) => {
    const pressed = event.target instanceof Element ? event.target.closest('a, button') : null;
    if (pressed !== null && !pressed.classList.contains('theme-toggle')) setMore(false);
  };

  // Moving to another page or tab starts at its top, not wherever the last one
  // was left scrolled. Except an address that lands on a section of its page:
  // that page scrolls itself there once the section has rendered, and this
  // effect (a parent's, so it runs after the page's) would undo it.
  // On Upgrade cost the form rewrites the query on every edit. Only changing
  // pages should move a reader who is typing at the bottom of the form.
  const page = hash.startsWith('#/calculator?') ? '#/calculator' : hash;
  useEffect(() => {
    if (!landsOnSection(page)) window.scrollTo?.(0, 0);
  }, [page]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPalette((open) => !open);
      } else if (event.key === 'Escape') {
        setDrawer(false);
        // Focus inside the panel would be left on a control that is about to
        // be hidden: hand it back to the button that opened it.
        if (end.current?.contains(document.activeElement) === true) moreButton.current?.focus();
        setMore(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Ctrl+K offers what readers see: an entry hidden from the menu is not listed,
  // even while an admin is arranging it.
  const all = paletteEntries([
    ...groups.flatMap((group) =>
      group.items.flatMap((item) => {
        if (item.hidden === true) return [];
        if (item.children === undefined) return [item];
        const children = item.children.filter((child) => child.hidden !== true);
        // A folder whose screens are all hidden is gone for readers; its own
        // address would open one of them.
        if (children.length === 0) return [];
        const opens = children[0]?.href ?? item.href;
        return [{ ...item, href: opens, children }];
      }),
    ),
    ...footer,
  ]);
  // Home, unless an admin's arrangement of the menu leaves it out.
  const home = groups.flatMap((group) => group.items).some((item) => item.href === '#/home')
    ? '#/home'
    : '#/';
  const goBack = () => {
    if (window.history.length > 1) window.history.back();
    else window.location.hash = home;
  };
  const toggleCollapsed = () => {
    const next = !collapsed;
    setCollapsed(next);
    storeCollapsed(next);
  };

  return (
    <div
      className={`shell${collapsed ? ' shell-collapsed' : ''}${drawer ? ' shell-drawer-open' : ''}`}
      ref={frame}
    >
      <Sidebar
        collapsed={collapsed}
        editing={editingMenu}
        footer={footer}
        groups={groups}
        onCollapse={toggleCollapsed}
        stored={storedMenu}
      />
      <button
        aria-label={t('Close the menu')}
        className="shell-scrim"
        onClick={() => setDrawer(false)}
        tabIndex={-1}
        type="button"
      />
      <div className="shell-main">
        <header className="shell-top" ref={bar}>
          <button
            aria-expanded={drawer}
            aria-label={t('Open the menu')}
            className="shell-menu"
            data-tour="menu-button"
            onClick={() => setDrawer((open) => !open)}
            ref={menuButton}
            type="button"
          >
            <Icon name="menu" size={18} />
          </button>
          {/* Phones only: the left edge opens the menu there, so going back
              needs a button of its own. */}
          {hash !== home && (
            <button aria-label={t('Back')} className="shell-back" onClick={goBack} type="button">
              <Icon name="back" size={18} />
            </button>
          )}
          <a
            aria-current={hash === home ? 'page' : undefined}
            aria-label={t('Home')}
            className="shell-home"
            href={home}
            title={t('Home')}
          >
            <Icon name="home" size={18} />
          </a>
          <nav aria-label={t('You are here')} className="shell-crumbs">
            {crumbs.map((crumb, index) => (
              <span
                aria-current={index === crumbs.length - 1 ? 'page' : undefined}
                className="shell-crumb"
                key={crumb}
              >
                {crumb}
              </span>
            ))}
          </nav>
          {/* Two anchors, because the tour says what the box finds, and a
              community account's finds screens only (findPeople.ts). */}
          {findsPeople ? (
            <FindButton
              label={t('Find a screen, player or alliance')}
              onOpen={() => setPalette(true)}
              tour="find-people"
            />
          ) : (
            <FindButton label={t('Go to a screen')} onOpen={() => setPalette(true)} tour="find" />
          )}
          <button
            aria-label={t('Show the guide for this screen')}
            className="shell-guide"
            data-tour="guide-button"
            onClick={() => setReplay((count) => count + 1)}
            title={t('Show the guide for this screen')}
            type="button"
          >
            ?
          </button>
          <div className="shell-end" ref={end}>
            {status}
            <button
              aria-controls="shell-controls"
              aria-expanded={more}
              aria-label={t('More')}
              className="shell-more"
              data-tour="more"
              onClick={() => setMore((open) => !open)}
              ref={moreButton}
              title={t('More')}
              type="button"
            >
              <Icon name="more" size={18} />
            </button>
            {/* biome-ignore lint/a11y/useKeyWithClickEvents: a delegated listener; the buttons and links inside carry the keyboard */}
            <div
              className={`shell-controls${more ? ' shell-controls-open' : ''}`}
              id="shell-controls"
              onClick={closeAfterChoice}
            >
              {/* The bar's ? on a phone, where the row has no room for it. */}
              <button
                className="shell-guide-row"
                onClick={() => setReplay((count) => count + 1)}
                type="button"
              >
                {t('Show the guide for this screen')}
              </button>
              {controls}
            </div>
          </div>
        </header>
        <StatusLine />
        <div className="shell-content">{children}</div>
      </div>
      <CommandPalette
        findsPeople={findsPeople}
        items={all}
        onClose={() => setPalette(false)}
        open={palette}
      />
      <Tour replay={replay} route={route} />
    </div>
  );
}

/** The search box in the top bar, which opens Ctrl K. `tour` is written onto
 * it as `data-tour` for the first-visit guide. */
function FindButton({
  label,
  onOpen,
  tour,
}: {
  label: string;
  onOpen: () => void;
  tour: string;
}) {
  return (
    <button
      aria-label={label}
      className="shell-find"
      data-tour={tour}
      onClick={onOpen}
      type="button"
    >
      <Icon name="search" />
      <span className="shell-find-text">{label}</span>
      <kbd>Ctrl K</kbd>
    </button>
  );
}
