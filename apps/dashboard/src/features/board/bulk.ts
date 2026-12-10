import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useT } from '../../lib/i18n';
import { supabase } from '../../lib/supabase';
import type { BoardConfig } from './board';

/** What can be done to several posts at once.
 *
 * Filing, pinning and shelving — the housekeeping that is tedious one post at a
 * time. NOT publishing: publishing is what posts to Discord, one message per
 * post per room, and a button that announces twelve guides at once is a button
 * somebody presses by accident exactly once.
 *
 * None of these reads as an edit: 0381 moved `updated_at` to the words only, so
 * archiving a season's worth of guides does not stamp every one "edited today".
 */
export type BulkPatch =
  | { archived_at: string | null }
  | { pinned: boolean }
  | { category_id: string | null };

function refreshBoard(queryClient: ReturnType<typeof useQueryClient>, config: BoardConfig) {
  void queryClient.invalidateQueries({ queryKey: ['board', config.table] });
  void queryClient.invalidateQueries({ queryKey: ['post', config.table] });
  void queryClient.invalidateQueries({ queryKey: ['board-neighbours', config.table] });
  // An editor opened after this must start from the moved, pinned or archived
  // row, or saving it would put the old values back (Codex on #738).
  void queryClient.invalidateQueries({
    queryKey: config.table === 'guides' ? ['guide-editable'] : ['notice-editable'],
  });
  // The landing screen's pinned blocks read the same rows.
  void queryClient.invalidateQueries({
    queryKey: config.table === 'guides' ? ['overview-guides'] : ['announcements'],
  });
}

export function useBulkUpdate(config: BoardConfig) {
  const t = useT();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ ids, patch }: { ids: string[]; patch: BulkPatch }) => {
      // One table per branch, as `useMarkRead` does: a computed id column
      // erases the column names from the types.
      const { error, count } =
        config.table === 'guides'
          ? await supabase.from('guides').update(patch, { count: 'exact' }).in('guide_id', ids)
          : await supabase
              .from('announcements')
              .update(patch, { count: 'exact' })
              .in('announcement_id', ids);
      if (error) {
        throw new Error(error.message);
      }
      // RLS filters rather than refusing, so a change nobody was allowed to
      // make "succeeds" on zero rows. Saying how many did is the only way the
      // writer finds out.
      const done = count ?? 0;
      if (done === 0) {
        throw new Error(t('Nothing was changed. That needs the edit capability.'));
      }
      if (done < ids.length) {
        throw new Error(
          t('{done} of {total} changed. The rest need the edit capability.', {
            done,
            total: ids.length,
          }),
        );
      }
    },
    onSettled: () => refreshBoard(queryClient, config),
  });
}

export function useBulkDelete(config: BoardConfig) {
  const t = useT();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (ids: string[]) => {
      const { error, count } =
        config.table === 'guides'
          ? await supabase.from('guides').delete({ count: 'exact' }).in('guide_id', ids)
          : await supabase
              .from('announcements')
              .delete({ count: 'exact' })
              .in('announcement_id', ids);
      if (error) {
        throw new Error(error.message);
      }
      const done = count ?? 0;
      if (done === 0) {
        throw new Error(t('Nothing was removed. That needs the delete capability.'));
      }
      if (done < ids.length) {
        throw new Error(
          t('{done} of {total} deleted. The rest need the delete capability.', {
            done,
            total: ids.length,
          }),
        );
      }
    },
    onSettled: () => refreshBoard(queryClient, config),
  });
}
