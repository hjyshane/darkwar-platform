import { useEffect, useId, useState } from 'react';
import { Select } from '../../components/ui/Select';
import { useT } from '../../lib/i18n';
import { serverGuideEditHash, serverGuideHash } from '../../lib/route';
import { useSession } from '../../lib/useSession';
import { BoardList } from '../board/BoardList';
import type { BoardStatus } from '../board/board';
import { ALL_SERVER_GUIDES, mayWriteServerGuide, useServerGuides } from './data';

/** Every server guide by title: pinned first, then the newest. */
export function ServerGuideList() {
  const t = useT();
  const headingId = useId();
  const searchId = useId();
  const { data: session } = useSession();
  const mayWrite = mayWriteServerGuide(session?.role);
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState(ALL_SERVER_GUIDES);
  const [words, setWords] = useState('');
  const { data, error } = useServerGuides(page, filter);

  // Applied a moment after the typing stops: a query per keystroke would
  // flicker the list through each.
  useEffect(() => {
    if (words === filter.search) return;
    const timer = window.setTimeout(() => {
      setFilter({ ...filter, search: words });
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [words, filter]);

  const showAll = () => {
    setWords('');
    setFilter(ALL_SERVER_GUIDES);
    setPage(1);
  };
  const filtered = filter.status !== 'active' || filter.search.trim() !== '';

  return (
    <main className="board-screen">
      <section aria-labelledby={headingId} className="entity entity--bare">
        <header className="entity-head">
          <span aria-hidden="true" className="entity-mark">
            SG
          </span>
          <div>
            <h2 id={headingId}>{t('Server guide')}</h2>
            <p className="entity-meta">
              <span>
                {t('For the whole server: rules, agreements between alliances, schedules')}
              </span>
              <span>{t('Written by people, not read from the game')}</span>
            </p>
          </div>
        </header>
        {mayWrite && (
          <div className="entity-foot">
            <a className="button-link primary" href={serverGuideEditHash()}>
              {t('Write a guide')}
            </a>
          </div>
        )}
      </section>

      <section aria-label={t('Server guide')} className="panel board-browser">
        <div className="board-filters">
          <div className="board-filters-row">
            <Select
              aria-label={t('Which posts')}
              className="board-status"
              onChange={(status) => {
                setFilter({ ...filter, status: status as BoardStatus });
                setPage(1);
              }}
              value={filter.status}
            >
              <option value="active">{t('On the board')}</option>
              {mayWrite && <option value="drafts">{t('Drafts')}</option>}
              <option value="archived">{t('Archived')}</option>
            </Select>
            <label className="search board-search" htmlFor={searchId}>
              <span className="visually-hidden">{t('Search titles and text')}</span>
              <input
                autoComplete="off"
                id={searchId}
                onChange={(event) => setWords(event.target.value)}
                placeholder={t('Search titles and text')}
                type="search"
                value={words}
              />
            </label>
          </div>
        </div>
        {error ? (
          <p className="error" role="alert">
            {t('Could not load the guides: {message}', { message: error.message })}
          </p>
        ) : data === undefined ? (
          <p className="empty loading">{t('Loading…')}</p>
        ) : (
          <BoardList
            data={data}
            editHrefFor={mayWrite ? serverGuideEditHash : undefined}
            empty={
              filtered ? (
                <>
                  {t('Nothing matches.')}{' '}
                  <button className="linklike" onClick={showAll} type="button">
                    {t('Show everything')}
                  </button>
                </>
              ) : mayWrite ? (
                t(
                  'Nothing here yet. Write the first one: the server rules, an agreement between alliances, or a schedule.',
                )
              ) : (
                t('Nothing here yet. An officer can add one.')
              )
            }
            hrefFor={serverGuideHash}
            onGo={setPage}
            tagLabel={() => null}
          />
        )}
      </section>
    </main>
  );
}
