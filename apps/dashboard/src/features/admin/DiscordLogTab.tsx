import { useState } from 'react';
import { FreshnessBadge } from '../../components/FreshnessBadge';
import { SortableTh } from '../../components/SortableTh';
import { TableSearch } from '../../components/TableSearch';
import { Select } from '../../components/ui/Select';
import { useT } from '../../lib/i18n';
import { type SortState, nextSortKeys } from '../../lib/tableControls';
import {
  LOG_ROWS,
  type LogFilter,
  type LogStatus,
  NO_LOG_FILTER,
  languageName,
  logRows,
  logStatus,
  useOutbox,
} from './discordDelivery';
import { eventLabel } from './discordText';

/** Settings › Operations › Discord, Log tab: what was queued for the
 *  alliance's Discord and whether it went. An admin's, as the outbox's policy
 *  is. The newest few hundred, filtered here. */
export function DiscordLogTab() {
  const t = useT();
  const outbox = useOutbox(true);
  const [filter, setFilter] = useState<LogFilter>(NO_LOG_FILTER);
  const [sort, setSort] = useState<SortState[]>([]);

  if (outbox.isPending) {
    return <p className="empty loading">{t('Loading…')}</p>;
  }
  if (outbox.error) {
    return (
      <p className="error">
        {t('Could not load the Discord log: {error}', { error: outbox.error.message })}
      </p>
    );
  }

  const rows = outbox.data;
  if (rows.length === 0) {
    return <p className="empty">{t('Nothing queued yet.')}</p>;
  }
  const shown = logRows(rows, filter, sort);
  const events = [...new Set(rows.map((row) => row.event))].sort();
  const channels = [...new Set(rows.map((row) => row.channel))].sort();
  const languages = [...new Set(rows.map((row) => row.language ?? 'en'))].sort();
  const onSort = (key: string, additive: boolean) => setSort(nextSortKeys(sort, key, additive));
  const statusLabel: Record<LogStatus, string> = {
    sent: t('Sent'),
    waiting: t('Waiting'),
    failed: t('Failed'),
  };

  return (
    <>
      <TableSearch
        filtered={
          filter.event !== '' ||
          filter.channel !== '' ||
          filter.language !== '' ||
          filter.status !== ''
        }
        label={t('Search the log')}
        onChange={(query) => setFilter({ ...filter, query })}
        shown={shown.length}
        total={rows.length}
        unit={t('messages')}
        value={filter.query}
      >
        {(['sent', 'waiting', 'failed'] as const).map((status) => (
          <button
            aria-pressed={filter.status === status}
            className="filter-chip"
            key={status}
            onClick={() => setFilter({ ...filter, status: filter.status === status ? '' : status })}
            type="button"
          >
            {statusLabel[status]}
          </button>
        ))}
        <Select
          aria-label={t('Message type')}
          onChange={(event) => setFilter({ ...filter, event })}
          value={filter.event}
        >
          <option value="">{t('Every message')}</option>
          {events.map((event) => (
            <option key={event} value={event}>
              {eventLabel(t, event)}
            </option>
          ))}
        </Select>
        <Select
          aria-label={t('Channel')}
          onChange={(channel) => setFilter({ ...filter, channel })}
          value={filter.channel}
        >
          <option value="">{t('Every channel')}</option>
          {channels.map((channel) => (
            <option key={channel} value={channel}>
              {channel}
            </option>
          ))}
        </Select>
        <Select
          aria-label={t('Language')}
          onChange={(language) => setFilter({ ...filter, language })}
          value={filter.language}
        >
          <option value="">{t('Every language')}</option>
          {languages.map((language) => (
            <option key={language} value={language}>
              {languageName(language)}
            </option>
          ))}
        </Select>
      </TableSearch>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <SortableTh className="label" onSort={onSort} sort={sort} sortKey="title">
                {t('Message')}
              </SortableTh>
              <SortableTh className="label" onSort={onSort} sort={sort} sortKey="language">
                {t('Language')}
              </SortableTh>
              <SortableTh onSort={onSort} sort={sort} sortKey="created_at">
                {t('Queued')}
              </SortableTh>
              <SortableTh onSort={onSort} sort={sort} sortKey="delivered_at">
                {t('Sent')}
              </SortableTh>
              <SortableTh numeric onSort={onSort} sort={sort} sortKey="attempts">
                {t('Tries')}
              </SortableTh>
              <SortableTh className="label" onSort={onSort} sort={sort} sortKey="last_error">
                {t('Error')}
              </SortableTh>
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => (
              <tr key={row.notification_id}>
                <td className="label">
                  {row.title}
                  <div className="stat-note">
                    {eventLabel(t, row.event)} → {row.channel}
                  </div>
                </td>
                <td className="label">{languageName(row.language)}</td>
                <td>
                  <FreshnessBadge capturedAt={row.created_at} />
                </td>
                <td>
                  {logStatus(row) === 'sent' ? (
                    <FreshnessBadge capturedAt={row.delivered_at} />
                  ) : (
                    <span className="badge badge-missing">{statusLabel[logStatus(row)]}</span>
                  )}
                </td>
                <td className="num">{row.attempts}</td>
                <td className="label">
                  {row.last_error === null ? <span className="subtle">—</span> : row.last_error}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length >= LOG_ROWS && (
        <p className="subtle">
          {t('Only the newest {count} messages are listed.', {
            count: LOG_ROWS,
          })}
        </p>
      )}
    </>
  );
}
