import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Pager } from '../../components/Pager';
import { QueryProblem } from '../../components/QueryProblem';
import { TableSearch } from '../../components/TableSearch';
import { useT } from '../../lib/i18n';
import { SERVER_ZONE, zonedTime } from '../../lib/timezone';
import { useTableView } from '../../lib/useTableView';
import {
  type DayRecord,
  type Filter,
  type History,
  type Minutes,
  type Opening,
  WINDOWS,
  fetchHistory,
  historyKey,
  membersOnDay,
  observedAt,
  openingWindow,
  recordFire,
} from './history';

const FIELDS = ['name', 'uid'] as const;
const clock = (value: string) => zonedTime(value, SERVER_ZONE);
const precise = (value: string) => `${clock(value)}:${new Date(value).toISOString().slice(17, 19)}`;

export function KillDayHistory({ userId, alliance }: { userId: string; alliance: string }) {
  const t = useT();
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
          #{data.server} · {data.code} · {t('Last 12 kill days')}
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

function Coverage({ data, day, minutes }: { data: History; day: string; minutes: Minutes }) {
  const t = useT();
  const activity = data.alerts.find((row) => row.day === day);
  const records = data.records.filter((row) => row.day === day);
  const scans = records.filter((row) => row.first && row.last);
  const inWindow = openingWindow(day, minutes);
  const scannedEarly = scans.filter((row) => inWindow(row.first)).length;
  const span = scans.flatMap((r) =>
    r.first && r.last ? [Date.parse(r.first), Date.parse(r.last)] : [],
  );
  const first = span.length ? clock(new Date(Math.min(...span)).toISOString()) : '';
  const last = span.length ? clock(new Date(Math.max(...span)).toISOString()) : '';
  return (
    <details className="kd-coverage">
      <summary>{t('Data coverage')}</summary>
      <div className="kd-details">
        <b>{day}</b>
        {records.length > 0 && (
          <span>
            {t('Map coverage in the first {minutes} min', { minutes })}{' '}
            <b>
              {scannedEarly}/{records.length}
            </b>
          </span>
        )}
        {scans.length ? (
          <span>
            {t('Map scans')} {scans.length}/{records.length} {t('members')} · {first}
            {first !== last && <>–{last}</>}
          </span>
        ) : (
          <span>{t('No member base records')}</span>
        )}
        {activity && (
          <span>
            {t('Server map reads')} <b>{activity.viewports.toLocaleString()}</b>
            {activity.viewportFirst && activity.viewportLast && (
              <>
                {' '}
                · {precise(activity.viewportFirst)}–{precise(activity.viewportLast)}
              </>
            )}
          </span>
        )}
      </div>
      {activity && (
        <div className="kd-details">
          <strong>
            {t('Discord alerts')} {activity.attack + activity.shield}
          </strong>
          {activity.first && (
            <span>
              {t('First alert')} <b>{precise(activity.first)}</b>
            </span>
          )}
          <span>
            {t('Attack alerts')} {activity.attack}
          </span>
          <span>
            {t('Shield alerts')} {activity.shield}
          </span>
          <span>
            {t('Unmatched alerts')} {activity.unmatched}
          </span>
        </div>
      )}
      <p>
        {t('Shield status uses the first observation within {minutes} minutes of reset.', {
          minutes,
        })}{' '}
        {t(
          'A direct attack means no shield at that time. An earlier shield observation still counts.',
        )}
      </p>
      <p>
        {t('Direct attacks count marches targeting a base. Damage is not confirmed.')}{' '}
        {t('Alerts can include scouts or rallies. A direct attack is not proof of a fire.')}
      </p>
      <details>
        <summary>{t('How we check the records')}</summary>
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
    </details>
  );
}

function Board({ data }: { data: History }) {
  const t = useT();
  const [chosen, setChosen] = useState('');
  const [minutes, setMinutes] = useState<Minutes>(5);
  const [filter, setFilter] = useState<Filter>('all');
  const day = data.days.includes(chosen) ? chosen : (data.days[0] ?? '');
  const members = useMemo(
    () => membersOnDay(data.records, day, minutes),
    [data.records, day, minutes],
  );
  const filtered = useMemo(() => members.filter((m) => m.filters[filter]), [members, filter]);
  const table = useTableView(filtered, FIELDS, null, 20);
  const label: Record<Filter, string> = {
    all: t('All'),
    up: t('Shield up'),
    down: t('Shield down'),
    unknown: t('Shield unknown'),
    downAttacked: t('Attacked among unshielded members'),
    attacked: t('Attacked members'),
    none: t('No attack recorded'),
  };
  const attacks = members.reduce((sum, person) => sum + person.row.attacks, 0);
  const chip = (id: Filter) => {
    const count = members.filter((m) => m.filters[id]).length;
    return (
      <button
        key={id}
        type="button"
        data-filter={id}
        aria-pressed={filter === id}
        disabled={!members.length}
        onClick={() => {
          setFilter(id === filter ? 'all' : id);
          table.setPage(1);
        }}
      >
        <span>{label[id]}</span> <strong>{members.length ? count : '—'}</strong>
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
              setFilter('all');
              table.setQuery('');
            }}
          >
            {data.days.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </label>
        <span className="subtle">{t('server time, UTC−2')}</span>
      </div>
      <div className="kd-overview">
        <section aria-labelledby="kd-opening">
          <div className="kd-line">
            <h4 id="kd-opening">
              <span>1</span> {t('Shield after reset')}
            </h4>
            <fieldset className="kd-window" aria-label={t('Opening window')}>
              {WINDOWS.map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={minutes === value}
                  onClick={() => {
                    setMinutes(value);
                    table.setPage(1);
                  }}
                >
                  {t('{minutes} min', { minutes: value })}
                </button>
              ))}
            </fieldset>
          </div>
          <div className="kd-metrics">
            {chip('down')}
            {chip('downAttacked')}
            {chip('up')}
            {chip('unknown')}
          </div>
          {members.length > 0 && members.every((m) => m.filters.unknown) && (
            <p className="kd-unknown">{t('No reliable shield observations during this window.')}</p>
          )}
        </section>
        <section aria-labelledby="kd-attacks">
          <div className="kd-line">
            <h4 id="kd-attacks">
              <span>2</span> {t('Attacks during kill day')}
            </h4>
            <span className="kd-total">
              {t('Direct attacks')} <b>{members.length ? attacks : '—'}</b>
            </span>
          </div>
          <div className="kd-metrics">
            {chip('attacked')}
            {chip('none')}
          </div>
        </section>
      </div>
      <div className="kd-controls">
        {chip('all')}
        <span className="subtle">{t('Select a count to filter members.')}</span>
        <Coverage key={day} data={data} day={day} minutes={minutes} />
      </div>
      <TableSearch
        value={table.query}
        onChange={table.setQuery}
        label={t('Search members')}
        unit={t('members')}
        filtered={filter !== 'all'}
        total={members.length}
        shown={table.shown}
      />
      {table.shown === 0 ? (
        <p className="empty">{members.length ? t('No matches') : t('No data')}</p>
      ) : null}
      {table.pageRows.map(({ row, opening, name, uid, shield, attackFirst }) => (
        <details key={day + uid} className="kd-member">
          <summary>
            <b>{name}</b>
            <span className="kd-tags">
              <span data-filter={shield.status}>
                {label[shield.status]}
                {shield.at && (
                  <>
                    {' '}
                    · <b>{precise(shield.at)}</b>
                  </>
                )}
              </span>
              {attackFirst && <span data-filter="before">{t('Based on direct attack')}</span>}
              {shield.status === 'unknown' && row.first && (
                <span>
                  {t('First map scan')} <b>{precise(row.first)}</b>
                </span>
              )}
              {(opening.hit || opening.later) && (
                <span data-filter="after">{t('Attacked after shield down')}</span>
              )}
            </span>
            <span className="kd-attacks">
              {row.attacked ? (
                <>
                  <strong>
                    {t('Direct attacks')} × {row.attacks}
                  </strong>
                  <span>
                    {t('First attack')} <b>{precise(row.attacked)}</b>
                  </span>
                </>
              ) : (
                label.none
              )}
            </span>
          </summary>
          <p className="subtle">UID {uid}</p>
          <Day row={row} opening={opening} data={data} />
        </details>
      ))}
      <Pager page={table.page} pageCount={table.pageCount} onGo={table.setPage} />
    </>
  );
}

function Day({ row, opening, data }: { row: DayRecord; opening: Opening; data: History }) {
  const { minutes } = opening;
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
      {(opening.hit || opening.later) && (
        <div className="kd-details kd-after">
          <strong>{t('Attacked after shield down')}</strong>
          {opening.hit && (
            <span>
              {t('Within {minutes} min of reset', { minutes })} <b>{precise(opening.hit)}</b>
            </span>
          )}
          {opening.later && (
            <span>
              {t('After the first {minutes} min', { minutes })} <b>{precise(opening.later)}</b>
            </span>
          )}
        </div>
      )}
      <div className="kd-details">
        {row.attacked && (
          <span>
            {t('No shield at first attack')} <b>{precise(row.attacked)}</b>
          </span>
        )}
        {row.attacked && opening.status === 'up' && opening.at && (
          <span>
            {t('Shield up on map')} <b>{precise(opening.at)}</b>
          </span>
        )}
        {row.first && row.last ? (
          <span>
            {t('Map scans')}{' '}
            <b>
              {clock(row.first)}
              {row.first === row.last ? '' : `–${clock(row.last)}`}
            </b>
          </span>
        ) : (
          <span>{t('No base record')}</span>
        )}
        {row.open && (
          <span>
            {t('No shield on map')} <b>{precise(row.open)}</b>
          </span>
        )}
        {row.shieldAlert && (
          <span>
            {t('Shield loss alert')} <b>{precise(row.shieldAlert)}</b>
          </span>
        )}
        {row.single && row.single !== row.open && (
          <span>
            {t('Single unconfirmed scan')} <b>{clock(row.single)}</b>
          </span>
        )}
        {row.firstOfflineAttack && (
          <span>
            {t('Offline at direct attack')} × {row.offlineAttacks} ·{' '}
            <b>{precise(row.firstOfflineAttack)}</b>
          </span>
        )}
      </div>
      {row.alerts.length > 0 && (
        <details className="kd-messages">
          <summary>
            {t('Discord alerts')} · {row.alerts.length}
          </summary>
          <ul>
            {row.alerts.map((alert) => (
              <li key={alert.kind + alert.sent + alert.at}>
                <div className="kd-details">
                  <strong>
                    {alert.kind === 'attack' ? t('Attack alerts') : t('Shield alerts')}
                  </strong>
                  <span>
                    {t('Sent')} {precise(alert.sent)}
                  </span>
                  {alert.at && (
                    <span>
                      {t('Recorded at')} {precise(alert.at)}
                    </span>
                  )}
                  {alert.beforeReset && <b>{t('Before reset')}</b>}
                </div>
                {alert.kind === 'attack' && (
                  <div className="kd-details">
                    <span>
                      {t('Direct attacks')} {alert.attacks}
                    </span>
                    <span>
                      {t('Scouts')} {alert.scouts}
                    </span>
                    <span>
                      {t('Rallies')} {alert.rallies}
                    </span>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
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
