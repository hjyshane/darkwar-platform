// Participation's event detail: pick one of the tab's events and one of its
// days in the report's range, and see every member on that day.
//
// The verdicts are event_board's (0290), the same event_verdicts the report's
// event columns tally, so a day here adds up to what the columns count.
// event_board reaches back 180 days; a range older than that has no days here.

import { useQuery } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';
import { Select } from '../../components/ui/Select';
import { useT } from '../../lib/i18n';
import { EventDetail } from '../eventBoard/EventDetail';
import { compactScore, fetchEventBoard, foldEventBoard } from '../eventBoard/data';
import { boardDetail } from '../eventBoard/detail';
import type { EventKind } from './data';
import { type Period, gameDate } from './periods';

const STALE_TIME = 5 * 60_000;

export function EventDetailPanel({ kinds, period }: { kinds: EventKind[]; period: Period }) {
  const t = useT();
  const [kind, setKind] = useState<string | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const chosen = kinds.find((entry) => entry.kind === kind) ?? kinds[0];
  const query = useQuery({
    queryKey: ['event-board', chosen?.kind],
    queryFn: () => fetchEventBoard(chosen?.kind ?? ''),
    enabled: chosen !== undefined,
    staleTime: STALE_TIME,
  });
  // The range's first and last game days, as the report reads them.
  const first = gameDate(new Date(period.from));
  const last = gameDate(new Date(Date.parse(period.to) - 1));
  const report = useMemo(
    () =>
      foldEventBoard(
        (query.data ?? []).filter((cell) => cell.event_day >= first && cell.event_day <= last),
      ),
    [query.data, first, last],
  );
  const detailOf = useCallback((on: string) => boardDetail(report, on), [report]);
  if (chosen === undefined) return null;

  const picker = (
    <Select
      aria-label={t('Event')}
      onChange={(next) => {
        setKind(next);
        setDay(null);
      }}
      value={chosen.kind}
    >
      {kinds.map((entry) => (
        <option key={entry.kind} value={entry.kind}>
          {entry.label}
        </option>
      ))}
    </Select>
  );
  const empty = query.isPending
    ? t('Loading…')
    : query.isError
      ? t('This event could not be loaded.')
      : t('Nothing recorded for this event in the range.');

  return (
    <EventDetail
      compact={compactScore}
      day={day}
      days={report.days}
      detailOf={detailOf}
      empty={empty}
      fileBase={chosen.kind.replaceAll('_', '-')}
      hasDamage={report.hasDamage}
      hasScore={report.hasScore}
      id="participation-event-detail"
      onDay={setDay}
      picker={picker}
    />
  );
}
