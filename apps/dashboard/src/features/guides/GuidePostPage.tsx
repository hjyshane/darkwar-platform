import { useT } from '../../lib/i18n';
import { isAllowed, usePermissions } from '../../lib/permissions';
import { guideEditHash, guideHash } from '../../lib/route';
import { useSession } from '../../lib/useSession';
import { BoardPostPage } from '../board/BoardPost';
import { PostActions } from '../board/PostActions';
import { GUIDES } from '../board/board';

/** One guide, at its own address.
 *
 * The reading is `BoardPostPage`, shared with notices. What is added here is
 * who may change it, because which capability lets you differs between the
 * boards: a guide is `guide.edit` (officers have it), a notice is admin-only.
 * Editing itself is its own page (`#/guides/<id>/edit`).
 */
export function GuidePostPage({ guideId }: { guideId: string }) {
  const t = useT();
  const { data: session } = useSession();
  const { data: permissions } = usePermissions();
  const mayEdit = isAllowed(permissions?.grants, session?.role, 'guide.edit');
  const mayDelete = isAllowed(permissions?.grants, session?.role, 'guide.delete');

  return (
    <BoardPostPage
      actions={
        mayEdit || mayDelete
          ? (post) => (
              <PostActions
                archived={post.archivedAt !== null}
                afterDelete="#/guides"
                config={GUIDES}
                editHref={mayEdit ? guideEditHash(guideId) : null}
                mayArchive={mayEdit}
                mayDelete={mayDelete}
                postId={guideId}
                title={post.title}
              />
            )
          : undefined
      }
      backHref="#/guides"
      backLabel={t('All guides')}
      config={GUIDES}
      hrefFor={guideHash}
      postId={guideId}
      tagLabel={() => null}
    />
  );
}
