// Trade Shop war teams (owner, 2026-12-11). Every member says which wars they
// cannot make and reads the live plan: their team, their spot, its coordinate.
// Planners (hive.plan) build the plans: who is usually online at the war's
// hour, i5 leaders, the strongest on the expedition, and each base's spot on
// the sealing ring or the outer ring round the shop (geometry.ts).

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Explain } from '../../components/Explain';
import { PlanDeletedNotice } from '../../components/PlanDeletedNotice';
import { SortableTh } from '../../components/SortableTh';
import { TableSearch } from '../../components/TableSearch';
import { Tabs } from '../../components/ui/Tabs';
import { compactNumber } from '../../lib/compactNumber';
import { type Translate, useT } from '../../lib/i18n';
import { isAllowed, usePermissions } from '../../lib/permissions';
import { shareCoordinate } from '../../lib/shareCoordinate';
import {
  type SortState,
  nextSort,
  nextSortKeys,
  searchRows,
  sortRows,
} from '../../lib/tableControls';
import { TILE_H, TILE_W } from '../../lib/tileShape';
import { SERVER_ZONE, zonedDayKey } from '../../lib/timezone';
import { mayDropEdits, useLeaveGuard } from '../../lib/useLeaveGuard';
import { useActiveAlliance } from '../../lib/useMyAlliances';
import { useSession } from '../../lib/useSession';
import { useShownPlan } from '../../lib/useShownPlan';
import { PlanDeletedError, StaleSaveError, draftStatus } from '../hive/hiveSafety';
import { type MyPlayer, fetchMyPlayers } from '../siegeSim/data';
import {
  type Absence,
  type PlanDetail,
  type WarPlan,
  createPlan,
  deletePlan,
  makeLive,
  restorePlan,
  savePlan,
  setAbsence,
  useAbsences,
  useCandidates,
  usePlanDetail,
  usePlans,
} from './data';
import { SPOTS, type Spot, spotAt, spotCoordinate } from './geometry';
import {
  MEMBER_SORT,
  type MemberFilter,
  NO_MEMBER_FILTER,
  chipsOn,
  filterMembers,
  memberRows,
  tierCounts,
  tierScore,
  toggleTier,
} from './memberTable';
import { SHOPS, shopNumberAt } from './shops';
import {
  type Candidate,
  type Draft,
  LEVELS,
  type Level,
  type Seat,
  TIER_ORDER,
  type TeamDraft,
  type Tier,
  addTeam,
  autoBuild,
  coveredDates,
  isI5,
  isUnsaved,
  moveSeat,
  payloadOf,
  problemsOf,
  removeTeam,
  seatsOf,
  setLeader,
  setSpot,
  teamTotals,
  tiersOf,
  upcomingWars,
  updateTeam,
  usualTeams,
  warDatesOf,
} from './tradeShop';
import './tradeShop.css';

const compact = compactNumber(1);
/** An arena reading older than this is probably below the member's power now. */
const STALE_ARENA_DAYS = 14;

function gameToday(): string {
  return zonedDayKey(new Date().toISOString(), SERVER_ZONE);
}

function levelLabel(level: Level, t: Translate): string {
  if (level === 1) return t('Level 1 · Monday');
  if (level === 2) return t('Level 2 · Wednesday');
  return t('Level 3 · Friday');
}

function tierLabel(tier: Tier, t: Translate): string {
  switch (tier) {
    case 'always':
      return t('◎ Almost always');
    case 'often':
      return t('○ Often');
    case 'sometimes':
      return t('△ Sometimes');
    case 'new':
      return t('New member');
    case 'unknown':
      return t('Unknown');
    default:
      return t('× Rarely');
  }
}

function spotLabel(spot: Spot | null, t: Translate): string {
  if (spot === null) return t('Standing by');
  return spot.ring === 'inner'
    ? t('Inner {number}', { number: spot.number })
    : t('Outer {number}', { number: spot.number });
}

function teamTitle(team: TeamDraft, index: number, t: Translate): string {
  const base = t('Team {number} · #{server}', { number: index + 1, server: team.serverId });
  return team.label.trim() === '' ? base : `${base} · ${team.label.trim()}`;
}

/** Leader first, then by spot in fill order, standing by last. */
function ordered(seats: readonly Seat[]): Seat[] {
  const at = (s: Seat) => {
    const i = SPOTS.findIndex((p) => p.x === s.dx && p.y === s.dy);
    return i === -1 ? SPOTS.length : i;
  };
  return [...seats].sort((a, b) => Number(b.isLeader) - Number(a.isLeader) || at(a) - at(b));
}

/** The team's shop as the game would take it, with our number for it when it
 * is one of this level's: "Shop 2 · #570[X:537 Y:750]". */
function shopText(level: Level, team: TeamDraft, t: Translate): string {
  if (team.shopX === null || team.shopY === null) return t('shop not set');
  const at = shareCoordinate(team.serverId, { x: team.shopX, y: team.shopY });
  const number = shopNumberAt(level, team.shopX, team.shopY);
  return number === null ? at : `${t('Shop {number}', { number })} · ${at}`;
}

/** A team as lines to paste into game chat: the shop, then one tappable
 * coordinate per base, then who stands by. */
function teamText(
  level: Level,
  draft: Draft,
  index: number,
  nameOf: (id: string) => string,
  t: Translate,
): string {
  const team = draft.teams[index];
  if (!team) return '';
  const shop = shopText(level, team, t);
  const seats = ordered(seatsOf(draft, index));
  const placed = seats
    .filter((s) => s.dx !== null)
    .map((s) => {
      const at = spotCoordinate(team, s.dx, s.dy) ?? spotLabel(spotAt(s.dx, s.dy), t);
      return `${at} ${nameOf(s.playerId)}${s.isLeader ? ` (${t('Leader')})` : ''}`;
    });
  const standing = seats.filter((s) => s.dx === null).map((s) => nameOf(s.playerId));
  return [
    `${teamTitle(team, index, t)} — ${shop}`,
    ...placed,
    ...(standing.length > 0 ? [`${t('Standing by')}: ${standing.join(', ')}`] : []),
  ].join('\n');
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const t = useT();
  const [said, setSaid] = useState<string | null>(null);
  return (
    <button
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setSaid(t('Copied'));
        } catch {
          setSaid(t('Could not copy'));
        }
        setTimeout(() => setSaid(null), 2000);
      }}
      type="button"
    >
      {said ?? label}
    </button>
  );
}

/** The shop, its territory, and the 24 spots: who stands where. */
function TeamMap({
  seats,
  nameOf,
  highlight,
}: {
  seats: readonly Seat[];
  nameOf: (id: string) => string;
  highlight: ReadonlySet<string>;
}) {
  const t = useT();
  const reach = 12;
  const side = reach * 2 + 1;
  const holder = (spot: Spot) => seats.find((s) => s.dx === spot.x && s.dy === spot.y);
  return (
    <svg
      aria-label={t('Where each base stands round the shop')}
      className="tw-map"
      role="img"
      style={{ aspectRatio: `${side * TILE_W} / ${side * TILE_H}` }}
      viewBox={`${-reach * TILE_W} ${-reach * TILE_H} ${side * TILE_W} ${side * TILE_H}`}
    >
      <g transform={`scale(${TILE_W} ${TILE_H})`}>
        <rect className="territory" height={17} width={17} x={-8} y={-8} />
        <rect className="shop" height={5} width={5} x={-2} y={-2} />
        {SPOTS.map((spot) => {
          const seat = holder(spot);
          const classes = [
            'spot',
            seat ? 'taken' : '',
            seat?.isLeader ? 'leader' : '',
            seat && highlight.has(seat.playerId) ? 'mine' : '',
          ]
            .filter(Boolean)
            .join(' ');
          return (
            <rect
              className={classes}
              height={3}
              key={`${spot.x},${spot.y}`}
              width={3}
              x={spot.x - 1}
              y={spot.y - 1}
            >
              <title>
                {spotLabel(spot, t)}
                {seat ? ` — ${nameOf(seat.playerId)}` : ''}
              </title>
            </rect>
          );
        })}
      </g>
      {SPOTS.map((spot) => {
        const seat = holder(spot);
        if (!seat) return null;
        return (
          <text
            className={seat.isLeader ? 'leader' : undefined}
            dominantBaseline="central"
            fontSize={TILE_H * 0.9}
            key={`${spot.x},${spot.y}`}
            textAnchor="middle"
            x={(spot.x + 0.5) * TILE_W}
            y={(spot.y + 0.5) * TILE_H}
          >
            {nameOf(seat.playerId).slice(0, 6)}
          </text>
        );
      })}
    </svg>
  );
}

// ------------------------------------------------------------ my wars

function MyWars({
  today,
  players,
  absences,
}: {
  today: string;
  players: readonly MyPlayer[];
  absences: readonly Absence[];
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const wars = upcomingWars(today, 6);
  const toggle = useMutation({
    mutationFn: (v: { playerId: string; date: string; absent: boolean }) =>
      setAbsence(v.playerId, v.date, v.absent),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['tradeWar', 'absences'] }),
  });
  const isAbsent = (playerId: string, date: string) =>
    absences.some((a) => a.playerId === playerId && a.warDate === date);

  return (
    <div className="panel">
      <h3>{t("Wars you can't make")}</h3>
      {players.length === 0 ? (
        <p className="empty">
          {t('Link your account to a character to say which wars you cannot make.')}
        </p>
      ) : (
        <div className="table-wrap">
          <table className="compact">
            <thead>
              <tr>
                <th className="label" scope="col">
                  {t('War')}
                </th>
                {players.map((p) => (
                  <th key={p.playerId} scope="col">
                    {p.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {wars.map((war) => (
                <tr key={war.date}>
                  <th className="label" scope="row">
                    {war.date} · {levelLabel(war.level, t)}
                  </th>
                  {players.map((p) => (
                    <td key={p.playerId}>
                      <label>
                        <input
                          checked={isAbsent(p.playerId, war.date)}
                          disabled={toggle.isPending}
                          onChange={(event) =>
                            toggle.mutate({
                              playerId: p.playerId,
                              date: war.date,
                              absent: event.target.checked,
                            })
                          }
                          type="checkbox"
                        />{' '}
                        {t("Can't come")}
                      </label>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {toggle.error && (
        <p className="error" role="alert">
          {toggle.error.message}
        </p>
      )}
    </div>
  );
}

/** One small card per team — its leader, head count and power — that picks
 * which team the big card below shows. One team at a time keeps a seven-team
 * Monday from filling the page (owner, 2026-12-11). */
function TeamTabs({
  draft,
  value,
  onChange,
  nameOf,
  powerOf,
  mine,
}: {
  draft: Draft;
  value: number;
  onChange: (index: number) => void;
  nameOf: (id: string) => string;
  powerOf?: (id: string) => number | null;
  mine?: ReadonlySet<number>;
}) {
  const t = useT();
  return (
    <Tabs
      className="tw-team-tabs"
      items={draft.teams.map((team, index) => {
        const seats = seatsOf(draft, index);
        const leader = seats.find((s) => s.isLeader);
        const power = powerOf ? seats.reduce((sum, s) => sum + (powerOf(s.playerId) ?? 0), 0) : 0;
        return {
          id: index,
          className: mine?.has(index) ? 'mine' : undefined,
          label: (
            <>
              <strong>{teamTitle(team, index, t)}</strong>
              <small>{leader ? nameOf(leader.playerId) : t('No leader yet')}</small>
              <small>
                {t('{count} people', { count: seats.length })}
                {power > 0 ? ` · ${compact.format(power)}` : ''}
              </small>
            </>
          ),
        };
      })}
      label={t('Teams')}
      onChange={onChange}
      value={value}
    />
  );
}

// ------------------------------------------------------------ members

function PlanReadOnly({
  level,
  draft,
  nameOf,
  highlight,
}: {
  level: Level;
  draft: Draft;
  nameOf: (id: string) => string;
  highlight: ReadonlySet<string>;
}) {
  const t = useT();
  const mineTeams = new Set(
    draft.seats.filter((s) => highlight.has(s.playerId)).map((s) => s.team),
  );
  // The member's own team first; any other is a tap away.
  const [picked, setPicked] = useState(
    () => draft.seats.find((s) => highlight.has(s.playerId))?.team ?? 0,
  );
  const index = Math.max(0, Math.min(picked, draft.teams.length - 1));
  const team = draft.teams[index];
  if (!team) return null;
  const seats = ordered(seatsOf(draft, index));
  return (
    <>
      <TeamTabs draft={draft} mine={mineTeams} nameOf={nameOf} onChange={setPicked} value={index} />
      <article className={mineTeams.has(index) ? 'tw-team mine' : 'tw-team'}>
        <header>
          <strong>{teamTitle(team, index, t)}</strong>
          <span>{shopText(level, team, t)}</span>
        </header>
        <div className="tw-team-body">
          <TeamMap highlight={highlight} nameOf={nameOf} seats={seats} />
          <ul className="tw-seats">
            {seats.map((s) => (
              <li className={highlight.has(s.playerId) ? 'mine' : undefined} key={s.playerId}>
                {spotLabel(spotAt(s.dx, s.dy), t)} — {nameOf(s.playerId)}
                {s.isLeader && <span className="tw-badge">{t('Leader')}</span>}{' '}
                {spotCoordinate(team, s.dx, s.dy) !== null && (
                  <code>{spotCoordinate(team, s.dx, s.dy)}</code>
                )}
              </li>
            ))}
          </ul>
        </div>
        <div className="tw-toolbar">
          <CopyButton
            label={t('Copy coordinates')}
            text={teamText(level, draft, index, nameOf, t)}
          />
        </div>
      </article>
    </>
  );
}

function MemberView({
  allianceId,
  level,
  players,
}: {
  allianceId: string | null;
  level: Level;
  players: readonly MyPlayer[];
}) {
  const t = useT();
  const plans = usePlans(allianceId, level);
  const live = (plans.data ?? []).find((p) => p.isLive && p.deletedAt === null) ?? null;
  const detail = usePlanDetail(live?.planId ?? null);
  const myIds = useMemo(() => new Set(players.map((p) => p.playerId)), [players]);

  if (plans.isPending) return <p className="empty loading">{t('Loading…')}</p>;
  if (plans.error)
    return (
      <p className="error" role="alert">
        {t('Could not load plans: {error}', { error: plans.error.message })}
      </p>
    );
  if (live === null) {
    return (
      <p className="empty">
        {t(
          'No plan is live for this level yet. Officers build one before the war; your team and spot will appear here when they do.',
        )}
      </p>
    );
  }
  if (detail.isPending) return <p className="empty loading">{t('Loading…')}</p>;
  if (detail.error || !detail.data)
    return (
      <p className="error" role="alert">
        {t('Could not load the plan: {error}', { error: detail.error?.message ?? '' })}
      </p>
    );
  const { draft, names } = detail.data;
  const nameOf = (id: string) => names.get(id) ?? '?';
  const mine = draft.seats.filter((s) => myIds.has(s.playerId));
  return (
    <>
      <div className="tw-mine">
        <strong>{live.name}</strong>
        {players.length === 0 ? (
          <span>{t('Link your account to a character to see your spot.')}</span>
        ) : mine.length === 0 ? (
          <span>{t('You are not in this plan.')}</span>
        ) : (
          mine.map((s) => {
            const team = draft.teams[s.team];
            const at = team ? spotCoordinate(team, s.dx, s.dy) : null;
            return (
              <span key={s.playerId}>
                {t('{name}: {team}, {spot}', {
                  name: nameOf(s.playerId),
                  team: team ? teamTitle(team, s.team, t) : '?',
                  spot: spotLabel(spotAt(s.dx, s.dy), t),
                })}
                {s.isLeader && <span className="tw-badge">{t('Leader')}</span>}{' '}
                {at !== null && (
                  <>
                    <code>{at}</code> <CopyButton label={t('Copy')} text={at} />
                  </>
                )}
              </span>
            );
          })
        )}
      </div>
      <PlanReadOnly draft={draft} highlight={myIds} level={level} nameOf={nameOf} />
    </>
  );
}

// ------------------------------------------------------------ planners

function PlannerView({
  allianceId,
  level,
  homeServer,
  today,
  mayReadCandidates,
  absences,
}: {
  allianceId: string | null;
  level: Level;
  /** The alliance's own server; null until the alliance has loaded. */
  homeServer: number | null;
  today: string;
  mayReadCandidates: boolean;
  absences: readonly Absence[];
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const plans = usePlans(allianceId, level);
  const candidates = useCandidates(allianceId, mayReadCandidates);
  const [name, setName] = useState('');

  const { plan, kept, open, leave } = useShownPlan(plans.data ?? []);
  const deleted = (plans.data ?? []).filter((p) => p.deletedAt !== null);

  const create = useMutation({
    mutationFn: () =>
      createPlan(
        level,
        name.trim() === ''
          ? t('Level {level} plan {number}', { level, number: kept.length + 1 })
          : name.trim(),
      ),
    // Opened once the list has it: until then the plan on screen stays pinned.
    onSuccess: async (planId) => {
      setName('');
      await queryClient.invalidateQueries({ queryKey: ['tradeWar'] });
      open(planId);
    },
  });
  const restore = useMutation({
    mutationFn: restorePlan,
    onSuccess: async (_, planId) => {
      await queryClient.invalidateQueries({ queryKey: ['tradeWar'] });
      open(planId);
    },
  });

  if (plans.isPending) return <p className="empty loading">{t('Loading…')}</p>;
  // A refresh that fails takes nothing away: the editor below holds a draft.
  if (plans.error && plans.data === undefined)
    return (
      <p className="error" role="alert">
        {t('Could not load plans: {error}', { error: plans.error.message })}
      </p>
    );

  return (
    <>
      {plans.error && (
        <p className="error" role="alert">
          {t('Could not load plans: {error}', { error: plans.error.message })}
        </p>
      )}
      <div className="hive-picker">
        {plan !== null && (
          <label>
            <span>{t('Plan')}</span>
            <select
              onChange={(event) => {
                if (mayDropEdits()) open(event.target.value);
              }}
              value={plan.planId}
            >
              {kept.map((p) => (
                <option key={p.planId} value={p.planId}>
                  {p.name}
                  {p.isLive ? ` · ${t('live')}` : ''}
                </option>
              ))}
              {/* The plan on screen, though deleted: the picker says which. */}
              {plan.deletedAt !== null && (
                <option value={plan.planId}>
                  {plan.name} · {t('deleted')}
                </option>
              )}
            </select>
          </label>
        )}
        <label>
          <span>{t('New plan')}</span>
          <input
            onChange={(event) => setName(event.target.value)}
            placeholder={t('Name (optional)')}
            value={name}
          />
        </label>
        <button
          disabled={create.isPending}
          onClick={() => {
            if (mayDropEdits()) create.mutate();
          }}
          type="button"
        >
          {create.isPending ? t('Creating…') : t('Start a new plan')}
        </button>
      </div>
      {create.error && (
        <p className="error" role="alert">
          {create.error.message}
        </p>
      )}

      {!mayReadCandidates ? (
        <p className="note">
          {t(
            'Who is usually online is read for officers and admins only, so auto-build has nobody to place from this account.',
          )}
        </p>
      ) : candidates.error ? (
        <p className="error" role="alert">
          {t('Could not load the members: {error}', { error: candidates.error.message })}
        </p>
      ) : null}

      {plan === null ? (
        <p className="empty">{t('No plan for this level yet. Start one above.')}</p>
      ) : candidates.isPending && mayReadCandidates ? (
        <p className="empty loading">{t('Loading…')}</p>
      ) : (
        <>
          {plan.deletedAt !== null && (
            <PlanDeletedNotice
              error={restore.variables === plan.planId ? restore.error : null}
              name={plan.name}
              onRestore={() => restore.mutate(plan.planId)}
              restoring={restore.isPending}
            />
          )}
          {/* What opens takes the editor's place, and its edits. */}
          <div inert={create.isPending || restore.isPending}>
            <PlanEditor
              absences={absences}
              candidates={candidates.data ?? []}
              homeServer={homeServer}
              key={plan.planId}
              level={level}
              onDeleted={() => leave(plan.planId)}
              plan={plan}
              today={today}
            />
          </div>
        </>
      )}

      {deleted.length > 0 && (
        <details className="hive-new">
          <summary>{t('Recently deleted ({count})', { count: deleted.length })}</summary>
          <ul>
            {deleted.map((p) => (
              <li key={p.planId}>
                {p.name}{' '}
                <button
                  disabled={restore.isPending}
                  onClick={() => {
                    // The one on screen comes back under its draft.
                    if (p.planId === plan?.planId || mayDropEdits()) restore.mutate(p.planId);
                  }}
                  type="button"
                >
                  {t('Restore')}
                </button>
              </li>
            ))}
          </ul>
          {/* The plan on screen has its own notice, with its own error. */}
          {restore.error && !(plan?.deletedAt && restore.variables === plan.planId) && (
            <p className="error" role="alert">
              {restore.error.message}
            </p>
          )}
        </details>
      )}
    </>
  );
}

interface EditorProps {
  plan: WarPlan;
  level: Level;
  /** The alliance's own server; null until the alliance has loaded. */
  homeServer: number | null;
  today: string;
  candidates: readonly Candidate[];
  absences: readonly Absence[];
  onDeleted: () => void;
}

function PlanEditor(props: EditorProps) {
  const t = useT();
  const queryClient = useQueryClient();
  const detail = usePlanDetail(props.plan.planId);
  // The version the draft is built from: set from the first read, then moved
  // only by this planner's own save or by taking a newer one (as Black Gold).
  const [base, setBase] = useState<PlanDetail | null>(null);
  if (base === null && detail.data) setBase(detail.data);
  // DraftEditor remounts on every new version (its own save included), so
  // what the planner is looking at lives here: the war date the absences are
  // read for, and which team's card is open.
  const [warDate, setWarDate] = useState(
    () => warDatesOf(props.level, props.today, 3)[0] ?? props.today,
  );
  const [picked, setPicked] = useState(0);
  // Once there is a draft, no later read takes it away: not one that fails, and
  // not one without the plan.
  if (base === null) {
    if (detail.error)
      return (
        <p className="error" role="alert">
          {t('Could not load the plan: {error}', { error: detail.error.message })}
        </p>
      );
    if (detail.data === null) return <p className="empty">{t('This plan is no longer there.')}</p>;
    return <p className="empty loading">{t('Loading…')}</p>;
  }
  return (
    <>
      {detail.error && (
        <p className="error" role="alert">
          {t('Could not load the plan: {error}', { error: detail.error.message })}
        </p>
      )}
      <DraftEditor
        {...props}
        base={base}
        key={base.version}
        latestVersion={detail.data?.version ?? base.version}
        onPick={setPicked}
        onWarDate={setWarDate}
        picked={picked}
        warDate={warDate}
        onAdopt={() => {
          const fresh = queryClient.getQueryData<PlanDetail | null>([
            'tradeWar',
            'detail',
            props.plan.planId,
          ]);
          if (fresh) setBase(fresh);
        }}
        onSaved={(version, draft) => setBase({ version, draft, names: base.names })}
      />
    </>
  );
}

function DraftEditor({
  plan,
  level,
  homeServer,
  today,
  candidates,
  absences,
  onDeleted,
  base,
  latestVersion,
  onAdopt,
  onSaved,
  warDate,
  onWarDate: setWarDate,
  picked,
  onPick: setPicked,
}: EditorProps & {
  base: PlanDetail;
  latestVersion: number;
  onAdopt: () => void;
  onSaved: (version: number, draft: Draft) => void;
  warDate: string;
  onWarDate: (date: string) => void;
  /** The open team's index, kept by PlanEditor across saves. */
  picked: number;
  onPick: (index: number) => void;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Draft>(base.draft);
  const dates = warDatesOf(level, today, 3);
  const [confirm, setConfirm] = useState<'rebuild' | 'delete' | null>(null);
  const [filter, setFilter] = useState<MemberFilter>(NO_MEMBER_FILTER);
  const [sort, setSort] = useState<readonly SortState[]>(MEMBER_SORT);
  const onSort = (key: string, additive: boolean) => setSort(nextSortKeys(sort, key, additive));
  // The open team, clamped: removing a team moves the rest up.
  const shown = Math.max(0, Math.min(picked, draft.teams.length - 1));
  const unsaved = isUnsaved(draft, base.draft);
  useLeaveGuard(unsaved, t('Leave without saving? What you changed here will be lost.'));
  const status = draftStatus({ unsaved, baseVersion: base.version, boardVersion: latestVersion });
  useEffect(() => {
    if (status === 'behind') onAdopt();
  }, [status, onAdopt]);

  const byId = useMemo(() => new Map(candidates.map((c) => [c.playerId, c])), [candidates]);
  const tiers = useMemo(() => tiersOf(candidates), [candidates]);
  const covered = useMemo(() => coveredDates(candidates), [candidates]);
  const absent = useMemo(
    () => new Set(absences.filter((a) => a.warDate === warDate).map((a) => a.playerId)),
    [absences, warDate],
  );
  const nameOf = (id: string) => byId.get(id)?.name ?? base.names.get(id) ?? '?';
  const seatOf = new Map(draft.seats.map((s) => [s.playerId, s]));
  const problems = problemsOf(draft);
  const totals = teamTotals(draft, byId);

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['tradeWar'] });
  const save = useMutation({
    mutationFn: () =>
      savePlan({
        planId: plan.planId,
        version: base.version,
        name: plan.name,
        note: plan.note,
        payload: payloadOf(draft),
      }),
    onSuccess: (version) => {
      onSaved(version, draft);
      return invalidate();
    },
    // The list says that it is deleted, and offers it back.
    onError: (error) => {
      if (error instanceof PlanDeletedError) {
        return queryClient.invalidateQueries({ queryKey: ['tradeWar'] });
      }
    },
  });
  const deleted = plan.deletedAt !== null;
  const forgetSave = save.reset;
  useEffect(() => {
    if (deleted) forgetSave();
  }, [deleted, forgetSave]);
  const live = useMutation({ mutationFn: () => makeLive(plan.planId), onSuccess: invalidate });
  const remove = useMutation({
    mutationFn: () => deletePlan(plan.planId),
    onSuccess: () => {
      onDeleted();
      return invalidate();
    },
  });
  const toggleAbsent = useMutation({
    mutationFn: (v: { playerId: string; absent: boolean }) =>
      setAbsence(v.playerId, warDate, v.absent),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['tradeWar', 'absences'] }),
  });

  const rebuild = () => {
    if (homeServer === null) return;
    const teams = draft.teams.length === 0 ? usualTeams(level, homeServer) : draft.teams;
    setDraft({
      teams,
      seats: autoBuild({ teams, homeServer, candidates, tiers, absent }),
    });
    setConfirm(null);
  };

  const saveError = save.error;
  const allText = draft.teams.map((_, i) => teamText(level, draft, i, nameOf, t)).join('\n\n');
  const absentPlaced = draft.seats.filter((s) => absent.has(s.playerId));
  const leftPlaced =
    candidates.length === 0 ? [] : draft.seats.filter((s) => !byId.has(s.playerId));
  const allRows = memberRows({ candidates, tiers, covered, absent, seats: draft.seats });
  const rows = sortRows(filterMembers(allRows, filter), sort);
  const counts = tierCounts(allRows);
  const chip = (pressed: boolean, label: string, onClick: () => void, key?: string) => (
    <button
      aria-pressed={pressed}
      className="filter-chip"
      key={key}
      onClick={onClick}
      type="button"
    >
      {label}
    </button>
  );
  const staleBefore = new Date(Date.now() - STALE_ARENA_DAYS * 86_400_000).toISOString();

  return (
    // Saving starts the editor over from what was sent: an edit made meanwhile
    // would look saved, and not be.
    <div inert={save.isPending}>
      <p className="subtle">
        {plan.isLive
          ? t('Live — members are reading this plan.')
          : t('Draft — members do not see it.')}{' '}
        {t('Last changed by {name}.', { name: plan.editedByName ?? t('someone') })}
      </p>
      {status === 'conflict' && (
        <p className="error" role="alert">
          {t('Somebody else saved this plan while you were editing it.')}{' '}
          <button
            onClick={() => {
              if (mayDropEdits()) onAdopt();
            }}
            type="button"
          >
            {t('Load their version')}
          </button>
        </p>
      )}

      <div className="tw-toolbar">
        <label>
          {t('War date')}
          <select onChange={(event) => setWarDate(event.target.value)} value={warDate}>
            {dates.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>
        <span className="subtle">{t("{count} can't come", { count: absent.size })}</span>
        {draft.teams.length === 0 && (
          <button
            disabled={homeServer === null}
            onClick={() => {
              if (homeServer === null) return;
              setDraft({ ...draft, teams: usualTeams(level, homeServer) });
              setPicked(0);
            }}
            type="button"
          >
            {t('Use the usual teams')}
          </button>
        )}
        <button
          disabled={homeServer === null}
          onClick={() => {
            if (homeServer === null) return;
            setDraft(addTeam(draft, { serverId: homeServer, label: '', shopX: null, shopY: null }));
            setPicked(draft.teams.length);
          }}
          type="button"
        >
          {t('Add a team')}
        </button>
        {confirm === 'rebuild' ? (
          <>
            <span>{t('Replace everyone placed?')}</span>
            <button onClick={rebuild} type="button">
              {t('Yes, build again')}
            </button>
            <button onClick={() => setConfirm(null)} type="button">
              {t('Cancel')}
            </button>
          </>
        ) : (
          <button
            disabled={candidates.length === 0 || homeServer === null}
            onClick={() => (draft.seats.length > 0 ? setConfirm('rebuild') : rebuild())}
            type="button"
          >
            {t('Auto-build')}
          </button>
        )}
        <button
          disabled={!unsaved || save.isPending || deleted || problems.length > 0}
          onClick={() => save.mutate()}
          type="button"
        >
          {save.isPending ? t('Saving…') : t('Save')}
        </button>
        <button
          disabled={plan.isLive || unsaved || live.isPending || deleted}
          onClick={() => live.mutate()}
          title={unsaved ? t('Save first') : undefined}
          type="button"
        >
          {t('Make live')}
        </button>
        {draft.teams.length > 0 && <CopyButton label={t('Copy all coordinates')} text={allText} />}
        {confirm === 'delete' && !deleted ? (
          <>
            <span>{t('Delete this plan? It can be restored for 30 days.')}</span>
            {unsaved && <span>{t('Your unsaved edits will be lost.')}</span>}
            <button onClick={() => remove.mutate()} type="button">
              {t('Delete')}
            </button>
            <button onClick={() => setConfirm(null)} type="button">
              {t('Cancel')}
            </button>
          </>
        ) : (
          <button disabled={deleted} onClick={() => setConfirm('delete')} type="button">
            {t('Delete plan')}
          </button>
        )}
      </div>

      {problems.includes('half-shop') && (
        <p className="error" role="alert">
          {t('A shop needs both X and Y, or neither.')}
        </p>
      )}
      {problems.includes('no-server') && (
        <p className="error" role="alert">
          {t('Every team needs a server number.')}
        </p>
      )}
      {saveError instanceof StaleSaveError && (
        <p className="error" role="alert">
          {t('Somebody else saved this plan while you were editing it.')}
        </p>
      )}
      {saveError instanceof PlanDeletedError && (
        <p className="error" role="alert">
          {t('This plan was deleted while you were editing it.')}
        </p>
      )}
      {saveError &&
        !(saveError instanceof StaleSaveError) &&
        !(saveError instanceof PlanDeletedError) && (
          <p className="error" role="alert">
            {saveError.message}
          </p>
        )}
      {(live.error || remove.error) && (
        <p className="error" role="alert">
          {(live.error ?? remove.error)?.message}
        </p>
      )}
      {absentPlaced.length > 0 && (
        <p className="error" role="alert">
          {t("Placed but can't come on {date}: {names}", {
            date: warDate,
            names: absentPlaced.map((s) => nameOf(s.playerId)).join(', '),
          })}
        </p>
      )}
      {leftPlaced.length > 0 && (
        <p className="error" role="alert">
          {t('No longer in the alliance, so the save will be refused: {names}', {
            names: leftPlaced.map((s) => nameOf(s.playerId)).join(', '),
          })}
        </p>
      )}

      {draft.teams.length === 0 ? (
        <p className="empty">{t('No teams yet. Use the usual teams, add one, or auto-build.')}</p>
      ) : (
        <>
          <TeamTabs
            draft={draft}
            nameOf={nameOf}
            onChange={setPicked}
            powerOf={(id) => byId.get(id)?.arenaPower ?? null}
            value={shown}
          />
          {draft.teams[shown] && (
            <TeamEditor
              byId={byId}
              draft={draft}
              index={shown}
              // A fresh search and sort for each team.
              key={shown}
              level={level}
              nameOf={nameOf}
              onChange={setDraft}
              team={draft.teams[shown]}
              tiers={tiers}
              totals={totals[shown] ?? { people: 0, spots: 0, arena: 0 }}
            />
          )}
        </>
      )}

      {candidates.length > 0 && (
        <details className="hive-new" open>
          <summary>{t('Members ({count})', { count: candidates.length })}</summary>
          <TableSearch
            filtered={chipsOn(filter)}
            label={t('Find a member')}
            onChange={(query) => setFilter({ ...filter, query })}
            shown={rows.length}
            total={allRows.length}
            unit={t('members')}
            value={filter.query}
          >
            <fieldset aria-label={t('Filter by war hour')} className="member-filter-ranks">
              {TIER_ORDER.filter(
                (tier) => (counts.get(tier) ?? 0) > 0 || filter.tiers.includes(tier),
              ).map((tier) =>
                chip(
                  filter.tiers.includes(tier),
                  `${tierLabel(tier, t)} · ${counts.get(tier) ?? 0}`,
                  () => setFilter(toggleTier(filter, tier)),
                  tier,
                ),
              )}
            </fieldset>
            {chip(filter.i5Only, 'i5', () => setFilter({ ...filter, i5Only: !filter.i5Only }))}
            {chip(filter.unplacedOnly, t('Not in a team'), () =>
              setFilter({ ...filter, unplacedOnly: !filter.unplacedOnly }),
            )}
            {chip(filter.absentOnly, t("Can't come"), () =>
              setFilter({ ...filter, absentOnly: !filter.absentOnly }),
            )}
            {(chipsOn(filter) || filter.query !== '') && (
              <button onClick={() => setFilter(NO_MEMBER_FILTER)} type="button">
                {t('Clear')}
              </button>
            )}
          </TableSearch>
          {rows.length === 0 && <p className="empty">{t('No member matches these filters.')}</p>}
          <div className="table-wrap">
            <table className="compact">
              <thead>
                <tr>
                  <SortableTh className="label" onSort={onSort} sort={sort} sortKey="name">
                    {t('Member')}
                  </SortableTh>
                  <SortableTh onSort={onSort} sort={sort} sortKey="tierScore">
                    {t('At the war hour')}
                  </SortableTh>
                  <SortableTh numeric onSort={onSort} sort={sort} sortKey="hq">
                    HQ
                  </SortableTh>
                  <SortableTh numeric onSort={onSort} sort={sort} sortKey="arena">
                    {t('Squad 1 power')}
                  </SortableTh>
                  <SortableTh onSort={onSort} sort={sort} sortKey="absent">
                    {t("Can't come")}
                  </SortableTh>
                  <SortableTh onSort={onSort} sort={sort} sortKey="team">
                    {t('Team')}
                  </SortableTh>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const c = byId.get(row.playerId);
                  if (!c) return null;
                  const { tier, seen } = row;
                  const seat = seatOf.get(c.playerId);
                  const isAbsent = row.absent;
                  return (
                    <tr key={c.playerId}>
                      <th className={isAbsent ? 'label tw-absent' : 'label'} scope="row">
                        {c.name}
                        {isI5(c) && <span className="tw-badge">i5</span>}
                      </th>
                      <td
                        title={t('Seen on {seen} of {covered} watched days', {
                          seen,
                          covered: covered.length,
                        })}
                      >
                        {tier === 'unknown'
                          ? tierLabel(tier, t)
                          : `${tierLabel(tier, t)} (${seen}/${covered.length})`}
                      </td>
                      <td className="num">{c.hqLevel ?? '—'}</td>
                      <td className="num">
                        {c.arenaPower === null ? '—' : compact.format(c.arenaPower)}
                        {c.arenaSeenAt !== null && c.arenaSeenAt < staleBefore && (
                          <span className="subtle" title={t('An old reading: probably higher now')}>
                            {' '}
                            ({c.arenaSeenAt.slice(0, 10)})
                          </span>
                        )}
                      </td>
                      <td>
                        <input
                          aria-label={t("Can't come")}
                          checked={isAbsent}
                          disabled={toggleAbsent.isPending}
                          onChange={(event) =>
                            toggleAbsent.mutate({
                              playerId: c.playerId,
                              absent: event.target.checked,
                            })
                          }
                          type="checkbox"
                        />
                      </td>
                      <td>
                        <select
                          aria-label={t('Team')}
                          onChange={(event) =>
                            setDraft(
                              moveSeat(
                                draft,
                                c.playerId,
                                event.target.value === '' ? null : Number(event.target.value),
                              ),
                            )
                          }
                          value={seat === undefined ? '' : String(seat.team)}
                        >
                          <option value="">—</option>
                          {draft.teams.map((tm, i) => (
                            // biome-ignore lint/suspicious/noArrayIndexKey: a team is its index; seats point at it by index
                            <option key={i} value={i}>
                              {teamTitle(tm, i, t)}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {toggleAbsent.error && (
            <p className="error" role="alert">
              {toggleAbsent.error.message}
            </p>
          )}
        </details>
      )}
    </div>
  );
}

function numberOrNull(value: string): number | null {
  if (value.trim() === '') return null;
  const n = Number(value);
  return Number.isInteger(n) ? n : null;
}

function TeamEditor({
  level,
  draft,
  index,
  team,
  totals,
  nameOf,
  tiers,
  byId,
  onChange,
}: {
  level: Level;
  draft: Draft;
  index: number;
  team: TeamDraft;
  totals: { people: number; spots: number; arena: number };
  nameOf: (id: string) => string;
  tiers: ReadonlyMap<string, Tier>;
  byId: ReadonlyMap<string, Candidate>;
  onChange: (draft: Draft) => void;
}) {
  const t = useT();
  const seats = ordered(seatsOf(draft, index));
  const holder = (spot: Spot) => seats.find((s) => s.dx === spot.x && s.dy === spot.y);
  // The seats open in ring order (null sort); any column re-sorts them.
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortState | null>(null);
  const onSort = (key: string) => setSort(nextSort(sort, key));
  const seatRows = seats.map((s) => {
    const spot = SPOTS.findIndex((p) => p.x === s.dx && p.y === s.dy);
    const tier = tiers.get(s.playerId) ?? 'unknown';
    return {
      seat: s,
      name: nameOf(s.playerId),
      spot: spot === -1 ? null : spot,
      tierScore: tierScore(tier),
      arena: byId.get(s.playerId)?.arenaPower ?? null,
      leader: s.isLeader,
    };
  });
  const shownSeats = sortRows(searchRows(seatRows, query, ['name']), sort);
  const shopNumber = shopNumberAt(level, team.shopX, team.shopY);
  // Which team on the same server already holds one of this level's shops.
  const takenBy = (x: number, y: number) =>
    draft.teams.findIndex(
      (other, i) =>
        i !== index && other.serverId === team.serverId && other.shopX === x && other.shopY === y,
    );
  const shopChoice =
    team.shopX === null && team.shopY === null
      ? ''
      : shopNumber === null
        ? 'typed'
        : String(shopNumber);
  return (
    <article className="tw-team">
      <header>
        <strong>{teamTitle(team, index, t)}</strong>
        <span>
          {t('{people} people · {spots} on spots · {power}', {
            people: totals.people,
            spots: totals.spots,
            power: compact.format(totals.arena),
          })}
        </span>
      </header>
      <div className="tw-fields">
        <label>
          {t('Server')}
          <input
            inputMode="numeric"
            onChange={(event) =>
              onChange(updateTeam(draft, index, { serverId: Number(event.target.value) || 0 }))
            }
            value={team.serverId || ''}
          />
        </label>
        <label>
          {t('Name')}
          <input
            className="tw-label"
            maxLength={40}
            onChange={(event) => onChange(updateTeam(draft, index, { label: event.target.value }))}
            value={team.label}
          />
        </label>
        <label>
          {t('Trade Shop')}
          <select
            onChange={(event) => {
              const shop = SHOPS[level][Number(event.target.value) - 1];
              if (event.target.value === '') {
                onChange(updateTeam(draft, index, { shopX: null, shopY: null }));
              } else if (shop) {
                onChange(updateTeam(draft, index, { shopX: shop.x, shopY: shop.y }));
              }
            }}
            value={shopChoice}
          >
            <option value="">{t('Not chosen')}</option>
            {SHOPS[level].map((shop, i) => {
              const other = takenBy(shop.x, shop.y);
              const otherTeam = draft.teams[other];
              return (
                <option key={`${shop.x},${shop.y}`} value={i + 1}>
                  {t('Shop {number} · {x}, {y}', { number: i + 1, x: shop.x, y: shop.y })}
                  {otherTeam ? ` — ${teamTitle(otherTeam, other, t)}` : ''}
                </option>
              );
            })}
            {shopChoice === 'typed' && (
              <option disabled value="typed">
                {t('Typed in')}
              </option>
            )}
          </select>
        </label>
        <label>
          {t('Shop X')}
          <input
            inputMode="numeric"
            onChange={(event) =>
              onChange(updateTeam(draft, index, { shopX: numberOrNull(event.target.value) }))
            }
            value={team.shopX ?? ''}
          />
        </label>
        <label>
          {t('Shop Y')}
          <input
            inputMode="numeric"
            onChange={(event) =>
              onChange(updateTeam(draft, index, { shopY: numberOrNull(event.target.value) }))
            }
            value={team.shopY ?? ''}
          />
        </label>
      </div>
      <div className="tw-team-body">
        <TeamMap highlight={new Set()} nameOf={nameOf} seats={seats} />
        {seats.length === 0 ? (
          <p className="empty">{t('Nobody in this team yet.')}</p>
        ) : (
          <div className="table-wrap">
            <TableSearch
              label={t('Find a member')}
              onChange={setQuery}
              shown={shownSeats.length}
              total={seatRows.length}
              unit={t('members')}
              value={query}
            />
            <table className="compact tw-seats">
              <thead>
                <tr>
                  <SortableTh onSort={onSort} sort={sort} sortKey="spot">
                    {t('Spot')}
                  </SortableTh>
                  <SortableTh className="label" onSort={onSort} sort={sort} sortKey="name">
                    {t('Member')}
                  </SortableTh>
                  <SortableTh onSort={onSort} sort={sort} sortKey="tierScore">
                    {t('At the war hour')}
                  </SortableTh>
                  <SortableTh numeric onSort={onSort} sort={sort} sortKey="arena">
                    {t('Squad 1 power')}
                  </SortableTh>
                  <SortableTh onSort={onSort} sort={sort} sortKey="leader">
                    {t('Leader')}
                  </SortableTh>
                  <th scope="col">{t('Location')}</th>
                  <th scope="col">
                    <span className="visually-hidden">{t('Remove')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {shownSeats.map(({ seat: s }) => {
                  const c = byId.get(s.playerId);
                  return (
                    <tr key={s.playerId}>
                      <td>
                        <select
                          aria-label={t('Spot')}
                          onChange={(event) =>
                            onChange(
                              setSpot(
                                draft,
                                s.playerId,
                                event.target.value === ''
                                  ? null
                                  : (SPOTS[Number(event.target.value)] ?? null),
                              ),
                            )
                          }
                          value={String(
                            SPOTS.findIndex((p) => p.x === s.dx && p.y === s.dy) === -1
                              ? ''
                              : SPOTS.findIndex((p) => p.x === s.dx && p.y === s.dy),
                          )}
                        >
                          <option value="">{t('Standing by')}</option>
                          {SPOTS.map((spot, i) => {
                            const other = holder(spot);
                            return (
                              <option key={`${spot.x},${spot.y}`} value={i}>
                                {spotLabel(spot, t)}
                                {other && other.playerId !== s.playerId
                                  ? ` (${nameOf(other.playerId)})`
                                  : ''}
                              </option>
                            );
                          })}
                        </select>
                      </td>
                      <th className="label" scope="row">
                        {nameOf(s.playerId)}
                        {c && isI5(c) && <span className="tw-badge">i5</span>}
                      </th>
                      <td className="subtle">{tierLabel(tiers.get(s.playerId) ?? 'unknown', t)}</td>
                      <td className="num">
                        {c?.arenaPower == null ? '—' : compact.format(c.arenaPower)}
                      </td>
                      <td>
                        <label>
                          <input
                            checked={s.isLeader}
                            onChange={(event) =>
                              onChange(setLeader(draft, s.playerId, event.target.checked))
                            }
                            type="checkbox"
                          />{' '}
                          {t('Leader')}
                        </label>
                      </td>
                      <td>
                        <code>{spotCoordinate(team, s.dx, s.dy) ?? ''}</code>
                      </td>
                      <td>
                        <button
                          aria-label={t('Take {name} out of the team', {
                            name: nameOf(s.playerId),
                          })}
                          onClick={() => onChange(moveSeat(draft, s.playerId, null))}
                          type="button"
                        >
                          ×
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <div className="tw-toolbar">
        <CopyButton label={t('Copy coordinates')} text={teamText(level, draft, index, nameOf, t)} />
        <button onClick={() => onChange(removeTeam(draft, index))} type="button">
          {t('Remove team')}
        </button>
      </div>
    </article>
  );
}

// ------------------------------------------------------------ the page

export function TradeShopPage() {
  const t = useT();
  const { data: session } = useSession();
  const { data: permissions } = usePermissions();
  const { active } = useActiveAlliance();
  const allianceId = active?.alliance_id ?? null;
  const homeServer = active?.server_id ?? null;
  const mayPlan = isAllowed(permissions?.grants, session?.role, 'hive.plan');
  const mayReadCandidates = session?.role === 'officer' || session?.role === 'admin';
  const today = gameToday();
  const [level, setLevel] = useState<Level>(() => upcomingWars(today, 1)[0]?.level ?? 1);
  const userId = session?.userId ?? null;

  const mine = useQuery({
    queryKey: ['tradeWar', 'mine', userId],
    enabled: userId !== null,
    queryFn: () => fetchMyPlayers(userId ?? ''),
  });
  const absences = useAbsences(allianceId, today);

  return (
    <section aria-labelledby="trade-shop-heading" className="participation-screen">
      <div className="entity">
        <header className="entity-head">
          <span aria-hidden="true" className="entity-mark">
            TS
          </span>
          <div>
            <h2 id="trade-shop-heading">{t('Merchant builder')}</h2>
            <p className="entity-meta">
              <span>{t('Teams for the Trade Shop war, Monday, Wednesday and Friday')}</span>
              <span>{t('12:00 server time (UTC−2)')}</span>
            </p>
          </div>
        </header>
      </div>

      <MyWars absences={absences.data ?? []} players={mine.data ?? []} today={today} />
      {absences.error && (
        <p className="error" role="alert">
          {absences.error.message}
        </p>
      )}

      <div className="panel">
        <Tabs
          items={LEVELS.map((l) => ({ id: l, label: levelLabel(l, t) }))}
          label={t('Shop level')}
          onChange={(next) => {
            if (next !== level && mayDropEdits()) setLevel(next as Level);
          }}
          value={level}
        />
        {mayPlan ? (
          <PlannerView
            absences={absences.data ?? []}
            allianceId={allianceId}
            homeServer={homeServer}
            key={level}
            level={level}
            mayReadCandidates={mayReadCandidates}
            today={today}
          />
        ) : (
          <MemberView allianceId={allianceId} key={level} level={level} players={mine.data ?? []} />
        )}
        <Explain>
          <p className="note">
            {t(
              'Each team holds one shop. Inner spots are the eight bases that seal the shop’s territory; outer spots are a second ring ten tiles out, so the other side cannot land a base closer than thirteen tiles.',
            )}
          </p>
          {mayPlan && (
            <>
              <p className="note">
                {t(
                  'At the war hour is how often the member was seen in the game between 11:40 and 13:00 server time, on the days the roster was watched then. It is a floor: a session between two sweeps leaves no mark.',
                )}
              </p>
              <p className="note">
                {t(
                  "Auto-build leaves out whoever can't come, leads each team with an i5 who is almost always there, sends the strongest squad 1 power to the expedition server, and fills the inner ring before the outer one.",
                )}
              </p>
            </>
          )}
        </Explain>
      </div>
    </section>
  );
}
