import { useT } from '../../lib/i18n';
import { noticeEditHash, noticeHash } from '../../lib/route';
import { useSession } from '../../lib/useSession';
import { BoardPostPage } from '../board/BoardPost';
import { PostActions } from '../board/PostActions';
import { NOTICES } from '../board/board';
import { visibilityLabel } from './NoticesPanel';

/** One notice, at its own address. Reading is the shared `BoardPostPage`; what
 * is added is editing, archiving and removal, which are admin-only (RLS on
 * `announcements`, not this file). */
export function NoticePostPage({ noticeId }: { noticeId: string }) {
  const t = useT();
  const { data: session } = useSession();
  const isAdmin = session?.role === 'admin';

  return (
    <BoardPostPage
      actions={
        isAdmin
          ? (post) => (
              <PostActions
                archived={post.archivedAt !== null}
                afterDelete="#/notices"
                config={NOTICES}
                editHref={noticeEditHash(noticeId)}
                mayArchive
                mayDelete
                postId={noticeId}
                title={post.title}
              />
            )
          : undefined
      }
      backHref="#/notices"
      backLabel={t('All notices')}
      config={NOTICES}
      hrefFor={noticeHash}
      postId={noticeId}
      tagLabel={(value) => visibilityLabel(value, t)}
    />
  );
}
