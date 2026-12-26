// The figures at the head of the Arena screen, for the league on show. Pure, so
// what the strip claims can be checked on its own.
//
// The average defence power leaves out entries with no figure: a missing reading
// is not a defence of zero.

import type { StripCell } from '../../components/Strip';
import { compactNumber } from '../../lib/compactNumber';
import { formatAge } from '../../lib/freshness';
import { type Translate, english } from '../../lib/i18n/core';
import type { ArenaEntryRow, ArenaHeader } from './ArenaTable';

const compact = compactNumber(1);
const plain = new Intl.NumberFormat('en');

export function arenaStrip(
  header: Pick<ArenaHeader, 'captured_at' | 'week_start'>,
  entries: readonly ArenaEntryRow[],
  now: Date,
  t: Translate = english,
): StripCell[] {
  const top = [...entries].sort((a, b) => a.rank - b.rank)[0];
  const defences = entries.flatMap((entry) =>
    entry.defense_power === null ? [] : [entry.defense_power],
  );
  const average =
    defences.length === 0
      ? null
      : defences.reduce((sum, value) => sum + value, 0) / defences.length;
  return [
    {
      label: t('Players'),
      value: plain.format(entries.length),
      note: t('on this league board'),
    },
    {
      label: t('Top'),
      value: top === undefined ? null : (top.name ?? `UID ${top.game_uid}`),
      note: top?.score == null ? undefined : t('score {score}', { score: plain.format(top.score) }),
    },
    {
      label: t('Average defence'),
      value: average === null ? null : compact.format(average),
      note: t('power, over those with a figure'),
    },
    {
      label: t('Captured'),
      value: formatAge(header.captured_at, now, t),
      note: t('week of {date}', { date: header.week_start.slice(0, 10) }),
    },
  ];
}
