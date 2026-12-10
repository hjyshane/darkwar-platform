import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useT } from '../../lib/i18n';
import type { Translate } from '../../lib/i18n/core';
import { supabase } from '../../lib/supabase';
import type { BoardConfig } from './board';

/** The categories a board's posts are filed under (0380).
 *
 * A list the alliance keeps, per board: the people who edit the board add to
 * it, rename and reorder it, and every writer picks from it. Picking rather
 * than typing is what 0078's CHECK was protecting — two writers cannot split
 * one pile into "Strategy" and "strategy" — and the list being rows is what
 * lets the board grow past three piles.
 */
export type BoardName = 'guides' | 'notices';

export function boardOf(config: BoardConfig): BoardName {
  return config.table === 'guides' ? 'guides' : 'notices';
}

export interface PostCategory {
  id: string;
  label: string;
  sortOrder: number;
}

/** The three kinds 0078 had, which 0380 seeded as rows under these names.
 * Translated while they still carry them — they were translated before, and a
 * Korean reader should not lose that the day the list became editable. A
 * renamed one is the writer's own words and is printed as written. */
export const SEEDED_LABELS: readonly string[] = ['Information', 'Strategy', 'Tip'];

export function categoryName(label: string, t: Translate): string {
  return SEEDED_LABELS.includes(label) ? t(label) : label;
}

export function usePostCategories(board: BoardName) {
  return useQuery({
    queryKey: ['post-categories', board],
    // Changes when somebody edits the list, which is rare; every list row and
    // every editor reads it.
    staleTime: 5 * 60 * 1000,
    queryFn: async (): Promise<PostCategory[]> => {
      const { data, error } = await supabase
        .from('post_categories')
        .select('category_id, label, sort_order')
        .eq('board', board)
        .order('sort_order')
        .order('label');
      if (error) {
        throw new Error(`categories query failed: ${error.message}`);
      }
      return (data ?? []).map((row) => ({
        id: row.category_id,
        label: row.label,
        sortOrder: row.sort_order,
      }));
    },
  });
}

/** Label by id, for a list that prints a chip per row. */
export function labelLookup(
  categories: readonly PostCategory[] | undefined,
  t: Translate,
): (id: string | null) => string | null {
  const byId = new Map((categories ?? []).map((entry) => [entry.id, entry.label]));
  return (id) => {
    if (id === null) return null;
    const label = byId.get(id);
    return label === undefined ? null : categoryName(label, t);
  };
}

/** Adding, renaming, reordering and removing — one hook, because the manager
 * screen and the editor's "new category" both need the same invalidation. */
export function useCategoryEdits(board: BoardName) {
  const t = useT();
  const queryClient = useQueryClient();
  const taken = (label: string) =>
    new Error(t('“{label}” is already on the list.', { label: label.trim() }));
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['post-categories', board] });
    // A removed category files its posts as unfiled, which the lists show.
    void queryClient.invalidateQueries({
      queryKey: ['board', board === 'guides' ? 'guides' : 'announcements'],
    });
  };

  const create = useMutation({
    mutationFn: async ({ label, after }: { label: string; after: number }) => {
      const { data, error } = await supabase
        .from('post_categories')
        // alliance_id is the column default: the alliance being viewed (0380).
        .insert({ board, label: label.trim(), sort_order: after + 1 })
        .select('category_id, label, sort_order')
        .single();
      if (error) {
        throw error.code === '23505' ? taken(label) : new Error(error.message);
      }
      return { id: data.category_id, label: data.label, sortOrder: data.sort_order };
    },
    onSuccess: refresh,
  });

  const rename = useMutation({
    mutationFn: async ({ id, label }: { id: string; label: string }) => {
      const { error, count } = await supabase
        .from('post_categories')
        .update({ label: label.trim() }, { count: 'exact' })
        .eq('category_id', id);
      if (error) {
        throw error.code === '23505' ? taken(label) : new Error(error.message);
      }
      // RLS filters rather than refuses: a rename nobody was allowed to make
      // changes nothing and reports success. The count is how to tell.
      if (count === 0) {
        throw new Error(t('Nothing was changed. That needs the edit capability.'));
      }
    },
    onSuccess: refresh,
  });

  /** The whole list's order written back, 1..n. Renumbering rather than
   * swapping two numbers: rows seeded or added at the same number would
   * otherwise swap with themselves and not move. */
  const reorder = useMutation({
    mutationFn: async (ids: string[]) => {
      const results = await Promise.all(
        ids.map((id, index) =>
          supabase
            .from('post_categories')
            .update({ sort_order: index + 1 })
            .eq('category_id', id),
        ),
      );
      const failed = results.find((result) => result.error !== null);
      if (failed?.error) {
        throw new Error(failed.error.message);
      }
    },
    onSuccess: refresh,
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { error, count } = await supabase
        .from('post_categories')
        .delete({ count: 'exact' })
        .eq('category_id', id);
      if (error) {
        throw new Error(error.message);
      }
      if (count === 0) {
        throw new Error(t('Nothing was removed. That needs the edit capability.'));
      }
    },
    onSuccess: refresh,
  });

  return { create, rename, reorder, remove };
}
