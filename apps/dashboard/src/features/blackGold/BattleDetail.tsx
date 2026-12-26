import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Explain } from '../../components/Explain';
import { StatTile } from '../../components/StatTile';
import { useT } from '../../lib/i18n';
import { type Translate, english } from '../../lib/i18n/core';
import { BLACK_GOLD_TREND_BATTLES } from '../../lib/settings/registry';
import { useSiteSetting } from '../../lib/settings/useSiteSetting';
import { BattleMembersTable } from './BattleMembersTable';
import {
  type Battle,
  fetchBattleMembers,
  fetchBattleOpponents,
  fetchMemberMisses,
  fetchMemberScoreHistory,
  noShows,
  opponentAsMember,
} from './data';

const numberFormat = new Intl.NumberFormat('ko-KR');

export function num(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : numberFormat.format(value);
}

/** Results arrive once per event, a fortnight apart, so the app's 60s default
 * would only re-ask a question whose answer has not moved. Realtime
 * invalidation still applies when a capture lands. */
export const STALE_TIME = 10 * 60_000;

function opponentLabel(battle: Battle, t: Translate = english): string {
  return battle.enemy_abbr ? `[${battle.enemy_abbr}]` : t('opponent');
}

/** What opens under a battle's row: the figures, then who was there.
 *
 * Its own component so the member query is only made for the one battle that
 * is open, and so closing the row drops it from the page rather than leaving
 * a table nobody is looking at mounted below the fold. */
export function BattleDetail({ battle }: { battle: Battle }) {
  const t = useT();
  const [showOpponent, setShowOpponent] = useState(false);
  const members = useQuery({
    queryKey: ['blackGold', 'members', battle.battle_ended_at, battle.team_index],
    queryFn: () => fetchBattleMembers(battle),
    staleTime: STALE_TIME,
  });
  // Only asked for once somebody wants it: most readers open a battle to see
  // our own people.
  const opponents = useQuery({
    queryKey: ['blackGold', 'opponents', battle.battle_ended_at, battle.team_index],
    queryFn: () => fetchBattleOpponents(battle),
    staleTime: STALE_TIME,
    enabled: showOpponent,
  });
  // The whole alliance's tally, not this battle's: one query shared by every
  // battle that is opened, keyed on the alliance.
  const tally = useQuery({
    queryKey: ['blackGold', 'misses', battle.alliance_external_id],
    queryFn: () => fetchMemberMisses(battle.alliance_external_id),
    staleTime: STALE_TIME,
  });
  // The alliance's recent scores per member, one query shared by every battle
  // that is opened; it feeds the trend column.
  const trendBattles = useSiteSetting(BLACK_GOLD_TREND_BATTLES);
  const history = useQuery({
    queryKey: ['blackGold', 'history', battle.alliance_external_id, trendBattles],
    queryFn: () => fetchMemberScoreHistory(battle.alliance_external_id, trendBattles),
    staleTime: STALE_TIME,
  });
  const misses = useMemo(
    () => new Map((tally.data ?? []).map((row) => [row.game_uid, row])),
    [tally.data],
  );
  const absent = noShows(members.data ?? []);

  return (
    <div className="bm-detail">
      <div className="stats">
        <StatTile
          label={t('Entered')}
          value={num(battle.user_num)}
          note={t('of {count} starter places', { count: num(battle.max_user_num) })}
        />
        <StatTile
          label={t('On the list')}
          value={
            battle.signup_read_at === null
              ? '—'
              : `${num(battle.starters)} + ${num(battle.substitutes)}`
          }
          note={
            battle.signup_read_at === null
              ? t('no signup reading before this battle')
              : t('starters + substitutes')
          }
        />
        <StatTile
          label={t('Did not play')}
          value={battle.report_seen ? num(absent.length) : '—'}
          note={
            battle.report_seen
              ? t('listed, but not in the battle report')
              : t('report not captured yet')
          }
        />
      </div>

      {members.isPending && <p className="empty loading">{t('Loading…')}</p>}
      {members.error && (
        <p className="error" role="alert">
          {t('Could not load the members: {error}', { error: members.error.message })}
        </p>
      )}
      {members.data && (
        <BattleMembersTable history={history.data} members={members.data} misses={misses} />
      )}
      <Explain>
        <p className="note">
          {t(
            'Starter miss and Sub miss count every battle since the 2026-09-27 event in which the member was listed in that role and is not in the battle report — shown as misses out of those battles. Battles whose report has not been captured do not count either way.',
          )}
        </p>
      </Explain>

      {battle.report_seen && (
        <p>
          <button
            type="button"
            className="filter-chip"
            aria-pressed={showOpponent}
            onClick={() => setShowOpponent((on) => !on)}
          >
            {showOpponent
              ? t('Hide {opponent} players', { opponent: opponentLabel(battle, t) })
              : t('Show {opponent} players', { opponent: opponentLabel(battle, t) })}
          </button>
        </p>
      )}
      {showOpponent && (
        <>
          <h4>{t('{opponent} players', { opponent: opponentLabel(battle, t) })}</h4>
          {opponents.isPending && <p className="empty loading">{t('Loading…')}</p>}
          {opponents.error && (
            <p className="error" role="alert">
              {t('Could not load the opponent: {error}', { error: opponents.error.message })}
            </p>
          )}
          {opponents.data && (
            <BattleMembersTable members={opponents.data.map(opponentAsMember)} side="theirs" />
          )}
        </>
      )}
    </div>
  );
}
