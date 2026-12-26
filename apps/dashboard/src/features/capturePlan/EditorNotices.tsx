// What the planner must know about the draft before saving it.

import { useT } from '../../lib/i18n';
import { PlanDeletedError, StaleSaveError } from '../hive/hiveSafety';

export function EditorNotices({
  conflict,
  deleted,
  dropped,
  error,
  onReload,
  onDiscard,
}: {
  /** A newer version is there and the draft has edits. */
  conflict: boolean;
  deleted: boolean;
  /** Names of the people taken off because they left. */
  dropped: readonly string[];
  /** Why the last save failed. */
  error: Error | null;
  onReload: () => void;
  onDiscard: (() => void) | undefined;
}) {
  const t = useT();
  const gone = deleted || error instanceof PlanDeletedError;
  const stale = !gone && (conflict || error instanceof StaleSaveError);
  const failed =
    error && !(error instanceof StaleSaveError) && !(error instanceof PlanDeletedError);
  return (
    <>
      {stale && (
        <p className="error">
          {t('Somebody else saved this plan while you were editing it.')}{' '}
          {conflict && (
            <button onClick={onReload} type="button">
              {t('Load their version')}
            </button>
          )}
        </p>
      )}
      {gone && (
        <p className="error">
          {t('Somebody else deleted this plan. Your edits are not saved.')}{' '}
          {deleted && (
            <button onClick={onDiscard} type="button">
              {t('Discard changes')}
            </button>
          )}
        </p>
      )}
      {failed && <p className="error">{error.message}</p>}
      {dropped.length > 0 && (
        <p className="note">
          {t('No longer in the alliance, so they are taken off when you save: {names}', {
            names: dropped.join(', '),
          })}
        </p>
      )}
    </>
  );
}
