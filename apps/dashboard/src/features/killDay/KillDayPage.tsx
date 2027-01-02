import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Pager } from '../../components/Pager';
import { QueryProblem } from '../../components/QueryProblem';
import { SortableTh } from '../../components/SortableTh';
import { TableSearch } from '../../components/TableSearch';
import { useNow } from '../../components/shell/useShellNav';
import { Tabs } from '../../components/ui/Tabs';
import { formatAge } from '../../lib/freshness';
import { type Translate, useLanguage, useT } from '../../lib/i18n';
import { mapHash, playerHash } from '../../lib/route';
import { shareCoordinate } from '../../lib/shareCoordinate';
import { readZone } from '../../lib/timezone';
import { useActiveAlliance } from '../../lib/useMyAlliances';
import { useSession } from '../../lib/useSession';
import { useTableView } from '../../lib/useTableView';
import { PUSH_QUERY, fetchPushStatus } from '../account/push';
import { formatPower, isShielded, timeLeft } from '../map/atlas';
import { KillDayHistory } from './KillDayHistory';
import { KillDayMap } from './KillDayMap';
import { OtherServer } from './OtherServer';
import { ScanRequest } from './ScanRequest';
import { useAlertOffer } from './alertOffer';
import {
  type EnemyBase,
  MAX_MARKS,
  type RadarRow,
  type RadarView,
  type Target,
  allianceOptions,
  fronts,
  radarKey,
  radarRows,
  setAlarm,
  setMark,
  useAlarms,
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
/** The tab of a server that neither of ours faces (0463). */
const OTHER = 'other';

/** The Kill day radar (0423): search the duel opponent's bases, see whose shield
 * is up and where a base went, and mark the ones to be told about. */
export function KillDayPage({ history = false }: { history?: boolean }) {
  const t = useT();
  const { data: session } = useSession();
  const { active, error, retry } = useActiveAlliance();
  const staff = session?.role === 'officer' || session?.role === 'admin';
  const allowed =
    staff && active?.server_id === 580 && (active.role === 'officer' || active.role === 'admin');
  return (
    <section aria-labelledby="kill-day-heading" className="kill-day">
      <h2 id="kill-day-heading">{t('Kill day radar')}</h2>
      {allowed && (
        <nav className="kd-nav" aria-label={t('Kill day radar')}>
          <a href="#/kill-day" aria-current={!history ? 'page' : undefined}>
            {t('Live radar')}
          </a>
          <a href="#/kill-day/history" aria-current={history ? 'page' : undefined}>
            #580 · {t('Alliance history')}
          </a>
        </nav>
      )}
      {history ? (
        allowed && session?.userId ? (
          <KillDayHistory userId={session.userId} alliance={active.alliance_id} />
        ) : staff && error ? (
          <QueryProblem what={t('Alliance history')} onRetry={retry} />
        ) : (
          <p className="empty">
            {staff && active && active.server_id !== 580
              ? t('History is available for server 580 only.')
              : t('Alliance history is for officers and admins.')}{' '}
            <a href="#/kill-day">{t('Live radar')}</a>
          </p>
        )
      ) : (
        <LiveRadar />
      )}
    </section>
  );
}

function LiveRadar() {
  const t = useT();
  const { data: day, isPending, error, refetch, isFetching } = useKillDay();
  const { active } = useActiveAlliance();
  const [chosen, setChosen] = useState<string | null>(null);

  const tabs = day && day !== 'missing' ? fronts(day) : [];
  const front =
    tabs.find((entry) => entry.key === chosen) ??
    tabs.find((entry) => entry.homeServerId === active?.server_id) ??
    tabs[0];
  const servers = (day && day !== 'missing' && day.servers) || [];
  // A community account has no tab of ours, only the server it picks.
  const other = servers.length > 0 && (chosen === OTHER || front === undefined);

  return (
    <>
      {isPending ? (
        <p className="empty loading">{t('Loading…')}</p>
      ) : error && day === undefined ? (
        <QueryProblem
          onRetry={() => void refetch()}
          retrying={isFetching}
          what={t('the kill day radar')}
        />
      ) : front === undefined && !other ? (
        <p className="empty">
          {day === 'missing'
            ? t('This page is not switched on yet.')
            : t('This page is for members of the alliance.')}
        </p>
      ) : (
        <>
          <PushHint />
          {front !== undefined && (
            <Tabs
              items={[
                ...tabs.map((entry) => ({
                  id: entry.key,
                  label: `#${entry.homeServerId} → ${
                    entry.target === null ? '?' : opponentName(entry.target)
                  }`,
                })),
                ...(servers.length > 0 ? [{ id: OTHER, label: t('Another server') }] : []),
              ]}
              label={t('Duel opponents')}
              onChange={setChosen}
              value={other ? OTHER : front.key}
            />
          )}
          {other && typeof day === 'object' && day !== null ? (
            <OtherServer day={day} radar={(target) => <Radar rivals={NONE} target={target} />} />
          ) : front === undefined ? null : front.target === null ? (
            <p className="empty">
              {t(
                'Not known yet whom #{server} faces. It appears once a collecting account on #{server} has opened the Alliance Duel screen in the game this week.',
                { server: front.homeServerId },
              )}
            </p>
          ) : (
            <Radar
              key={front.key}
              rivals={front.rivals}
              scan={{ on: typeof day === 'object' && day?.scanOnRequest === true }}
              target={front.target}
            />
          )}
        </>
      )}
    </>
  );
}

const NONE: readonly string[] = [];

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

function Radar({
  target,
  rivals,
  scan,
}: {
  target: Target;
  rivals: readonly string[];
  /** The button for a scan, where it is not on the page already. */
  scan?: { on: boolean };
}) {
  const t = useT();
  const { language } = useLanguage();
  const now = useNow(10_000);
  const client = useQueryClient();
  const { data: bases, isPending, error, refetch, isFetching } = useRadar(target.serverId);
  const [view, setView] = useState<RadarView>('all');
  const [minLevel, setMinLevel] = useState(0);
  const [alliance, setAlliance] = useState<string | null>(null);
  const [shape, setShape] = useState<'list' | 'map'>('list');
  const [picked, setPicked] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const { data: alarms } = useAlarms();
  const [popup, setPopup] = useState<{ name: string; text: string } | null>(null);
  const alerts = useAlertOffer();

  // The map has been read since: ask for the bases again.
  const seen = target.seenAt?.getTime() ?? null;
  const known = useRef(seen);
  useEffect(() => {
    if (known.current === seen) return;
    known.current = seen;
    void client.invalidateQueries({ queryKey: radarKey(target.serverId) });
  }, [client, seen, target.serverId]);

  const rows = useMemo(
    () => radarRows(bases ?? [], { view, minLevel, alliance, rivals, alarms: alarms ?? [] }),
    [bases, view, minLevel, alliance, rivals, alarms],
  );
  const counts = useMemo(() => {
    const count = (id: RadarView) =>
      radarRows(bases ?? [], { view: id, minLevel, alliance, alarms: alarms ?? [] }).length;
    return {
      all: count('all'),
      marked: count('marked'),
      alarm: count('alarm'),
      open: count('open'),
      shielded: count('shielded'),
      moved: count('moved'),
    };
  }, [bases, minLevel, alliance, alarms]);
  const options = useMemo(() => allianceOptions(bases ?? [], rivals), [bases, rivals]);
  const listed = options.reduce((sum, option) => sum + option.count, 0);
  const table = useTableView(rows, SEARCH_FIELDS, { key: 'level', direction: 'desc' }, PAGE_SIZE);

  // Under the map stands the one base picked on it, with all the list says.
  const drawn =
    shape === 'list' ? table.pageRows : table.view.filter((row) => row.gameUid === picked);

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

  // All it has to say is in a popup: the line above the table is out of sight from a
  // row further down (the owner, 2026-12-24).
  const alarm = async (row: RadarRow) => {
    const on = alarms?.includes(row.gameUid) !== true;
    const say = (text: string) => setPopup({ name: row.label, text });
    setPopup(null);
    setSaving(row.gameUid);
    try {
      const answer = await setAlarm(row.gameUid, on);
      if (answer === 'on') {
        // One popup at a time: the offer to turn alerts on says what they are for.
        if (!alerts.offer()) {
          say(
            t('Alarm set: when a later scan sees {name} without its shield.', { name: row.label }),
          );
        }
      } else if (answer !== 'off') {
        say(
          {
            no_shield: t('That base had no shield when it was last seen.'),
            full: t('You have 50 shield alarms already. Clear one first.'),
            not_there: t('That base is no longer on the opponent’s map.'),
          }[answer],
        );
      }
      await client.invalidateQueries({ queryKey: ['killDay', 'alarms'] });
    } catch {
      say(t('Could not set the alarm. Try again.'));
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
  const left = timeLeft(started ? target.endsAt : target.startsAt, now);
  const chips: [RadarView, string][] = [
    ['all', t('All')],
    ['marked', t('Marked')],
    ...(alarms == null ? [] : [['alarm', t('Alarm on')] as [RadarView, string]]),
    ['open', t('No shield')],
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
      {scan !== undefined && <ScanRequest now={now} on={scan.on} target={target} />}
      <p className="subtle">
        {t(
          'Mark a base with ☆ to get an alert when it is seen without its shield and when it moves. Moves and lost shields are followed from one hour before the kill day. A base that was hit away and one that teleported look the same, so both say “moved”.',
        )}{' '}
        {t(
          'A shield is shown as it was when the base was last seen. When it ends cannot be known.',
        )}{' '}
        {t('Only bases in an alliance that the latest scan of the map saw are listed.')}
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
            filtered={view !== 'all' || minLevel > 0 || alliance !== null}
            label={t('Search by name, tag or UID')}
            onChange={table.setQuery}
            shown={table.shown}
            total={view === 'marked' || view === 'alarm' ? Math.max(listed, table.shown) : listed}
            unit={t('bases')}
            value={table.query}
          >
            <select
              aria-label={t('Alliance')}
              onChange={(event) => {
                setAlliance(event.target.value === '' ? null : event.target.value);
                table.setPage(1);
              }}
              value={alliance ?? ''}
            >
              <option value="">{t('All alliances')}</option>
              {options.map((option) => (
                <option key={option.code} value={option.code}>
                  {option.rival ? `⚔ ${t('Duel opponent')} ` : ''}[{option.code}] ({option.count})
                </option>
              ))}
            </select>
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
          <Tabs
            items={[
              { id: 'list', label: t('List') },
              { id: 'map', label: t('Map') },
            ]}
            label={t('View')}
            onChange={setShape}
            value={shape}
          />
          {alerts.card}
          {popup !== null && (
            <AlarmPopup name={popup.name} onClose={() => setPopup(null)} text={popup.text} />
          )}
          {shape === 'map' && (
            <KillDayMap
              onPick={setPicked}
              picked={picked}
              rows={table.view}
              serverId={target.serverId}
              shieldMode={view === 'open' || view === 'shielded'}
            />
          )}
          {drawn.length > 0 && (
            <div className="table-wrap kill-day__table">
              <table>
                <thead>
                  <tr>
                    <SortableTh onSort={table.onSort} sort={table.sort} sortKey="marked">
                      {t('Mark')}
                    </SortableTh>
                    <SortableTh
                      className="label"
                      onSort={table.onSort}
                      sort={table.sort}
                      sortKey="name"
                    >
                      {t('Name')}
                    </SortableTh>
                    <SortableTh onSort={table.onSort} sort={table.sort} sortKey="code">
                      {t('Alliance')}
                    </SortableTh>
                    <SortableTh onSort={table.onSort} sort={table.sort} sortKey="shielded">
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
                  {drawn.map((row) => (
                    <BaseRow
                      alarm={alarms == null ? null : alarms.includes(row.gameUid)}
                      busy={saving === row.gameUid}
                      home={target.serverId}
                      key={row.gameUid}
                      now={now}
                      onAlarm={() => void alarm(row)}
                      onCopy={() => void copy(row.base)}
                      onMark={() => void mark(row)}
                      row={row}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {table.shown === 0 && (
            <p className="empty">
              {view === 'marked' && table.query.trim() === ''
                ? t('No base marked yet. Tap ☆ on a row to mark one.')
                : t('No base matches.')}
            </p>
          )}
          {shape === 'list' && (
            <Pager onGo={table.setPage} page={table.page} pageCount={table.pageCount} />
          )}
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
  alarm,
  onAlarm,
  onCopy,
}: {
  row: RadarRow;
  /** The opponent's server: a base on any other map has jumped. */
  home: number;
  now: Date;
  busy: boolean;
  onMark: () => void;
  onCopy: () => void;
  /** Set, not set, or null where alarms are not switched on yet. */
  alarm: boolean | null;
  onAlarm: () => void;
}) {
  const t = useT();
  const { base } = row;
  const name = base.name ?? `UID ${base.gameUid}`;
  return (
    <tr className={row.rival ? 'kill-day__rival' : undefined}>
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
      <td className="label">
        {base.playerId === null ? name : <a href={playerHash(base.playerId)}>{name}</a>}
        {!base.inScan && (
          <span className="kill-day__missed subtle">{t('Not in the latest scan')}</span>
        )}
      </td>
      <td>
        {base.code === null ? '—' : `[${base.code}]`}
        {row.rival && (
          <span className="kill-day__versus" title={t('Duel opponent')}>
            {' '}
            <span aria-hidden="true">⚔</span>
            <span className="visually-hidden">{t('Duel opponent')}</span>
          </span>
        )}
      </td>
      <td>
        <Shield base={base} now={now} t={t} />
        {/* One that is set can always be cleared, whatever the last scan made of it. */}
        {(alarm === true || (alarm === false && isShielded(base))) && (
          <ShieldAlarm busy={busy} name={name} on={alarm} onAlarm={onAlarm} />
        )}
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
  if (!isShielded(base)) {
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
  return (
    <span>
      🛡 <strong>{t('Shielded')}</strong>
      <span className="subtle">
        {' · '}
        {t('seen {age}', { age: formatAge(base.seenAt.toISOString(), now, t) })}
      </span>
    </span>
  );
}

/** The alarm of one shielded base; what it says is in AlarmPopup. */
function ShieldAlarm({
  on,
  name,
  busy,
  onAlarm,
}: { on: boolean; name: string; busy: boolean; onAlarm: () => void }) {
  const t = useT();
  return (
    <button
      aria-label={t('Alarm for {name} losing its shield', { name })}
      aria-pressed={on}
      className="filter-chip kill-day__alarm"
      disabled={busy}
      onClick={onAlarm}
      type="button"
    >
      ⏰ {on ? t('Alarm on') : t('Set alarm')}
    </button>
  );
}

/** What pressing an alarm button came to. */
function AlarmPopup({ name, text, onClose }: { name: string; text: string; onClose: () => void }) {
  const t = useT();
  const dialog = useRef<HTMLDialogElement>(null);
  // As PushIntroCard: in the page it is open from the start.
  useLayoutEffect(() => {
    const node = dialog.current;
    if (node === null || node.open) return;
    if (typeof node.showModal === 'function') node.showModal();
    else node.setAttribute('open', '');
  }, []);
  return (
    <dialog
      aria-labelledby="kill-day-alarm-heading"
      className="notice-dialog"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      ref={dialog}
    >
      <h3 id="kill-day-alarm-heading">⏰ {name}</h3>
      <p>{text}</p>
      <button onClick={onClose} type="button">
        {t('Close')}
      </button>
    </dialog>
  );
}
