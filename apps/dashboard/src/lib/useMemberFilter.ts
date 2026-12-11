import { useState } from 'react';
import {
  type MemberFilter,
  NO_MEMBER_FILTER,
  type RankChoice,
  applyMemberFilter,
  rankCounts,
} from './memberFilter';
import { useMemberLevels } from './memberLevels';

/** A member table's rank and tower-level filter, wired the same way on every
 * page that has one: the state, the levels it reads, the rows that survive,
 * and the props MemberFilterBar takes.
 *
 * Page state, not a setting: it is gone when the page is left, as a sort is.
 * `rows` is the whole table — the chips count it — in the order to show. */
export function useMemberFilter<Row>(
  rows: readonly Row[],
  rankOf: (row: Row) => RankChoice,
  playerIdOf: (row: Row) => string,
) {
  const [filter, setFilter] = useState<MemberFilter>(NO_MEMBER_FILTER);
  const levels = useMemberLevels();
  const levelOf = (playerId: string): number | null => levels.data?.get(playerId) ?? null;
  const outcome = applyMemberFilter(rows, filter, rankOf, (row) => levelOf(playerIdOf(row)));
  return {
    filter,
    levelOf,
    rows: outcome.rows,
    bar: {
      filter,
      onChange: setFilter,
      counts: rankCounts(rows, rankOf),
      // Still loading counts as available: the boxes work once levels land.
      levelsAvailable: levels.error === null && levels.data?.size !== 0,
      shown: outcome.rows.length,
      total: outcome.total,
      unknownLevel: outcome.unknownLevel,
    },
  };
}
