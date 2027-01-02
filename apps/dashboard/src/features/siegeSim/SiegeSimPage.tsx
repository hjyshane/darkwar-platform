// Tools › Siege simulator (0385): where each member's squads should stand in a
// Zombie Siege, and what that scores.
//
// Every number here is the model's (model.ts), fitted to the 2026-12-10 siege;
// the one real score on the page is the server's board (0383), shown beside the
// prediction so a reader can see how far to trust it. Members read; officers
// with data.enter import the members, correct them and save the plan the
// alliance will use.
//
// Since 0386 the members need no file: with nothing saved, the page builds
// them from the game (rally lineups, arena decks, cities and paces) and an
// officer saves them; later, "Update from game data" adds what the game has
// shown since without touching what an officer imported or typed.
//
// Since 0390 a member can put in their own siege squads (My best tab): a
// rally lineup is often not the siege one. They are laid over the saved row
// for that member everywhere on the page and are not saved into it.

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import { StatTile } from '../../components/StatTile';
import { Tabs } from '../../components/ui/Tabs';
import { type HeroCatalogue, heroName, useHeroCatalogue } from '../../lib/heroes';
import { useT } from '../../lib/i18n';
import { isAllowed, usePermissions } from '../../lib/permissions';
import { mayDropEdits, useLeaveGuard } from '../../lib/useLeaveGuard';
import { useActiveAlliance } from '../../lib/useMyAlliances';
import { useSession } from '../../lib/useSession';
import {
  type GameMember,
  type MyPlayer,
  type OwnEntry,
  type SimData,
  deleteOwnSquads,
  fetchGameMembers,
  fetchMyPlayers,
  fetchOwnSquads,
  fetchSiegeScores,
  fetchSimData,
  paramsPatch,
  parseMembers,
  parseParams,
  saveOwnSquads,
  saveSimData,
} from './data';
import { cp, percent, points } from './format';
import {
  applyOwn,
  membersFromGame,
  mergeFromGame,
  plannable,
  prunePlan,
  withGameHints,
} from './gameData';
import {
  DEFAULT_PARAMS,
  DEFAULT_WAVES,
  type Evaluation,
  type Member,
  type MemberResult,
  PHASES,
  PHASE_SPLIT,
  type Params,
  type Phase,
  type Plan,
  RECALLS,
  type Squad,
  type Switch,
  capOf,
  eachForThemselves,
  evaluate,
  holdCurve,
  optimize,
  recallCompare,
  squadsOut,
} from './model';
import './siegeSim.css';
import { OursOrTyped } from '../personalPlans/OursOrTyped';
import { HeroSquadsView } from './HeroSquadsView';
import { SiegeCalculator } from './SiegeCalculator';
import { TeamsView } from './TeamsView';
import { type RouteIssue, type RouteReview, reviewRoutes } from './routeReview';
import { teamMap, withTeams } from './teams';

type View = 'plan' | 'me' | 'teams' | 'members' | 'notice';
type Preset = 'saved' | 'alliance' | 'each' | 'none' | 'edited';
type Translate = ReturnType<typeof useT>;

const GUARDS = [0.95, 0.9, 0.8, 0.5, 0] as const;
const WAVE_LEVELS = DEFAULT_WAVES.map((wave) => wave.level);

const yieldToBrowser = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function teamName(squad: Squad, index: number, t: Translate): string {
  const lead = squad.heroes[0];
  return lead ? t('{hero} team', { hero: lead }) : t('Squad {n}', { n: index + 1 });
}

function routeWarning(issue: RouteIssue, t: Translate) {
  if (issue.missing.length) {
    const waves = issue.missing.map((phase) => (phase === 'A' ? '1–20' : '21–25'));
    return `${t('Travel time unknown')} (${waves.join(', ')})`;
  }
  return issue.lateSeconds === null
    ? ''
    : t('Wave 21 +{seconds} s', { seconds: Math.ceil(issue.lateSeconds) });
}

function sourceLabel(squad: Squad, t: Translate): string | null {
  const kind =
    squad.source === 'siege'
      ? t('Siege')
      : squad.source === 'rally'
        ? t('Rally')
        : squad.source === 'truck'
          ? t('Truck')
          : squad.source === 'arena'
            ? t('Arena deck')
            : squad.source === 'manual'
              ? t('Typed')
              : null;
  if (kind === null) {
    return null;
  }
  return squad.seen ? `${kind} ${squad.seen.slice(5)}` : kind;
}

/** When a squad that went out comes home: beaten, or called back early. */
function recallLabel(recall: number | null, t: Translate): string {
  return recall === null
    ? t('When beaten')
    : t('Called back below {pct}', { pct: percent(recall) });
}

/** Why a squad cannot go there, or null when it can. */
function moveProblem(
  members: readonly Member[],
  plan: Plan,
  member: Member,
  squad: Squad,
  phase: Phase,
  target: string | null,
  params: Params,
  t: Translate,
): string | null {
  if (target === null) {
    return null;
  }
  const out = member.squads.filter((q) => q.id !== squad.id && plan[q.id]?.[phase]).length;
  if (out >= capOf(member)) {
    return t('{name} can have only {count} squads out at once.', {
      name: member.name,
      count: capOf(member),
    });
  }
  const there = Object.entries(plan).filter(
    ([id, e]) => id !== squad.id && e[phase] === target,
  ).length;
  if (there >= params.maxReinforcements) {
    const name = members.find((m) => m.id === target)?.name ?? target;
    return t('{name} already has {count} reinforcements in this phase.', {
      name,
      count: params.maxReinforcements,
    });
  }
  return null;
}

/** Two halves: the simulator over our alliance's shared data, and a calculator
 * over numbers anybody types. A community account has only the second: the first
 * is never mounted for it, so none of its reads runs. */
export function SiegeSimPage() {
  const t = useT();
  return (
    <OursOrTyped
      ours={() => <AllianceSiege />}
      oursLabel={t('Alliance plan')}
      typed={() => <SiegeCalculator />}
      typedLabel={t('Calculator')}
    />
  );
}

function AllianceSiege() {
  const t = useT();
  const queryClient = useQueryClient();
  const { data: session } = useSession();
  const { data: permissions } = usePermissions();
  const { active, error: alliancesError } = useActiveAlliance();
  const mayEdit = isAllowed(permissions?.grants, session?.role, 'data.enter');
  // Keyed by the alliance on screen. Switching alliance changes the header at
  // once but only invalidates the cache, so a key without the alliance would
  // keep showing the old alliance's members while saves went to the new one.
  const allianceId = active?.alliance_id ?? null;
  const simQuery = useQuery({
    queryKey: ['siege-sim', allianceId],
    queryFn: fetchSimData,
    enabled: allianceId !== null,
  });
  const scoresQuery = useQuery({
    queryKey: ['siege-scores', allianceId],
    queryFn: fetchSiegeScores,
    enabled: allianceId !== null,
  });
  // What the game has shown of the members (0386). A failure here (the read
  // not deployed yet, say) leaves the simulator working on what is saved.
  const gameQuery = useQuery({
    queryKey: ['siege-game', allianceId],
    queryFn: fetchGameMembers,
    enabled: allianceId !== null,
  });
  // Members' own siege squads (0390), and which characters are this account.
  const ownQuery = useQuery({
    queryKey: ['siege-own', allianceId],
    queryFn: fetchOwnSquads,
    enabled: allianceId !== null,
  });
  const userId = session?.userId ?? null;
  const mineQuery = useQuery({
    queryKey: ['siege-mine', userId],
    queryFn: () => fetchMyPlayers(userId ?? ''),
    enabled: userId !== null,
  });
  const catalogue = useHeroCatalogue();
  const data = simQuery.data;
  // What the simulator on screen was opened from. Its edits live in it, so a
  // newer row read while it holds any waits until they are saved or let go.
  const [opened, setOpened] = useState<Opened | null>(null);
  const [holds, setHolds] = useState(false);
  const game = useMemo(
    () =>
      gameQuery.data && data
        ? membersFromGame(
            gameQuery.data,
            (id) => heroName(catalogue.data, id),
            data.params,
            new Date(),
          )
        : null,
    [gameQuery.data, catalogue.data, data],
  );

  // With nothing saved the members come from the game: wait for it AND for
  // the hero names, each on its own, rather than mount members whose heroes
  // are numbers (the simulator keeps its first members; they could be saved
  // so). A query that will not run or has failed is not waited for.
  const coming = (q: { isPending: boolean; fetchStatus: string }) =>
    q.isPending && q.fetchStatus !== 'idle';
  const waitingForGame =
    data !== undefined && data.members.length === 0 && (coming(gameQuery) || coming(catalogue));
  // Members' own squads too: the plan is pruned against members with them
  // laid over, so mounting before they arrive would drop their assignments
  // from the next save. A failed read is not waited for.
  // Without the alliance none of the reads above starts, so its failure is this
  // screen's too, and not a wait.
  // With members already on screen a failed refresh takes nothing away.
  const failed =
    data === undefined ? (simQuery.error ?? (allianceId === null ? alliancesError : null)) : null;
  if (failed) {
    return (
      <p className="error" role="alert">
        {t('Could not load the siege simulator: {error}', { error: failed.message })}
      </p>
    );
  }
  if (data === undefined || waitingForGame || coming(ownQuery)) {
    return <p className="empty loading">{t('Loading…')}</p>;
  }
  const fromGame = data.members.length === 0 && (game?.length ?? 0) > 0;
  const key = `${allianceId}:${data.updatedAt ?? 'empty'}:${fromGame ? 'game' : 'saved'}`;
  const waits = opened !== null && opened.allianceId === allianceId && holds && opened.key !== key;
  if (!waits && (opened?.key !== key || opened.data !== data)) {
    setOpened({ allianceId, key, data });
  }
  const shown = waits ? opened : { allianceId, key, data };
  // A row read for another alliance is never saved over this one's.
  const rowAlliance = shown.data.allianceId;
  return (
    <SiegeSim
      allianceId={rowAlliance === null || rowAlliance === allianceId ? allianceId : null}
      data={shown.data}
      catalogue={catalogue.data}
      game={game}
      gameRows={gameQuery.data ?? []}
      gameError={gameQuery.error ? gameQuery.error.message : null}
      key={shown.key}
      mayEdit={mayEdit}
      mine={mineQuery.data ?? []}
      newer={shown.data.updatedAt !== data.updatedAt}
      onLoadNewer={() => setOpened(null)}
      onOwnSaved={async () => {
        await queryClient.invalidateQueries({ queryKey: ['siege-own'] });
        return queryClient.getQueryState(['siege-own', allianceId])?.status === 'success';
      }}
      onSaved={async () => {
        await queryClient.invalidateQueries({ queryKey: ['siege-sim'] });
        setOpened(null);
      }}
      onHolds={setHolds}
      own={ownQuery.data ?? []}
      scores={scoresQuery.data?.byUid ?? null}
      scoresDay={scoresQuery.data?.heldOn ?? null}
      scoresReadAt={scoresQuery.data?.lastReadAt ?? null}
    />
  );
}

interface Opened {
  allianceId: string | null;
  /** Another key is another simulator: it starts over from its data. */
  key: string;
  data: SimData;
}

function SiegeSim({
  catalogue,
  data,
  game,
  gameRows,
  gameError,
  allianceId,
  mayEdit,
  mine,
  newer,
  onLoadNewer,
  onOwnSaved,
  onSaved,
  onHolds,
  own,
  scores,
  scoresDay,
  scoresReadAt,
}: {
  catalogue: HeroCatalogue | undefined;
  data: SimData;
  /** Members built from the game data, or null before it loaded. */
  game: Member[] | null;
  /** The same data as read: every lineup, with each hero's power. */
  gameRows: GameMember[];
  gameError: string | null;
  allianceId: string | null;
  mayEdit: boolean;
  /** The characters the signed-in account is. */
  mine: MyPlayer[];
  /** Somebody else has saved since; what they saved waits for the edits here. */
  newer: boolean;
  /** Start over from what they saved. */
  onLoadNewer: () => void;
  /** Settles once the own squads have been read again, or could not be: false. */
  onOwnSaved: () => Promise<boolean>;
  /** Settles once the row has been read again; this screen starts over from it. */
  onSaved: () => Promise<void>;
  /** Whether something here would be missed if the page started over. */
  onHolds: (holds: boolean) => void;
  /** Members' own siege squads (0390), laid over the saved members. */
  own: OwnEntry[];
  scores: Map<number, number> | null;
  scoresDay: string | null;
  scoresReadAt: string | null;
}) {
  const t = useT();
  // Nothing saved yet: start from the game, unsaved until an officer saves.
  const fromGame = useMemo(() => plannable(game ?? []), [game]);
  const startFromGame = data.members.length === 0 && fromGame.length > 0;
  // What is saved (or about to be): officers' members. What the page plans
  // with is that with members' own squads laid over it.
  const [baseMembers, setBaseMembers] = useState<Member[]>(startFromGame ? fromGame : data.members);
  const members = useMemo(
    // The game's hints go on last, so a squad a member put in themselves
    // still gets the speed measured for its lineup.
    () => withGameHints(applyOwn(baseMembers, own), game),
    [baseMembers, game, own],
  );
  const [membersDirty, setMembersDirty] = useState(startFromGame);
  // Those the game filled in are unsaved too, but nobody's work: opened again,
  // the page fills them in again.
  const [filledIn] = useState(startFromGame ? baseMembers : null);
  const [model, setModel] = useState<Params>(data.params);
  const [modelDirty, setModelDirty] = useState(false);
  const [rawPlan, setPlan] = useState<Plan>(data.plan ?? {});
  // A squad a member replaced with their own is no longer in any plan.
  const plan = useMemo(() => prunePlan(rawPlan, members), [rawPlan, members]);
  const [preset, setPreset] = useState<Preset>(data.plan ? 'saved' : 'none');
  // Unlike `preset`, back to false once saved.
  const [planByHand, setPlanByHand] = useState(false);
  // Apart from the plan: a button replaces the plan and leaves the guard.
  const [guardByHand, setGuardByHand] = useState(false);
  const editedByHand = () => {
    setPreset('edited');
    setPlanByHand(true);
  };
  // A member without the right to save may try plans out, and loses nothing.
  const officerEdits =
    mayEdit &&
    (planByHand || guardByHand || modelDirty || (membersDirty && baseMembers !== filledIn));
  /** Whose own squads are edited and not saved. */
  const [ownEdits, setOwnEdits] = useState<string | null>(null);
  // Text still in a field that has not handed it over: closing the tab or going
  // Back leaves no field, so nothing else here knows of it.
  const [typing, setTyping] = useState(false);
  // One guard for the page: two at once would ask twice.
  const question = t('Leave without saving? What you changed here will be lost.');
  const unsaved = officerEdits || ownEdits !== null || typing;
  useLeaveGuard(unsaved, question);
  const [guard, setGuard] = useState(data.params.guard);
  const [view, setView] = useState<View>('plan');
  // The own squads are kept by the form under "My best" and go with it; what an
  // officer changed is kept by the page, under every tab. Text still being typed
  // goes with its field on any tab: a tap elsewhere need not leave the field.
  const mayCloseTab = () => (ownEdits === null && !typing) || window.confirm(question);
  // How often each character's own squads were replaced from outside their form,
  // which then starts over.
  const [ownRounds, setOwnRounds] = useState<Readonly<Record<string, number>>>({});
  const [busy, setBusy] = useState<number | null>(null);
  // Each of these ends by replacing what is on screen, with any edit made while
  // it ran: a search its plan, a save the page or the own squads.
  const [saving, setSaving] = useState(false);
  const locked = busy !== null || saving;
  // A plan a button put here is nobody's work, so leaving it asks nothing; but
  // an officer pressed it to see it, and perhaps to save it.
  const [planByButton, setPlanByButton] = useState(false);
  const holds = unsaved || locked || (mayEdit && planByButton);
  useEffect(() => {
    onHolds(holds);
    return () => onHolds(false);
  }, [holds, onHolds]);
  const [message, setMessage] = useState<string | null>(null);
  // Teams (0394): with any set, the searches keep each member's squads in
  // their team unless this is switched off.
  const hasTeams = members.some((m) => m.team !== undefined);
  const [withinTeams, setWithinTeams] = useState(true);
  const teams = useMemo(
    () => (hasTeams && withinTeams ? teamMap(members) : undefined),
    [members, hasTeams, withinTeams],
  );

  const params = useMemo<Params>(() => ({ ...model, guard }), [model, guard]);
  const evaluation = useMemo(() => evaluate(members, plan, params), [members, plan, params]);
  const baseline = useMemo(() => evaluate(members, {}, params), [members, params]);
  const review = useMemo(
    () => reviewRoutes(members, plan, evaluation, data.plan),
    [members, plan, evaluation, data.plan],
  );
  const [inspection, setInspection] = useState<RouteIssue | null>(null);
  const live = members.filter((m) => m.gFull !== null);

  const run = async (next: Preset) => {
    // Any of these replaces the plan. One nobody may save is nobody's loss.
    if (mayEdit && planByHand && !window.confirm(question)) {
      return;
    }
    setMessage(null);
    setPlanByHand(false);
    setPlanByButton(next !== 'saved');
    if (next === 'none') {
      setPlan({});
      setPreset('none');
      return;
    }
    if (next === 'saved') {
      setPlan(data.plan ?? {});
      setPreset('saved');
      return;
    }
    setBusy(0);
    // The search takes seconds on a real alliance (about 6 s for 91 members):
    // hand the browser back a frame every 50 ms so the page keeps answering.
    let lastYield = Date.now();
    const onStep = async (done: number, of: number) => {
      if (Date.now() - lastYield >= 50) {
        setBusy(of > 0 ? done / of : 0);
        await yieldToBrowser();
        lastYield = Date.now();
      }
    };
    try {
      const result =
        next === 'alliance'
          ? await optimize(members, {}, params, { kind: 'alliance' }, { onStep, teams })
          : await eachForThemselves(members, {}, params, { onStep, teams });
      setPlan(result);
      setPreset(next);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(null);
    }
  };

  // Saving reloads the row, which remounts this screen from it: anything not
  // in the save is lost. So unsaved member edits always go with the plan, and
  // the plan on screen (built against these members) goes with the members.
  // A member's own squads are saved by their own button, so those are asked about.
  const save = async () => {
    if (allianceId === null || !mayCloseTab()) {
      return;
    }
    setMessage(null);
    setSaving(true);
    try {
      await saveSimData(allianceId, {
        ...(membersDirty ? { members: baseMembers } : {}),
        plan: Object.keys(plan).length > 0 ? plan : null,
        params: paramsPatch(params),
      });
      // The write is durable. Clear its leave warning with the confirmation,
      // but keep controls locked until the refreshed plan arrives.
      setMessage(membersDirty ? t('Members saved.') : t('Plan saved.'));
      setMembersDirty(false);
      setModelDirty(false);
      setPlanByHand(false);
      setGuardByHand(false);
      setPlanByButton(false);
      await onSaved();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };

  /** The officers' members, changed by hand or by a file. The plan stays, less
   * what named a squad or a member no longer there. */
  const changeMembers = (next: Member[]) => {
    const kept = prunePlan(rawPlan, applyOwn(next, own));
    setBaseMembers(next);
    setMembersDirty(true);
    setPlan(kept);
    if (Object.keys(kept).length === 0) {
      setPlanByHand(false);
      setPreset('none');
    } else {
      setPreset('edited');
    }
  };

  const updateFromGame = () => {
    if (game === null) {
      return;
    }
    const next = mergeFromGame(baseMembers, game);
    setBaseMembers(next);
    setMembersDirty(true);
    setPlan((current) => prunePlan(current, applyOwn(next, own)));
    setPreset('edited');
    setMessage(t('{count} members after the update. Save to keep them.', { count: next.length }));
  };

  const loadModel = async (file: File | undefined) => {
    if (file === undefined) {
      return;
    }
    try {
      setModel(parseParams(JSON.parse(await file.text())));
      setModelDirty(true);
      setMessage(t('Model values loaded. Save to keep them.'));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    }
  };

  // The account's characters that are planned for here: theirs to put in.
  const ownDays = useMemo(
    () => new Map(members.flatMap((m) => (m.own === undefined ? [] : [[m.id, m.own] as const]))),
    [members],
  );
  const ownable = useMemo(
    () =>
      mine.flatMap((p) => {
        const member = members.find((m) => m.gameUid === p.gameUid);
        const savedAt = own.find((o) => o.gameUid === p.gameUid)?.updatedAt ?? null;
        return member ? [{ playerId: p.playerId, member, savedAt }] : [];
      }),
    [mine, members, own],
  );

  // My best works on one member: the account's own character to begin with.
  const [chosen, setChosen] = useState<string | null>(null);
  // One with no squads on record can still have them built from heroes, as
  // long as the game has shown something of them.
  const rowOf = (m: Member | undefined) => gameRows.find((r) => r.gameUid === m?.gameUid);
  const candidates = members.filter(
    (m) => m.gFull !== null && (m.squads.length > 0 || rowOf(m) !== undefined),
  );
  const who =
    candidates.find((m) => m.id === chosen) ??
    candidates.find((m) => m.id === ownable[0]?.member.id) ??
    candidates.find((m) => m.squads.length > 0) ??
    candidates[0];
  const whoRow = rowOf(who);
  const whoPlayer = ownable.find((x) => x.member.id === who?.id)?.playerId;

  const lastIndex = 24;
  const holdLast = (e: Evaluation) =>
    live.filter((m) => (e.members[m.id]?.holds[lastIndex] ?? 0) >= 0.5).length;

  return (
    <section aria-labelledby="siege-heading" className="participation-screen">
      <div className="entity">
        <header className="entity-head">
          <span aria-hidden="true" className="entity-mark">
            ZS
          </span>
          <div>
            <h2 id="siege-heading">{t('Siege simulator')}</h2>
            <p className="entity-meta">
              <span>{t('Zombie Siege level 5 · model fitted to the 2026-12-10 siege')}</span>
              {data.source && <span>{data.source}</span>}
            </p>
          </div>
        </header>
        {members.length > 0 && (
          <div className="strip siege-stats">
            <div className="siege-scores">
              <StatTile
                hero
                label={t('Predicted alliance score')}
                note={t('{gain} more than sending nothing', {
                  gain: points(evaluation.total - baseline.total),
                })}
                value={points(evaluation.total)}
              />
              <RouteImpact review={review} members={members} params={params} />
            </div>
            <StatTile
              label={t('Cities holding wave 25')}
              note={t('{count} with nothing sent', { count: holdLast(baseline) })}
              value={`${holdLast(evaluation)} / ${live.length}`}
            />
            <StatTile
              label={t('Squads out')}
              note={t('waves 1–20 / 21–25')}
              value={`${squadsOut(plan, 'A')} / ${squadsOut(plan, 'B')}`}
            />
            <StatTile
              label={t('Last siege board')}
              note={
                scores === null ? undefined : t('{count} members on it', { count: scores.size })
              }
              value={scoresDay ?? null}
            />
          </div>
        )}
      </div>

      {review.issues.size > 0 && (
        <div className="siege-review">
          <details>
            <summary>
              {t('Routes missing coordinates ({count})', { count: review.missingRoutes })} ·{' '}
              {t('Late for wave 21 ({count})', { count: review.lateCount })} ·{' '}
              {t('Changed squads ({count})', { count: review.changed.size })}
            </summary>
            <div className="siege-issues">
              {[...review.issues.values()].map((issue) => (
                <button
                  type="button"
                  disabled={locked}
                  key={issue.squad.id}
                  onClick={() => {
                    if (view !== 'plan' && !mayCloseTab()) return;
                    setView('plan');
                    setInspection(issue);
                  }}
                >
                  {issue.owner.name} · {teamName(issue.squad, issue.index, t)}
                  {(issue.missing.length || issue.lateSeconds !== null) &&
                    ` · ${routeWarning(issue, t)}`}
                  {issue.changed && ` · ${t('Changed')}`}
                </button>
              ))}
            </div>
          </details>
        </div>
      )}

      {newer && mayEdit && !saving && (
        <p className="error" role="alert">
          {t('Somebody else saved this plan while you were editing it.')}{' '}
          {t('If you save, yours replaces theirs.')}{' '}
          <button
            onClick={() => {
              if (mayDropEdits()) onLoadNewer();
            }}
            type="button"
          >
            {t('Load their version')}
          </button>
        </p>
      )}

      {members.length === 0 ? (
        <div className="panel" inert={locked}>
          <p className="empty">
            {mayEdit
              ? t('No members to plan with yet. Import the members file below.')
              : t('No members to plan with yet. An officer has to import them first.')}
          </p>
          {mayEdit && (
            <MembersEditor
              members={baseMembers}
              onChange={(next) => {
                changeMembers(next);
                // The page fills in once members exist; open it where they
                // can be checked and saved.
                setView('members');
              }}
              onTyping={setTyping}
            />
          )}
          {membersDirty && (
            <button
              className="primary"
              disabled={allianceId === null}
              onClick={() => void save()}
              type="button"
            >
              {t('Save members')}
            </button>
          )}
          {message && <p className="note">{message}</p>}
        </div>
      ) : (
        <>
          <div className="siege-toolbar">
            <button
              className={preset === 'alliance' ? 'primary' : undefined}
              disabled={locked}
              onClick={() => void run('alliance')}
              type="button"
            >
              {t('Best for the alliance')}
            </button>
            <button
              className={preset === 'each' ? 'primary' : undefined}
              disabled={locked}
              onClick={() => void run('each')}
              type="button"
            >
              {t('Each member for themselves')}
            </button>
            <button
              className={preset === 'none' ? 'primary' : undefined}
              disabled={locked}
              onClick={() => void run('none')}
              type="button"
            >
              {t('Send nothing')}
            </button>
            {data.plan && (
              <button
                className={preset === 'saved' ? 'primary' : undefined}
                disabled={locked}
                onClick={() => void run('saved')}
                type="button"
              >
                {t('Saved plan')}
              </button>
            )}
            <label>
              {t("Don't burn")}
              <select
                disabled={locked}
                onChange={(e) => {
                  setGuard(Number(e.target.value));
                  setGuardByHand(true);
                  setPreset('edited');
                }}
                value={guard}
              >
                {GUARDS.map((g) => (
                  <option key={g} value={g}>
                    {g === 0 ? t('Off') : percent(g)}
                  </option>
                ))}
              </select>
            </label>
            {hasTeams && (
              <label>
                <input
                  checked={withinTeams}
                  onChange={(e) => setWithinTeams(e.target.checked)}
                  type="checkbox"
                />
                {t('Only within teams')}
              </label>
            )}
            {mayEdit && (
              <button
                disabled={locked || allianceId === null}
                onClick={() => void save()}
                type="button"
              >
                {t('Save plan')}
              </button>
            )}
            {busy !== null && (
              <span className="note">{t('Working… {pct}', { pct: percent(busy) })}</span>
            )}
            {preset === 'edited' && busy === null && (
              <span className="note">{t('Edited by hand')}</span>
            )}
            {message && <span className="note">{message}</span>}
          </div>

          <WaveChart
            baseline={holdCurve(baseline, members)}
            curve={holdCurve(evaluation, members)}
          />

          <Tabs
            items={[
              { id: 'plan', label: t('Plan') },
              { id: 'me', label: t('My best') },
              { id: 'teams', label: t('Teams') },
              { id: 'members', label: t('Members') },
              { id: 'notice', label: t('Notice') },
            ]}
            label={t('Siege simulator')}
            onChange={(next) => {
              if (next !== view && mayCloseTab()) {
                setView(next);
              }
            }}
            value={view}
          />

          <div className="siege-work" inert={locked}>
            {view === 'plan' && (
              <PlanView
                inspection={inspection}
                onInspection={setInspection}
                review={review}
                evaluation={evaluation}
                baseline={baseline}
                members={members}
                onPlan={(next) => {
                  setPlan(next);
                  editedByHand();
                }}
                params={params}
                plan={plan}
                scores={scores}
                scoresReadAt={scoresReadAt}
                teams={teams}
              />
            )}
            {view === 'me' && ownable.length > 0 && (
              <OwnSquads
                allianceId={allianceId}
                holds={ownEdits !== null || typing}
                mayDrop={mayCloseTab}
                mine={ownable}
                onEdits={setOwnEdits}
                onSaved={onOwnSaved}
                rounds={ownRounds}
                onTyping={setTyping}
              />
            )}
            {view === 'me' && (
              <MyBestView
                candidates={candidates}
                evaluation={evaluation}
                members={members}
                onWho={setChosen}
                who={who?.id ?? ''}
                onApply={(next) => {
                  if (!mayCloseTab()) {
                    return;
                  }
                  setPlan(next);
                  editedByHand();
                  setView('plan');
                }}
                params={params}
                plan={plan}
                teams={teams}
              />
            )}
            {view === 'me' && who !== undefined && whoRow !== undefined && (
              <HeroSquadsView
                catalogue={catalogue}
                key={who.id}
                member={who}
                members={members}
                onUse={
                  allianceId === null || whoPlayer === undefined
                    ? null
                    : async (next, nextPlan) => {
                        // Once saved, the form above starts over from these.
                        if ((ownEdits === whoPlayer || typing) && !window.confirm(question)) {
                          return false;
                        }
                        setSaving(true);
                        try {
                          await saveOwnSquads(allianceId, whoPlayer, next);
                          setPlan(nextPlan);
                          editedByHand();
                          await onOwnSaved();
                          setOwnRounds((r) => ({ ...r, [whoPlayer]: (r[whoPlayer] ?? 0) + 1 }));
                        } finally {
                          setSaving(false);
                        }
                        return true;
                      }
                }
                params={params}
                plan={plan}
                row={whoRow}
                teams={teams}
              />
            )}
            {view === 'teams' && (
              <TeamsView
                evaluation={evaluation}
                members={members}
                onTeams={(assign) => {
                  setBaseMembers((current) => withTeams(current, assign));
                  setMembersDirty(true);
                  setMessage(t('Teams changed. Save to keep them.'));
                }}
              />
            )}
            {view === 'members' && (
              <div className="panel">
                {startFromGame && membersDirty && (
                  <p className="note">
                    {t(
                      'Filled in from game data (rally lineups, arena decks, cities): not saved yet.',
                    )}
                  </p>
                )}
                {gameError && (
                  <p className="note">
                    {t('Game data unavailable: {error}', { error: gameError })}
                  </p>
                )}
                <MembersTable members={members} />
                {mayEdit && (game?.length ?? 0) > 0 && (
                  <p>
                    <button onClick={updateFromGame} type="button">
                      {t('Update from game data')}
                    </button>{' '}
                    <span className="note">
                      {t(
                        'Adds members and lineups the game has shown since; keeps what was imported or typed.',
                      )}
                    </span>
                  </p>
                )}
                {mayEdit && (
                  <MembersEditor
                    members={baseMembers}
                    ownDays={ownDays}
                    onChange={changeMembers}
                    onTyping={setTyping}
                  />
                )}
                {mayEdit && (
                  <ModelValues
                    dirty={modelDirty}
                    onLoad={(file) => void loadModel(file)}
                    onReset={() => {
                      setModel(DEFAULT_PARAMS);
                      setModelDirty(true);
                    }}
                    params={params}
                  />
                )}
                {(membersDirty || modelDirty) && (
                  <button
                    className="primary"
                    disabled={allianceId === null}
                    onClick={() => void save()}
                    type="button"
                  >
                    {t('Save members')}
                  </button>
                )}
              </div>
            )}
            {view === 'notice' && (
              <NoticeView
                members={members}
                plan={plan}
                review={review}
                changed={data.plan ? review.changed : null}
              />
            )}
          </div>
        </>
      )}
    </section>
  );
}

function WaveChart({ curve, baseline }: { curve: number[]; baseline: number[] }) {
  const t = useT();
  return (
    <div className="panel">
      <h3>{t('Cities holding each wave')}</h3>
      <div aria-label={t('Cities holding each wave')} className="siege-waves" role="img">
        {WAVE_LEVELS.map((level) => (
          <div
            className={`siege-wave${level > PHASE_SPLIT ? ' late' : ''}`}
            key={level}
            title={t('Wave {n}: {pct} hold ({base} with nothing sent)', {
              n: level,
              pct: percent(curve[level - 1] ?? 0),
              base: percent(baseline[level - 1] ?? 0),
            })}
          >
            <div className="siege-wave-bar" style={{ height: percent(curve[level - 1] ?? 0) }} />
            <div
              className="siege-wave-base"
              style={{ bottom: percent(baseline[level - 1] ?? 0) }}
            />
          </div>
        ))}
      </div>
      <div aria-hidden="true" className="siege-wave-axis">
        {WAVE_LEVELS.map((level) => (
          <span key={level}>{level}</span>
        ))}
      </div>
      <p className="note">
        {t(
          'Bars: the plan. Dashed line: nobody sends anything. Waves 21–25 are where cities fall.',
        )}
      </p>
    </div>
  );
}

/** Score the same assignments with unverified legs removed. This is a
 * sensitivity check, not another search or a lower bound on the real score. */
function RouteImpact({
  review,
  members,
  params,
  memberId,
}: {
  review: RouteReview;
  members: Member[];
  params: Params;
  memberId?: string;
}) {
  const t = useT();
  const known = useMemo(
    () => (review.missingRoutes ? evaluate(members, review.knownPlan, params) : null),
    [members, params, review],
  );
  if (!known) return null;
  const score = memberId ? known.members[memberId]?.total : known.total;
  return (
    <p className="siege-impact">
      <strong>{t('Score with known routes only · {score}', { score: points(score) })}</strong>{' '}
      {t(
        'The model uses zero distance for missing coordinates. This comparison keeps those squads home during the affected waves.',
      )}
    </p>
  );
}

function PlanView({
  inspection,
  onInspection,
  review,
  members,
  plan,
  params,
  evaluation,
  baseline,
  onPlan,
  scores,
  scoresReadAt,
  teams,
}: {
  inspection: RouteIssue | null;
  onInspection: (issue: RouteIssue | null) => void;
  review: RouteReview;
  members: Member[];
  plan: Plan;
  params: Params;
  evaluation: Evaluation;
  baseline: Evaluation;
  onPlan: (plan: Plan) => void;
  scores: Map<number, number> | null;
  scoresReadAt: string | null;
  /** Member id → team, while the searches keep to teams. */
  teams: ReadonlyMap<string, number> | undefined;
}) {
  const t = useT();
  const [search, setSearch] = useState('');
  useEffect(() => {
    if (inspection) setSearch('');
  }, [inspection]);
  const [problem, setProblem] = useState<string | null>(null);
  const targets = members.filter((m) => m.gFull !== null);
  const needle = search.trim().toLowerCase();
  const shown = members
    .filter(
      (m) =>
        needle === '' ||
        m.name.toLowerCase().includes(needle) ||
        m.squads.some((q) => q.heroes.some((h) => h.toLowerCase().includes(needle))),
    )
    .sort(
      (a, b) => (evaluation.members[b.id]?.total ?? -1) - (evaluation.members[a.id]?.total ?? -1),
    );

  const move = (member: Member, squad: Squad, phase: Phase, target: string | null) => {
    const why = moveProblem(members, plan, member, squad, phase, target, params, t);
    setProblem(why);
    if (why !== null) {
      return;
    }
    const entry = plan[squad.id] ?? { A: null, B: null };
    onPlan({ ...plan, [squad.id]: { ...entry, [phase]: target } });
  };

  const recall = (squad: Squad, value: number | null) => {
    const entry = plan[squad.id] ?? { A: null, B: null };
    const { recall: _old, ...rest } = entry;
    onPlan({ ...plan, [squad.id]: value === null ? rest : { ...rest, recall: value } });
  };

  return (
    <div className="panel">
      <input
        aria-label={t('Search a member or hero')}
        onChange={(e) => setSearch(e.target.value)}
        placeholder={t('Search a member or hero')}
        type="search"
        value={search}
      />
      {problem && (
        <p className="error" role="alert">
          {problem}
        </p>
      )}
      {scoresReadAt && (
        <p className="note">
          {t("Board: the score on the server's siege board, last read {at}.", {
            at: new Date(scoresReadAt).toLocaleString(),
          })}
        </p>
      )}
      {shown.map((member) => (
        <MemberRow
          inspection={inspection?.owner.id === member.id ? inspection : null}
          onInspection={onInspection}
          review={review}
          baseline={baseline.members[member.id]?.total ?? 0}
          board={member.gameUid === undefined ? undefined : scores?.get(member.gameUid)}
          key={member.id}
          member={member}
          onMove={move}
          onRecall={recall}
          plan={plan}
          result={evaluation.members[member.id]}
          targets={
            teams?.has(member.id)
              ? targets.filter((m) => teams.get(m.id) === teams.get(member.id))
              : targets
          }
        />
      ))}
    </div>
  );
}

/** One member: a summary line always; the squads and their selects only while
 * the row is open. Every select lists every city, so drawing all of them is
 * 40,000 options for 91 members, and each progress tick of a search redrew
 * them. */
function MemberRow({
  inspection,
  onInspection,
  review,
  member,
  result,
  baseline,
  board,
  plan,
  targets,
  onMove,
  onRecall,
}: {
  inspection: RouteIssue | null;
  onInspection: (issue: RouteIssue | null) => void;
  review: RouteReview;
  member: Member;
  result: MemberResult | undefined;
  baseline: number;
  board: number | undefined;
  plan: Plan;
  targets: Member[];
  onMove: (member: Member, squad: Squad, phase: Phase, target: string | null) => void;
  onRecall: (squad: Squad, recall: number | null) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const details = useRef<HTMLDetailsElement>(null);
  const field = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    if (!inspection || !details.current) return;
    details.current.open = true;
    setOpen(true);
    if (open) {
      // Focus alone can leave the select largely hidden under a clipped table.
      field.current?.focus({ preventScroll: true });
      field.current?.scrollIntoView?.({ block: 'center', inline: 'center' });
      onInspection(null);
    }
  }, [open, inspection, onInspection]);
  const gain = (result?.total ?? 0) - baseline;
  const keeperName = (phase: Phase) => {
    const id = result?.keeper[phase];
    const index = member.squads.findIndex((q) => q.id === id);
    const squad = member.squads[index];
    return squad ? teamName(squad, index, t) : t('nobody');
  };
  return (
    <details
      ref={details}
      className="siege-member"
      onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
    >
      <summary>
        <span className="name">{member.name}</span>
        <span className="meta">
          {t('Garrison {cp} · up to {count} out', {
            cp: cp(member.gFull),
            count: capOf(member),
          })}
        </span>
        {board !== undefined && (
          <span className="meta">{t('Board: {score}', { score: points(board) })}</span>
        )}
        <span className="score num">
          {points(result?.total)}
          {result?.total != null && gain > 0.5 && (
            <span className="growth-up"> +{points(gain)}</span>
          )}
        </span>
      </summary>
      {open && (
        <>
          {member.gFull === null ? (
            <p className="note">{t('No garrison CP on record, so this city is not simulated.')}</p>
          ) : (
            <>
              {member.squads.some((q) => q.home) && (
                <p className="keeper">
                  {t('Defending at home: waves 1–20 {a} ({cpA}) · 21–25 {b} ({cpB})', {
                    a: keeperName('A'),
                    cpA: cp(result?.garrison.A),
                    b: keeperName('B'),
                    cpB: cp(result?.garrison.B),
                  })}
                </p>
              )}
              <div className="siege-holds">
                {WAVE_LEVELS.filter((level) => level > PHASE_SPLIT).map((level) => {
                  const p = result?.holds[level - 1] ?? 0;
                  return (
                    <span className={`siege-tag${p < 0.5 ? ' low' : ''}`} key={level}>
                      {t('Wave {n}: {pct}', { n: level, pct: percent(p) })}
                    </span>
                  );
                })}
              </div>
            </>
          )}
          {member.squads.length > 0 && (
            <div className="table-wrap">
              <table className="compact siege-assignments">
                <thead>
                  <tr>
                    <th className="label" scope="col">
                      {t('Lineup')}
                    </th>
                    <th className="num" scope="col">
                      CP
                    </th>
                    <th scope="col">{t('Waves 1–20')}</th>
                    <th scope="col">{t('Waves 21–25')}</th>
                    <th scope="col">{t('Comes home')}</th>
                    <th className="num" scope="col">
                      {t('Points')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {member.squads.map((squad, index) => {
                    const earned = (result?.given ?? [])
                      .filter((g) => g.squad === squad.id)
                      .reduce((sum, g) => sum + g.points, 0);
                    const source = sourceLabel(squad, t);
                    const entry = plan[squad.id];
                    const out = entry !== undefined && (entry.A !== null || entry.B !== null);
                    const trips = result?.trips[squad.id];
                    const walk = result?.switches[squad.id];
                    const missing = review.issues.get(squad.id)?.missing ?? [];
                    return (
                      <tr key={squad.id}>
                        <th className="label" scope="row">
                          {teamName(squad, index, t)}
                          {squad.home && <span className="siege-tag">{t('Garrison')}</span>}
                          {source && <span className="siege-tag">{source}</span>}
                          <div className="siege-heroes muted">
                            {squad.heroes.length > 0
                              ? squad.heroes.join(' · ')
                              : t('Heroes unknown')}
                            {squad.speed !== undefined &&
                              ` · ${t('{speed} tiles/s', { speed: squad.speed })}`}
                          </div>
                        </th>
                        <td className="num">{cp(squad.cp)}</td>
                        {PHASES.map((phase) => (
                          <td key={phase} className="siege-choice">
                            <span className="siege-mobile-label" aria-hidden="true">
                              {phase === 'A' ? t('Waves 1–20') : t('Waves 21–25')}
                            </span>
                            <select
                              ref={
                                inspection?.squad.id === squad.id && inspection.focus === phase
                                  ? field
                                  : undefined
                              }
                              aria-label={t('{squad} in waves {waves}', {
                                squad: teamName(squad, index, t),
                                waves: phase === 'A' ? '1–20' : '21–25',
                              })}
                              onChange={(e: ChangeEvent<HTMLSelectElement>) =>
                                onMove(member, squad, phase, e.target.value || null)
                              }
                              value={plan[squad.id]?.[phase] ?? ''}
                            >
                              <option value="">{t('Stay home')}</option>
                              {targets
                                .filter((m) => m.id !== member.id)
                                .map((m) => (
                                  <option key={m.id} value={m.id}>
                                    {m.name}
                                  </option>
                                ))}
                            </select>
                            {missing.includes(phase) && (
                              <div className="siege-walk late">{t('Travel time unknown')}</div>
                            )}
                            {phase === 'B' && missing.length === 0 && <WalkNote walk={walk} />}
                          </td>
                        ))}
                        <td className="siege-choice">
                          <span className="siege-mobile-label" aria-hidden="true">
                            {t('Comes home')}
                          </span>
                          {out ? (
                            <>
                              <select
                                aria-label={t('When {squad} comes home', {
                                  squad: teamName(squad, index, t),
                                })}
                                onChange={(e: ChangeEvent<HTMLSelectElement>) =>
                                  onRecall(
                                    squad,
                                    e.target.value === '' ? null : Number(e.target.value),
                                  )
                                }
                                value={entry?.recall ?? ''}
                              >
                                {RECALLS.map((r) => (
                                  <option key={r ?? 'beaten'} value={r ?? ''}>
                                    {recallLabel(r, t)}
                                  </option>
                                ))}
                              </select>
                              {trips && (trips.beaten > 0 || trips.recalled > 0) && (
                                <div className="muted">
                                  {t('{beaten} beaten · {recalled} called back', { ...trips })}
                                </div>
                              )}
                            </>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="num siege-choice">
                          <span className="siege-mobile-label" aria-hidden="true">
                            {t('Points')}
                          </span>
                          {earned > 0 ? `+${points(earned)}` : '—'}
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
    </details>
  );
}

/** What a My best search was run against. */
interface Inputs {
  plan: Plan;
  params: Params;
  members: Member[];
  who: string;
  /** The teams it kept to, or none: switching "Only within teams" changes it. */
  teams: ReadonlyMap<string, number> | undefined;
}

function MyBestView({
  members,
  plan,
  params,
  evaluation,
  candidates,
  who,
  onWho,
  onApply,
  teams,
}: {
  /** The members with something to plan. */
  candidates: Member[];
  who: string;
  onWho: (id: string) => void;
  members: Member[];
  plan: Plan;
  params: Params;
  evaluation: Evaluation;
  onApply: (plan: Plan) => void;
  teams: ReadonlyMap<string, number> | undefined;
}) {
  const t = useT();
  const [found, setFound] = useState<{
    plan: Plan;
    total: number;
    inputs: Inputs;
    review: RouteReview;
  } | null>(null);
  const [compared, setCompared] = useState<{
    rows: { squad: string | null; total: number }[];
    inputs: Inputs;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const member = members.find((m) => m.id === who);
  const nothingToPlace = member === undefined || member.squads.length === 0;
  // A result answers the plan, guard, members and teams it was searched
  // with. Once any of them changes (a preset, the guard, a hand edit, the
  // team switch) it is dropped from the screen, so "Use this" never brings
  // back a superseded plan.
  const inputs: Inputs = { plan, params, members, who, teams };
  const fresh = (result: { inputs: Inputs } | null) =>
    result !== null &&
    result.inputs.plan === plan &&
    result.inputs.params === params &&
    result.inputs.members === members &&
    result.inputs.who === who &&
    result.inputs.teams === teams;
  const best = fresh(found) ? found : null;
  const locks = fresh(compared) ? (compared?.rows ?? null) : null;

  const find = async () => {
    if (member === undefined) {
      return;
    }
    setBusy(true);
    // Start from the plan on screen with this member's squads home, so the
    // answer is their best against what everybody else is doing.
    const start: Plan = { ...plan };
    for (const q of member.squads) {
      start[q.id] = { A: null, B: null };
    }
    const objective = { kind: 'member', id: member.id } as const;
    const asked = inputs;
    const next = await optimize(members, start, params, objective, { teams });
    const result = evaluate(members, next, params);
    setFound({
      plan: next,
      total: result.members[member.id]?.total ?? 0,
      review: reviewRoutes(members, next, result, plan),
      inputs: asked,
    });
    setBusy(false);
  };

  const compare = async () => {
    if (member === undefined) {
      return;
    }
    setBusy(true);
    const start: Plan = { ...plan };
    for (const q of member.squads) {
      start[q.id] = { A: null, B: null };
    }
    const objective = { kind: 'member', id: member.id } as const;
    const asked = inputs;
    const rows: { squad: string | null; total: number }[] = [];
    for (const squad of [null, ...member.squads.map((q) => q.id)]) {
      const locked = squad === null ? new Set<string>() : new Set([squad]);
      const next = await optimize(members, start, params, objective, { locked, teams });
      rows.push({ squad, total: evaluate(members, next, params).members[member.id]?.total ?? 0 });
      await yieldToBrowser();
    }
    setCompared({ rows, inputs: asked });
    setBusy(false);
  };

  // Stay until beaten against calling home early, every squad of theirs
  // that goes out on one rule: on the best found, else the plan on screen.
  const recalls = useMemo(
    () => (member ? recallCompare(members, best?.plan ?? plan, params, member.id) : []),
    [members, best, plan, params, member],
  );
  const bestRecall = recalls.length > 0 ? Math.max(...recalls.map((r) => r.total)) : null;
  const anyOut = member?.squads.some((q) => {
    const entry = (best?.plan ?? plan)[q.id];
    return entry !== undefined && (entry.A !== null || entry.B !== null);
  });

  const now = member ? evaluation.members[member.id]?.total : null;
  const bestLock = locks ? Math.max(...locks.map((r) => r.total)) : null;
  const nameOf = (id: string | null) =>
    id === null ? t('Stay home') : (members.find((m) => m.id === id)?.name ?? id);

  return (
    <div className="panel">
      <p className="note">
        {t(
          'Your squads only, everybody else as the plan has them: where to send each squad for your highest score, within the burn guard.',
        )}
      </p>
      <div className="siege-toolbar">
        <select
          aria-label={t('Member')}
          onChange={(e) => {
            onWho(e.target.value);
          }}
          value={who}
        >
          {candidates.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
        <button disabled={busy || nothingToPlace} onClick={() => void find()} type="button">
          {t('Find my best')}
        </button>
        <button disabled={busy || nothingToPlace} onClick={() => void compare()} type="button">
          {t('Which squad to keep home')}
        </button>
        {busy && <span className="note">{t('Working…')}</span>}
      </div>
      {member && nothingToPlace && (
        <p className="note">
          {t('No squads of {name} are known yet. Build them from heroes below.', {
            name: member.name,
          })}
        </p>
      )}
      {member && best && (
        <>
          <p>
            {t('Now {now}. Best {best}.', { now: points(now), best: points(best.total) })}{' '}
            <button className="primary" onClick={() => onApply(best.plan)} type="button">
              {t('Use this')}
            </button>
          </p>
          {best.review.missingRoutes > 0 && (
            <>
              <strong>
                {t('Routes missing coordinates ({count})', { count: best.review.missingRoutes })}
              </strong>
              <RouteImpact
                review={best.review}
                members={members}
                params={params}
                memberId={member.id}
              />
            </>
          )}
          <div className="table-wrap">
            <table className="compact">
              <thead>
                <tr>
                  <th className="label" scope="col">
                    {t('Lineup')}
                  </th>
                  <th scope="col">{t('Waves 1–20')}</th>
                  <th scope="col">{t('Waves 21–25')}</th>
                  <th scope="col">{t('Comes home')}</th>
                </tr>
              </thead>
              <tbody>
                {member.squads.map((squad, index) => {
                  const entry = best.plan[squad.id];
                  const issue = best.review.issues.get(squad.id);
                  const out = entry !== undefined && (entry.A !== null || entry.B !== null);
                  return (
                    <tr key={squad.id}>
                      <th className="label" scope="row">
                        {teamName(squad, index, t)} <span className="muted">{cp(squad.cp)}</span>
                      </th>
                      {PHASES.map((phase) => (
                        <td key={phase}>
                          {nameOf(entry?.[phase] ?? null)}
                          {issue?.missing.includes(phase) && (
                            <div className="siege-walk late">{t('Travel time unknown')}</div>
                          )}
                          {phase === 'B' && issue?.lateSeconds != null && (
                            <div className="siege-walk late">
                              {t('Wave 21 +{seconds} s', { seconds: Math.ceil(issue.lateSeconds) })}
                            </div>
                          )}
                        </td>
                      ))}
                      <td>{out ? recallLabel(entry?.recall ?? null, t) : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
      {member && anyOut && recalls.length > 0 && (
        <div className="table-wrap">
          <table className="compact">
            <thead>
              <tr>
                <th className="label" scope="col">
                  {t('Every squad out comes home')}
                </th>
                <th className="num" scope="col">
                  {t('Score')}
                </th>
              </tr>
            </thead>
            <tbody>
              {recalls.map((row) => (
                <tr
                  className={row.total === bestRecall ? 'siege-best' : undefined}
                  key={row.recall ?? 'beaten'}
                >
                  <th className="label" scope="row">
                    {recallLabel(row.recall, t)}
                  </th>
                  <td className="num">{points(row.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {member && locks && (
        <div className="table-wrap">
          <table className="compact">
            <thead>
              <tr>
                <th className="label" scope="col">
                  {t('Kept home the whole siege')}
                </th>
                <th className="num" scope="col">
                  {t('Best score')}
                </th>
              </tr>
            </thead>
            <tbody>
              {locks.map((row) => {
                const index = member.squads.findIndex((q) => q.id === row.squad);
                const squad = member.squads[index];
                return (
                  <tr
                    className={row.total === bestLock ? 'siege-best' : undefined}
                    key={row.squad ?? 'none'}
                  >
                    <th className="label" scope="row">
                      {squad ? teamName(squad, index, t) : t('None: everything may go')}
                    </th>
                    <td className="num">{points(row.total)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** The walk between the phases, and the waves it costs. */
function WalkNote({ walk }: { walk: Switch | undefined }) {
  const t = useT();
  if (walk === undefined) {
    return null;
  }
  return (
    <div className={`siege-walk${walk.late > 0 ? ' late' : ''}`}>
      {walk.late > 0
        ? t('{seconds} s walk: arrives {late} s into wave 21', {
            seconds: Math.round(walk.seconds),
            late: Math.round(walk.late),
          })
        : t('{seconds} s walk', { seconds: Math.round(walk.seconds) })}
    </div>
  );
}

/** The model's fitted values: load a refit (JSON) after a siege, or go back
 * to the 2026-12-10 fit. */
function ModelValues({
  params,
  dirty,
  onLoad,
  onReset,
}: {
  params: Params;
  dirty: boolean;
  onLoad: (file: File | undefined) => void;
  onReset: () => void;
}) {
  const t = useT();
  const download = () => {
    const { guard: _guard, ...model } = params;
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(model, null, 2)], { type: 'application/json' }),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = 'siege-model.json';
    link.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="siege-model">
      <h3>{t('Model values')}</h3>
      <p className="note">
        {t(
          'Base {base} points · {perUnit} points a battle unit · squads walk {speed} tiles/s where none was seen · beaten below {below} and home at {beaten} tiles/s.',
          {
            base: points(params.basePoints),
            perUnit: params.pointsPerUnit,
            speed: params.defaultSpeed,
            below: percent(params.beatenBelow),
            beaten: params.beatenSpeed,
          },
        )}
        {dirty && ` ${t('Not saved yet.')}`}
      </p>
      <div className="siege-toolbar">
        <label>
          {t('Load model values (JSON)')}{' '}
          <input
            accept="application/json,.json"
            onChange={(e) => onLoad(e.target.files?.[0])}
            type="file"
          />
        </label>
        <button onClick={download} type="button">
          {t('Download model values')}
        </button>
        <button onClick={onReset} type="button">
          {t('Back to the 2026-12-10 fit')}
        </button>
      </div>
    </div>
  );
}

function MembersTable({ members }: { members: Member[] }) {
  const t = useT();
  return (
    <div className="table-wrap">
      <table className="compact">
        <thead>
          <tr>
            <th className="label" scope="col">
              {t('Member')}
            </th>
            <th className="num" scope="col">
              {t('Garrison')}
            </th>
            <th className="num" scope="col">
              {t('All squads out')}
            </th>
            <th className="num" scope="col">
              {t('Out at once')}
            </th>
            <th scope="col">{t('Squads')}</th>
          </tr>
        </thead>
        <tbody>
          {members.map((m) => (
            <tr key={m.id}>
              <th className="label" scope="row">
                {m.name}
                {m.garrisonHeroes && m.garrisonHeroes.length > 0 && (
                  <div className="siege-heroes muted">{m.garrisonHeroes.join(' · ')}</div>
                )}
                {m.own !== undefined && (
                  <div className="note">{t('Own squads · {day}', { day: m.own || '—' })}</div>
                )}
              </th>
              <td className="num">{cp(m.gFull)}</td>
              <td className="num">{cp(m.gOut)}</td>
              <td className="num">
                {capOf(m)}
                <PassHint member={m} />
              </td>
              <td className="siege-heroes">
                {m.squads.map((q, i) => `${teamName(q, i, t)} ${cp(q.cp)}`).join(', ')}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** For data.enter: import the members file, and correct one member at a time. */
/** A text field that keeps what is typed and hands it over on leaving the
 * field (or Enter). Parsing every keystroke and drawing the result back made
 * "1." read 1, so 1.5 came out as 15, and ate the comma in a hero list. */
function DraftInput({
  label,
  value,
  onCommit,
  onTyping,
  size,
  inputMode,
}: {
  label: string;
  value: string;
  onCommit: (text: string) => void;
  /** Whether the field holds text it has not handed over. */
  onTyping: (typing: boolean) => void;
  size: number;
  inputMode?: 'decimal';
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const typing = draft !== null && draft !== value;
  useEffect(() => {
    // Only the field being typed in reports, so the others cannot unsay it.
    if (!typing) return;
    onTyping(true);
    return () => onTyping(false);
  }, [typing, onTyping]);
  return (
    <label>
      {label}
      <input
        inputMode={inputMode}
        onBlur={() => {
          if (draft !== null) {
            onCommit(draft);
            setDraft(null);
          }
        }}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.currentTarget.blur();
          }
        }}
        size={size}
        value={draft ?? value}
      />
    </label>
  );
}

function MembersEditor({
  members,
  ownDays,
  onChange,
  onTyping,
}: {
  members: Member[];
  /** Members who put in their own squads, and the day: those are used. */
  ownDays?: ReadonlyMap<string, string>;
  onChange: (members: Member[]) => void;
  onTyping: (typing: boolean) => void;
}) {
  const t = useT();
  const [problem, setProblem] = useState<string | null>(null);
  const [who, setWho] = useState(members[0]?.id ?? '');
  const member = members.find((m) => m.id === who) ?? members[0];

  const importFile = async (file: File | undefined) => {
    if (file === undefined) {
      return;
    }
    try {
      onChange(parseMembers(JSON.parse(await file.text())));
      setProblem(null);
    } catch (error) {
      setProblem(
        t('Could not import that file: {error}', {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  };

  const update = (patch: Partial<Member>) => {
    if (member === undefined) {
      return;
    }
    onChange(members.map((m) => (m.id === member.id ? { ...m, ...patch } : m)));
  };
  const updateSquad = (squadId: string, patch: Partial<Squad>) => {
    if (member === undefined) {
      return;
    }
    update({ squads: member.squads.map((q) => (q.id === squadId ? { ...q, ...patch } : q)) });
  };
  const number = (value: string) => {
    const n = Number(value);
    return value.trim() === '' || !Number.isFinite(n) ? null : n;
  };

  return (
    <div className="panel">
      <h3>{t('Edit members')}</h3>
      <label>
        {t('Import members (JSON)')}{' '}
        <input
          accept="application/json,.json"
          onChange={(e) => void importFile(e.target.files?.[0])}
          type="file"
        />
      </label>
      {problem && (
        <p className="error" role="alert">
          {problem}
        </p>
      )}
      {members.length > 0 && (
        <>
          <p>
            <select
              aria-label={t('Member')}
              onChange={(e) => setWho(e.target.value)}
              value={member?.id ?? ''}
            >
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </p>
          {member && ownDays?.has(member.id) && (
            <p className="note">
              {t('{name} put in their own squads ({day}); plans use those, not these.', {
                name: member.name,
                day: ownDays.get(member.id) || '—',
              })}
            </p>
          )}
          {member && (
            <div className="siege-toolbar">
              <DraftInput
                label={t('Garrison')}
                inputMode="decimal"
                onCommit={(text) => update({ gFull: number(text), garrisonSource: 'manual' })}
                onTyping={onTyping}
                size={6}
                value={member.gFull === null ? '' : String(member.gFull)}
              />
              <DraftInput
                label={t('All squads out')}
                inputMode="decimal"
                onCommit={(text) => update({ gOut: number(text), garrisonSource: 'manual' })}
                onTyping={onTyping}
                size={6}
                value={member.gOut === null ? '' : String(member.gOut)}
              />
              <label>
                {t('Out at once')}
                <select
                  onChange={(e) =>
                    update({ maxOut: e.target.value === '4' ? 4 : 3, maxOutSource: 'manual' })
                  }
                  value={member.maxOut}
                >
                  <option value={3}>3</option>
                  <option value={4}>{t('4 (monthly pass)')}</option>
                </select>
              </label>
            </div>
          )}
          {member?.squads.map((squad, index) => (
            <div className="siege-toolbar" key={squad.id}>
              <strong>{teamName(squad, index, t)}</strong>
              <DraftInput
                label={'CP'}
                inputMode="decimal"
                onCommit={(text) =>
                  updateSquad(squad.id, { cp: number(text) ?? 0, source: 'manual' })
                }
                onTyping={onTyping}
                size={6}
                value={String(squad.cp)}
              />
              <DraftInput
                label={t('Heroes')}
                onCommit={(text) =>
                  updateSquad(squad.id, {
                    heroes: text
                      .split(',')
                      .map((h) => h.trim())
                      .filter((h) => h !== ''),
                    source: 'manual',
                  })
                }
                onTyping={onTyping}
                size={40}
                value={squad.heroes.join(', ')}
              />
              <label>
                <input
                  checked={squad.home === true}
                  name={`home-${member.id}`}
                  onChange={() =>
                    update({
                      squads: member.squads.map((q) =>
                        q.id === squad.id ? { ...q, home: true } : { ...q, home: undefined },
                      ),
                    })
                  }
                  type="radio"
                />
                {t('Garrison')}
              </label>
            </div>
          ))}
        </>
      )}
    </div>
  );
}

/** Why the cap is what it is: the evidence there is for a pass (0390). */
function PassHint({ member }: { member: Member }) {
  const t = useT();
  const lines: string[] = [];
  if (member.fourAtOnce) {
    lines.push(t('4 out {day}', { day: member.fourAtOnce }));
  }
  if (member.passUntil) {
    lines.push(t('pass until {day}', { day: member.passUntil }));
  }
  return lines.length === 0 ? null : <div className="note">{lines.join(' · ')}</div>;
}

/** Garrison plus four out: the most squads a member has. */
const MAX_OWN_SQUADS = 5;

/** The viewer's own siege squads (0390): a rally lineup is often not the
 * siege one, so they put in their own and every plan uses it for them. */
function OwnSquads({
  allianceId,
  holds,
  mayDrop,
  mine,
  onEdits,
  onSaved,
  onTyping,
  rounds,
}: {
  allianceId: string | null;
  /** Whether something here is unsaved, text still being typed included. */
  holds: boolean;
  /** Asks, when something here is unsaved, whether it may go. */
  mayDrop: () => boolean;
  /** This account's characters, and when each one's own squads were saved. */
  mine: { playerId: string; member: Member; savedAt: string | null }[];
  /** Whose edits the form holds and has not saved; null for none. */
  onEdits: (playerId: string | null) => void;
  onSaved: () => Promise<boolean>;
  onTyping: (typing: boolean) => void;
  /** By character, changes when the squads were replaced from this page but
   * outside the form, which then starts over whatever it holds. */
  rounds: Readonly<Record<string, number>>;
}) {
  const t = useT();
  const [who, setWho] = useState(mine[0]?.playerId ?? '');
  const [message, setMessage] = useState<string | null>(null);
  // The save the form was opened from. The edits live in the form, so a newer
  // one, from another device, waits while it holds any.
  const [opened, setOpened] = useState<{ form: string; savedAt: string | null } | null>(null);
  const chosen = mine.find((x) => x.playerId === who) ?? mine[0];
  if (chosen === undefined) {
    return null;
  }
  const form = `${chosen.playerId}:${rounds[chosen.playerId] ?? 0}`;
  const newer = opened?.form === form && opened.savedAt !== chosen.savedAt;
  const waits = newer && holds;
  if (!waits && (newer || opened?.form !== form)) {
    setOpened({ form, savedAt: chosen.savedAt });
  }
  const savedAt = waits ? opened.savedAt : chosen.savedAt;
  return (
    <div className="panel">
      <h3>{t('My siege squads')}</h3>
      <p className="note">
        {t(
          'Put in the squads you use in a siege: every plan then uses them for you. Everyone in the alliance sees them.',
        )}
      </p>
      {mine.length > 1 && (
        <p>
          <select
            aria-label={t('Character')}
            onChange={(e) => {
              if (!mayDrop()) {
                return;
              }
              setWho(e.target.value);
              setMessage(null);
            }}
            value={chosen.playerId}
          >
            {mine.map((x) => (
              <option key={x.playerId} value={x.playerId}>
                {x.member.name}
              </option>
            ))}
          </select>
        </p>
      )}
      {waits && (
        <p className="error" role="alert">
          {t(
            'Your squads were changed on another device while you were editing them. If you save, what is here replaces that.',
          )}{' '}
          <button
            onClick={() => {
              if (mayDrop()) {
                setOpened(null);
                setMessage(null);
              }
            }}
            type="button"
          >
            {t('Load the saved squads')}
          </button>
        </p>
      )}
      <OwnSquadsForm
        allianceId={allianceId}
        key={`${form}:${savedAt ?? 'none'}`}
        mayDrop={mayDrop}
        member={chosen.member}
        onEdits={onEdits}
        onMessage={setMessage}
        onSaved={onSaved}
        onTyping={onTyping}
        playerId={chosen.playerId}
      />
      {message && <p className="note">{message}</p>}
    </div>
  );
}

function OwnSquadsForm({
  allianceId,
  mayDrop,
  playerId,
  member,
  onEdits,
  onMessage,
  onSaved,
  onTyping,
}: {
  allianceId: string | null;
  mayDrop: () => boolean;
  playerId: string;
  member: Member;
  onEdits: (playerId: string | null) => void;
  onMessage: (message: string | null) => void;
  onSaved: () => Promise<boolean>;
  onTyping: (typing: boolean) => void;
}) {
  const t = useT();
  const [draft, setDraft] = useState<Member>(member);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    onEdits(dirty ? playerId : null);
    return () => onEdits(null);
  }, [dirty, onEdits, playerId]);
  const [busy, setBusy] = useState(false);
  const update = (patch: Partial<Member>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setDirty(true);
    onMessage(null);
  };
  const updateSquad = (squadId: string, patch: Partial<Squad>) =>
    update({ squads: draft.squads.map((q) => (q.id === squadId ? { ...q, ...patch } : q)) });
  const number = (value: string) => {
    const n = Number(value);
    return value.trim() === '' || !Number.isFinite(n) ? null : n;
  };
  const fail = (error: unknown) =>
    onMessage(error instanceof Error ? error.message : String(error));

  const save = async () => {
    if (allianceId === null) {
      return;
    }
    setBusy(true);
    try {
      await saveOwnSquads(allianceId, playerId, draft);
      onMessage(t('Your squads are saved: plans now use them for you.'));
      // Unsaved until it has been read back: the form then starts over from it,
      // and not from what another device saved before it.
      if (await onSaved()) {
        setDirty(false);
      }
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  };
  const reset = async () => {
    if (allianceId === null || !mayDrop()) {
      return;
    }
    setBusy(true);
    try {
      await deleteOwnSquads(allianceId, playerId);
      onMessage(t('Your squads are taken out: plans use the saved ones for you again.'));
      if (await onSaved()) {
        setDirty(false);
      }
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div inert={busy}>
      <div className="siege-toolbar">
        <DraftInput
          label={t('Garrison')}
          inputMode="decimal"
          onCommit={(text) => update({ gFull: number(text) })}
          onTyping={onTyping}
          size={6}
          value={draft.gFull === null ? '' : String(draft.gFull)}
        />
        <DraftInput
          label={t('All squads out')}
          inputMode="decimal"
          onCommit={(text) => update({ gOut: number(text) })}
          onTyping={onTyping}
          size={6}
          value={draft.gOut === null ? '' : String(draft.gOut)}
        />
        <label>
          {t('Out at once')}
          <select
            onChange={(e) => update({ maxOut: e.target.value === '4' ? 4 : 3 })}
            value={draft.maxOut}
          >
            <option value={3}>3</option>
            <option value={4}>{t('4 (monthly pass)')}</option>
          </select>
        </label>
        <PassHint member={member} />
      </div>
      {draft.squads.map((squad, index) => (
        <div className="siege-toolbar" key={squad.id}>
          <strong>{teamName(squad, index, t)}</strong>
          <DraftInput
            label={'CP'}
            inputMode="decimal"
            onCommit={(text) => updateSquad(squad.id, { cp: number(text) ?? 0 })}
            onTyping={onTyping}
            size={6}
            value={String(squad.cp)}
          />
          <DraftInput
            label={t('Heroes')}
            onCommit={(text) =>
              updateSquad(squad.id, {
                heroes: text
                  .split(',')
                  .map((h) => h.trim())
                  .filter((h) => h !== ''),
              })
            }
            onTyping={onTyping}
            size={40}
            value={squad.heroes.join(', ')}
          />
          <label>
            <input
              checked={squad.home === true}
              name={`own-home-${draft.id}`}
              onChange={() =>
                update({
                  squads: draft.squads.map((q) =>
                    q.id === squad.id ? { ...q, home: true } : { ...q, home: undefined },
                  ),
                })
              }
              type="radio"
            />
            {t('Garrison')}
          </label>
          <button
            onClick={() => update({ squads: draft.squads.filter((q) => q.id !== squad.id) })}
            type="button"
          >
            {t('Remove')}
          </button>
        </div>
      ))}
      <div className="siege-toolbar">
        <button
          disabled={draft.squads.length >= MAX_OWN_SQUADS}
          onClick={() =>
            update({
              squads: [
                ...draft.squads,
                { id: `${draft.id}-own-${Date.now().toString(36)}`, cp: 0, heroes: [] },
              ],
            })
          }
          type="button"
        >
          {t('Add squad')}
        </button>
        <button
          className="primary"
          disabled={busy || !dirty || allianceId === null}
          onClick={() => void save()}
          type="button"
        >
          {t('Save my squads')}
        </button>
        {member.own !== undefined && (
          <button disabled={busy || allianceId === null} onClick={() => void reset()} type="button">
            {t('Use the saved squads again')}
          </button>
        )}
      </div>
    </div>
  );
}

function NoticeView({
  members,
  plan,
  changed,
  review,
}: { members: Member[]; plan: Plan; changed: ReadonlySet<string> | null; review: RouteReview }) {
  const t = useT();
  const [changesOnly, setChangesOnly] = useState(false);
  const [includeWarnings, setIncludeWarnings] = useState(true);
  let hasWarnings = false;
  const [copyResult, setCopyResult] = useState<{ text: string; ok: boolean } | null>(null);
  const preview = useRef<HTMLTextAreaElement>(null);
  const changes = changesOnly && !!changed?.size;
  const nameOf = (id: string | null) =>
    id === null ? t('home') : (members.find((m) => m.id === id)?.name ?? id);
  const lines: string[] = [
    changes
      ? `${t('Zombie Siege plan')} · ${t('Changes since the saved plan')}`
      : t('Zombie Siege plan'),
  ];
  for (const member of members) {
    member.squads.forEach((squad, index) => {
      const entry = plan[squad.id];
      const out = entry?.A || entry?.B;
      if (changes ? !changed?.has(squad.id) : !out) return;
      const order = t('{member} · {team}: waves 1–20 → {a}, 21–25 → {b}', {
        member: member.name,
        team: teamName(squad, index, t),
        a: nameOf(entry?.A ?? null),
        b: nameOf(entry?.B ?? null),
      });
      lines.push(out ? `${order} · ${recallLabel(entry?.recall ?? null, t)}` : order);
      const issue = review.issues.get(squad.id);
      const warning = issue && routeWarning(issue, t);
      if (warning) {
        hasWarnings = true;
        if (includeWarnings) lines.push(`  ⚠ ${warning}`);
      }
    });
  }
  if (lines.length === 1) {
    lines.push(t('Nobody sends anything in this plan.'));
  }
  const text = lines.join('\n');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopyResult({ text, ok: true });
    } catch {
      setCopyResult({ text, ok: false });
      preview.current?.select();
    }
  };
  return (
    <div className="panel">
      <p className="siege-toolbar">
        {changed && changed.size > 0 && (
          <label>
            <input
              type="checkbox"
              checked={changes}
              onChange={(event) => setChangesOnly(event.target.checked)}
            />
            {t('Changes since the saved plan')}
          </label>
        )}
        {hasWarnings && (
          <label>
            <input
              type="checkbox"
              checked={includeWarnings}
              onChange={(event) => setIncludeWarnings(event.target.checked)}
            />
            {t('Include travel warnings')}
          </label>
        )}
        <button onClick={copy} type="button">
          {t('Copy')}
        </button>
        {copyResult?.text === text && (
          <output className="note">{copyResult.ok ? t('Copied.') : t('Could not copy')}</output>
        )}
      </p>
      <textarea
        ref={preview}
        aria-label={t('Notice')}
        className="siege-notice"
        readOnly
        value={text}
      />
    </div>
  );
}
