import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Pager } from '../../components/Pager';
import { QueryProblem } from '../../components/QueryProblem';
import { TableSearch } from '../../components/TableSearch';
import { useT } from '../../lib/i18n';
import { SERVER_ZONE, zonedTime } from '../../lib/timezone';
import { useActiveAlliance } from '../../lib/useMyAlliances';
import { useTableView } from '../../lib/useTableView';
import {
  type DayRecord,
  type Filter,
  type History,
  byMember,
  fetchHistory,
  historyKey,
  matches,
  observedAt,
  recordFire,
} from './history';

const FIELDS = ['name', 'uid'] as const;
const METRICS = ['first', 'open', 'signal', 'possibleOffline', 'fire', 'offline'] as const;
const FILTERS = ['all', 'attacked', 'missing'] as const;
const clock = (value: string) => zonedTime(value, SERVER_ZONE);
const precise = (value: string) => `${clock(value)}:${new Date(value).toISOString().slice(17, 19)}`;

export function KillDayHistory({ userId }: { userId: string }) {
  const t = useT();
  const { active } = useActiveAlliance();
  const alliance = active?.alliance_id ?? null;
  const { data, error, isFetching, refetch } = useQuery({
    queryKey: historyKey(userId, alliance),
    queryFn: () => fetchHistory(alliance),
    refetchInterval: 120_000,
  });
  if (data === undefined) {
    return error ? (
      <QueryProblem
        what={t('Alliance history')}
        onRetry={() => void refetch()}
        retrying={isFetching}
      />
    ) : (
      <p className="empty loading">{t('Loading…')}</p>
    );
  }
  if (data === 'missing' || data === null)
    return (
      <p className="empty">
        {data === 'missing'
          ? t('This page is not switched on yet.')
          : t('Alliance history is for officers and admins.')}
      </p>
    );
  return (
    <section className="kd-history" aria-labelledby="kd-title">
      <div className="kd-line">
        <h3 id="kd-title">
          {data.code} · {t('Last 12 kill days')}
        </h3>
        <button disabled={isFetching} onClick={() => void refetch()} type="button">
          {isFetching ? t('Refreshing…') : t('Refresh')}
        </button>
      </div>
      {error && (
        <p className="error" role="alert">
          {t('Refresh failed. Showing the previous result.')}
        </p>
      )}
      <Board key={data.alliance} data={data} />
    </section>
  );
}

function Board({ data }: { data: History }) {
  const t = useT();
  const [chosen, setChosen] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const day = data.days.includes(chosen) ? chosen : '';
  const records = useMemo(
    () => (day ? data.records.filter((r) => r.day === day) : data.records),
    [day, data.records],
  );
  const members = useMemo(() => byMember(records), [records]);
  const filtered = useMemo(
    () => members.filter((m) => filter === 'all' || m[filter] > 0),
    [members, filter],
  );
  const table = useTableView(filtered, FIELDS, null, 20);
  const label: Record<Filter, string> = {
    all: t('All'),
    first: t('No shield on first scan'),
    open: t('No shield during kill day'),
    signal: t('Possible fire'),
    possibleOffline: t('Offline during possible fire'),
    fire: t('Reported fire'),
    offline: t('Offline at reported fire'),
    attacked: t('Attack seen'),
    missing: t('No map sighting'),
  };
  const seenDays = new Set(data.records.filter((r) => r.first).map((r) => r.day));
  const times = records.flatMap((record) =>
    record.first === null || record.last === null
      ? []
      : [Date.parse(record.first), Date.parse(record.last)],
  );
  const hasPair = records.some((row) => row.first && row.last && row.first !== row.last);
  const covered = times.length / 2;
  const start = times.length ? clock(new Date(Math.min(...times)).toISOString()) : '';
  const end = times.length ? clock(new Date(Math.max(...times)).toISOString()) : '';
  const span = start === end ? start : `${start}–${end}`;
  const chip = (id: Filter) => {
    const count = id === 'all' ? members.length : members.filter((m) => m[id] > 0).length;
    const unavailable =
      !members.length ||
      (!hasPair && (id === 'first' || id === 'open')) ||
      (times.length === 0 && (id === 'signal' || id === 'possibleOffline'));
    return (
      <button
        key={id}
        type="button"
        aria-pressed={filter === id}
        disabled={unavailable && filter !== id}
        onClick={() => {
          setFilter(id === filter ? 'all' : id);
          table.setPage(1);
        }}
      >
        <span>{label[id]}</span> <strong>{unavailable ? '—' : count}</strong>
      </button>
    );
  };
  return (
    <>
      <div className="kd-line kd-period">
        <label>
          {t('Date')}
          <select
            value={day}
            onChange={(event) => {
              setChosen(event.target.value);
              table.setPage(1);
            }}
          >
            <option value="">{t('All kill days')}</option>
            {data.days.map((value) => (
              <option key={value} value={value}>
                {value}
                {seenDays.has(value) ? '' : ` · ${t('No map sighting')}`}
              </option>
            ))}
          </select>
        </label>
        <span className="subtle">
          {day && span ? (
            <>
              {t('Map scans')} {covered}/{members.length} {t('members')} · {span}
            </>
          ) : (
            t('Map coverage · {seen}/{total} days', {
              seen: day ? 0 : seenDays.size,
              total: day ? 1 : data.days.length,
            })
          )}{' '}
          · {t('server time, UTC−2')}
        </span>
      </div>
      <p className="kd-caption">
        {t('Counts are unique members. The first scan may be late. Select a count to filter.')}
      </p>
      <div className="kd-metrics">{METRICS.map(chip)}</div>
      <div className="kd-filters">{FILTERS.map(chip)}</div>
      <details className="kd-help">
        <summary>{t('How we check the records')}</summary>
        <p>
          {t(
            'Saturday, server time. Two consecutive scans without a shield are required. Missing scans leave gaps.',
          )}
        </p>
        <p>
          {t(
            'A possible fire needs a base HP change or attack and matching map timers. Its time is approximate. Reports are separate officer observations.',
          )}
        </p>
        <p>
          {t(
            'Offline requires a roster record covering the whole interval. Missing or hidden presence stays unknown.',
          )}
        </p>
      </details>
      <TableSearch
        value={table.query}
        onChange={table.setQuery}
        label={t('Search members')}
        unit={t('members')}
        filtered={filter !== 'all'}
        total={members.length}
        shown={table.shown}
      />
      <p className="subtle kd-caption">
        {t('Open a member for times. Numbers on each row count kill days.')}
      </p>
      {table.shown === 0 ? (
        <p className="empty">{members.length ? t('No matches') : t('No data')}</p>
      ) : null}
      {table.pageRows.map((member) => (
        <details key={member.uid} className="kd-member">
          <summary>
            <b>{member.name}</b>
            <span className="kd-tags">
              {([...METRICS, 'attacked'] as const)
                .filter((id) => member[id] > 0)
                .map((id) => (
                  <span key={id} data-filter={id}>
                    {label[id]} <b>{member[id]}</b>
                  </span>
                ))}
              {member.missing > 0 && (
                <span>
                  {label.missing} <b>{member.missing}</b>
                </span>
              )}
              {!member.missing &&
                !member.open &&
                !member.attacked &&
                !member.fire &&
                !member.signal && <span>{t('No confirmed exposure')}</span>}
            </span>
          </summary>
          <p className="subtle">UID {member.uid}</p>
          {member.days
            .filter((row) => matches(row, filter))
            .map((row) => (
              <Day key={row.day} row={row} data={data} />
            ))}
        </details>
      ))}
      <Pager page={table.page} pageCount={table.pageCount} onGo={table.setPage} />
    </>
  );
}

function Day({ row, data }: { row: DayRecord; data: History }) {
  const t = useT();
  const [time, setTime] = useState('');
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: ({ at, remove }: { at: string; remove: boolean }) =>
      recordFire(data.alliance, row.uid, at, remove),
    onSuccess: async () => {
      setTime('');
      await client.invalidateQueries({ queryKey: ['killDay', 'history'] });
    },
  });
  const stamp = observedAt(row.day, time);
  return (
    <article className="kd-day">
      <h4>{row.day}</h4>
      <div className="kd-details">
        {row.first && row.last ? (
          <span>
            {t('Map scans')}{' '}
            <b>
              {clock(row.first)}
              {row.first === row.last ? '' : `–${clock(row.last)}`}
            </b>
          </span>
        ) : (
          <span>{t('No map sighting')}</span>
        )}
        {row.open && (
          <span>
            {t('No shield')} <b>{clock(row.open)}</b>
          </span>
        )}
        {row.single && row.single !== row.open && (
          <span>
            {t('Single unconfirmed scan')} <b>{clock(row.single)}</b>
          </span>
        )}
        {row.attacked && (
          <span>
            {t('Attack seen')} × {row.attacks} · {clock(row.attacked)}
          </span>
        )}
      </div>
      {row.fires.map((fire) => (
        <div className="kd-fire" key={String(fire.estimated) + fire.at}>
          <strong>{fire.estimated ? t('Possible fire') : t('Reported fire')}</strong>
          <span>
            {precise(fire.at)}
            {fire.until !== fire.at && `–${precise(fire.until)}`}
          </span>
          <span className={fire.offline ? 'kill-day__open' : ''}>
            {fire.offline === true
              ? t('Offline')
              : fire.offline === false
                ? t('Online at observation')
                : t('Presence unknown')}
          </span>
          {data.canLog && fire.mine && (
            <button
              type="button"
              disabled={save.isPending}
              onClick={() => save.mutate({ at: fire.at, remove: true })}
            >
              {t('Undo')}
            </button>
          )}
        </div>
      ))}
      {data.canLog && (
        <details className="kd-log">
          <summary>{t('Report a fire you saw')}</summary>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (stamp && !save.isPending) save.mutate({ at: stamp, remove: false });
            }}
          >
            <label>
              {t('server time, UTC−2')}{' '}
              <input
                type="time"
                required
                step={1}
                value={time}
                disabled={save.isPending}
                onChange={(e) => {
                  save.reset();
                  setTime(e.target.value);
                }}
              />
            </label>
            <button type="submit" className="primary" disabled={!stamp || save.isPending}>
              {t('Save')}
            </button>
          </form>
        </details>
      )}
      {save.isError && (
        <p className="error" role="alert">
          {t('Could not change this report. Check the date and time, then refresh.')}
        </p>
      )}
      {save.isSuccess && <output>{t('Saved')}</output>}
    </article>
  );
}
