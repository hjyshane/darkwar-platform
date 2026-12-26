import { Strip } from '../../components/Strip';
import { useT } from '../../lib/i18n';
import { type Translate, english } from '../../lib/i18n/core';
import { noticeEditHash, noticeHash } from '../../lib/route';
import { useSession } from '../../lib/useSession';
import { BoardBrowser, useBoardView } from '../board/BoardBrowser';
import { NOTICES, isAllPosts, useBoard } from '../board/board';
import { boardStrip } from '../board/strip';

/** Notices, as a board.
 *
 * Same shape as the guides board, and for the same reason: a notice is worth
 * linking to on its own. The landing screen now shows only the pinned ones, so
 * this is where the rest of them live — including the ones that have expired,
 * which the overview stops showing but which somebody still has to be able to
 * find. The ones nobody needs any more go to the archive (0382).
 *
 * Writing is admin-only — that is RLS on `announcements`, not this file — and
 * happens on its own page (`#/notices/new`).
 */
export function visibilityLabel(value: string | null, t: Translate = english): string | null {
  if (value === null) {
    return null;
  }
  return value === 'public' ? t('Anyone') : t('Alliance only');
}

export function NoticesPanel() {
  const t = useT();
  const { data: session } = useSession();
  const isAdmin = session?.role === 'admin';
  const may = { write: isAdmin, edit: isAdmin, delete: isAdmin };
  const view = useBoardView(NOTICES);
  // About the board, not the filter — see GuidesPanel.
  const whole = useBoard(NOTICES, isAllPosts(view.filter) ? view.page : 1);

  return (
    <main className="board-screen">
      <section aria-labelledby="notices-heading" className="entity entity--bare">
        <header className="entity-head">
          <span aria-hidden="true" className="entity-mark">
            NO
          </span>
          <div>
            <h2 id="notices-heading">{t('Notices')}</h2>
            <p className="entity-meta">
              <span>{t('Everything an admin has posted')}</span>
              <span>{t('Including notices whose window has passed')}</span>
            </p>
          </div>
        </header>
        {whole.data && <Strip cells={boardStrip(whole.data, 'notice', new Date(), t)} />}
        <div className="entity-foot">
          <p>{t('The landing screen shows only the pinned ones.')}</p>
          {whole.error && (
            <p className="error" role="alert">
              {t('Could not load the notices: {message}', { message: whole.error.message })}
            </p>
          )}
          {isAdmin && (
            <a className="button-link primary" href={noticeEditHash()}>
              {t('Post a notice')}
            </a>
          )}
        </div>
      </section>

      <BoardBrowser
        config={NOTICES}
        editHrefFor={noticeEditHash}
        empty={t('Nothing posted yet.')}
        heading={t('All notices')}
        hrefFor={noticeHash}
        may={may}
        tagLabel={(value) => visibilityLabel(value, t)}
        view={view}
      />
    </main>
  );
}
