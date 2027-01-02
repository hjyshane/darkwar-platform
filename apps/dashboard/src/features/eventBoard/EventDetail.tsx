// One event, member by member: pick a day and see who took part, who was not
// there and who is not known, with the score or damage, filtered by rank and
// tower level and exported as shown. The same panel on Capital Clash, Server
// Clash, Frankie and Participation.

import { type ReactNode, useMemo, useState } from 'react';
import { ExportButton } from '../../components/ExportButton';
import { MemberFilterBar } from '../../components/MemberFilterBar';
import { SortableTh } from '../../components/SortableTh';
import { Select } from '../../components/ui/Select';
import { useT } from '../../lib/i18n';
import { NO_MEMBER_FILTER, exportName, rankLabel } from '../../lib/memberFilter';
import { type SortState, nextSort } from '../../lib/tableControls';
import { useMemberFilter } from '../../lib/useMemberFilter';
import {
  type DetailSortKey,
  type EventDetailRow,
  detailTotals,
  eventDetailCsv,
  sortDetail,
} from './detail';

function n(value: number): string {
  return value.toLocaleString('ko-KR');
}

export interface EventDetailProps {
  /** Days on record, oldest first. */
  days: readonly string[];
  /** The day shown; null shows the newest. Held by the page so a click on a
   * date in its by-event table can open that day here. */
  day: string | null;
  onDay: (day: string) => void;
  /** Every member on one day, unfiltered. */
  detailOf: (day: string) => EventDetailRow[];
  hasScore: boolean;
  hasDamage: boolean;
  /** The export's file name before the day, e.g. `capital-clash`. */
  fileBase: string;
  /** 64,059,759 -> "64.1M"; the exact figure goes in a title. */
  compact: (value: number) => string;
  /** The panel's id, for the by-event table's links to scroll to. */
  id: string;
  /** Drawn before the day controls: Participation's choice of event. */
  picker?: ReactNode;
  /** Said instead of the table when there is no day to show. */
  empty?: string;
  /** The member whose tally opened the panel, even if a previous filter hides them. */
  playerId?: string;
}

function ResultCell({ attended }: { attended: boolean | null }) {
  const t = useT();
  if (attended === true) return <td>✓ {t('Took part')}</td>;
  if (attended === false) return <td className="growth-down">✗ {t('Not there')}</td>;
  return <td className="muted">? {t('Not known')}</td>;
}

function FigureCell({ value, compact }: { value: number | null; compact: (v: number) => string }) {
  if (value === null) return <td className="num muted">—</td>;
  return (
    <td className="num" title={n(value)}>
      {compact(value)}
    </td>
  );
}

export function EventDetail({
  days,
  day,
  onDay,
  detailOf,
  hasScore,
  hasDamage,
  fileBase,
  compact,
  id,
  picker,
  empty,
  playerId,
}: EventDetailProps) {
  const t = useT();
  const chosen = day !== null && days.includes(day) ? day : (days.at(-1) ?? null);
  const index = chosen === null ? -1 : days.indexOf(chosen);
  const rows = useMemo(() => (chosen === null ? [] : detailOf(chosen)), [chosen, detailOf]);
  // Until a header is clicked, best first: the figure when the event has one,
  // otherwise who took part. Worked out each time, because the event (and
  // whether it has a score) can change under the panel; a clicked figure
  // column the event no longer has falls back the same way.
  const [picked, setPicked] = useState<SortState | null>(null);
  const fallback: SortState = {
    key: hasScore ? 'score' : hasDamage ? 'damage' : 'result',
    direction: 'desc',
  };
  const sort =
    picked === null ||
    (picked.key === 'score' && !hasScore) ||
    (picked.key === 'damage' && !hasDamage)
      ? fallback
      : picked;
  const onSort = (key: string) => setPicked(nextSort(sort, key));
  const members = useMemberFilter(
    rows,
    (row) => row.member_rank,
    (row) => row.player_id,
  );
  const shown = sortDetail(
    members.rows,
    sort.key as DetailSortKey,
    sort.direction === 'desc',
    members.levelOf,
  );
  const totals = detailTotals(shown);
  const pickedMember = rows.find((row) => row.player_id === playerId);
  const hiddenByFilter = pickedMember !== undefined && !shown.includes(pickedMember);

  if (chosen === null) {
    if (picker === undefined) return null;
    return (
      <div className="panel event-detail" data-tour="board-event-detail" id={id}>
        <h3>{t('Event detail')}</h3>
        <div className="toolbar event-detail-pick">{picker}</div>
        <p className="empty">{empty}</p>
      </div>
    );
  }
  const newestFirst = [...days].reverse();
  const earlier = index > 0 ? days[index - 1] : undefined;
  const later = index < days.length - 1 ? days[index + 1] : undefined;

  return (
    <div className="panel participation-board event-detail" data-tour="board-event-detail" id={id}>
      <h3>{t('Event detail')}</h3>
      <div className="toolbar event-detail-pick">
        {picker}
        <button
          aria-label={t('Earlier event')}
          disabled={earlier === undefined}
          onClick={() => earlier !== undefined && onDay(earlier)}
          type="button"
        >
          ‹
        </button>
        <Select aria-label={t('Event')} onChange={onDay} value={chosen}>
          {newestFirst.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </Select>
        <button
          aria-label={t('Later event')}
          disabled={later === undefined}
          onClick={() => later !== undefined && onDay(later)}
          type="button"
        >
          ›
        </button>
        <output className="event-detail-totals">
          {t('{present} took part · {absent} not there · {unknown} not known', {
            present: totals.present,
            absent: totals.absent,
            unknown: totals.unknown,
          })}
          {hasScore && totals.score !== null && (
            <span title={n(totals.score)}>
              {' · '}
              {t('Score')} {compact(totals.score)}
            </span>
          )}
          {hasDamage && totals.damage !== null && (
            <span title={n(totals.damage)}>
              {' · '}
              {t('Damage')} {compact(totals.damage)}
            </span>
          )}
        </output>
      </div>
      {pickedMember && (
        <div className="toolbar event-member-context">
          <strong>{pickedMember.name}</strong>
          {hiddenByFilter ? (
            <>
              <span>{t('Hidden by the current filters.')}</span>
              <button type="button" onClick={() => members.bar.onChange(NO_MEMBER_FILTER)}>
                {t('Clear filters')}
              </button>
            </>
          ) : (
            <>
              <span>
                {pickedMember.attended === null
                  ? t('Not known')
                  : pickedMember.attended
                    ? t('Took part')
                    : t('Not there')}
              </span>
              <button
                type="button"
                onClick={() => {
                  const row = document
                    .getElementById(id)
                    ?.querySelector<HTMLElement>('[data-selected-member]');
                  row?.focus({ preventScroll: true });
                  row?.scrollIntoView?.({ block: 'center', inline: 'nearest' });
                }}
              >
                {t('Show member')}
              </button>
            </>
          )}
        </div>
      )}
      <MemberFilterBar {...members.bar}>
        <ExportButton
          columns={eventDetailCsv(hasScore, hasDamage, members.levelOf)}
          filename={exportName(`${fileBase}-${chosen}`, members.filter)}
          rows={shown}
        />
      </MemberFilterBar>
      {shown.length === 0 && <p className="empty">{t('No member matches these filters.')}</p>}
      <div className="table-wrap">
        <table className="compact">
          <thead>
            <tr>
              <SortableTh className="label" onSort={onSort} sort={sort} sortKey="name">
                {t('Member')}
              </SortableTh>
              <SortableTh onSort={onSort} sort={sort} sortKey="rank">
                {t('[activity] Rank')}
              </SortableTh>
              <SortableTh numeric onSort={onSort} sort={sort} sortKey="level">
                {t('Tower level')}
              </SortableTh>
              <SortableTh onSort={onSort} sort={sort} sortKey="result">
                {t('Result')}
              </SortableTh>
              {hasScore && (
                <SortableTh numeric onSort={onSort} sort={sort} sortKey="score">
                  {t('Score')}
                </SortableTh>
              )}
              {hasDamage && (
                <SortableTh numeric onSort={onSort} sort={sort} sortKey="damage">
                  {t('Damage')}
                </SortableTh>
              )}
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => {
              const level = members.levelOf(row.player_id);
              return (
                <tr
                  key={row.player_id}
                  data-selected-member={row.player_id === playerId ? '' : undefined}
                  tabIndex={row.player_id === playerId ? -1 : undefined}
                >
                  <th className="label" scope="row">
                    {row.name}
                  </th>
                  <td>{rankLabel(row.member_rank)}</td>
                  <td className="num">{level ?? '—'}</td>
                  <ResultCell attended={row.attended} />
                  {hasScore && <FigureCell compact={compact} value={row.score} />}
                  {hasDamage && <FigureCell compact={compact} value={row.damage} />}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** A date in a by-event table that opens that day in the detail panel. */
export function EventDayLink({
  day,
  onOpen,
  target,
}: {
  day: string;
  onOpen: (day: string) => void;
  target: string;
}) {
  const t = useT();
  return (
    <button
      className="link-button event-detail-link"
      onClick={() => {
        onOpen(day);
        document.getElementById(target)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }}
      title={t('Show every member on this day')}
      type="button"
    >
      {day}
    </button>
  );
}
