import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pager } from '../../components/Pager';
import { QueryProblem } from '../../components/QueryProblem';
import { SortableTh } from '../../components/SortableTh';
import { TableSearch } from '../../components/TableSearch';
import { useNow } from '../../components/shell/useShellNav';
import { Tabs } from '../../components/ui/Tabs';
import { formatAge } from '../../lib/freshness';
import { type Translate, useLanguage, useT } from '../../lib/i18n';
import { mapHash } from '../../lib/route';
import { shareCoordinate } from '../../lib/shareCoordinate';
import { readZone } from '../../lib/timezone';
import { useActiveAlliance } from '../../lib/useMyAlliances';
import { useTableView } from '../../lib/useTableView';
import { PUSH_QUERY, fetchPushStatus } from '../account/push';
import { formatPower, shieldLeft } from '../map/atlas';
import {
  type EnemyBase,
  MAX_MARKS,
  type RadarRow,
  type RadarView,
  type Target,
  fronts,
  radarKey,
  radarRows,
  setMark,
  shieldState,
  useKillDay,
  useRadar,
} from './killDay';
import './killDay.css';

const SEARCH_FIELDS = ['label', 'gameUid'] as const;
const PAGE_SIZE = 50;
/** Towers a member picks a target by. */
const LEVELS = [20, 25, 28, 30, 35] as const;
/** On the kill day a sighting this old says little about where a base stands. */
const OLD_MS = 60 * 60_000;

/** The Kill day radar (0423): search the duel opponent's bases, see whose shield
 * is up and where a base went, and mark the ones to be told about. */
export function KillDayPage() {
  const t = useT();
  const { data: day, isPending, error, refetch, isFetching } = useKillDay();
  const { active } = useActiveAlliance();
  const [chosen, setChosen] = useState<string | null>(null);

  const tabs = day && day !== 'missing' ? fronts(day) : [];
  const front =
    tabs.find((entry) => entry.key === chosen) ??
    tabs.find((entry) => entry.homeServerId === active?.server_id) ??
    tabs[0];

  return (
    <section aria-labelledby="kill-day-heading" className="kill-day">
      <h2 id="kill-day-heading">{t('Kill day radar')}</h2>
      {isPending ? (
        <p className="empty loading">{t('Loading…')}</p>
      ) : error && day === undefined ? (
        <QueryProblem
          onRetry={() => void refetch()}
          retrying={isFetching}
          what={t('the kill day radar')}
        />
      ) : front === undefined ? (
        <p className="empty">
          {day === 'missing'
            ? t('This page is not switched on yet.')
            : t('This page is for members of the alliance.')}
        </p>
      ) : (
        <>
          <PushHint />
          <Tabs
            items={tabs.map((entry) => ({
              id: entry.key,
              label: `#${entry.homeServerId} → ${
                entry.target === null ? '?' : opponentName(entry.target)
              }`,
            }))}
            label={t('Duel opponents')}
            onChange={setChosen}
            value={front.key}
          />
          {front.target === null ? (
            <p className="empty">
              {t(
                'Not known yet whom #{server} faces. It appears once a collecting account on #{server} has opened the Alliance Duel screen in the game this week.',
                { server: front.homeServerId },
              )}
            </p>
          ) : (
            <Radar key={front.key} target={front.target} />
          )}
        </>
      )}
    </section>
  );
}

const opponentName = (target: Target) =>
  `#${target.serverId}${target.opponentCode === null ? '' : ` [${target.opponentCode}]`}`;

/** Marks reach a phone only where alerts are on, so where they are not, say so. */
function PushHint() {
  const t = useT();
  const { data: status } = useQuery({ queryKey: PUSH_QUERY, queryFn: fetchPushStatus });
  if (status == null) return null;
  const muted = status.muted?.includes('enemy') === true;
  if (status.on && !muted) return null;
  return (
    <p className="kill-day__hint">
      {muted
        ? t('You have switched off alerts about enemy bases, so marks alert nobody.')
        : t('Alerts are off on this device, so your marks will not reach it.')}{' '}
      <a href="#/account">{t('Alert settings')}</a>
    </p>
  );
}

function Radar({ target }: { target: Target }) {
  const t = useT();
  const { language } = useLanguage();
  const now = useNow(10_000);
  const client = useQueryClient();
  const { data: bases, isPending, error, refetch, isFetching } = useRadar(target.serverId);
  const [view, setView] = useState<RadarView>('all');
  const [minLevel, setMinLevel] = useState(0);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  const [saving, setSaving] = useState<string | null>(null);

  // The map has been read since: ask for the bases again.
  const seen = target.seenAt?.getTime() ?? null;
  const known = useRef(seen);
  useEffect(() => {
    if (known.current === seen) return;
    known.current = seen;
    void client.invalidateQueries({ queryKey: radarKey(target.serverId) });
  }, [client, seen, target.serverId]);

  const rows = useMemo(
    () => radarRows(bases ?? [], { view, minLevel, now }),
    [bases, view, minLevel, now],
  );
  const counts = useMemo(() => {
    const count = (id: RadarView) => radarRows(bases ?? [], { view: id, minLevel, now }).length;
    return {
      all: count('all'),
      marked: count('marked'),
      open: count('open'),
      soon: count('soon'),
      shielded: count('shielded'),
      moved: count('moved'),
    };
  }, [bases, minLevel, now]);
  const table = useTableView(rows, SEARCH_FIELDS, { key: 'level', direction: 'desc' }, PAGE_SIZE);

  const mark = async (row: RadarRow) => {
    const on = !row.marked;
    setNote(null);
    setSaving(row.gameUid);
    try {
      const answer = await setMark(row.gameUid, on);
      if (answer === 'full') {
        setNote({
          text: t('{count} bases are marked already. Unmark one first.', { count: MAX_MARKS }),
          bad: true,
        });
      } else if (answer === 'not_there') {
        setNote({ text: t('That base is no longer on the opponent’s map.'), bad: true });
      } else {
        client.setQueryData<EnemyBase[]>(radarKey(target.serverId), (all) =>
          all?.map((base) =>
            base.gameUid === row.gameUid ? { ...base, marked: answer === 'on' } : base,
          ),
        );
      }
    } catch {
      setNote({ text: t('Could not save the mark. Try again.'), bad: true });
    } finally {
      setSaving(null);
    }
  };

  const copy = async (base: EnemyBase) => {
    const text = shareCoordinate(base.serverId, base.at);
    try {
      await navigator.clipboard.writeText(text);
      setNote({ text: t('Copied {text}', { text }), bad: false });
    } catch {
      setNote({ text, bad: false });
    }
  };

  const at = new Intl.DateTimeFormat(language, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: readZone(),
  });
  const started = target.startsAt.getTime() <= now.getTime();
  const left = shieldLeft(started ? target.endsAt : target.startsAt, now);
  const chips: [RadarView, string][] = [
    ['all', t('All')],
    ['marked', t('Marked')],
    ['open', t('No shield')],
    ['soon', t('Shield ends within 1 h')],
    ['shielded', t('Shielded')],
    ['moved', t('Moved')],
  ];

  return (
    <>
      <p className="kill-day__when">
        <strong>
          {at.format(target.startsAt)} – {at.format(target.endsAt)}
        </strong>
        {left !== null && (
          <>
            {' · '}
            {started ? t('Ends in {time}', { time: left }) : t('Starts in {time}', { time: left })}
          </>
        )}
        {' · '}
        {target.seenAt === null
          ? t('Map never scanned')
          : t('Map scanned {age}', { age: formatAge(target.seenAt.toISOString(), now, t) })}
        {' · '}
        <a href={mapHash(target.serverId)}>{t('Open the map')}</a>
      </p>
      <p className="subtle">
        {t(
          'Mark a base with ☆ to get an alert 10 minutes before its shield ends, when it is seen without one, and when it moves. Moves and lost shields are followed from one hour before the kill day. A base that was hit away and one that teleported look the same, so both say “moved”.',
        )}
      </p>

      {isPending ? (
        <p className="empty loading">{t('Loading…')}</p>
      ) : error && bases === undefined ? (
        <QueryProblem
          onRetry={() => void refetch()}
          retrying={isFetching}
          what={t('the opponent’s bases')}
        />
      ) : bases === undefined || bases.length === 0 ? (
        <p className="empty">
          {t('Nobody has scanned #{server} yet, so there are no bases to show.', {
            server: target.serverId,
          })}
        </p>
      ) : (
        <>
          <TableSearch
            filtered={view !== 'all' || minLevel > 0}
            label={t('Search by name, tag or UID')}
            onChange={table.setQuery}
            shown={table.shown}
            total={bases.length}
            unit={t('bases')}
            value={table.query}
          >
            <select
              aria-label={t('Tower level')}
              onChange={(event) => {
                setMinLevel(Number(event.target.value));
                table.setPage(1);
              }}
              value={minLevel}
            >
              <option value={0}>{t('Any tower level')}</option>
              {LEVELS.map((level) => (
                <option key={level} value={level}>
                  {t('Tower {level}+', { level })}
                </option>
              ))}
            </select>
          </TableSearch>
          <div className="kill-day__chips">
            {chips.map(([id, label]) => (
              <button
                aria-pressed={view === id}
                className="filter-chip"
                key={id}
                onClick={() => {
                  setView(id);
                  table.setPage(1);
                }}
                type="button"
              >
                {label} ({counts[id].toLocaleString(language)})
              </button>
            ))}
          </div>
          <p aria-live="polite" className={note?.bad ? 'error kill-day__note' : 'kill-day__note'}>
            {note?.text ?? t('Tap a coordinate to copy it for the game chat.')}
          </p>
          <div className="table-wrap kill-day__table">
            <table>
              <thead>
                <tr>
                  <SortableTh
                    className="label"
                    onSort={table.onSort}
                    sort={table.sort}
                    sortKey="label"
                  >
                    {t('Name')}
                  </SortableTh>
                  <SortableTh onSort={table.onSort} sort={table.sort} sortKey="marked">
                    {t('Mark')}
                  </SortableTh>
                  <SortableTh onSort={table.onSort} sort={table.sort} sortKey="opensAt">
                    {t('Shield')}
                  </SortableTh>
                  <SortableTh onSort={table.onSort} sort={table.sort} sortKey="movedAt">
                    {t('Position')}
                  </SortableTh>
                  <SortableTh numeric onSort={table.onSort} sort={table.sort} sortKey="level">
                    {t('Tower')}
                  </SortableTh>
                  <SortableTh numeric onSort={table.onSort} sort={table.sort} sortKey="power">
                    {t('Power')}
                  </SortableTh>
                  <SortableTh onSort={table.onSort} sort={table.sort} sortKey="seenAt">
                    {t('Seen')}
                  </SortableTh>
                </tr>
              </thead>
              <tbody>
                {table.pageRows.map((row) => (
                  <BaseRow
                    busy={saving === row.gameUid}
                    home={target.serverId}
                    key={row.gameUid}
                    now={now}
                    onCopy={() => void copy(row.base)}
                    onMark={() => void mark(row)}
                    row={row}
                  />
                ))}
              </tbody>
            </table>
          </div>
          {table.shown === 0 && (
            <p className="empty">
              {view === 'marked' && table.query.trim() === ''
                ? t('No base marked yet. Tap ☆ on a row to mark one.')
                : t('No base matches.')}
            </p>
          )}
          <Pager onGo={table.setPage} page={table.page} pageCount={table.pageCount} />
        </>
      )}
    </>
  );
}

function BaseRow({
  row,
  home,
  now,
  busy,
  onMark,
  onCopy,
}: {
  row: RadarRow;
  /** The opponent's server: a base on any other map has jumped. */
  home: number;
  now: Date;
  busy: boolean;
  onMark: () => void;
  onCopy: () => void;
}) {
  const t = useT();
  const { base } = row;
  const name = base.name ?? `UID ${base.gameUid}`;
  return (
    <tr>
      <td className="label">
        {base.code !== null && <span className="subtle">[{base.code}] </span>}
        {name}
      </td>
      <td>
        <button
          aria-label={t('Alert me about {name}', { name })}
          aria-pressed={base.marked}
          className="favourite"
          disabled={busy}
          onClick={onMark}
          type="button"
        >
          {base.marked ? '★' : '☆'}
        </button>
      </td>
      <td>
        <Shield base={base} now={now} t={t} />
      </td>
      <td>
        <button className="linklike" onClick={onCopy} type="button">
          {base.serverId === home ? '' : `#${base.serverId} `}X:{base.at.x} Y:{base.at.y}
        </button>
        {base.movedAt !== null && (
          <span className="kill-day__moved">
            {t('Moved {age}', { age: formatAge(base.movedAt.toISOString(), now, t) })}
            {base.from !== null && (
              <span className="subtle">
                {' '}
                {t('from {place}', {
                  place: `${base.from.serverId === base.serverId ? '' : `#${base.from.serverId} `}X:${base.from.at.x} Y:${base.from.at.y}`,
                })}
              </span>
            )}
          </span>
        )}
      </td>
      <td className="num">{base.level ?? '—'}</td>
      <td className="num">{formatPower(base.power)}</td>
      <td className={now.getTime() - row.seenAt > OLD_MS ? 'subtle' : undefined}>
        {formatAge(base.seenAt.toISOString(), now, t)}
      </td>
    </tr>
  );
}

function Shield({ base, now, t }: { base: EnemyBase; now: Date; t: Translate }) {
  const state = shieldState(base, now);
  if (state === 'open') {
    // Most of a server never shields: only one that has just lost it stands out.
    if (base.openSince === null) return <span>{t('No shield')}</span>;
    return (
      <span className="kill-day__open">
        {t('No shield')}
        <span className="subtle">
          {' · '}
          {t('lost {age}', { age: formatAge(base.openSince.toISOString(), now, t) })}
        </span>
      </span>
    );
  }
  const end = base.shieldEnd ?? now;
  if (state === 'due') {
    return (
      <span className="kill-day__open">
        {t('Ran out {age}', { age: formatAge(end.toISOString(), now, t) })}
        <span className="subtle"> · {t('not seen since')}</span>
      </span>
    );
  }
  return <span>🛡 {t('{time} left', { time: shieldLeft(end, now) ?? '<1m' })}</span>;
}
