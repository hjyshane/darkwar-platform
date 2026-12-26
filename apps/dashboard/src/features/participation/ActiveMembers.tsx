// Who to count on when planning an event (2026-12-10): every current member
// with a standing — core, active, low, dormant — and the figures behind it.
// Officers only: the roster history it reads is theirs (0066, 0381).
//
// The verdict is activity.ts's; this screen only shows it, says why, and lets
// an officer narrow it — by standing, in-game rank, reason, Capital Clash
// hours, Soul Stone war, Soul Stone war hours and name, any of them together —
// sort it two ways, and copy the names shown into chat.

import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Explain } from '../../components/Explain';
import { SortableTh } from '../../components/SortableTh';
import { TableSearch } from '../../components/TableSearch';
import { BarCell } from '../../components/ui/BarCell';
import { Tabs } from '../../components/ui/Tabs';
import { compactNumber } from '../../lib/compactNumber';
import { formatAge } from '../../lib/freshness';
import { useT } from '../../lib/i18n';
import type { Translate } from '../../lib/i18n/core';
import { type SortState, nextSortKeys, sortRows } from '../../lib/tableControls';
import { ChipGroup, SortControls, WarStartPicker } from './ActiveMembersControls';
import {
  CLASH_FITS,
  type ClashFit,
  type JudgedMember,
  type MemberFilter,
  NO_FILTER,
  REASONS,
  RULES,
  type Reason,
  SOUL_STONE_KEYS,
  STANDINGS,
  type Share,
  type SoulStoneKey,
  type Standing,
  WINDOW_DAYS,
  type WindowDays,
  activityWindow,
  clashOftenDays,
  facetCounts,
  fetchActivity,
  fetchOnlineHours,
  filterMembers,
  isFiltered,
  judgeAll,
  namesOf,
  oftenByStart,
  rankKey,
  rankKeysOf,
  soulStoneKey,
  toggled,
} from './activity';
import { fetchParticipation } from './data';
import { fetchWarStarts, startLabel } from './warStarts';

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

function clashLabel(fit: ClashFit, t: Translate): string {
  switch (fit) {
    case 'often':
      return t('[clash] Often');
    case 'sometimes':
      return t('[clash] Sometimes');
    case 'never':
      return t('[clash] Never');
    case 'none':
      return t('Not seen online');
  }
}

function soulStoneLabel(key: SoulStoneKey, t: Translate): string {
  switch (key) {
    case 'fought':
      return t('Fought');
    case 'missed':
      return t('Did not fight');
    case 'none':
      return t('No war');
  }
}

function pct(share: Share | null): number | null {
  return share === null || share.of === 0 ? null : share.done / share.of;
}

/** Flat figures to sort by; a missing one sorts last either way (tableControls).
 *
 * Every figure runs so that BIGGER IS BETTER, because a header's first click
 * sorts descending (tableControls: "who is top"): standing is core = highest,
 * rank is R5 = highest, last online is the instant, so most recent is highest. */
interface Row {
  member: JudgedMember;
  name: string;
  standing: number;
  rank: number | null;
  play: number | null;
  lastOnline: number | null;
  power: number | null;
  kills: number | null;
  duel: number | null;
  events: number | null;
  /** Days seen online in the clash hours; null when not known. */
  clash: number | null;
  soulStone: number | null;
  /** Days seen online around the chosen Soul Stone war start. */
  war: number | null;
}

type SortKey = Exclude<keyof Row, 'member'>;

/** The sort choices offered in the controls, in the table's column order. */
const SORT_KEYS: readonly SortKey[] = [
  'name',
  'rank',
  'standing',
  'play',
  'lastOnline',
  'power',
  'kills',
  'duel',
  'events',
  'clash',
  'soulStone',
  'war',
];

function sortLabel(key: SortKey, t: Translate): string {
  switch (key) {
    case 'name':
      return t('Member');
    case 'rank':
      return t('[activity] Rank');
    case 'standing':
      return t('Standing');
    case 'play':
      return t('Days played');
    case 'lastOnline':
      return t('Last online');
    case 'power':
      return t('Power change');
    case 'kills':
      return t('Kills gained');
    case 'duel':
      return t('Duel days');
    case 'events':
      return t('Events');
    case 'clash':
      return t('Capital Clash hours');
    case 'soulStone':
      return t('Soul Stone war');
    case 'war':
      return t('Soul Stone war hours');
  }
}

/** Core and R5 first, before anything is clicked: the shape of a plan. */
const DEFAULT_SORT: SortState[] = [
  { key: 'standing', direction: 'desc' },
  { key: 'rank', direction: 'desc' },
];

function rankLabel(key: string, t: Translate): string {
  return key === 'none' ? t('No rank') : key;
}

function toRow(member: JudgedMember): Row {
  const { activity, judged, clash, war } = member;
  return {
    member,
    name: activity.current_name ?? String(activity.game_uid),
    standing: STANDINGS.length - 1 - STANDINGS.indexOf(judged.standing),
    rank: activity.member_rank,
    play: pct(judged.play),
    lastOnline: activity.last_online_at === null ? null : Date.parse(activity.last_online_at),
    power:
      activity.power_first === null || activity.power_last === null
        ? null
        : activity.power_last - activity.power_first,
    kills: activity.kills_gained,
    duel: pct(judged.duel),
    events: pct(judged.events),
    clash: clash === null || clash.fit === 'none' ? null : clash.days,
    soulStone: pct(member.soulStone),
    war: war === null || war.fit === 'none' ? null : war.days,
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
  const [filter, setFilter] = useState<MemberFilter>(NO_FILTER);
  const [sort, setSort] = useState<SortState[]>(DEFAULT_SORT);
  const [copied, setCopied] = useState(false);
  // The war start chosen; null until an officer picks one, which means the
  // start of this alliance's last war.
  const [warChoice, setWarChoice] = useState<number | null>(null);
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
  // Whole game days, like the events: a fit judged on today's first hours
  // would move through the day.
  const hours = useQuery({
    queryKey: ['member-online-hours', range.from, range.eventsTo],
    queryFn: () => fetchOnlineHours(range.from, range.eventsTo),
    staleTime: STALE_TIME,
  });
  // The war's starts (0388). Like the hours, only a column: if they cannot be
  // read the rest of the screen stands.
  const warStarts = useQuery({
    queryKey: ['furnace-fury-war-starts'],
    queryFn: () => fetchWarStarts(now),
    staleTime: STALE_TIME,
  });
  const starts = useMemo(() => warStarts.data?.starts ?? [], [warStarts.data]);
  const warStart =
    warChoice !== null && starts.includes(warChoice)
      ? warChoice
      : (warStarts.data?.last ?? starts[0] ?? null);

  // The participation report is the heavy call (a Capital Clash day reads the
  // map). If it fails, the standings still stand on play and last online, and
  // the screen says the duel and events are missing rather than showing nothing.
  const eventsFailed = participation.error !== null;
  // The hours only add a column: without them (0389 not pushed yet, or the
  // read failed) the standings stand and the column says it does not know.
  const hoursFailed = hours.error !== null;
  const members = useMemo(
    () =>
      activity.data && (participation.data || eventsFailed) && (hours.data || hoursFailed)
        ? judgeAll(
            activity.data.rows,
            participation.data ?? [],
            new Date(activity.data.asOf),
            hours.data ?? null,
            days,
            warStart,
          )
        : [],
    [activity.data, participation.data, eventsFailed, hours.data, hoursFailed, days, warStart],
  );
  const oftenAt = useMemo(
    () => (hours.data ? oftenByStart(hours.data, days, starts) : new Map<number, number>()),
    [hours.data, days, starts],
  );
  const counts = facetCounts(members, filter);
  // The chips are the values the WHOLE list has, so narrowing never removes one.
  const standingsPresent = STANDINGS.filter((standing) =>
    members.some((member) => member.judged.standing === standing),
  );
  const ranksPresent = rankKeysOf(members);
  const reasonsPresent = REASONS.filter((reason) =>
    members.some((member) => member.judged.reasons.includes(reason)),
  );
  // Offered only when there is something to tell apart: hours that were read,
  // a war that was held.
  const clashPresent = CLASH_FITS.filter((fit) =>
    members.some((member) => member.clash !== null && member.clash.fit === fit),
  );
  const soulStonePresent = members.some((member) => member.soulStone !== null)
    ? SOUL_STONE_KEYS.filter((key) =>
        members.some((member) => soulStoneKey(member.soulStone) === key),
      )
    : [];
  const warPresent = CLASH_FITS.filter((fit) =>
    members.some((member) => member.war !== null && member.war.fit === fit),
  );
  const rows = sortRows(filterMembers(members, filter).map(toRow), [
    ...sort,
    { key: 'name', direction: 'asc' },
  ]);
  const pending =
    activity.isPending ||
    (participation.isPending && !eventsFailed) ||
    (hours.isPending && !hoursFailed);
  const error = activity.error;

  function narrow(next: MemberFilter) {
    setFilter(next);
    setCopied(false);
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(namesOf(rows.map((row) => row.member)));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  function onSort(key: string, additive: boolean) {
    setSort(nextSortKeys(sort, key, additive));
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
        <p className="error" role="alert">
          {t('Could not load activity: {error}', { error: error.message })}
        </p>
      )}
      {!pending && !error && members.length === 0 && (
        <p className="empty">{t('Nobody is on the roster for this alliance yet.')}</p>
      )}
      {eventsFailed && members.length > 0 && (
        <p className="error" role="alert">
          {t(
            'Duel days and events could not be loaded ({error}), so these standings rest on days played and last online alone.',
            { error: participation.error?.message ?? '' },
          )}
        </p>
      )}
      {hoursFailed && members.length > 0 && (
        <p className="error" role="alert">
          {t('The hours members are online could not be loaded ({error}).', {
            error: hours.error?.message ?? '',
          })}
        </p>
      )}
      {warStarts.error !== null && members.length > 0 && (
        <p className="error" role="alert">
          {t("The Soul Stone war's start times could not be loaded ({error}).", {
            error: warStarts.error.message,
          })}
        </p>
      )}
      {warStarts.data && starts.length === 0 && members.length > 0 && (
        <p className="subtle">
          {t('No Soul Stone war start is recorded yet, so the war hours column is empty.')}
        </p>
      )}

      {members.length > 0 && (
        <>
          <TableSearch
            filtered={isFiltered(filter)}
            label={t('Search members')}
            onChange={(query) => narrow({ ...filter, query })}
            shown={rows.length}
            total={members.length}
            unit={t('members')}
            value={filter.query}
          >
            <button type="button" onClick={() => void copy()} disabled={rows.length === 0}>
              {copied ? t('Copied') : t('Copy {count} names', { count: rows.length })}
            </button>
            {isFiltered(filter) && (
              <button type="button" onClick={() => narrow(NO_FILTER)}>
                {t('Clear filters')}
              </button>
            )}
          </TableSearch>

          <div className="activity-filters">
            <ChipGroup
              chosen={filter.standings}
              counts={counts.standings}
              label={t('Standing')}
              name={(standing: Standing) => standingLabel(standing, t)}
              onToggle={(standing) =>
                narrow({ ...filter, standings: toggled(filter.standings, standing) })
              }
              options={standingsPresent}
            />
            <ChipGroup
              chosen={filter.ranks}
              counts={counts.ranks}
              label={t('[activity] Rank')}
              name={(key: string) => rankLabel(key, t)}
              onToggle={(key) => narrow({ ...filter, ranks: toggled(filter.ranks, key) })}
              options={ranksPresent}
            />
            {reasonsPresent.length > 0 && (
              <ChipGroup
                chosen={filter.reasons}
                counts={counts.reasons}
                label={t('Why')}
                name={(reason: Reason) => reasonLabel(reason, t)}
                onToggle={(reason) =>
                  narrow({ ...filter, reasons: toggled(filter.reasons, reason) })
                }
                options={reasonsPresent}
              />
            )}
            {clashPresent.length > 0 && (
              <ChipGroup
                chosen={filter.clash}
                counts={counts.clash}
                label={t('Capital Clash hours')}
                name={(fit: ClashFit) => clashLabel(fit, t)}
                onToggle={(fit) => narrow({ ...filter, clash: toggled(filter.clash, fit) })}
                options={clashPresent}
              />
            )}
            {soulStonePresent.length > 0 && (
              <ChipGroup
                chosen={filter.soulStone}
                counts={counts.soulStone}
                label={t('Soul Stone war')}
                name={(key: SoulStoneKey) => soulStoneLabel(key, t)}
                onToggle={(key) => narrow({ ...filter, soulStone: toggled(filter.soulStone, key) })}
                options={soulStonePresent}
              />
            )}
            {warStart !== null && hours.data && (
              <WarStartPicker
                chosen={warStart}
                last={warStarts.data?.last ?? null}
                often={oftenAt}
                onChoose={(start) => {
                  setWarChoice(start);
                  setCopied(false);
                }}
                starts={starts}
              />
            )}
            {warPresent.length > 0 && (
              <ChipGroup
                chosen={filter.war}
                counts={counts.war}
                label={t('Soul Stone war hours')}
                name={(fit: ClashFit) => clashLabel(fit, t)}
                onToggle={(fit) => narrow({ ...filter, war: toggled(filter.war, fit) })}
                options={warPresent}
              />
            )}
          </div>

          <SortControls
            keys={SORT_KEYS}
            label={(key) => sortLabel(key, t)}
            onChange={setSort}
            sort={sort}
          />

          {rows.length === 0 && <p className="empty">{t('No member matches these filters.')}</p>}

          {rows.length > 0 && (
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
                    <SortableTh onSort={onSort} sort={sort} sortKey="standing">
                      {t('Standing')}
                    </SortableTh>
                    <SortableTh numeric onSort={onSort} sort={sort} sortKey="play">
                      {t('Days played')}
                    </SortableTh>
                    <SortableTh numeric onSort={onSort} sort={sort} sortKey="lastOnline">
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
                    <SortableTh numeric onSort={onSort} sort={sort} sortKey="clash">
                      {t('Capital Clash hours')}
                    </SortableTh>
                    <SortableTh numeric onSort={onSort} sort={sort} sortKey="soulStone">
                      {t('Soul Stone war')}
                    </SortableTh>
                    <SortableTh numeric onSort={onSort} sort={sort} sortKey="war">
                      {t('Soul Stone war hours')}
                    </SortableTh>
                    <th>{t('Why')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ member, name, power }) => {
                    const { activity: a, judged, clash, soulStone, war } = member;
                    return (
                      <tr key={a.player_id}>
                        <td className="label">
                          <a href={`#/player/${a.player_id}`}>{name}</a>
                        </td>
                        <td className={a.member_rank === null ? 'muted' : undefined}>
                          {a.member_rank === null ? '—' : rankKey(a.member_rank)}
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
                          title={t(
                            'Scored on {scored} of the {read} days the duel board was read.',
                            {
                              scored: judged.duel?.done ?? 0,
                              read: judged.duel?.of ?? 0,
                            },
                          )}
                        />
                        <ShareCell
                          low={(pct(judged.events) ?? 1) < RULES.eventsCore}
                          share={judged.events}
                          title={t(
                            'Took part in {done} of the {of} event days or battles they were expected at: Black Gold, Frankie, Capital Clash and the other events on the report.',
                            { done: judged.events?.done ?? 0, of: judged.events?.of ?? 0 },
                          )}
                        />
                        <ShareCell
                          low={clash !== null && clash.fit !== 'often'}
                          share={
                            clash === null || clash.fit === 'none'
                              ? null
                              : { done: clash.days, of: clash.of }
                          }
                          title={t(
                            'Seen online between 13:00 and 16:00 UTC, the hour before Capital Clash and the battle, on {days} of the last {of} days; seen online at all on {seen}.',
                            { days: clash?.days ?? 0, of: clash?.of ?? 0, seen: clash?.seen ?? 0 },
                          )}
                        />
                        <ShareCell
                          low={soulStone !== null && soulStone.done === 0}
                          share={soulStone}
                          title={t(
                            'Fought in {done} of the {of} Soul Stone wars held for this alliance in the range.',
                            { done: soulStone?.done ?? 0, of: soulStone?.of ?? 0 },
                          )}
                        />
                        <ShareCell
                          low={war !== null && war.fit !== 'often'}
                          share={
                            war === null || war.fit === 'none'
                              ? null
                              : { done: war.days, of: war.of }
                          }
                          title={t(
                            'Seen online between {from} and {to} UTC, the hour before a Soul Stone war at {start}, the battle and the hour after it, on {days} of the last {of} days; seen online at all on {seen}.',
                            {
                              from: warStart === null ? '—' : startLabel((warStart + 23) % 24),
                              to: warStart === null ? '—' : startLabel((warStart + 2) % 24),
                              start: warStart === null ? '—' : startLabel(warStart),
                              days: war?.days ?? 0,
                              of: war?.of ?? 0,
                              seen: war?.seen ?? 0,
                            },
                          )}
                        />
                        <td className="subtle activity-why">
                          {judged.reasons.map((reason) => reasonLabel(reason, t)).join(', ')}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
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
        <p className="note">
          {t(
            'Capital Clash hours: the days a member was seen online between 13:00 and 16:00 UTC, the hour before Capital Clash starts and the battle itself. Seen online means online when the roster was swept, or logging off in that hour, so a member may play then more often than this shows. Often is {often} days or more of these {days}. At the clashes on 10-17 and 11-14, no member in the weaker half by power seen in those hours on fewer than three days of the fortnight before took part.',
            { often: clashOftenDays(days), days },
          )}
        </p>
        <p className="note">
          {t(
            "Soul Stone war: the wars a member fought, from the war's member board (Furnace Fury on the participation report). A week with no board read for this alliance, such as a war both sides agreed not to fight, is not counted.",
          )}
        </p>
        <p className="note">
          {t(
            "Soul Stone war hours: the days a member was seen online from the hour before the chosen war start to the hour after the battle, counted like Capital Clash hours. Wars start at different times, so pick a start above; each shows how many members are often online around it, and it opens on this alliance's last war. At the wars on 12-08, of the members seen around that war's start on three days or more of the fortnight before, three in four fought, against one in six (CBFW) and about half (ACE) of the rest; their hours around the other starts told nothing apart.",
          )}
        </p>
      </Explain>
    </div>
  );
}
