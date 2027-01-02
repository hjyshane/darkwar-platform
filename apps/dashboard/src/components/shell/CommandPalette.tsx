import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import { compactNumber } from '../../lib/compactNumber';
import { type Translate, useT } from '../../lib/i18n';
import { CALCULATOR } from '../../lib/route';
import type { IconName, NavItem } from '../../lib/shellNav';
import { type Found, SHORTEST_PLAYER, askable, useFindPeople } from './findPeople';
import { Icon } from './icons';

const power = compactNumber(1);

type Row =
  | { kind: 'screen'; key: string; href: string; label: string; icon: IconName }
  | { kind: 'player' | 'alliance'; key: string; href: string; found: Found };

// Only add deep links for a destination that survived the viewer's menu filters.
function planningMatches(items: readonly NavItem[], query: string, t: Translate): NavItem[] {
  const term = query.replace(/\s+/g, '');
  const paths = [
    {
      parent: '#/event-guide',
      path: '#/event-guide?vs=1',
      label: t('VS resource optimizer'),
      aliases: [
        'VS',
        'VS 계산기',
        'VS 자원 최적화',
        '결투',
        '연맹 결투',
        '연맹 대결',
        'Duel optimizer',
        'VS calculator',
      ],
    },
    {
      parent: '#/planner',
      path: '#/planner?timeline=1',
      label: t('Resource timeline'),
      aliases: [
        '자원 플래너',
        '자원 준비 일정',
        '목표 일정',
        'Resource planner',
        'Materials timeline',
      ],
    },
    {
      parent: CALCULATOR.hash('t11'),
      path: CALCULATOR.hash('t11'),
      label: t('Forge budget and timing'),
      aliases: ['단조', 'Forging'],
    },
  ];
  return paths.flatMap(({ parent, path, label, aliases }) => {
    const entry = items.find((i) => !i.hidden && !i.children && i.href === parent);
    if (
      !entry ||
      ![label, ...aliases].some((text) => text.toLowerCase().replace(/\s+/g, '').includes(term))
    )
      return [];
    if (path === parent && entry.label.toLowerCase().includes(query)) return [];
    return [
      {
        key: path,
        href: path,
        label: `${entry.label} › ${label}`,
        icon: entry.icon,
        current: false,
      },
    ];
  });
}

// A calculator shortcut is searchable only when its own Upgrade cost entry
// survived the role and menu filters. The folder may point at a different tab.
function calculatorMatches(items: readonly NavItem[], query: string, t: Translate): NavItem[] {
  const cost = items.find(
    (item) => item.href === CALCULATOR.hash('cost') && !item.hidden && !item.children,
  );
  if (!cost) return [];
  const normalize = (text: string) => text.toLowerCase().replace(/\s+/g, '');
  const needle = normalize(query);
  const shortcuts = [
    { label: t('Chip'), aliases: ['차량 칩', 'vehicle chips'], params: 'kind=chip' },
    {
      label: t('Vehicle part'),
      aliases: ['차량 부품', '차량 장비', 'vehicle gear', 'vehicle parts'],
      params: 'kind=vehicle_part',
    },
    { label: t('Pet skills'), aliases: ['펫 스킬', 'pet skills'], params: 'kind=pet&training=1' },
    {
      label: t('Breakthrough'),
      aliases: ['펫 돌파', 'pet breakthrough'],
      params: 'kind=pet&skill=1',
    },
    {
      label: t('Exclusive weapon'),
      aliases: ['전용 무기', 'exclusive weapons'],
      params: 'kind=exclusive',
    },
    { label: t('Hero gear'), aliases: ['영웅 장비', 'hero gear'], params: 'kind=hero_gear' },
  ];
  return shortcuts.flatMap(({ label, aliases, params }) => {
    if (![label, ...aliases].some((text) => normalize(text).includes(needle))) return [];
    const href = `${cost.href}?${params}`;
    return [
      { key: href, href, label: `${cost.label} › ${label}`, icon: cost.icon, current: false },
    ];
  });
}

/** Ctrl+K: type a screen's name and go there — and, for whoever may read the
 * rankings, a player's or an alliance's (0366).
 *
 * Screens are listed at once and first, so the row under the cursor does not
 * move when the people arrive below them. A community account reads no
 * players, so it is not offered them and the box says screens only: a search
 * box that promises more than it does is worse than none. */
export function CommandPalette({
  items,
  open,
  onClose,
  findsPeople = false,
}: {
  items: readonly NavItem[];
  open: boolean;
  onClose: () => void;
  /** Whether to look up players and alliances as well as screens. */
  findsPeople?: boolean;
}) {
  const [query, setQuery] = useState('');
  const t = useT();
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const people = useFindPeople(query, open && findsPeople);

  const screens = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return [...items];
    return [
      ...items.filter((item) => item.label.toLowerCase().includes(needle)),
      ...calculatorMatches(items, needle, t),
      ...planningMatches(items, needle, t),
    ];
  }, [items, query, t]);

  const rows: Row[] = [
    ...screens.map(
      (item): Row => ({
        kind: 'screen',
        key: item.key,
        href: item.href,
        label: item.label,
        icon: item.icon,
      }),
    ),
    // Players, then alliances, whatever order they came in: the keys walk the
    // list in the order it is drawn.
    ...(['player', 'alliance'] as const).flatMap((kind) =>
      people.found
        .filter((found) => found.kind === kind)
        .map((found): Row => ({ kind, key: found.id, href: found.href, found })),
    ),
  ];
  // Never below the first row: an arrow pressed while the list was still
  // empty (players not back yet) must not leave the answers unselected.
  const current = Math.max(0, Math.min(active, rows.length - 1));

  useEffect(() => {
    if (!open) return;
    const from = document.activeElement;
    setQuery('');
    setActive(0);
    input.current?.focus();
    // Back to what opened it, not to the top of the page.
    return () => {
      if (from instanceof HTMLElement && from.isConnected) from.focus({ preventScroll: true });
    };
  }, [open]);

  // Move the active descendant into the visible part of the list without
  // transferring focus out of the search field or scrolling behind the dialog.
  const move = (index: number) => {
    const next = Math.max(0, Math.min(index, rows.length - 1));
    setActive(next);
    document
      .getElementById(`palette-row-${next}`)
      ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  };

  if (!open) return null;

  const go = (row: Row | undefined) => {
    if (row === undefined) return;
    window.location.hash = row.href;
    onClose();
  };

  // The page under it is out of reach while it is open: Tab goes round inside.
  const onKeyDown = (event: KeyboardEvent<HTMLDialogElement>) => {
    if (event.key === 'Escape') {
      // One key closes one thing, not the drawer or panel under it as well.
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== 'Tab') return;
    const stops = event.currentTarget.querySelectorAll<HTMLElement>('input, a[href]');
    const edge = event.shiftKey ? stops[0] : stops[stops.length - 1];
    if (document.activeElement !== edge) return;
    event.preventDefault();
    (event.shiftKey ? stops[stops.length - 1] : stops[0])?.focus();
  };

  const label = findsPeople ? t('Find a screen, player or alliance') : t('Go to a screen');
  const typed = askable(query);
  const sections = findsPeople && typed !== null;
  const players = rows.filter((row) => row.kind === 'player').length;
  const alliances = rows.filter((row) => row.kind === 'alliance').length;
  // Two Latin characters find alliances only; say so rather than look empty.
  // Two Hangul or CJK characters are a name and do find players (0366).
  const tooShortForPlayers =
    findsPeople &&
    typed !== null &&
    !people.searching &&
    !people.failed &&
    typed.length < SHORTEST_PLAYER &&
    !/^[0-9]+$/.test(typed) &&
    ![...typed].some((character) => character.charCodeAt(0) > 0x7f);

  const rowAt = (row: Row, index: number) => (
    <li key={`${row.kind}:${row.key}`}>
      <a
        aria-current={index === current ? 'true' : undefined}
        className="palette-row"
        href={row.href}
        id={`palette-row-${index}`}
        onClick={onClose}
        onMouseEnter={() => setActive(index)}
      >
        {row.kind === 'screen' ? (
          <>
            <Icon name={row.icon} />
            {row.label}
          </>
        ) : (
          <FoundRow found={row.found} />
        )}
      </a>
    </li>
  );

  return (
    <div
      className="palette-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      role="presentation"
    >
      <dialog aria-label={label} aria-modal="true" className="palette" onKeyDown={onKeyDown} open>
        <div className="palette-field">
          <Icon name="search" />
          <input
            aria-activedescendant={rows.length > 0 ? `palette-row-${current}` : undefined}
            aria-controls="palette-list"
            aria-label={label}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                move(current + 1);
              } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                move(current - 1);
              } else if (event.key === 'Enter') {
                // Not while an input method is still composing (Korean,
                // Chinese): that Enter finishes the word, not the search.
                // Focus returns to the opener on close; Enter must not click it again.
                event.preventDefault();
                go(rows[current]);
              }
            }}
            placeholder={label}
            ref={input}
            value={query}
          />
        </div>
        <ul className="palette-list" id="palette-list">
          {sections && screens.length > 0 && <li className="palette-heading">{t('Screens')}</li>}
          {rows.map((row, index) => (row.kind === 'screen' ? rowAt(row, index) : null))}
          {players > 0 && <li className="palette-heading">{t('Players')}</li>}
          {rows.map((row, index) => (row.kind === 'player' ? rowAt(row, index) : null))}
          {alliances > 0 && <li className="palette-heading">{t('Alliances')}</li>}
          {rows.map((row, index) => (row.kind === 'alliance' ? rowAt(row, index) : null))}
          {people.searching && <li className="palette-empty">{t('Searching…')}</li>}
          {people.failed && (
            <li className="palette-empty">{t('Players and alliances could not be searched.')}</li>
          )}
          {tooShortForPlayers && (
            <li className="palette-empty">{t('Type three letters to find a player.')}</li>
          )}
          {rows.length === 0 && !people.searching && !people.failed && !tooShortForPlayers && (
            <li className="palette-empty">
              {findsPeople ? t('Nothing by that name.') : t('No screen by that name.')}
            </li>
          )}
        </ul>
      </dialog>
    </div>
  );
}

/** A player or alliance: the name, then where they are and how strong. */
function FoundRow({ found }: { found: Found }) {
  const t = useT();
  const name = found.name ?? '—';
  const where = [
    `#${found.serverId}`,
    ...(found.kind === 'player' && found.code !== null ? [`[${found.code}]`] : []),
    ...(found.power !== null ? [power.format(found.power)] : []),
  ].join(' · ');
  return (
    <>
      <Icon name={found.kind === 'player' ? 'account' : 'alliance'} />
      <span className="palette-found">
        <span className="palette-found-name">
          {found.kind === 'alliance' && found.code !== null ? `[${found.code}] ${name}` : name}
        </span>
        <span className="palette-found-meta">
          {where}
          {found.matched !== null && <> · {t('formerly {name}', { name: found.matched })}</>}
        </span>
      </span>
    </>
  );
}
