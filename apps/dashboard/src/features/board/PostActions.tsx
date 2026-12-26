import { useT } from '../../lib/i18n';
import type { BoardConfig } from './board';
import { useBulkDelete, useBulkUpdate } from './bulk';

/** Edit, archive and delete, for one post, in its masthead.
 *
 * The same mutations the board's bulk bar uses, on a list of one, so "archive"
 * means the same thing from either place.
 *
 * Archive comes before delete and delete asks first, naming archive as the
 * way to keep it: a post is deleted for good — the table keeps no history —
 * and most of what people delete they only wanted out of the way.
 */
export function PostActions({
  config,
  postId,
  title,
  archived,
  editHref,
  mayArchive,
  mayDelete,
  afterDelete,
}: {
  config: BoardConfig;
  postId: string;
  title: string;
  archived: boolean;
  /** The editor's address, or null when the reader may not edit. */
  editHref: string | null;
  mayArchive: boolean;
  mayDelete: boolean;
  /** Where to go once the post no longer exists. */
  afterDelete: string;
}) {
  const t = useT();
  const update = useBulkUpdate(config);
  const remove = useBulkDelete(config);
  const busy = update.isPending || remove.isPending;

  return (
    <>
      {editHref !== null && (
        <a className="button-link" href={editHref}>
          {t('Edit')}
        </a>
      )}
      {mayArchive &&
        (archived ? (
          <button
            disabled={busy}
            onClick={() => update.mutate({ ids: [postId], patch: { archived_at: null } })}
            type="button"
          >
            {t('Restore to the board')}
          </button>
        ) : (
          <button
            disabled={busy}
            onClick={() =>
              update.mutate({ ids: [postId], patch: { archived_at: new Date().toISOString() } })
            }
            title={t('Off the board, still readable at its address and under Archived')}
            type="button"
          >
            {t('Archive')}
          </button>
        ))}
      {mayDelete && (
        <button
          className="linklike"
          disabled={busy}
          onClick={() => {
            const name = title.trim() === '' ? t('this post') : `“${title}”`;
            if (
              window.confirm(
                t('Delete {name}? This cannot be undone. Archive keeps it off the board instead.', {
                  name,
                }),
              )
            ) {
              remove.mutate([postId], {
                onSuccess: () => {
                  window.location.hash = afterDelete;
                },
              });
            }
          }}
          type="button"
        >
          {t('delete')}
        </button>
      )}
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
    </>
  );
}
