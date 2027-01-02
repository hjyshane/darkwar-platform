// Participation's event detail: pick one of the tab's events and one of its
// days in the report's range, and see every member on that day.
//
// The verdicts are event_board's (0290), the same event_verdicts the report's
// event columns tally, so a day here adds up to what the columns count.
// event_board reaches back 180 days; a range older than that has no days here.

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import { Select } from '../../components/ui/Select';
import { useT } from '../../lib/i18n';
import { EventDetail } from '../eventBoard/EventDetail';
import { type BoardCell, compactScore, fetchEventBoard, foldEventBoard } from '../eventBoard/data';
import { boardDetail } from '../eventBoard/detail';
import type { EventKind } from './data';
import { type Period, gameDate } from './periods';

const STALE_TIME = 5 * 60_000;

export type DetailChoice = { kind: string; day: string | null; playerId?: string };
export const EVENT_PICKER = 'participation-event-picker';

export function EventDetailPanel({
  kinds,
  period,
  choice,
  onChoose,
}: {
  kinds: EventKind[];
  period: Period;
  choice: DetailChoice | null;
  onChoose: (choice: DetailChoice) => void;
}) {
  const t = useT();
  const chosen = kinds.find((entry) => entry.kind === choice?.kind) ?? kinds[0];
  const client = useQueryClient();
  const first = gameDate(new Date(period.from));
  const last = gameDate(new Date(Date.parse(period.to) - 1));
  const query = useQuery({
    queryKey: ['event-board', chosen?.kind, first, last],
    queryFn: ({ signal }) => fetchEventBoard(chosen?.kind ?? '', { first, last }, signal),
    enabled: chosen !== undefined,
    staleTime: STALE_TIME,
    // A complete board already read on the event page can seed its date slice.
    initialData: () => {
      const all = client.getQueryState<BoardCell[]>(['event-board', chosen?.kind]);
      if (all?.status === 'success')
        return all.data?.filter((row) => row.event_day >= first && row.event_day <= last);
    },
    initialDataUpdatedAt: () => client.getQueryState(['event-board', chosen?.kind])?.dataUpdatedAt,
  });
  const report = useMemo(
    () => foldEventBoard(query.isError ? [] : (query.data ?? [])),
    [query.data, query.isError],
  );
  const detailOf = useCallback((on: string) => boardDetail(report, on), [report]);
  if (chosen === undefined) return null;

  const picker = (
    <Select
      aria-label={t('Event')}
      id={EVENT_PICKER}
      onChange={(kind) => onChoose({ kind, day: null })}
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
      ? t('Incomplete attendance data. Reload before exporting.')
      : t('Nothing recorded for this event in the range.');

  return (
    <EventDetail
      compact={compactScore}
      day={choice?.kind === chosen.kind ? choice.day : null}
      days={report.days}
      detailOf={detailOf}
      empty={empty}
      fileBase={chosen.kind.replaceAll('_', '-')}
      hasDamage={report.hasDamage}
      hasScore={report.hasScore}
      id="participation-event-detail"
      playerId={choice?.kind === chosen.kind ? choice.playerId : undefined}
      onDay={(day) =>
        onChoose({
          kind: chosen.kind,
          day,
          playerId: choice?.kind === chosen.kind ? choice.playerId : undefined,
        })
      }
      picker={picker}
    />
  );
}
