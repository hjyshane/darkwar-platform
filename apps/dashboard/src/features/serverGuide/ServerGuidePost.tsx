import { useState } from 'react';
import { RichText, RichTitle } from '../../components/RichText';
import { TranslateControl, useContentTranslation } from '../../lib/contentTranslation';
import { useDateFormat } from '../../lib/dates';
import { rich, useT } from '../../lib/i18n';
import { serverGuideEditHash } from '../../lib/route';
import { useSession } from '../../lib/useSession';
import type { BoardPost } from '../board/board';
import {
  mayWriteServerGuide,
  toPost,
  useArchiveServerGuide,
  useDeleteServerGuide,
  useServerGuide,
} from './data';

const LIST = '#/server-guide';
const DATE_FORMAT = { dateStyle: 'medium', timeZone: 'UTC' } as const;

/** One server guide, at its own address. */
export function ServerGuidePost({ guideId }: { guideId: string }) {
  const t = useT();
  const day = useDateFormat(DATE_FORMAT);
  const { data: session } = useSession();
  const { data, error } = useServerGuide(guideId);
  const translation = useContentTranslation(`server_guides:${guideId}`, {
    title: data?.title ?? '',
    body: data?.body ?? '',
  });
  const [showTranslated, setShowTranslated] = useState(false);
  const translated = showTranslated ? translation.data : undefined;

  // A failed re-read is no reason to take away what is already on screen.
  if (error && data === undefined) {
    return (
      <main>
        <p className="error" role="alert">
          {t('Could not load it: {message}', { message: error.message })}
        </p>
      </main>
    );
  }
  if (data === undefined) {
    return (
      <main>
        <p className="empty loading">{t('Loading…')}</p>
      </main>
    );
  }
  if (data === null) {
    return (
      <main>
        <p className="empty">
          {rich(
            t(
              'Nothing here with that address. It may have been deleted, or it may be a draft you cannot see. {back}',
            ),
            { back: <a href={LIST}>{t('Server guide')}</a> },
          )}
        </p>
      </main>
    );
  }

  const post = toPost(data);
  return (
    <main>
      <article>
        <header className="post-header">
          <h2>
            <RichTitle title={translated?.title ?? post.title} />
            {post.pinned && <span className="badge badge-fresh">{t('pinned')}</span>}
            {post.liveAt === null && <span className="badge badge-missing">{t('draft')}</span>}
            {post.archivedAt !== null && (
              <span className="badge badge-missing">{t('archived')}</span>
            )}
          </h2>
          <div className="post-meta">
            <time dateTime={post.liveAt ?? post.createdAt}>
              {day.format(new Date(post.liveAt ?? post.createdAt))}
            </time>
            {post.updatedAt !== post.createdAt && (
              <span className="post-edited">
                {t('edited {date}', { date: day.format(new Date(post.updatedAt)) })}
              </span>
            )}
          </div>
          {mayWriteServerGuide(session?.role) && (
            <Actions mayDelete={session?.role === 'admin'} post={post} />
          )}
        </header>
        <p className="post-translate">
          <TranslateControl
            onShow={setShowTranslated}
            shown={translated !== undefined}
            state={translation}
          />
        </p>
        {post.body.trim() === '' ? (
          <p className="empty">{t('No body — the title is all of it.')}</p>
        ) : (
          <RichText body={translated?.body ?? post.body} />
        )}
      </article>
      <p>
        <a href={LIST}>{`← ${t('Server guide')}`}</a>
      </p>
    </main>
  );
}

/** Edit, archive, delete. Archive comes first and delete names it, because a
 * deleted guide leaves nothing to restore. */
function Actions({ post, mayDelete }: { post: BoardPost; mayDelete: boolean }) {
  const t = useT();
  const archive = useArchiveServerGuide();
  const remove = useDeleteServerGuide();
  const busy = archive.isPending || remove.isPending;
  const archived = post.archivedAt !== null;
  const failure = archive.error ?? remove.error;

  return (
    <div className="post-actions">
      <a className="button-link" href={serverGuideEditHash(post.id)}>
        {t('Edit')}
      </a>
      <button
        disabled={busy}
        onClick={() => archive.mutate({ id: post.id, archived: !archived })}
        title={
          archived
            ? undefined
            : t('Off the board, still readable at its address and under Archived')
        }
        type="button"
      >
        {archived ? t('Restore to the board') : t('Archive')}
      </button>
      {mayDelete && (
        <button
          className="linklike"
          disabled={busy}
          onClick={() => {
            const question = t(
              'Delete {name}? This cannot be undone. Archive keeps it off the board instead.',
              { name: `“${post.title}”` },
            );
            if (!window.confirm(question)) return;
            remove.mutate(post.id, {
              onSuccess: () => {
                window.location.hash = LIST;
              },
            });
          }}
          type="button"
        >
          {t('delete')}
        </button>
      )}
      {failure && (
        <p className="error" role="alert">
          {failure.message}
        </p>
      )}
    </div>
  );
}
