import { Strip } from '../../components/Strip';
import { useT } from '../../lib/i18n';
import { isAllowed, usePermissions } from '../../lib/permissions';
import { guideEditHash, guideHash } from '../../lib/route';
import { useSession } from '../../lib/useSession';
import { BoardBrowser, useBoardView } from '../board/BoardBrowser';
import { GUIDES, isAllPosts, useBoard } from '../board/board';
import { boardStrip } from '../board/strip';

/** Strategy notes and tips, as a board.
 *
 * It used to render every guide's whole body one after another, which meant three
 * guides filled the screen and a fourth was below the fold. Now it is the shape
 * people know from every forum: titles, author, date, read marks, and a pager —
 * with the body on the post's own page (`#/guides/<id>`), which is also the thing
 * worth sending somebody a link to.
 *
 * The list, the pager, the read marks, the filters and the tidying tools are
 * shared with the notice board (`features/board`). What differs is which
 * capabilities apply and a few words, so it is configured rather than copied.
 * Writing happens on its own page (`#/guides/new`), not under the list.
 */
export function GuidesPanel() {
  const t = useT();
  const { data: session } = useSession();
  const { data: permissions } = usePermissions();
  const may = {
    write: isAllowed(permissions?.grants, session?.role, 'guide.write'),
    edit: isAllowed(permissions?.grants, session?.role, 'guide.edit'),
    delete: isAllowed(permissions?.grants, session?.role, 'guide.delete'),
  };
  const view = useBoardView(GUIDES);
  // The strip is about the board, not about the filter: "Guides posted: 2"
  // because a search matched two would be a claim about the wrong thing. With
  // no filter on, this is the list's own query and costs nothing.
  const whole = useBoard(GUIDES, isAllPosts(view.filter) ? view.page : 1);

  return (
    <main className="board-screen">
      <section aria-labelledby="guides-heading" className="entity entity--bare">
        <header className="entity-head">
          <span aria-hidden="true" className="entity-mark">
            GU
          </span>
          <div>
            <h2 id="guides-heading">{t('Guides')}</h2>
            <p className="entity-meta">
              <span>{t('What the alliance worked out')}</span>
              <span>{t('Written by people, not read from the game')}</span>
            </p>
          </div>
        </header>
        {whole.data && <Strip cells={boardStrip(whole.data, 'guide', new Date(), t)} />}
        <div className="entity-foot">
          <p>
            {t('Everything else in this dashboard is observation; this is the part people wrote.')}
          </p>
          {whole.error && (
            <p className="error" role="alert">
              {t('Could not load the guides: {message}', { message: whole.error.message })}
            </p>
          )}
          {may.write && (
            <a className="button-link primary" href={guideEditHash()}>
              {t('Write a guide')}
            </a>
          )}
        </div>
      </section>

      <BoardBrowser
        config={GUIDES}
        editHrefFor={guideEditHash}
        empty={
          may.write
            ? t(
                'Nothing here yet. Write the first one — a guide is worth more than the same explanation typed into chat four times.',
              )
            : t('Nothing here yet. An officer can add one.')
        }
        heading={t('All guides')}
        hrefFor={guideHash}
        may={may}
        tagLabel={() => null}
        view={view}
      />
    </main>
  );
}
