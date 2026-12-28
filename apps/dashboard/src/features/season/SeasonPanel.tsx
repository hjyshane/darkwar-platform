import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Explain } from '../../components/Explain';
import { FreshnessBadge } from '../../components/FreshnessBadge';
import { StatTile } from '../../components/StatTile';
import { Tabs } from '../../components/ui/Tabs';
import { COMMUNITY_SERVER, useIsCommunity } from '../../lib/communityAccess';
import { rich, useLanguage, useT } from '../../lib/i18n';
import { floorsFor, useSeasonBuildingAlert } from '../../lib/seasonBuildingAlert';
import { FALLBACK_SEASONS, currentSeason, sinceSeasonStart, useSeasons } from '../../lib/seasons';
import { TERMS } from '../../lib/terms';
import { useActiveAlliance } from '../../lib/useMyAlliances';
import { serverWhen } from '../calendar/data';
import { SeasonAllianceTable } from './SeasonAllianceTable';
import { SeasonBuildingTable } from './SeasonBuildingTable';
import { SeasonForceTable } from './SeasonForceTable';
import { type SeasonBoardId, fetchAllianceScoreBoard, fetchPlayerForceBoard } from './boards';
import { fetchBuildingGrid } from './buildings';
import { allianceStrip, buildingsStrip, playerStrip } from './strip';

/** Buildings first: it is the board the alliance opens the tab to read, and
 * the two rankings are the ones you go looking for. The wait calculator that
 * was the fourth tab is the Calculator's second page since 2026-11-20. */
const BOARD_LABELS: ReadonlyArray<{ id: SeasonBoardId; label: string }> = [
  { id: 'buildings', label: TERMS.seasonBuildings },
  { id: 'alliance_score', label: TERMS.seasonScore },
  { id: 'player_force', label: TERMS.seasonForce },
];

/** A board changes only when somebody opens it in the game, so the app's 60s
 * default would re-query on every toggle a minute after load and read as the
 * toggle being slow. Same reasoning and same figure as the cross-server
 * panel. Realtime invalidation still applies when a capture lands. */
const STALE_TIME = 10 * 60_000;

export function SeasonPanel() {
  const t = useT();
  const { language } = useLanguage();
  // NO useRecordActivity HERE, deliberately.
  //
  // The activity kinds are fixed by a CHECK constraint in 0114 and consumed
  // by the scoring views in 0114, 0118 and 0120. Adding a season kind is a
  // scoring change, which per CLAUDE.md means a new scoring version rather
  // than an edit — and reusing 'rank_player' would quietly count season
  // opens as player-board opens and corrupt a metric that already has
  // history. No measurement is better than a wrong one; the kind can be
  // added deliberately when season scoring is designed.
  // The building board is our members' own (0158); a community account has the
  // two rankings.
  const isCommunity = useIsCommunity();
  const boards = isCommunity ? BOARD_LABELS.filter(({ id }) => id !== 'buildings') : BOARD_LABELS;
  const [picked, setBoardId] = useState<SeasonBoardId>('buildings');
  const boardId = isCommunity && picked === 'buildings' ? 'alliance_score' : picked;
  const { data: alert } = useSeasonBuildingAlert();

  // The two rankings are read as captured on the viewed alliance's server
  // (boards.ts says why). Keyed by it, so switching alliance can never show
  // one server's board under the other's name.
  const { active: viewing } = useActiveAlliance();
  const serverId = viewing?.server_id ?? (isCommunity ? COMMUNITY_SERVER : null);
  const alliance = useQuery({
    queryKey: ['seasonBoard', 'alliance_score', serverId],
    queryFn: () => (serverId === null ? [] : fetchAllianceScoreBoard(serverId)),
    staleTime: STALE_TIME,
    enabled: boardId === 'alliance_score' && serverId !== null,
  });
  const players = useQuery({
    queryKey: ['seasonBoard', 'player_force', serverId],
    queryFn: () => (serverId === null ? [] : fetchPlayerForceBoard(serverId)),
    staleTime: STALE_TIME,
    enabled: boardId === 'player_force' && serverId !== null,
  });
  // The season on screen and its buildings come from the seasons table (0242);
  // the constants answer until it loads or when it holds nothing.
  const seasons = useSeasons();
  const season = currentSeason(seasons.data ?? FALLBACK_SEASONS, new Date());
  const catalogue = season?.buildings ?? FALLBACK_SEASONS[1]?.buildings ?? [];
  const buildings = useQuery({
    queryKey: [
      'seasonBoard',
      'buildings',
      season?.id ?? 0,
      catalogue.map((kind) => kind.id).join(','),
    ],
    queryFn: () => fetchBuildingGrid(catalogue),
    staleTime: STALE_TIME,
    enabled: boardId === 'buildings',
  });
  const active =
    boardId === 'alliance_score'
      ? alliance
      : boardId === 'player_force'
        ? players
        : boardId === 'buildings'
          ? buildings
          : undefined;
  // These two boards have no season of their own (the newest capture is what
  // they show), so a capture from before this season began is the last one's.
  const allianceRows = sinceSeasonStart(alliance.data ?? [], season);
  const playerRows = sinceSeasonStart(players.data ?? [], season);
  // Nothing at all from this server, against something from before the season.
  const neverCaptured =
    (boardId === 'alliance_score' && alliance.data?.length === 0) ||
    (boardId === 'player_force' && players.data?.length === 0);
  const oldBoard =
    !neverCaptured &&
    ((boardId === 'alliance_score' && alliance.data && allianceRows.length === 0) ||
      (boardId === 'player_force' && players.data && playerRows.length === 0));
  const capturedAt =
    buildings.data?.capturedAt ?? allianceRows[0]?.captured_at ?? playerRows[0]?.captured_at;
  // Per building (0158), against the catalogue this board is rendering — so a
  // level saved under the old single-number setting still lands on exactly
  // the buildings it used to judge.
  //
  // Memoised because the table keys its column memo on this: a fresh Map every
  // render would rebuild seven columns on every keystroke in the search box.
  const columns = buildings.data?.columns;
  const floors = useMemo(() => floorsFor(alert, columns ?? []), [alert, columns]);

  // What the board under the header holds, in a few numbers.
  const cells =
    boardId === 'buildings' && buildings.data
      ? buildingsStrip(buildings.data, floors, t)
      : boardId === 'alliance_score' && allianceRows.length > 0
        ? allianceStrip(allianceRows, t)
        : boardId === 'player_force' && playerRows.length > 0
          ? playerStrip(playerRows, t)
          : [];
  const day = (iso: string | null) =>
    iso === null ? null : serverWhen(iso, undefined, language).split(' · ')[0];
  const over = season?.endsAt != null && Date.parse(season.endsAt) <= Date.now();

  return (
    <section aria-labelledby="season-heading" className="season-screen">
      <div className="entity">
        <header className="entity-head">
          <span aria-hidden="true" className="entity-mark">
            S{season?.id ?? ''}
          </span>
          <div>
            <h2 id="season-heading">{season?.name ?? TERMS.season}</h2>
            <p className="entity-meta">
              {day(season?.startsAt ?? null) && (
                <span>{t('Began {date}', { date: day(season?.startsAt ?? null) ?? '' })}</span>
              )}
              {day(season?.endsAt ?? null) && (
                <span>
                  {over
                    ? t('Settled {date}', { date: day(season?.endsAt ?? null) ?? '' })
                    : t('Ends {date}', { date: day(season?.endsAt ?? null) ?? '' })}
                </span>
              )}
              <span>{t('Server time, UTC−2')}</span>
            </p>
          </div>
        </header>
        {cells.length > 0 && (
          <div className="strip">
            {cells.map((cell, index) => (
              <StatTile
                hero={index === 0}
                key={cell.label}
                label={cell.label}
                note={cell.note}
                value={cell.value}
              />
            ))}
          </div>
        )}
        {capturedAt && (
          <p className="entity-foot">
            {rich(t('Last captured {age}'), {
              age: <FreshnessBadge capturedAt={capturedAt} />,
            })}
          </p>
        )}
      </div>
      {/* The boards describe different subjects, so this switches the whole
          table rather than a column. Tabs, not links: all of them live at
          this address. */}
      <Tabs
        label={t('Season board')}
        items={boards.map((candidate) => ({ id: candidate.id, label: candidate.label }))}
        value={boardId}
        onChange={setBoardId}
        tour="season-tabs"
      />
      <div className="panel season-board" data-tour="season-board">
        {active?.isPending && <p className="empty loading">{t('Loading…')}</p>}
        {active?.error && (
          <p className="error" role="alert">
            {t('Could not load season board: {error}', { error: active.error.message })}
          </p>
        )}

        {boardId === 'buildings' && buildings.data && (
          <SeasonBuildingTable floors={floors} grid={buildings.data} />
        )}
        {neverCaptured && serverId !== null && (
          <p className="empty">
            {t(
              'This ranking has not been captured on server {server} yet. Open it in the game on an account there and it appears here.',
              { server: serverId },
            )}
          </p>
        )}
        {oldBoard && (
          <p className="empty">
            {t(
              'This ranking has not been captured since {season} began. Open it in the game and it appears here; the last capture was from the season before.',
              { season: season?.name ?? t('the season') },
            )}
          </p>
        )}
        {boardId === 'alliance_score' && alliance.data && allianceRows.length > 0 && (
          <SeasonAllianceTable rows={allianceRows} />
        )}
        {boardId === 'player_force' && players.data && playerRows.length > 0 && (
          <SeasonForceTable rows={playerRows} />
        )}

        {/* The one thing a reader could get badly wrong on this grid. An empty
          cell is a gap in OUR coverage — the collector has not panned over
          that building — and not a member who has built nothing. Saying so
          on the screen because the distinction is invisible in a table of
          numbers. */}
        {boardId === 'buildings' && (
          <Explain>
            <p className="note">
              {t(
                'A dash means we have not seen that building yet, not that it is unbuilt. Only buildings the collector has panned over appear here.',
              )}
              {floors.size > 0 && (
                <>
                  {' '}
                  {rich(
                    t(
                      'A {mark} marks a member under one of the levels the alliance set, and the number itself is marked in the column that is short: {levels}.',
                    ),
                    {
                      mark: <span className="behind-mark">!</span>,
                      levels: buildings.data?.columns
                        .filter((kind) => floors.has(kind.id))
                        .map((kind) => `${kind.name} ${floors.get(kind.id)}`)
                        .join(', '),
                    },
                  )}
                </>
              )}
              {buildings.data !== undefined && buildings.data.unnamedSeen > 0 && (
                <>
                  {' '}
                  {buildings.data.unnamedSeen === 1
                    ? t(
                        "{count} more building type is on the map that this board does not name — last season's among them. They are left out rather than shown as a number.",
                        { count: buildings.data.unnamedSeen },
                      )
                    : t(
                        "{count} more building types are on the map that this board does not name — last season's among them. They are left out rather than shown as a number.",
                        { count: buildings.data.unnamedSeen },
                      )}
                </>
              )}
            </p>
          </Explain>
        )}
        {(boardId === 'alliance_score' || boardId === 'player_force') && (
          // Said on the screen, not only in the migration. `force` and `score`
          // are the game's own season figures and neither is power — a reader
          // who assumes otherwise will compare them against the power board and
          // conclude the data is wrong.
          <p className="note">
            {t(
              "Soul Stone and influence are the game's own season figures. Neither is power, and neither is comparable with the cross-server boards.",
            )}
          </p>
        )}
      </div>
    </section>
  );
}
