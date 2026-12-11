// The line under the report's title: how many members, how often each board
// was read in the range, and which events officers recorded.

import { useT } from '../../lib/i18n';
import type { EventKind, ParticipationRow } from './data';

export function Summary({ rows, kinds }: { rows: ParticipationRow[]; kinds: EventKind[] }) {
  const t = useT();
  const first = rows[0];
  if (first === undefined) return null;
  const held = kinds
    .map((kind) => {
      const count = Math.max(0, ...rows.map((row) => row.typed_events[kind.kind]?.held ?? 0));
      return count > 0 ? `${kind.label} ${count}` : null;
    })
    .filter((entry): entry is string => entry !== null);
  return (
    <p className="subtle">
      {t(
        '{members} members. Duel board read on {duel_days} days and {duel_weeks} weeks; donation board on {donation_days} days and {donation_weeks} weeks.',
        {
          members: rows.length,
          duel_days: first.duel_days_read,
          duel_weeks: first.duel_weeks_read,
          donation_days: first.donation_days_read,
          donation_weeks: first.donation_weeks_read,
        },
      )}{' '}
      {held.length > 0 ? (
        <>{t('Recorded by officers: {events}.', { events: held.join(', ') })}</>
      ) : (
        <>{t('No event recorded by officers yet.')}</>
      )}
    </p>
  );
}
