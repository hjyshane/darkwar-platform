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
  /** The last edit was typing in the name, so more of it joins that undo step. */
  typing: boolean;
}

const opened = (detail: PlanDetail): Edit => ({
  version: detail.version,
  saved: detail.draft,
  draft: detail.draft,
  undo: [],
  typing: false,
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
      setEdit((was) => was && { ...was, version, saved: sent.draft, undo: [], typing: false }),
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

  // Every edit works from the newest state, not from the last render's: a save
  // may have landed since, and writing over it would put the old version back.
  const change = (next: (draft: Draft) => Draft, typing = false) =>
    setEdit((was) => {
      if (!was) return was;
      // The very arrays on screen when nothing has changed them since: cleaning
      // them again would make new ones, and the checks would run again.
      const from =
        was.draft.steps === steps && was.draft.groupOf === groupOf
          ? { ...was.draft, ...kept }
          : draftFrom(was.draft, roster).draft;
      const changed = next(from);
      if (!isUnsaved(changed, from)) return was;
      const undo = typing && was.typing ? was.undo : [...was.undo, from].slice(-UNDO_LIMIT);
      return { ...was, draft: changed, undo, typing };
    });

  return {
    draft,
    /** Changes with every edit, so a new edit can be told from an old one. */
    revision: edit?.draft ?? null,
    savedSeasonId: edit?.saved.seasonId ?? null,
    dropped: edit ? draftFrom(edit.saved, roster).dropped : [],
    version: edit?.version ?? 0,
    unsaved: !readOnly && draft !== null && edit !== null && isUnsaved(draft, edit.saved),
    conflict: status === 'conflict' && !save.isPending,
    save,
    canUndo: (edit?.undo.length ?? 0) > 0,
    change,
    /** The name field was left: typing again is a new undo step. */
    endTyping() {
      setEdit((was) => was && { ...was, typing: false });
    },
    undo() {
      setEdit((was) => {
        const back = was?.undo.at(-1);
        if (!was || !back) return was;
        return { ...was, draft: back, undo: was.undo.slice(0, -1), typing: false };
      });
    },
    /** Drops the edits and takes the plan as it was last read. */
    reload() {
      if (detail) setEdit(opened(detail));
      save.reset();
    },
  };
}
