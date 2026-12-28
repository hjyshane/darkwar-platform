import { serverGuideFromHash } from '../../lib/route';
import { ServerGuideEdit } from './ServerGuideEdit';
import { ServerGuideList } from './ServerGuideList';
import { ServerGuidePost } from './ServerGuidePost';

/** The server guide: the list, one guide (`#/server-guide/<id>`), or the
 * editor (`/new`, `/<id>/edit`). One route for all of them, so an address
 * somebody sends is open to exactly the readers the page is open to. */
export function ServerGuidePage({ hash }: { hash: string }) {
  const { id, edit } = serverGuideFromHash(hash);
  if (edit) return <ServerGuideEdit guideId={id} />;
  return id === null ? <ServerGuideList /> : <ServerGuidePost guideId={id} key={id} />;
}
