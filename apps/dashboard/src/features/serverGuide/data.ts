import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useT } from '../../lib/i18n';
import { PAGE_SIZE, pageOf } from '../../lib/pagination';
import { supabase } from '../../lib/supabase';
import type { AppRole } from '../../lib/useSession';
import { type BoardPage, type BoardPost, type BoardStatus, searchTerm } from '../board/board';

/** The server guide (0462): posts about the server as a whole, read by every
 * admitted account and written by officers and admins.
 *
 * A table of its own rather than a third `BoardConfig`: the alliance boards
 * carry comments, read marks, view counts, Discord rooms and authors' names,
 * none of which belongs on a page people outside the alliance read. */

/** By role, not by the `guide.*` capabilities: an alliance may hand those to
 * its members. The policies say the same (0462). */
export function mayWriteServerGuide(role: AppRole | undefined): boolean {
  return role === 'officer' || role === 'admin';
}

export interface ServerGuideDraft {
  /** Absent until it is first saved. */
  id?: string;
  title: string;
  body: string;
  pinned: boolean;
  /** Null is a draft. Carried so that saving a published guide keeps its date. */
  published_at: string | null;
}

export const EMPTY_SERVER_GUIDE: ServerGuideDraft = {
  title: '',
  body: '',
  pinned: false,
  published_at: null,
};

export interface ServerGuideFilter {
  status: BoardStatus;
  search: string;
}

export const ALL_SERVER_GUIDES: ServerGuideFilter = { status: 'active', search: '' };

const COLUMNS =
  'server_guide_id, title, body, pinned, published_at, archived_at, created_at, updated_at';

export interface ServerGuideRow {
  server_guide_id: string;
  title: string;
  body: string;
  pinned: boolean;
  published_at: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

/** A row as the board's list draws one.
 *
 * `updatedAt` differs from `createdAt`, which is what the list reads as
 * "edited", only when the words changed on a later day than they were
 * published: a draft written over two evenings was not edited, it was written. */
export function toPost(row: ServerGuideRow): BoardPost {
  const day = (at: string) => new Date(at).toISOString().slice(0, 10);
  const edited = row.published_at !== null && day(row.updated_at) > day(row.published_at);
  return {
    id: row.server_guide_id,
    title: row.title,
    body: row.body,
    pinned: row.pinned,
    liveAt: row.published_at,
    createdAt: row.created_at,
    updatedAt: edited ? row.updated_at : row.created_at,
    createdBy: null,
    tag: null,
    categoryId: null,
    archivedAt: row.archived_at,
  };
}

/** One page of the list, pinned first, then drafts, then newest. */
export function useServerGuides(page: number, filter: ServerGuideFilter) {
  return useQuery({
    queryKey: ['server-guides', page, filter],
    queryFn: async (): Promise<BoardPage> => {
      const term = searchTerm(filter.search);
      const matching = (count: boolean) => {
        let query = count
          ? supabase.from('server_guides').select(COLUMNS, { count: 'exact', head: true })
          : supabase.from('server_guides').select(COLUMNS);
        query =
          filter.status === 'archived'
            ? query.not('archived_at', 'is', null)
            : query.is('archived_at', null);
        if (filter.status === 'drafts') query = query.is('published_at', null);
        if (term !== '') query = query.or(`title.ilike."*${term}*",body.ilike."*${term}*"`);
        return query;
      };
      // Counted first: a page past the end, left behind by a delete, is an
      // error to PostgREST rather than an empty page.
      const counted = await matching(true);
      if (counted.error) throw new Error(counted.error.message);
      const total = counted.count ?? 0;
      const window = pageOf(total, page, PAGE_SIZE);
      const rows = await matching(false)
        .order('pinned', { ascending: false })
        .order('published_at', { ascending: false, nullsFirst: true })
        .order('server_guide_id')
        .range(window.from, window.to);
      if (rows.error) throw new Error(rows.error.message);
      const posts = (rows.data ?? []).map(toPost);
      return {
        posts,
        pinned: [],
        total,
        page: window.page,
        pageCount: window.pageCount,
        // Not kept for this page: nobody's name, and nothing marked unread.
        authors: {},
        read: new Set(posts.map((post) => post.id)),
        incomplete: false,
        commentCounts: {},
        views: {},
      };
    },
  });
}

/** One guide, or null when there is none this reader may see. */
export function useServerGuide(id: string | null, enabled = true) {
  return useQuery({
    queryKey: ['server-guide', id],
    enabled: enabled && id !== null,
    // The editor starts from this: a cached copy must not outrank the store.
    refetchOnMount: 'always',
    queryFn: async (): Promise<ServerGuideRow | null> => {
      const { data, error } = await supabase
        .from('server_guides')
        .select(COLUMNS)
        .eq('server_guide_id', id ?? '')
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data;
    },
  });
}

function useRefresh() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: ['server-guides'] });
    void queryClient.invalidateQueries({ queryKey: ['server-guide'] });
  };
}

/** Save or create. `publish` decides whether the stored version is live; one
 * already live keeps its date. */
export function useSaveServerGuide() {
  const t = useT();
  const queryClient = useQueryClient();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: async ({
      draft,
      publish,
    }: { draft: ServerGuideDraft; publish: boolean }): Promise<ServerGuideRow> => {
      const row = {
        title: draft.title.trim(),
        body: draft.body,
        pinned: draft.pinned,
        published_at: publish ? (draft.published_at ?? new Date().toISOString()) : null,
      };
      const table = supabase.from('server_guides');
      const { data, error } = await (draft.id === undefined
        ? table.insert(row).select(COLUMNS).maybeSingle()
        : table.update(row).eq('server_guide_id', draft.id).select(COLUMNS).maybeSingle());
      if (error) throw new Error(error.message);
      // Row security filters rather than refuses: no row means nothing stored.
      if (data === null) {
        throw new Error(t('Not saved: this post was deleted. Your text is still here.'));
      }
      return data;
    },
    onSuccess: (saved) => {
      // Before the refetch: the editor follows this copy while nothing is
      // typed, and the old one would put back what was just replaced.
      queryClient.setQueryData(['server-guide', saved.server_guide_id], saved);
      refresh();
    },
  });
}

/** Take a guide off the page, or put it back. */
export function useArchiveServerGuide() {
  const t = useT();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: async ({ id, archived }: { id: string; archived: boolean }) => {
      const { error, count } = await supabase
        .from('server_guides')
        .update({ archived_at: archived ? new Date().toISOString() : null }, { count: 'exact' })
        .eq('server_guide_id', id);
      if (error) throw new Error(error.message);
      if (count === 0) {
        throw new Error(t('Nothing was changed. That needs the edit capability.'));
      }
    },
    onSettled: refresh,
  });
}

/** Admins only, and for good (0462). */
export function useDeleteServerGuide() {
  const t = useT();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error, count } = await supabase
        .from('server_guides')
        .delete({ count: 'exact' })
        .eq('server_guide_id', id);
      if (error) throw new Error(error.message);
      if (count === 0) {
        throw new Error(t('Nothing was removed. That needs the delete capability.'));
      }
    },
    onSettled: refresh,
  });
}
