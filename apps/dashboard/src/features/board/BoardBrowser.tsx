import { useCallback, useEffect, useId, useState } from 'react';
import { Select } from '../../components/ui/Select';
import { Tabs } from '../../components/ui/Tabs';
import { useT } from '../../lib/i18n';
import { BoardList } from './BoardList';
import { CategoryManager } from './CategoryManager';
import {
  ALL_POSTS,
  type BoardConfig,
  type BoardFilter,
  type BoardStatus,
  NO_CATEGORY,
  isAllPosts,
  useBoard,
} from './board';
import { useBulkDelete, useBulkUpdate } from './bulk';
import {
  type PostCategory,
  boardOf,
  categoryName,
  labelLookup,
  usePostCategories,
} from './categories';

/** What the reader may do on this board. Decided by the board's page, because
 * the capability names differ (guide.* against an admin role for notices). */
export interface BoardAbilities {
  /** Sees drafts; writes new posts. */
  write: boolean;
  /** Edits any post, so files, pins and archives; manages the category list. */
  edit: boolean;
  delete: boolean;
}

/** The board's page and filter, held by the screen so its header strip and
 * the list read the same query. */
export function useBoardView(config: BoardConfig) {
  const [page, setPage] = useState(1);
  const [filter, setFilterState] = useState<BoardFilter>(ALL_POSTS);
  const board = useBoard(config, page, filter);
  // A new filter starts at its first page: page 3 of "everything" is not a
  // page that exists in a category with four posts.
  // Stable, because the search box debounces against it.
  const setFilter = useCallback((next: BoardFilter) => {
    setFilterState(next);
    setPage(1);
  }, []);
  return { page, setPage, filter, setFilter, board };
}

export type BoardView = ReturnType<typeof useBoardView>;

/** The list, with the tools for finding a post in it and for tidying it.
 *
 * Finding: the board proper, drafts, or the archive; one category or all; and
 * words to search for. Tidying, for somebody who may edit: tick posts and file,
 * pin or archive them together, and keep the category list itself.
 */
export function BoardBrowser({
  config,
  view,
  heading,
  hrefFor,
  editHrefFor,
  tagLabel,
  empty,
  may,
}: {
  config: BoardConfig;
  view: BoardView;
  heading: string;
  hrefFor: (id: string) => string;
  editHrefFor: (id: string) => string;
  tagLabel: (tag: string | null) => string | null;
  /** What an empty board says. A filter that matched nothing says so itself. */
  empty: React.ReactNode;
  may: BoardAbilities;
}) {
  const t = useT();
  const headingId = useId();
  const board = boardOf(config);
  const { data: categories } = usePostCategories(board);
  const [managing, setManaging] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const { filter, setFilter } = view;

  // A selection belongs to the rows on screen. Turning the page or changing the
  // filter puts different rows there, and an action on ticks the reader can no
  // longer see is an action on posts they did not check.
  // biome-ignore lint/correctness/useExhaustiveDependencies: cleared whenever what is listed changes.
  useEffect(() => {
    setSelected(new Set());
  }, [view.page, filter]);

  const onScreen = view.board.data
    ? [...view.board.data.pinned, ...view.board.data.posts].map((post) => post.id)
    : [];
  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };

  return (
    <section aria-labelledby={headingId} className="panel board-browser">
      <div className="board-browser-head">
        <h3 id={headingId}>{heading}</h3>
        {may.edit && (
          <div className="board-browser-tools">
            <button
              aria-pressed={selecting}
              onClick={() => {
                setSelecting(!selecting);
                setSelected(new Set());
              }}
              type="button"
            >
              {selecting ? t('Done selecting') : t('Select')}
            </button>
            <button aria-pressed={managing} onClick={() => setManaging(!managing)} type="button">
              {t('Categories')}
            </button>
          </div>
        )}
      </div>

      {managing && (
        <CategoryManager board={board} config={config} onClose={() => setManaging(false)} />
      )}

      <BoardFilters
        categories={categories}
        filter={filter}
        mayWrite={may.write}
        onChange={setFilter}
      />

      {view.board.isPending ? (
        <p className="empty loading">{t('Loading…')}</p>
      ) : view.board.error ? (
        <p className="error" role="alert">
          {view.board.error.message}
        </p>
      ) : view.board.data === undefined ? null : (
        <BoardList
          categoryLabel={labelLookup(categories, t)}
          data={view.board.data}
          editHrefFor={may.edit ? editHrefFor : undefined}
          empty={
            isAllPosts(filter) ? (
              empty
            ) : (
              <>
                {t('Nothing matches.')}{' '}
                <button className="linklike" onClick={() => setFilter(ALL_POSTS)} type="button">
                  {t('Show everything')}
                </button>
              </>
            )
          }
          hrefFor={hrefFor}
          onGo={view.setPage}
          selection={selecting ? { selected, onToggle: toggle } : undefined}
          tagLabel={tagLabel}
        />
      )}

      {/* After the list, and stuck to the bottom of the screen while the list
          runs on under it: the actions stay in reach wherever the ticking
          stopped. */}
      {selecting && (
        <BulkBar
          archived={filter.status === 'archived'}
          categories={categories ?? []}
          config={config}
          mayDelete={may.delete}
          onClear={() => setSelected(new Set())}
          onPickAll={(all) => setSelected(new Set(all ? onScreen : []))}
          onScreen={onScreen}
          selected={selected}
        />
      )}
    </section>
  );
}

/** Board, drafts or archive; a category; words. */
function BoardFilters({
  filter,
  onChange,
  categories,
  mayWrite,
}: {
  filter: BoardFilter;
  onChange: (next: BoardFilter) => void;
  categories: readonly PostCategory[] | undefined;
  mayWrite: boolean;
}) {
  const t = useT();
  const searchId = useId();
  // Typed into here, applied a moment after the typing stops: a query per
  // keystroke is three round trips for "arena", and the list would flicker
  // through each.
  const [words, setWords] = useState(filter.search);
  useEffect(() => {
    setWords(filter.search);
  }, [filter.search]);
  useEffect(() => {
    if (words === filter.search) return;
    const timer = window.setTimeout(() => onChange({ ...filter, search: words }), 300);
    return () => window.clearTimeout(timer);
  }, [words, filter, onChange]);

  const statuses: { id: BoardStatus; label: string }[] = [
    { id: 'active', label: t('On the board') },
    // Drafts are only visible to writers (RLS), so only writers get the tab.
    ...(mayWrite ? [{ id: 'drafts' as const, label: t('Drafts') }] : []),
    { id: 'archived', label: t('Archived') },
  ];
  const ALL = 'all';

  return (
    <div className="board-filters">
      {/* The categories are the board's tabs, everything first (owner,
          2026-12-22). Only once there is a list to choose from: "All · No
          category" on a board with no categories is two tabs that do nothing. */}
      {categories !== undefined && categories.length > 0 && (
        <Tabs
          activation="auto"
          className="board-categories"
          items={[
            { id: ALL, label: t('All') },
            ...categories.map((entry) => ({ id: entry.id, label: categoryName(entry.label, t) })),
            { id: NO_CATEGORY, label: t('No category') },
          ]}
          label={t('Category')}
          onChange={(id) => onChange({ ...filter, category: id === ALL ? null : id })}
          value={filter.category ?? ALL}
        />
      )}
      <div className="board-filters-row">
        {/* A list and not a second row of tabs: nearly everybody stays on the
            board proper, and two rows of tabs read as one muddle. */}
        <Select
          aria-label={t('Which posts')}
          className="board-status"
          onChange={(status) => onChange({ ...filter, status: status as BoardStatus })}
          value={filter.status}
        >
          {statuses.map((status) => (
            <option key={status.id} value={status.id}>
              {status.label}
            </option>
          ))}
        </Select>
        <label className="search board-search" htmlFor={searchId}>
          <span className="visually-hidden">{t('Search titles and text')}</span>
          <input
            autoComplete="off"
            id={searchId}
            onChange={(event) => setWords(event.target.value)}
            placeholder={t('Search titles and text')}
            type="search"
            value={words}
          />
        </label>
      </div>
    </div>
  );
}

/** What to do with the ticked posts.
 *
 * Every action says how many it will touch, and the destructive one asks
 * first. Publishing is deliberately absent — see `bulk.ts`.
 */
function BulkBar({
  config,
  selected,
  onScreen,
  onPickAll,
  onClear,
  categories,
  archived,
  mayDelete,
}: {
  config: BoardConfig;
  selected: ReadonlySet<string>;
  onScreen: string[];
  onPickAll: (all: boolean) => void;
  onClear: () => void;
  categories: readonly PostCategory[];
  archived: boolean;
  mayDelete: boolean;
}) {
  const t = useT();
  const moveId = useId();
  const update = useBulkUpdate(config);
  const remove = useBulkDelete(config);
  const ids = [...selected];
  const none = ids.length === 0;
  const busy = update.isPending || remove.isPending;
  const allPicked = onScreen.length > 0 && onScreen.every((id) => selected.has(id));
  const apply = (patch: Parameters<typeof update.mutate>[0]['patch']) =>
    update.mutate({ ids, patch }, { onSuccess: onClear });

  return (
    <fieldset className="bulk-bar">
      <legend className="visually-hidden">{t('Selected posts')}</legend>
      <label className="bulk-all">
        <input
          checked={allPicked}
          disabled={onScreen.length === 0}
          onChange={(event) => onPickAll(event.target.checked)}
          type="checkbox"
        />
        {t('All on this page')}
      </label>
      <span className="bulk-count">{t('{count} selected', { count: ids.length })}</span>
      <div className="bulk-actions">
        <div className="bulk-move">
          <label className="visually-hidden" htmlFor={moveId}>
            {t('Move to category')}
          </label>
          <Select
            disabled={none || busy}
            id={moveId}
            onChange={(chosen) => {
              if (chosen === '') return;
              apply({ category_id: chosen === NO_CATEGORY ? null : chosen });
            }}
            value=""
          >
            <option value="">{t('Move to…')}</option>
            {categories.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {categoryName(entry.label, t)}
              </option>
            ))}
            <option value={NO_CATEGORY}>{t('No category')}</option>
          </Select>
        </div>
        <button disabled={none || busy} onClick={() => apply({ pinned: true })} type="button">
          {t('Pin')}
        </button>
        <button disabled={none || busy} onClick={() => apply({ pinned: false })} type="button">
          {t('Unpin')}
        </button>
        {archived ? (
          <button
            disabled={none || busy}
            onClick={() => apply({ archived_at: null })}
            type="button"
          >
            {t('Restore')}
          </button>
        ) : (
          <button
            disabled={none || busy}
            onClick={() => apply({ archived_at: new Date().toISOString() })}
            title={t('Off the board, still readable at its address and under Archived')}
            type="button"
          >
            {t('Archive')}
          </button>
        )}
        {mayDelete && (
          <button
            className="danger"
            disabled={none || busy}
            onClick={() => {
              if (
                window.confirm(
                  t('Delete {count} posts? This cannot be undone. Archive keeps them instead.', {
                    count: ids.length,
                  }),
                )
              ) {
                remove.mutate(ids, { onSuccess: onClear });
              }
            }}
            type="button"
          >
            {t('Delete')}
          </button>
        )}
      </div>
      {update.error && (
        <p className="error" role="alert">
          {update.error.message}
        </p>
      )}
      {remove.error && (
        <p className="error" role="alert">
          {remove.error.message}
        </p>
      )}
    </fieldset>
  );
}
