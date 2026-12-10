// Who to count on when planning an event (2026-12-10): every current member
// with a standing — core, active, low, dormant — and the figures behind it.
// Officers only: the roster history it reads is theirs (0066, 0381).
//
// The verdict is activity.ts's; this screen only shows it, says why, and lets
// an officer copy the names of one standing into chat.

import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Explain } from '../../components/Explain';
import { SortableTh } from '../../components/SortableTh';
import { BarCell } from '../../components/ui/BarCell';
import { Tabs } from '../../components/ui/Tabs';
import { compactNumber } from '../../lib/compactNumber';
import { formatAge } from '../../lib/freshness';
import { useT } from '../../lib/i18n';
import type { Translate } from '../../lib/i18n/core';
import { type SortState, nextSort, sortRows } from '../../lib/tableControls';
import {
  type JudgedMember,
  RULES,
  type Reason,
  STANDINGS,
  type Share,
  type Standing,
  WINDOW_DAYS,
  type WindowDays,
  activityWindow,
  countByStanding,
  fetchActivity,
  judgeAll,
  namesOf,
} from './activity';
import { fetchParticipation } from './data';

const STALE_TIME = 5 * 60_000;
const figure = compactNumber(1);

function standingLabel(standing: Standing, t: Translate): string {
  switch (standing) {
    case 'core':
      return t('Core');
    case 'active':
      return t('[activity] Active');
    case 'low':
      return t('Low');
    case 'dormant':
      return t('Dormant');
    case 'unknown':
      return t('Not enough data');
  }
}

/** The badge colours: the same tokens the rest of the site uses for good,
 * neutral, caution and stop. The word is always written too. */
const STANDING_CLASS: Record<Standing, string> = {
  core: 'badge badge-fresh',
  active: 'badge activity-active',
  low: 'badge activity-low',
  dormant: 'badge badge-loss',
  unknown: 'badge badge-missing',
};

function reasonLabel(reason: Reason, t: Translate): string {
  switch (reason) {
    case 'play':
      return t('plays on few days');
    case 'online':
      return t('not online lately');
    case 'duel':
      return t('few duel days');
    case 'events':
      return t('skips events');
  }
}

function pct(share: Share | null): number | null {
  return share === null || share.of === 0 ? null : share.done / share.of;
}

/** Flat figures to sort by; a missing one sorts last either way (tableControls). */
interface Row {
  member: JudgedMember;
  name: string;
  standing: number;
  play: number | null;
  offline: number | null;
  power: number | null;
  kills: number | null;
  duel: number | null;
  events: number | null;
}

function toRow(member: JudgedMember): Row {
  const { activity, judged } = member;
  return {
    member,
    name: activity.current_name ?? String(activity.game_uid),
    standing: STANDINGS.indexOf(judged.standing),
    play: pct(judged.play),
    offline: judged.hoursOffline,
    power:
      activity.power_first === null || activity.power_last === null
        ? null
        : activity.power_last - activity.power_first,
    kills: activity.kills_gained,
    duel: pct(judged.duel),
    events: pct(judged.events),
  };
}

function ShareCell({ share, low, title }: { share: Share | null; low: boolean; title: string }) {
  if (share === null || share.of === 0) {
    return <td className="num muted">—</td>;
  }
  return (
    <td className={`num ${low ? 'growth-down' : ''}`} title={title}>
      <span className="figure-bar">
        {share.done}/{share.of}
        <BarCell low={low} max={share.of} value={share.done} />
      </span>
    </td>
  );
}

function signed(value: number): string {
  if (value === 0) return '0';
  return `${value > 0 ? '+' : '−'}${figure.format(Math.abs(value))}`;
}

export function ActiveMembers({ now }: { now: Date }) {
  const t = useT();
  const [days, setDays] = useState<WindowDays>(14);
  const [shown, setShown] = useState<Standing | 'all'>('all');
  const [sort, setSort] = useState<SortState>({ key: 'standing', direction: 'asc' });
  const [copied, setCopied] = useState(false);
  const range = useMemo(() => activityWindow(now, days), [now, days]);

  // Keyed by the window's whole days, not by the instant it runs to: each fetch
  // asks up to its own moment and says which (`asOf`), so a refresh sees the
  // sweeps since the page opened.
  const activity = useQuery({
    queryKey: ['member-activity', range.from, range.eventsTo],
    queryFn: () => fetchActivity(range.from),
    staleTime: STALE_TIME,
  });
  const asOf = activity.data ? new Date(activity.data.asOf) : now;
  // The report's own call, over whole game days only, without the bars: only
  // the days scored are read here, never the days over a bar.
  const participation = useQuery({
    queryKey: ['participation', range.from, range.eventsTo, null, null],
    queryFn: () => fetchParticipation(range.from, range.eventsTo),
    staleTime: STALE_TIME,
  });

  // The participation report is the heavy call (a Capital Clash day reads the
  // map). If it fails, the standings still stand on play and last online, and
  // the screen says the duel and events are missing rather than showing nothing.
  const eventsFailed = participation.error !== null;
  const members = useMemo(
    () =>
      activity.data && (participation.data || eventsFailed)
        ? judgeAll(activity.data.rows, participation.data ?? [], new Date(activity.data.asOf))
        : [],
    [activity.data, participation.data, eventsFailed],
  );
  const counts = countByStanding(members);
  const rows = sortRows(
    members.filter((member) => shown === 'all' || member.judged.standing === shown).map(toRow),
    [sort, { key: 'name', direction: 'asc' }],
  );
  const pending = activity.isPending || (participation.isPending && !eventsFailed);
  const error = activity.error;

  async function copy() {
    try {
      await navigator.clipboard.writeText(namesOf(rows.map((row) => row.member)));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  function onSort(key: string) {
    setSort(nextSort(sort, key));
  }

  return (
    <div className="panel participation-board">
      <div className="row">
        <Tabs
          label={t('Window')}
          items={WINDOW_DAYS.map((count) => ({
            id: count,
            label: t('Last {days} days', { days: count }),
          }))}
          value={days}
          onChange={(chosen) => {
            setDays(chosen);
            setCopied(false);
          }}
        />
        <span className="subtle">{t('{from} to now', { from: range.from.slice(0, 10) })}</span>
      </div>

      {pending && <p className="empty loading">{t('Loading…')}</p>}
      {error && (
        <p className="error">{t('Could not load activity: {error}', { error: error.message })}</p>
      )}
      {!pending && !error && members.length === 0 && (
        <p className="empty">{t('Nobody is on the roster for this alliance yet.')}</p>
      )}
      {eventsFailed && members.length > 0 && (
        <p className="error">
          {t(
            'Duel days and events could not be loaded ({error}), so these standings rest on days played and last online alone.',
            { error: participation.error?.message ?? '' },
          )}
        </p>
      )}

      {members.length > 0 && (
        <>
          <div className="row">
            <Tabs
              label={t('Standing')}
              items={[
                { id: 'all' as const, label: `${t('All')} ${members.length}` },
                ...STANDINGS.filter((standing) => counts[standing] > 0).map((standing) => ({
                  id: standing,
                  label: `${standingLabel(standing, t)} ${counts[standing]}`,
                })),
              ]}
              value={shown}
              onChange={(chosen) => {
                setShown(chosen);
                setCopied(false);
              }}
            />
            <button type="button" onClick={() => void copy()} disabled={rows.length === 0}>
              {copied ? t('Copied') : t('Copy {count} names', { count: rows.length })}
            </button>
          </div>

          <div className="table-wrap">
            <table className="compact">
              <thead>
                <tr>
                  <SortableTh className="label" onSort={onSort} sort={sort} sortKey="name">
                    {t('Member')}
                  </SortableTh>
                  <SortableTh onSort={onSort} sort={sort} sortKey="standing">
                    {t('Standing')}
                  </SortableTh>
                  <SortableTh numeric onSort={onSort} sort={sort} sortKey="play">
                    {t('Days played')}
                  </SortableTh>
                  <SortableTh numeric onSort={onSort} sort={sort} sortKey="offline">
                    {t('Last online')}
                  </SortableTh>
                  <SortableTh numeric onSort={onSort} sort={sort} sortKey="power">
                    {t('Power change')}
                  </SortableTh>
                  <SortableTh numeric onSort={onSort} sort={sort} sortKey="kills">
                    {t('Kills gained')}
                  </SortableTh>
                  <SortableTh numeric onSort={onSort} sort={sort} sortKey="duel">
                    {t('Duel days')}
                  </SortableTh>
                  <SortableTh numeric onSort={onSort} sort={sort} sortKey="events">
                    {t('Events')}
                  </SortableTh>
                  <th>{t('Why')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ member, name, power }) => {
                  const { activity: a, judged } = member;
                  return (
                    <tr key={a.player_id}>
                      <td className="label">
                        <a href={`#/player/${a.player_id}`}>{name}</a>
                      </td>
                      <td>
                        <span className={STANDING_CLASS[judged.standing]}>
                          {standingLabel(judged.standing, t)}
                        </span>
                      </td>
                      <ShareCell
                        low={(pct(judged.play) ?? 1) < RULES.playActive}
                        share={judged.play}
                        title={t(
                          'Played across {played} of the {steps} steps between days seen on the roster. Power or kills moved on {moved}; online for {online}.',
                          {
                            played: a.steps_played,
                            steps: a.steps,
                            moved: a.steps_moved,
                            online: a.steps_online,
                          },
                        )}
                      />
                      <td className="num">
                        {a.last_online_at === null ? (
                          <span className="muted">—</span>
                        ) : (
                          formatAge(a.last_online_at, asOf, t)
                        )}
                      </td>
                      <td
                        className={`num ${power !== null && power < 0 ? 'growth-down' : ''}`}
                        title={t(
                          'Rose on {rose} steps and fell on {fell}. Largest fall in one step: {fall}.',
                          {
                            rose: a.power_rose,
                            fell: a.power_fell,
                            fall: a.largest_fall === null ? '—' : figure.format(a.largest_fall),
                          },
                        )}
                      >
                        {power === null ? <span className="muted">—</span> : signed(power)}
                        <span className="muted participation-sub">
                          ▲{a.power_rose} ▼{a.power_fell}
                        </span>
                      </td>
                      <td className="num">
                        {a.kills_gained === null ? (
                          <span className="muted">—</span>
                        ) : (
                          figure.format(a.kills_gained)
                        )}
                      </td>
                      <ShareCell
                        low={(pct(judged.duel) ?? 1) < RULES.duelActive}
                        share={judged.duel}
                        title={t('Scored on {scored} of the {read} days the duel board was read.', {
                          scored: judged.duel?.done ?? 0,
                          read: judged.duel?.of ?? 0,
                        })}
                      />
                      <ShareCell
                        low={(pct(judged.events) ?? 1) < RULES.eventsCore}
                        share={judged.events}
                        title={t(
                          'Took part in {done} of the {of} event days or battles they were expected at: Black Gold, Frankie, Capital Clash and the other events on the report.',
                          { done: judged.events?.done ?? 0, of: judged.events?.of ?? 0 },
                        )}
                      />
                      <td className="subtle">
                        {judged.reasons.map((reason) => reasonLabel(reason, t)).join(', ')}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      <Explain>
        <p className="note">
          {t(
            'A day played is a step between two days the member was seen on the roster across which their power or kills changed, up or down, while they were online. Power falls when troops die or go to the hospital on a kill day, and that counts; power that fell while the member stayed offline is their city being hit, and does not. Duel days and events count whole game days up to today; power and last online run to the latest sweep.',
          )}
        </p>
        <p className="note">
          {t(
            'Core: played on {core_play}% of steps, online within {core_hours} hours, scored on {core_duel}% of duel days and took part in half the events they were expected at. Active: plays regularly but misses one of those. Low: played on under {active_play}% of steps, offline for {active_hours} hours, or scored on under {active_duel}% of duel days. Dormant: played on under {dormant_play}% of steps, or offline for a week. Not enough data: seen on the roster on fewer than four days.',
            {
              core_play: Math.round(RULES.playCore * 100),
              core_hours: RULES.onlineCoreHours,
              core_duel: Math.round(RULES.duelCore * 100),
              active_play: Math.round(RULES.playActive * 100),
              active_hours: RULES.onlineActiveHours,
              active_duel: Math.round(RULES.duelActive * 100),
              dormant_play: Math.round(RULES.playDormant * 100),
            },
          )}
        </p>
      </Explain>
    </div>
  );
}
