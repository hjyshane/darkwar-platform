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
import { PushIntroCard } from '../account/PushIntro';
import { PUSH_QUERY, fetchPushStatus, pushSupport } from '../account/push';
import { formatPower, shieldLeft } from '../map/atlas';
import { KillDayMap } from './KillDayMap';
import {
  type EnemyBase,
  MAX_MARKS,
  type RadarRow,
  type RadarView,
  type Target,
  allianceOptions,
  askForScan,
  fronts,
  radarKey,
  radarRows,
  setAlarm,
  setMark,
  shieldState,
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
            <Radar
              key={front.key}
              rivals={front.rivals}
              scanOnRequest={typeof day === 'object' && day?.scanOnRequest === true}
              target={front.target}
            />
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

function Radar({
  target,
  rivals,
  scanOnRequest,
}: { target: Target; rivals: readonly string[]; scanOnRequest: boolean }) {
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
  const [popup, setPopup] = useState<{ name: string; text: string; ask: RadarRow | null } | null>(
    null,
  );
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
    () => radarRows(bases ?? [], { view, minLevel, now, alliance, rivals, alarms: alarms ?? [] }),
    [bases, view, minLevel, now, alliance, rivals, alarms],
  );
  const counts = useMemo(() => {
    const count = (id: RadarView) =>
      radarRows(bases ?? [], { view: id, minLevel, now, alliance, alarms: alarms ?? [] }).length;
    return {
      all: count('all'),
      marked: count('marked'),
      alarm: count('alarm'),
      open: count('open'),
      soon: count('soon'),
      shielded: count('shielded'),
      moved: count('moved'),
    };
  }, [bases, minLevel, now, alliance, alarms]);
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
  const alarm = async (row: RadarRow, sure = false) => {
    const on = alarms?.includes(row.gameUid) !== true;
    const late = outlasts(row.base, target.endsAt);
    const say = (text: string) => setPopup({ name: row.label, text, ask: null });
    if (on && late && !sure) {
      setPopup({
        name: row.label,
        text: t(
          'This shield ends after the kill day, so its end is not told. Tell you if a later scan sees it gone?',
        ),
        ask: row,
      });
      return;
    }
    setPopup(null);
    setSaving(row.gameUid);
    try {
      const answer = await setAlarm(row.gameUid, on, late);
      if (answer === 'on') {
        // One popup at a time: the offer to turn alerts on says what they are for.
        if (!alerts.offer()) {
          say(
            late
              ? t('Alarm set: when a later scan sees {name} without its shield.', {
                  name: row.label,
                })
              : t('Alarm set: 10 minutes before the shield of {name} ends, and when it has.', {
                  name: row.label,
                }),
          );
        }
      } else if (answer !== 'off') {
        say(
          {
            no_shield: t('That base has no shield left to wait for.'),
            after: t('That shield ends after the kill day, so no alarm was set.'),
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
  const left = shieldLeft(started ? target.endsAt : target.startsAt, now);
  const chips: [RadarView, string][] = [
    ['all', t('All')],
    ['marked', t('Marked')],
    ...(alarms == null ? [] : [['alarm', t('Alarm on')] as [RadarView, string]]),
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
      <ScanRequest now={now} on={scanOnRequest} target={target} />
      <p className="subtle">
        {t(
          'Mark a base with ☆ to get an alert 10 minutes before its shield ends, when it is seen without one, and when it moves. Moves and lost shields are followed from one hour before the kill day. A base that was hit away and one that teleported look the same, so both say “moved”.',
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
            <AlarmPopup
              name={popup.name}
              onClose={() => setPopup(null)}
              onYes={popup.ask === null ? null : () => void alarm(popup.ask as RadarRow, true)}
              text={popup.text}
            />
          )}
          {shape === 'map' && (
            <KillDayMap
              onPick={setPicked}
              picked={picked}
              rows={table.view}
              serverId={target.serverId}
              shieldMode={view === 'open' || view === 'soon' || view === 'shielded'}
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
                  {drawn.map((row) => (
                    <BaseRow
                      alarm={alarms == null ? null : alarms.includes(row.gameUid)}
                      busy={saving === row.gameUid}
                      dayEndsAt={target.endsAt}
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

/** Asked no more on this device about alerts for enemy bases. */
const NO_ALERT_KEY = 'dw-push-enemy-no';

function alertsRefused(): boolean {
  try {
    return window.localStorage.getItem(NO_ALERT_KEY) !== null;
  } catch {
    return false;
  }
}

/** Whether an alert about an enemy base would reach this member, and the card that
 * offers to turn alerts on here, for right after they have asked for one. */
function useAlertOffer() {
  const t = useT();
  const userId = useSession().data?.userId ?? null;
  const { data: push } = useQuery({ queryKey: PUSH_QUERY, queryFn: fetchPushStatus });
  const [open, setOpen] = useState(false);
  return {
    told: push?.on === true && push.muted?.includes('enemy') !== true,
    /** Whether there is anything to offer. */
    offer: () => {
      const due = push != null && !push.on && pushSupport() !== 'none' && !alertsRefused();
      setOpen(due);
      return due;
    },
    card: open && userId !== null && (
      <PushIntroCard
        lead={{
          title: t('Turn on alerts on this device?'),
          text: t(
            'Your phone tells you when a scan you asked for is done, when a shield you set an alarm on ends, and on the kill day when a marked base moves.',
          ),
        }}
        neverTicked={false}
        onClose={(never) => {
          if (never) {
            try {
              window.localStorage.setItem(NO_ALERT_KEY, '1');
            } catch {
              // It is offered again at the next request; nothing worse.
            }
          }
          setOpen(false);
        }}
        userId={userId}
      />
    ),
  };
}

/** Has the collector read this map now: the marked bases, and every other on it.
 * Whoever asks gets an alert when it is done, so one without alerts is offered them. */
function ScanRequest({ target, on, now }: { target: Target; on: boolean; now: Date }) {
  const t = useT();
  const client = useQueryClient();
  const alerts = useAlertOffer();
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  const [asking, setAsking] = useState(false);
  const { scanAskedAt: askedAt, scanMine: mine, scanMissed: missed } = target;
  const open = askedAt !== null && !missed;
  const age = askedAt === null ? '' : formatAge(askedAt.toISOString(), now, t);

  const ask = async () => {
    setNote(null);
    setAsking(true);
    try {
      const answer = await askForScan(target.serverId);
      if (answer === 'fresh') {
        setNote({ text: t('The map was scanned less than 5 minutes ago.'), bad: false });
      } else if (answer === 'not_there') {
        setNote({
          text: t('#{server} is no longer a duel opponent.', { server: target.serverId }),
          bad: true,
        });
      } else if (answer !== 'off') {
        alerts.offer();
      }
      await client.invalidateQueries({ queryKey: ['killDay', 'status'] });
    } catch {
      setNote({ text: t('Could not ask for a scan. Try again.'), bad: true });
    } finally {
      setAsking(false);
    }
  };

  const status = () => {
    if (note !== null) return note.text;
    if (open && !mine) {
      return t('A scan was asked for {age}. Ask too to get an alert when it is done.', { age });
    }
    if (open) {
      const asked = t('Scan asked for {age}. The list updates as the map is read.', { age });
      return alerts.told ? `${asked} ${t('You get an alert when it is done.')}` : asked;
    }
    if (!on) return t('The collector is not taking scan requests right now.');
    return missed ? t('The scan asked for {age} did not happen. Ask again.', { age }) : null;
  };
  return (
    <div className="kill-day__scan">
      <button disabled={(open && mine) || !on || asking} onClick={() => void ask()} type="button">
        {t('Scan #{server} now', { server: target.serverId })}
      </button>
      <span aria-live="polite" className={note?.bad ? 'error' : 'subtle'}>
        {status()}
      </span>
      {alerts.card}
    </div>
  );
}

function BaseRow({
  row,
  home,
  now,
  busy,
  onMark,
  alarm,
  dayEndsAt,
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
  dayEndsAt: Date;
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
        {(alarm === true || (alarm === false && shieldState(base, now) === 'shielded')) && (
          <ShieldAlarm
            busy={busy}
            late={outlasts(base, dayEndsAt)}
            name={name}
            on={alarm}
            onAlarm={onAlarm}
          />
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
  return (
    <span>
      🛡 <strong>{t('{time} left', { time: shieldLeft(end, now) ?? '<1m' })}</strong>
      <span className="subtle">
        {' · '}
        {end.toLocaleTimeString([], {
          timeZone: readZone(),
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23',
        })}
      </span>
    </span>
  );
}

/** Its shield is still up when the kill day is over. */
const outlasts = (base: EnemyBase, dayEndsAt: Date) =>
  base.shieldEnd !== null && base.shieldEnd >= dayEndsAt;

/** The alarm of one shielded base; what it says is in AlarmPopup. */
function ShieldAlarm({
  on,
  late,
  name,
  busy,
  onAlarm,
}: { on: boolean; late: boolean; name: string; busy: boolean; onAlarm: () => void }) {
  const t = useT();
  return (
    <button
      aria-label={t('Alarm for the end of the shield of {name}', { name })}
      aria-pressed={on}
      className="filter-chip kill-day__alarm"
      disabled={busy}
      onClick={onAlarm}
      type="button"
    >
      ⏰ {!on ? t('Set alarm') : late ? t('Alarm if it is lost') : t('Alarm on')}
    </button>
  );
}

/** What pressing an alarm button came to, or, with `onYes`, a question first. */
function AlarmPopup({
  name,
  text,
  onYes,
  onClose,
}: { name: string; text: string; onYes: (() => void) | null; onClose: () => void }) {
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
      <div className="kill-day__answers">
        {onYes !== null && (
          <button onClick={onYes} type="button">
            {t('Yes, tell me')}
          </button>
        )}
        <button onClick={onClose} type="button">
          {onYes === null ? t('Close') : t('No')}
        </button>
      </div>
    </dialog>
  );
}
