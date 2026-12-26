import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PAGE_SIZE, pageOf } from '../../lib/pagination';
import { supabase } from '../../lib/supabase';
import type { ViewStat } from './views';

/** The two boards, in the one place that knows they are the same shape.
 *
 * Guides and notices differ in three ways and no more: which table they live in,
 * whether a post has a category or a visibility, and which column says it is
 * live (`published_at` vs a start/end window). Everything else — the list, the
 * pager, the read marks, the author names, the reader — is identical, so it is
 * written once and configured rather than copied and left to drift.
 */
export interface BoardPost {
  id: string;
  title: string;
  body: string;
  pinned: boolean;
  /** When the alliance could first see it. Null for a post still in draft —
   * either board, since 0108 gave notices the column guides already had. */
  liveAt: string | null;
  createdAt: string;
  updatedAt: string;
  createdBy: string | null;
  /** The visibility for a notice; null for a guide, whose filing is
   * `categoryId`. A free-standing label the list prints as it is. */
  tag: string | null;
  /** The `post_categories` row it is filed under (0382), or null. */
  categoryId: string | null;
  /** When it was taken off the board (0382). Still published, still readable. */
  archivedAt: string | null;
}

export interface BoardConfig {
  /** The table, and the read-mark column that points at it. */
  table: 'guides' | 'announcements';
  readColumn: 'guide_id' | 'announcement_id';
}

export const GUIDES: BoardConfig = { table: 'guides', readColumn: 'guide_id' };
export const NOTICES: BoardConfig = { table: 'announcements', readColumn: 'announcement_id' };

/** The columns a post is built from, exported because the post page builds the
 * same `BoardPost` from the same `toPost` and had its own copy of both lists
 * until 0108 — at which point the list here gained `published_at` and the one
 * over there did not, and every notice on its own page read as a draft. One
 * list per board, in the file that owns the mapping. */
export const GUIDE_COLUMNS =
  'guide_id, title, body, category_id, archived_at, pinned, published_at, created_at, updated_at, created_by';
export const NOTICE_COLUMNS =
  'announcement_id, title, body, visibility, category_id, archived_at, pinned, starts_at, ends_at, published_at, created_at, updated_at, created_by';

/** Which slice of a board the list shows.
 *
 * `active` is the board as it always was — published posts and, for a writer,
 * drafts — minus whatever was archived. `drafts` is the writers' pile on its
 * own. `archived` is the shelf (0382): still published, out of the way.
 */
export type BoardStatus = 'active' | 'drafts' | 'archived';

export interface BoardFilter {
  status: BoardStatus;
  /** A category id, `NO_CATEGORY` for the unfiled, or null for every one. */
  category: string | null;
  /** Words to find in the title or the body. */
  search: string;
}

export const NO_CATEGORY = 'none';
export const ALL_POSTS: BoardFilter = { status: 'active', category: null, search: '' };

export function isAllPosts(filter: BoardFilter): boolean {
  return filter.status === 'active' && filter.category === null && filter.search.trim() === '';
}

/** A search term made safe for a PostgREST `or=(…)` filter.
 *
 * The term goes inside double quotes in the filter, so a quote or a backslash
 * would end it early; `*` and `%` are the wildcard; commas and brackets are the
 * filter's own grammar. None of them is something a member searches a board
 * for, so they are dropped rather than escaped — an escape that is wrong in
 * one layer of URL, PostgREST and LIKE is a search that silently finds
 * nothing. */
export function searchTerm(raw: string): string {
  return raw
    .replace(/["\\*%_(),]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** A notice's live moment, or null while it is a draft.
 *
 * Two columns rather than one, and the order matters. `published_at` decides
 * WHETHER it is live — that is 0108's null-is-a-draft rule, the same one guides
 * have — and `starts_at` decides WHEN, because the date a notice is about is the
 * date worth showing next to it. A standing notice has no start and falls back to
 * its publication, which for everything written before 0108 is the timestamp it
 * used to show anyway.
 */
function noticeLiveAt(row: Record<string, unknown>): string | null {
  const published = (row.published_at as string | null) ?? null;
  if (published === null) {
    return null;
  }
  return (row.starts_at as string | null) ?? published;
}

/** One row, whichever table it came from.
 *
 * Exported for the post page, which had its own copy of this — and 0108 is how
 * that was found: the list learned that a notice can be a draft and the copy did
 * not, so a draft opened at its own address would have read as posted. One
 * mapping, two callers. */
export function toPost(config: BoardConfig, row: Record<string, unknown>): BoardPost {
  const isGuide = config.table === 'guides';
  return {
    id: String(isGuide ? row.guide_id : row.announcement_id),
    title: String(row.title ?? ''),
    body: String(row.body ?? ''),
    pinned: row.pinned === true,
    // Both boards publish now, and both say so with the same column. Mapping
    // them to one field is what lets the list template — and its draft badge —
    // stay single.
    liveAt: isGuide ? ((row.published_at as string | null) ?? null) : noticeLiveAt(row),
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
    createdBy: (row.created_by as string | null) ?? null,
    tag: isGuide ? null : String(row.visibility ?? '') || null,
    categoryId: (row.category_id as string | null) ?? null,
    archivedAt: (row.archived_at as string | null) ?? null,
  };
}

export interface BoardPage {
  posts: BoardPost[];
  pinned: BoardPost[];
  total: number;
  page: number;
  pageCount: number;
  authors: Record<string, string>;
  read: Set<string>;
  /** Names, read marks, comments or views could not be read: what they say is missing, not none. */
  incomplete: boolean;
  /** Post id to how many live comments it has (0115). Absent means none —
   * `post_comment_counts` has no row for a post nobody has answered, and the
   * list prints nothing rather than a zero. */
  commentCounts: Record<string, number>;
  /** Post id to opens, all time and in the last seven days (0119). Absent
   * means nobody has opened it, which the list prints as nothing. */
  views: Record<string, ViewStat>;
}

/** The filter methods `useBoard` narrows with. Spelled out rather than taken
 * from supabase-js's builder type, whose generics name the table: the board
 * serves two, and these columns are the ones they share. */
interface Narrowable<Q> {
  is(column: 'archived_at' | 'published_at' | 'category_id', value: null): Q;
  not(column: 'archived_at', operator: 'is', value: null): Q;
  eq(column: 'category_id' | 'pinned', value: string | boolean): Q;
  or(filters: string): Q;
}

/** One page of a board, with its pinned posts, author names and read marks.
 *
 * The count comes from PostgREST's `Prefer: count=exact` rather than from
 * fetching everything and measuring it — the point of a pager is not to download
 * the whole board.
 *
 * The filter narrows the database query, not the page after it arrives: a
 * category with three posts on page four is three posts on page one of that
 * category, and a pager over a client-side filter would say otherwise.
 */
export function useBoard(config: BoardConfig, page: number, filter: BoardFilter = ALL_POSTS) {
  return useQuery({
    queryKey: ['board', config.table, page, filter],
    queryFn: async (): Promise<BoardPage> => {
      const columns = config.table === 'guides' ? GUIDE_COLUMNS : NOTICE_COLUMNS;
      const term = searchTerm(filter.search);
      // Every query below narrowed the same way. The columns named here exist
      // on both tables, which is what lets one function serve the union.
      const narrow = <Q extends Narrowable<Q>>(query: Q): Q => {
        let next = query;
        next =
          filter.status === 'archived'
            ? next.not('archived_at', 'is', null)
            : next.is('archived_at', null);
        if (filter.status === 'drafts') {
          next = next.is('published_at', null);
        }
        if (filter.category === NO_CATEGORY) {
          next = next.is('category_id', null);
        } else if (filter.category !== null) {
          next = next.eq('category_id', filter.category);
        }
        if (term !== '') {
          next = next.or(`title.ilike."*${term}*",body.ilike."*${term}*"`);
        }
        return next;
      };

      // Pinned first, then newest. Asked for as a separate query rather than
      // sorted into the same page: a pinned post has to stay visible on page 3,
      // and sorting it to the top of page 1 only pins it for people who never
      // turn a page. Only on the board proper — the drafts pile and the shelf
      // are lists to work through, where a pinned post is just another row.
      const pinnedResult =
        filter.status === 'active'
          ? await narrow(supabase.from(config.table).select(columns))
              .eq('pinned', true)
              .order('created_at', { ascending: false })
              .limit(10)
          : { data: [], error: null };
      if (pinnedResult.error) {
        throw new Error(`${config.table} pinned query failed: ${pinnedResult.error.message}`);
      }
      const unpinned = <Q extends Narrowable<Q>>(query: Q): Q =>
        filter.status === 'active' ? query.eq('pinned', false) : query;

      const counted = await unpinned(
        narrow(supabase.from(config.table).select(columns, { count: 'exact' })),
      )
        .order('created_at', { ascending: false })
        .range(0, 0);
      if (counted.error) {
        throw new Error(`${config.table} count failed: ${counted.error.message}`);
      }
      const total = counted.count ?? 0;
      const window = pageOf(total, page, PAGE_SIZE);

      const rows = await unpinned(narrow(supabase.from(config.table).select(columns)))
        .order('created_at', { ascending: false })
        .range(window.from, window.to);
      if (rows.error) {
        throw new Error(`${config.table} query failed: ${rows.error.message}`);
      }

      const posts = (rows.data ?? []).map((row) =>
        toPost(config, row as unknown as Record<string, unknown>),
      );
      const pinned = (pinnedResult.data ?? []).map((row) =>
        toPost(config, row as unknown as Record<string, unknown>),
      );

      // Author names and read marks for what is on screen, not for the board.
      // Empty results are the ordinary case for a signed-out reader and for a
      // board whose posts all predate 0079.
      const authors = await supabase.from('post_authors').select('user_id, display_name');
      const reads = await supabase.from('post_reads').select(config.readColumn);
      // Counted for the whole board rather than for the page on screen: the
      // view is one row per post that has any comments, which on these boards
      // is smaller than the page of posts it annotates.
      const counts = await supabase
        .from('post_comment_counts')
        .select(`${config.readColumn}, comment_count`);
      const views = await supabase
        .from('post_view_stats')
        .select(`${config.readColumn}, total_views, recent_views`);

      return {
        posts,
        pinned,
        total,
        page: window.page,
        pageCount: window.pageCount,
        authors: Object.fromEntries(
          (authors.data ?? []).map((row) => [row.user_id, row.display_name]),
        ),
        incomplete: [authors, reads, counts, views].some((result) => result.error !== null),
        read: new Set(
          (reads.data ?? [])
            .map((row) => (row as Record<string, string | null>)[config.readColumn])
            .filter((value): value is string => value !== null),
        ),
        views: Object.fromEntries(
          (views.data ?? [])
            .map((row) => row as Record<string, string | number | null>)
            .filter((row) => row[config.readColumn] !== null)
            .map((row) => [
              String(row[config.readColumn]),
              { total: Number(row.total_views ?? 0), recent: Number(row.recent_views ?? 0) },
            ]),
        ),
        commentCounts: Object.fromEntries(
          (counts.data ?? [])
            .map((row) => row as Record<string, string | number | null>)
            .filter((row) => row[config.readColumn] !== null)
            .map((row) => [String(row[config.readColumn]), Number(row.comment_count ?? 0)]),
        ),
      };
    },
  });
}

/** The posts either side of this one, by the order the board lists them in.
 *
 * The board is `created_at desc`, so "newer" is the one above this post in the
 * list and "older" is the one below. Neighbours are found by comparing
 * timestamps rather than by fetching the list and looking for the index — the
 * post may be on page four, and downloading four pages to draw two links is the
 * kind of thing that made the members screen slow.
 *
 * PINNING IS IGNORED ON PURPOSE. A pinned post is repeated at the top of the
 * list, but it keeps its place in time; walking the board should pass each post
 * once, in the order it was written, rather than revisiting the pinned ones.
 *
 * Both queries go out together — they do not depend on each other, and one
 * round trip across an ocean is the budget for this (0102's lesson).
 */
export interface PostNeighbours {
  newer: { id: string; title: string } | null;
  older: { id: string; title: string } | null;
}

export function useNeighbours(
  config: BoardConfig,
  postId: string,
  createdAt: string,
  /** Walk the shelf from an archived post and the board from a live one: the
   * reader is in one or the other, and stepping from this week's tips into a
   * season-old guide is the clutter the archive exists to remove (0382). */
  archived = false,
) {
  const isGuide = config.table === 'guides';
  const idColumn = isGuide ? 'guide_id' : 'announcement_id';
  return useQuery({
    queryKey: ['board-neighbours', config.table, postId, archived],
    // The neighbours of a post only change when somebody writes or deletes one,
    // which is rare enough that refetching them on every visit is waste.
    staleTime: 5 * 60 * 1000,
    queryFn: async (): Promise<PostNeighbours> => {
      const select = `${idColumn}, title, created_at`;
      const shelf = <Q extends Narrowable<Q>>(query: Q): Q =>
        archived ? query.not('archived_at', 'is', null) : query.is('archived_at', null);
      const [newer, older] = await Promise.all([
        shelf(supabase.from(config.table).select(select))
          .gt('created_at', createdAt)
          .order('created_at', { ascending: true })
          .limit(1),
        shelf(supabase.from(config.table).select(select))
          .lt('created_at', createdAt)
          .order('created_at', { ascending: false })
          .limit(1),
      ]);
      // A failure here costs two links, not the post. The reader came to read
      // the thing they opened; losing the navigation is worth less than an error
      // page over it.
      const first = (result: typeof newer): { id: string; title: string } | null => {
        const row = (result.data ?? [])[0] as unknown as Record<string, unknown> | undefined;
        if (row === undefined) {
          return null;
        }
        return { id: String(row[idColumn]), title: String(row.title ?? '') };
      };
      return { newer: first(newer), older: first(older) };
    },
  });
}

/** Mark a post read, once.
 *
 * `ignore-duplicates` rather than a check-then-insert: opening the same post
 * twice is normal, and the unique index is the thing that decides. A 409 handled
 * as an error would put a red message on screen for having read something twice.
 */
export function useMarkRead(config: BoardConfig) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (postId: string) => {
      const { data: auth } = await supabase.auth.getUser();
      const userId = auth.user?.id;
      if (userId === undefined) {
        return;
      }
      // Written out per board rather than with a computed key: `post_reads` has
      // a column per board and a check that exactly one is set, and a computed
      // key erases that from the types — the compiler could no longer tell a
      // typo from a column.
      const reads = supabase.from('post_reads');
      await (config.readColumn === 'guide_id'
        ? reads.upsert({ user_id: userId, guide_id: postId }, { ignoreDuplicates: true })
        : reads.upsert({ user_id: userId, announcement_id: postId }, { ignoreDuplicates: true }));
    },
    // Not awaited by the reader: the mark is a side effect of opening the post,
    // and a failed one must not stop the post being shown.
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['board', config.table] });
    },
  });
}
