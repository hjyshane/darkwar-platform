// The calculator reference page: what a range costs, with no account open.
//
// The planner is account-bound and goal-oriented; this is its shareable
// sibling for the quick question ("what does HQ 28 to 30 cost") and the link
// that answers it in alliance chat. The address holds the subject, levels
// and buffs. Manual stock and prerequisite levels stay on the page. Costs are the planner's own
// (plan.ts through model.ts and data.ts), so the two cannot disagree.

import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '../../lib/i18n';
import { replaceHash, useHash } from '../../lib/useHash';
import { fetchMaterialNames, fetchResearchTabs, fetchTiers } from '../planner/data';
import { type Tiers, WATCHTOWER } from '../planner/levels';
import { bookKey, totals } from '../planner/plan';
import { CalculatorForm } from './CalculatorForm';
import { CalculatorResult } from './CalculatorResult';
import { PetTraining } from './PetTraining';
import './calculator.css';
import { chipSubjectName } from './chips';
import { fetchCalculatorSubjects, fetchExpCards, loadSteps } from './data';
import { gearTrackName, initialRange, isPromotion } from './gear';
import {
  type FormKind,
  SHARED_KINDS,
  buffsFor,
  goalsFor,
  hasPrerequisites,
  isVehicleTrack,
  levelFloor,
  levelName,
  notesFor,
  planTables,
  withoutInertBuffs,
} from './model';
import { PET_INTERVAL, petSkillAt } from './petSkills';
import { planWithPrerequisites } from './prereqs';
import { filterSubjects } from './search';
import { groupBySeason, isSeasonBuilding } from './seasons';
import { PET_GRADES } from './trainingModel';
import { OUR_SERVER, groupByTree } from './trees';
import {
  type CalculatorState,
  DEFAULT_STATE,
  calculatorHash,
  clampToRange,
  parseCalculatorHash,
  trainingState,
} from './url';

const HOUR = 60 * 60_000;
const NO_BONUSES = { constructionSpeed: 0, researchSpeed: 0, costReduction: 0 };
const NO_TIERS: Tiers = new Map();
const NO_LEVELS: ReadonlyMap<string, number> = new Map();

function CopyLink({ state }: { state: CalculatorState }) {
  const t = useT();
  const [said, setSaid] = useState<string | null>(null);
  const copy = async () => {
    const link = `${window.location.origin}${window.location.pathname}${calculatorHash(state)}`;
    try {
      await navigator.clipboard.writeText(link);
      setSaid(t('Copied'));
    } catch {
      // No clipboard permission (or an insecure origin): the address bar
      // already holds the same link.
      setSaid(t('Copy it from the address bar'));
    }
  };
  return (
    <>
      <button className="calc-copy" onClick={copy} type="button">
        {t('Copy link')}
      </button>
      {said !== null && <output className="calc-copied">{said}</output>}
    </>
  );
}

export function CalculatorPage() {
  const t = useT();
  const hash = useHash();
  const state = useMemo(() => {
    const parsed = parseCalculatorHash(hash);
    return parsed.training && !parsed.pet
      ? trainingState(null, parsed.from, parsed.subject)
      : parsed;
  }, [hash]);
  const write = (next: CalculatorState) => replaceHash(calculatorHash(withoutInertBuffs(next)));
  // "Season building" is a way of finding a building, so it lives here and
  // not in the address: a link to a season building opens under it anyway.
  const [seasonPicked, setSeasonPicked] = useState(false);
  const [pickedSeason, setPickedSeason] = useState<number | null>(null);
  // The research tree is the same kind of thing: a way of finding a subject.
  const [query, setQuery] = useState('');
  // Kept outside the query result, so changing the target while steps load
  // retains the amounts. A different subject gets a separate comparison.
  const [stock, setStock] = useState<ReadonlyMap<string, string>>(new Map());
  const [pickedTree, setPickedTree] = useState<number | null>(null);

  const subjects = useQuery({
    queryKey: ['calculator-subjects', state.kind],
    queryFn: () => fetchCalculatorSubjects(state.kind),
    staleTime: HOUR,
  });
  const tiers = useQuery({
    queryKey: ['planner-tiers'],
    queryFn: fetchTiers,
    staleTime: HOUR,
    // A research priced with what it needs first names buildings too.
    enabled: state.kind === 'building' || state.prereqs,
  });
  const researchTabs = useQuery({
    queryKey: ['calculator-research-tabs'],
    queryFn: () => fetchResearchTabs(OUR_SERVER),
    staleTime: HOUR,
    enabled: state.kind === 'research',
  });
  // Catalogue data is cached across languages. Localize this synthetic title
  // here so that switching languages also updates the picker and the result.
  const all = useMemo(() => {
    const rows = subjects.data ?? [];
    if (state.kind === 'chip')
      return rows.map((s) => ({ ...s, name: chipSubjectName(s.subject, t) }));
    if (state.kind === 'pet')
      return rows.map((s) => ({
        ...s,
        name: `${t('Pet')} ${PET_GRADES[s.subject] ?? s.subject} · ${t('Max')} Lv. ${s.maxLevel}`,
      }));
    if (state.kind === 'vehicle') return rows.map((s) => ({ ...s, name: t('Vehicle level') }));
    if (state.kind === 'vehicle_part' && rows.length === 1)
      return rows.map((s) => ({ ...s, name: t('Vehicle part') }));
    if (state.kind === 'exclusive' && rows.length === 1) {
      return rows.map((s) => ({ ...s, name: t('Exclusive weapon (any)') }));
    }
    if (state.kind !== 'hero_gear') return rows;
    return rows.map((s) =>
      isPromotion(state.kind, s.subject) ? { ...s, name: gearTrackName(t) } : s,
    );
  }, [subjects.data, state.kind, t]);
  // A kind offered as one entry: whatever part or weapon a link names is it.
  const shared = SHARED_KINDS.has(state.kind) && all.length === 1 ? all[0] : undefined;
  const current =
    shared !== undefined && state.subject !== null
      ? shared
      : (all.find((s) => s.subject === state.subject) ?? null);

  const seasonal =
    state.kind === 'building' && (seasonPicked || (current !== null && isSeasonBuilding(current)));
  const formKind: FormKind = seasonal ? 'season' : state.kind;
  const seasons = useMemo(() => groupBySeason(subjects.data ?? []), [subjects.data]);
  const gameSeason = pickedSeason ?? current?.gameSeason ?? seasons[0]?.gameSeason ?? null;
  // Research is picked a main tree at a time, as the research screen shows it.
  // Without the tabs (not loaded, or the read failed) it is one flat list.
  const trees = useMemo(
    () =>
      state.kind === 'research' ? groupByTree(subjects.data ?? [], researchTabs.data ?? []) : [],
    [state.kind, subjects.data, researchTabs.data],
  );
  const has = (tabId: number | null | undefined) => trees.some((g) => g.tabId === tabId);
  const tree = has(pickedTree)
    ? pickedTree
    : has(current?.category)
      ? (current?.category ?? null)
      : (trees[0]?.tabId ?? null);
  const pool = seasonal
    ? (seasons.find((g) => g.gameSeason === gameSeason)?.subjects ?? [])
    : trees.length > 0
      ? (trees.find((g) => g.tabId === tree)?.subjects ?? [])
      : all.filter((s) => !isSeasonBuilding(s));

  const found = filterSubjects(pool, pool.length > 8 ? query : '');
  const suggestions = found
    .slice()
    .sort((a, b) => Number(b.subject === WATCHTOWER) - Number(a.subject === WATCHTOWER))
    .slice(0, 6);

  // A kind with one subject (hero level, the vehicle) has nothing to choose.
  const only = state.subject === null && all.length === 1 ? all[0] : undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the one subject arrives
  useEffect(() => {
    if (only !== undefined) {
      write({
        ...state,
        subject: only.subject,
        ...initialRange(state.kind, only, levelFloor(state.kind)),
      });
    }
  }, [only]);

  // The range held inside the subject's track, whatever the link said.
  const range =
    current === null || state.training
      ? state
      : clampToRange(
          {
            ...state,
            subject: current.subject,
            from: Math.max(state.from, levelFloor(state.kind)),
          },
          current.maxLevel,
        );
  const goals = current === null ? [] : goalsFor(range);
  const goalKey = JSON.stringify(goals);
  const withFirst = hasPrerequisites(range.kind) && range.prereqs;
  const loaded = useQuery({
    queryKey: withFirst
      ? ['calculator-steps', goalKey, 'with-prerequisites']
      : ['calculator-steps', goalKey],
    queryFn: () => (withFirst ? loadSteps(goals, true) : loadSteps(goals)),
    enabled: goals.length > 0,
    staleTime: HOUR,
  });
  // Where the reader says a needed-first building or research really stands.
  // Theirs alone: it is not in the address, and a new range starts it over.
  const [held, setHeld] = useState<{ goal: string; levels: ReadonlyMap<string, number> }>({
    goal: '',
    levels: new Map(),
  });
  const have = held.goal === goalKey ? held.levels : NO_LEVELS;
  const floor = loaded.data;
  // biome-ignore lint/correctness/useExhaustiveDependencies: goals are named by goalKey
  const planned = useMemo(
    () =>
      floor?.book !== undefined && have.size > 0
        ? planWithPrerequisites(goals, floor.book, have)
        : floor,
    [floor, have, goalKey],
  );
  const { kind, speed, cost } = range;
  const buffs = useMemo(() => buffsFor({ kind, speed, cost }), [kind, speed, cost]);
  const tables = useMemo(
    () => (planned && floor ? planTables(planned.steps, buffs, floor.steps) : null),
    [planned, floor, buffs],
  );
  const table = tables?.all ?? null;
  const base = useMemo(
    () => (planned && (speed > 0 || cost > 0) ? totals(planned.steps, NO_BONUSES) : null),
    [planned, speed, cost],
  );
  const itemIds = (table?.materials ?? [])
    .filter((m) => m.type === 'item')
    .map((m) => m.id)
    .sort();
  const names = useQuery({
    queryKey: ['calculator-names', itemIds.join(',')],
    queryFn: () => fetchMaterialNames(itemIds),
    enabled: table !== null,
    staleTime: HOUR,
  });
  const cards = useQuery({
    queryKey: ['calculator-exp-cards'],
    queryFn: fetchExpCards,
    enabled: state.kind === 'chip',
    staleTime: HOUR,
  });

  // Preserve a vehicle range when comparing tracks in the same session.
  const vehicleRanges = useRef(new Map<FormKind, CalculatorState>());
  const onKind = (kind: FormKind) => {
    setQuery('');
    setPickedSeason(null);
    setPickedTree(null);
    setSeasonPicked(kind === 'season');
    const next = kind === 'season' ? 'building' : kind;
    if (isVehicleTrack(range.kind)) vehicleRanges.current.set(range.kind, range);
    write(
      vehicleRanges.current.get(next) ?? {
        ...DEFAULT_STATE,
        kind: next,
        speed: state.speed,
        cost: state.cost,
      },
    );
  };

  const gap = planned?.gaps[0];
  // A gap in something needed first is not a gap in the range itself.
  const gapIsOwn = gap !== undefined && gap.kind === range.kind && gap.subject === range.subject;
  const notes =
    planned && table ? notesFor(range, totals(planned.steps, buffs), cards.data ?? [], t) : [];
  if (withFirst && tables && current !== null) {
    const stands = `${current.name} ${levelName(range.kind, current.subject, range.from, tiers.data ?? NO_TIERS, t)}`;
    const count =
      tables.needed?.rows.filter((row) => row.amounts.size > 0 || row.seconds > 0).length ?? 0;
    const raised = have.size > 0;
    notes.unshift(
      range.from === 0
        ? count > 0
          ? t('Includes {count} needed first, each from nothing.', { count })
          : t('Nothing is needed first.')
        : count > 0
          ? t(
              'Includes {count} needed first, each from where {stands} already had it. Set a level you have raised past that in the table.',
              { count, stands },
            )
          : raised
            ? t('Nothing more is needed first at the levels you set.')
            : t('Nothing more is needed first: {stands} already asked for it all.', { stands }),
    );
  }

  const currentTiers = tiers.data ?? NO_TIERS;
  const level = (n: number) => levelName(range.kind, range.subject ?? '', n, currentTiers, t);
  const pick = (subjectId: string) => {
    const next = pool.find((s) => s.subject === subjectId);
    setQuery('');
    write(
      next === undefined
        ? { ...range, subject: null, from: 0, to: 0 }
        : {
            ...range,
            subject: next.subject,
            completed: false,
            ...initialRange(range.kind, next, levelFloor(range.kind)),
          },
    );
  };
  const stockKey = JSON.stringify([range.kind, range.subject]);
  const publicState = withoutInertBuffs(range);

  const form = (
    <CalculatorForm
      query={query}
      onQuery={setQuery}
      onPick={pick}
      found={found}
      current={current}
      formKind={formKind}
      gameSeason={gameSeason}
      loading={subjects.isPending}
      onChange={write}
      onKind={onKind}
      onSeason={(next) => {
        setQuery('');
        setPickedSeason(next);
        write({ ...state, subject: null, from: 0, to: 0 });
      }}
      onTree={(next) => {
        setQuery('');
        setPickedTree(next);
        write({ ...state, subject: null, from: 0, to: 0 });
      }}
      pool={pool}
      tree={tree}
      trees={trees}
      seasons={seasons}
      state={range}
      tiers={tiers.data ?? NO_TIERS}
    />
  );
  const header = (
    <header className="entity-head calc-header">
      <span aria-hidden="true" className="entity-mark">
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          width="25"
          height="25"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinejoin="round"
          strokeLinecap="round"
        >
          <path d="m4 10 8-6 8 6v5l-8-6-8 6z" />
          <path d="m4 20 8-6 8 6" />
        </svg>
      </span>
      <div>
        <h2>{range.training ? t('Pet skills') : t('Upgrade cost')}</h2>
        <p className="entity-meta">
          {range.training
            ? t('Select a pet and level to see the cap for each stat by stage.')
            : t('Choose an upgrade and compare its cost with what you have.')}
        </p>
      </div>
      {(range.training || (current !== null && goals.length > 0)) && (
        <div className="calc-actions" data-tour="calc-link">
          <CopyLink key={calculatorHash(publicState)} state={publicState} />
        </div>
      )}
    </header>
  );
  if (range.training && range.pet) {
    return (
      <main className="calc-screen">
        {header}
        <PetTraining
          form={form}
          pet={range.pet}
          level={range.from}
          onChange={(name, level) => write(trainingState(name, level))}
        />
      </main>
    );
  }
  return (
    <main className="calc-screen">
      {header}
      <div className="calc calc-layout">
        {form}
        <div className="calc-result">
          {subjects.isError && (
            <p className="error" role="alert">
              {t('Could not load the catalogue: {message}', { message: subjects.error.message })}
            </p>
          )}
          {subjects.isSuccess && state.subject !== null && current === null && (
            <p className="empty">{t('This link names something the catalogue does not have.')}</p>
          )}
          {subjects.isSuccess && seasonal && seasons.length === 0 && (
            <p className="empty">{t('The catalogue has no season buildings yet.')}</p>
          )}
          {subjects.isSuccess && state.subject === null && !(seasonal && seasons.length === 0) && (
            <div className="calc-card calc-picker">
              <h3>{t('Pick what to price.')}</h3>
              <div className="calc-suggestions">
                {suggestions.map((s) => (
                  <button key={s.subject} type="button" onClick={() => pick(s.subject)}>
                    <span>{s.name}</span>
                    <span aria-hidden="true">→</span>
                  </button>
                ))}
              </div>
              {suggestions.length === 0 && <p className="calc-hint">{t('No matches')}</p>}
            </div>
          )}
          {current !== null && goals.length === 0 && (
            <p className="empty">
              {t('Nothing to price: {name} is already at that level.', { name: current.name })}
            </p>
          )}
          {goals.length > 0 && loaded.isPending && <p className="empty loading">{t('Loading…')}</p>}
          {loaded.isError && (
            <p className="error" role="alert">
              {t('Could not load the costs: {message}', { message: loaded.error.message })}
            </p>
          )}
          {gap !== undefined && gapIsOwn && (
            <p className="error" role="alert">
              {t('The catalogue has no cost for level {level}; the figures stop before it.', {
                level:
                  range.kind === 'exclusive' || isPromotion(range.kind, range.subject)
                    ? level(gap.level)
                    : gap.level,
              })}
            </p>
          )}
          {gap !== undefined && !gapIsOwn && (
            <p className="error" role="alert">
              {t(
                'Something this needs first has no cost in the catalogue ({kind} {subject}, level {level}); it is left out past there.',
                { kind: gap.kind, subject: gap.subject, level: gap.level },
              )}
            </p>
          )}
          {table !== null && tables !== null && goals.length > 0 && table.rows.length > 0 && (
            <>
              <div className="calc-title calc-range">
                <h3>{current?.name}</h3>
                <span className="calc-badge">
                  {range.skill ? (
                    `${t('Skills')} ${petSkillAt(range.from, range.completed)} → ${range.to / PET_INTERVAL}`
                  ) : (
                    <>
                      {level(range.from)} → {level(range.to)}
                    </>
                  )}
                </span>
              </div>
              <CalculatorResult
                base={base}
                expCards={cards.data ?? []}
                complete={gap === undefined}
                stock={stock}
                stockKey={stockKey}
                onStock={(key, text) =>
                  setStock((previous) => {
                    const next = new Map(previous);
                    if (text === '') next.delete(key);
                    else next.set(key, text);
                    return next;
                  })
                }
                onClearStock={() =>
                  setStock(
                    (previous) =>
                      new Map([...previous].filter(([key]) => !key.startsWith(stockKey))),
                  )
                }
                names={names.data}
                needed={tables.needed}
                onHave={
                  floor?.book === undefined
                    ? undefined
                    : (kind, subject, level) =>
                        setHeld({
                          goal: goalKey,
                          levels: new Map(have).set(bookKey(kind, subject), level),
                        })
                }
                notes={notes}
                own={tables.own}
                state={range}
                table={table}
                tiers={tiers.data ?? NO_TIERS}
              />
            </>
          )}
        </div>
      </div>
    </main>
  );
}
