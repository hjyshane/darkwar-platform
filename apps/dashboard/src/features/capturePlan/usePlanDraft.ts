/** The draft of one plan: its undo stack, its version and its save. */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { draftStatus } from '../hive/hiveSafety';
import { type PlanDetail, savePlan } from './data';
import { type Draft, draftFrom, isUnsaved } from './draft';

const UNDO_LIMIT = 60;

interface Edit {
  /** The version `saved` is; a save is refused when the plan has moved past it. */
  version: number;
  saved: Draft;
  draft: Draft;
  undo: readonly Draft[];
}

const opened = (detail: PlanDetail): Edit => ({
  version: detail.version,
  saved: detail.draft,
  draft: detail.draft,
  undo: [],
});

export function usePlanDraft({
  planId,
  detail,
  rosterIds,
  readOnly,
}: {
  planId: string;
  detail: PlanDetail | null | undefined;
  /** Null while the roster is unread. */
  rosterIds: ReadonlySet<string> | null;
  readOnly: boolean;
}) {
  const queryClient = useQueryClient();
  const [edit, setEdit] = useState<Edit | null>(null);
  const save = useMutation({
    mutationFn: (sent: { version: number; draft: Draft }) =>
      savePlan(planId, sent.version, sent.draft),
    // `draft` is left alone: it may have been edited while the save was away.
    onSuccess: (version, sent) =>
      setEdit((was) => was && { ...was, version, saved: sent.draft, undo: [] }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['capturePlan'] }),
  });

  // A newer version is taken only when no edit of this reader's would be lost.
  const edited = !readOnly && edit !== null && isUnsaved(edit.draft, edit.saved);
  const status =
    edit && detail
      ? draftStatus({ unsaved: edited, baseVersion: edit.version, boardVersion: detail.version })
      : 'current';
  if (detail && (edit === null || (status === 'behind' && !save.isPending))) {
    setEdit(opened(detail));
  }

  // Only an editor drops people who left: a reader sees the plan as saved.
  const roster = readOnly ? null : rosterIds;
  const steps = edit?.draft.steps;
  const groupOf = edit?.draft.groupOf;
  // Keyed on the steps, not the draft: typing a name must not re-run the checks.
  const kept = useMemo(
    () => (steps && groupOf ? draftFrom({ steps, groupOf }, roster).draft : null),
    [steps, groupOf, roster],
  );
  const draft: Draft | null = edit && kept ? { ...edit.draft, ...kept } : null;

  return {
    draft,
    dropped: edit ? draftFrom(edit.saved, roster).dropped : [],
    version: edit?.version ?? 0,
    unsaved: !readOnly && draft !== null && edit !== null && isUnsaved(draft, edit.saved),
    conflict: status === 'conflict' && !save.isPending,
    save,
    canUndo: (edit?.undo.length ?? 0) > 0,
    change(next: (draft: Draft) => Draft) {
      if (!edit || !draft) return;
      const changed = next(draft);
      if (!isUnsaved(changed, draft)) return;
      setEdit({ ...edit, draft: changed, undo: [...edit.undo, draft].slice(-UNDO_LIMIT) });
    },
    undo() {
      const back = edit?.undo.at(-1);
      if (edit && back) setEdit({ ...edit, draft: back, undo: edit.undo.slice(0, -1) });
    },
    /** Drops the edits and takes the plan as it was last read. */
    reload() {
      if (detail) setEdit(opened(detail));
      save.reset();
    },
  };
}
