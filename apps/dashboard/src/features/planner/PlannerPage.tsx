// The material planner (item 4): pick an account, pick what to raise and to
// which level, and read what each costs and what it all costs after that
// account's buffs — and what is still missing from what it holds.
//
// Costs are the game's own (game_upgrade_steps, by the level reached);
// levels, stock and buffs come from the account's newest login (0205,
// 0219, 0221, 0222). Every buff and every stock figure can be overwritten
// here: a presidential buff, an emergency project, or stock that has moved
// since. Nothing typed over a login is saved.
//
// A character the collector never sees log in is entered by hand (0223):
// its levels now become inputs in every list, its buffs and stock are its
// own, and Save writes them for next time.
//
// Picking happens where the thing lives: buildings in a list, research under
// the game's research tabs, heroes on cards with their gear and exclusive
// weapon. Each pick replaces the last one for the same thing.
//
// ONE PAGE SINCE 2026-11-20 (owner). Buffs and stock were a Settings page of
// their own; they are a compact block at the head of this one now, so the
// numbers a plan is worked out from are typed where the plan is read. "Next
// upgrades" is no longer shown (RecommendPanel is kept, unmounted). And what
// was chosen can be saved under a name (0341) and read back from My account.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StatTile } from '../../components/StatTile';
import { Tabs } from '../../components/ui/Tabs';
import { useIsCommunity } from '../../lib/communityAccess';
import { rich, useT } from '../../lib/i18n';
import { ACCOUNT_PLANS, plannerKindFromHash } from '../../lib/route';
import { replaceHash, useHash } from '../../lib/useHash';
import { mayDropEdits, useLeaveGuard } from '../../lib/useLeaveGuard';
import { chipLabel, counterName } from '../calculator/chips';
import { AccountBar, ManualBanner } from './AccountBar';
import { Breakdown } from './Breakdown';
import { BuildingPicker } from './BuildingPicker';
import { ChipPicker } from './ChipPicker';
import { HeroCards } from './HeroCards';
import { ResearchPicker } from './ResearchPicker';
import { ResourceTimeline } from './ResourceTimeline';
import { StockPanel } from './StockPanel';
import { PetPicker, VehiclePicker } from './VehiclePetPickers';
import { type Account, blankAccount, fetchAccounts, saveManual } from './accounts';
import { fetchMaterialNames, fetchTiers, loadBook } from './data';
import { levelText } from './levels';
import { type Buffs, EFFECT_IDS, buffsFrom, plan, totals } from './plan';
import {
  NO_EXTRA,
  fetchPlans,
  planChoices,
  planHash,
  planIdFromHash,
  savePlan,
  targetMap,
  targetText,
} from './plans';
import { plannerStrip } from './strip';
import { type Target, goalsOf, withTarget } from './targets';
import { type Income, incomeAmount, moveTarget, targetBills } from './timeline';

const timelineLink = (hash: string) => hash === '#/planner?timeline=1';

type Section = 'building' | 'research' | 'heroes' | 'vehicle' | 'pets';
export const SECTIONS: ReadonlyArray<[Section, string]> = [
  ['building', 'Buildings'],
  ['research', 'Research'],
  ['heroes', 'Heroes'],
  ['vehicle', 'Vehicle'],
  ['pets', 'Pets'],
];

function BuffInput({
  label,
  value,
  onChange,
}: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <label className="planner-buff">
      <span>{label}</span>
      <span className="planner-buff-figure">
        <input
          inputMode="decimal"
          onChange={(e) => onChange(Number(e.target.value) || 0)}
          step="any"
          type="number"
          value={value}
        />
        %
      </span>
    </label>
  );
}

/** A character nobody has claimed and nothing has seen: every level is typed
 * in, and nothing is ever written. What a community account (0282) plans for
 * — it has no login the collector saw and may not enter one by hand. */
const SCRATCH = blankAccount('scratch', 'Your account', null);

export function PlannerPage() {
  const t = useT();
  const isCommunity = useIsCommunity();
  const accounts = useQuery({
    queryKey: ['planner-accounts'],
    queryFn: fetchAccounts,
    staleTime: 5 * 60_000,
  });
  const tiers = useQuery({
    queryKey: ['planner-tiers'],
    queryFn: fetchTiers,
    staleTime: 60 * 60_000,
  });
  const [playerId, setPlayerId] = useState<string | null>(null);
  // The unsaved working copy of a hand-entered account, if it has changed.
  const [draft, setDraft] = useState<Account | null>(null);
  const listed = accounts.data ?? [];
  const scratch = isCommunity && listed.length === 0;
  const chosen =
    listed.find((a) => a.playerId === playerId) ??
    (draft?.playerId === playerId ? draft : undefined) ??
    listed[0] ??
    (scratch ? SCRATCH : undefined);
  const account = draft && chosen && draft.playerId === chosen.playerId ? draft : chosen;
  const manual = account?.source === 'manual';
  const dirty = manual && draft !== null && draft.playerId === account?.playerId;
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: saveManual,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['planner-accounts'] });
      setDraft(null);
    },
  });

  const hash = useHash();
  // Which kind of thing the page is picking from. Local, not an address: it is
  // a way of looking, and an old per-kind link only sets where it starts.
  const [section, setSection] = useState<Section>(
    () => (plannerKindFromHash(hash.split('?')[0] ?? '') as Section | null) ?? 'building',
  );
  const [targets, setTargets] = useState<ReadonlyMap<string, Target>>(new Map());
  const [previousOrder, setPreviousOrder] = useState<ReadonlyMap<string, Target> | null>(null);
  const [withPrereqs, setWithPrereqs] = useState(true);
  const [timedOn, setTimedOn] = useState<ReadonlySet<number>>(new Set());
  const [extra, setExtra] = useState<Buffs>(NO_EXTRA);
  const [income, setIncome] = useState<Income>({});
  const [stockEdits, setStockEdits] = useState<Record<string, number>>({});

  // A saved plan (0341). `#/planner?plan=<id>` names one, as My account links
  // it; it is put on the page once, when it arrives, and after that the page
  // is the reader's to change. `planId` is the plan a Save writes over.
  const wantedPlan = planIdFromHash(hash);
  const plans = useQuery({
    queryKey: ['planner-plans'],
    queryFn: fetchPlans,
    staleTime: 5 * 60_000,
  });
  const [planId, setPlanId] = useState<string | null>(null);
  const [planName, setPlanName] = useState('');
  const [opened, setOpened] = useState<string | null>(null);
  const [savedChoices, setSavedChoices] = useState<string | null>(null);
  // Only loading a different plan or switching accounts starts a fresh
  // working copy. Saving this one must not discard in-progress VS inputs.
  const [revision, setRevision] = useState(0);
  const activeRevision = useRef(0);
  // A completed request must not pull the reader back to a planner they left.
  useEffect(
    () => () => {
      activeRevision.current += 1;
    },
    [],
  );
  const newWorkingCopy = useCallback(() => {
    activeRevision.current += 1;
    setRevision(activeRevision.current);
    setPreviousOrder(null);
  }, []);
  const wanted =
    wantedPlan !== null && wantedPlan !== opened
      ? plans.data?.find((one) => one.planId === wantedPlan)
      : undefined;
  useEffect(() => {
    if (wanted === undefined) return;
    newWorkingCopy();
    setSavedChoices(planChoices(wanted));
    setOpened(wanted.planId);
    setPlanId(wanted.planId);
    setPlanName(wanted.name);
    if (wanted.playerId !== null) setPlayerId(wanted.playerId);
    setDraft(null);
    setTargets(targetMap(wanted.targets));
    setWithPrereqs(wanted.withPrereqs);
    setExtra(wanted.extra);
    setIncome(wanted.income ?? {});
    setStockEdits({});
    setTimedOn(new Set());
  }, [wanted, newWorkingCopy]);
  const keep = useMutation({
    mutationFn: savePlan,
    onMutate: () => activeRevision.current,
    onSuccess: async (saved, _draft, source) => {
      if (source === activeRevision.current) {
        setSavedChoices(planChoices(saved));
        setOpened(saved.planId);
        setPlanId(saved.planId);
        const destination = planHash(saved.planId);
        settle(destination);
        replaceHash(destination);
      }
      await queryClient.invalidateQueries({ queryKey: ['planner-plans'] });
    },
  });

  const now = Date.now();
  const activeTimed = (account?.timedEffects ?? []).filter((timed) => timed.end > now);
  const base = account
    ? buffsFrom(
        account.effects,
        activeTimed.filter((_, i) => timedOn.has(i)),
      )
    : null;
  // Keep pricing stable while stock, rates and the plan name are being edited.
  const { constructionSpeed, researchSpeed, costReduction } = base ?? {};
  const buffs = useMemo<Buffs | null>(
    () =>
      constructionSpeed === undefined || researchSpeed === undefined || costReduction === undefined
        ? null
        : {
            constructionSpeed: constructionSpeed + extra.constructionSpeed,
            researchSpeed: researchSpeed + extra.researchSpeed,
            costReduction: costReduction + extra.costReduction,
          },
    [constructionSpeed, researchSpeed, costReduction, extra],
  );

  const { goals, names: goalNames } = useMemo(() => goalsOf(targets.values(), t), [targets, t]);
  const levels = useMemo(() => new Map(Object.entries(account?.buildings ?? {})), [account]);
  // Research the account already has, so a prerequisite research it has met is
  // not planned again (0243).
  const researchLevels = useMemo(() => new Map(Object.entries(account?.science ?? {})), [account]);
  const book = useQuery({
    queryKey: [
      'planner-book',
      account?.playerId,
      // The book contains the same steps for every priority order.
      JSON.stringify(
        [...goals].sort(
          (a, b) =>
            a.kind.localeCompare(b.kind) ||
            a.subject.localeCompare(b.subject) ||
            a.from - b.from ||
            a.to - b.to,
        ),
      ),
      JSON.stringify(account?.buildings ?? {}),
      JSON.stringify(account?.science ?? {}),
      withPrereqs,
    ],
    queryFn: () => loadBook(goals, levels, withPrereqs, researchLevels),
    enabled: account !== undefined && goals.length > 0,
  });
  const planned = useMemo(
    () => (book.data ? plan(goals, book.data, levels, withPrereqs, researchLevels) : null),
    [book.data, goals, levels, withPrereqs, researchLevels],
  );
  const sums = planned && buffs ? totals(planned.steps, buffs) : null;
  const stages = useMemo(
    () =>
      planned && buffs && book.data
        ? targetBills({
            targets: [...targets.values()],
            book: book.data,
            levels,
            researchLevels,
            withPrereqs,
            buffs,
            planned,
          })
        : null,
    [planned, buffs, book.data, targets, levels, researchLevels, withPrereqs],
  );
  // Re-price the previous order under the same current buffs and stock.
  // A new target or level makes the two orders incomparable.
  const previousStages = useMemo(() => {
    if (
      !previousOrder ||
      !book.data ||
      !buffs ||
      targets.size !== previousOrder.size ||
      [...targets].some(([key, target]) => previousOrder.get(key) !== target)
    )
      return null;
    const prior = goalsOf(previousOrder.values(), t).goals;
    return targetBills({
      targets: [...previousOrder.values()],
      book: book.data,
      levels,
      researchLevels,
      withPrereqs,
      buffs,
      planned: plan(prior, book.data, levels, withPrereqs, researchLevels),
    });
  }, [previousOrder, targets, book.data, buffs, levels, researchLevels, withPrereqs, t]);
  // Save only income assumptions for materials still in the plan.
  const activeIncome: Income = !stages
    ? income
    : Object.fromEntries((stages.at(-1)?.combined ?? []).map((m) => [m.key, income[m.key] ?? '']));
  const invalidIncome = Object.values(activeIncome).some((raw) => incomeAmount(raw) === null);
  const choices = {
    name: planName,
    income: activeIncome,
    targets: [...targets.values()],
    extra,
    withPrereqs,
  };
  const changed =
    savedChoices === null
      ? targets.size > 0 || !!planName.trim()
      : invalidIncome || planChoices(choices) !== savedChoices;
  const settle = useLeaveGuard(
    changed || (dirty && !scratch),
    t('Leave without saving? What you changed here will be lost.'),
    timelineLink,
  );
  const canSave = targets.size > 0 && !!planName.trim() && !keep.isPending && !invalidIncome;
  const atTimeline = timelineLink(hash);
  const hasGoals = goals.length > 0;
  useEffect(() => {
    if (!atTimeline || !account?.playerId) return;
    const anchor = document.getElementById(hasGoals ? 'planner-result' : 'planner-goals');
    anchor?.focus({ preventScroll: true });
    anchor?.scrollIntoView?.({ block: 'center' });
  }, [atTimeline, hasGoals, account?.playerId]);

  const itemIds = (sums?.materials ?? []).filter((m) => m.type === 'item').map((m) => m.id);
  const names = useQuery({
    queryKey: ['planner-names', itemIds.join(',')],
    queryFn: () => fetchMaterialNames(itemIds),
    enabled: sums !== null,
    staleTime: 60 * 60_000,
  });

  if (accounts.isPending)
    return (
      <main>
        <p className="empty">{t('Loading accounts…')}</p>
      </main>
    );
  if (accounts.isError)
    return (
      <main>
        <p className="error" role="alert">
          {t('Could not load accounts: {message}', { message: accounts.error.message })}
        </p>
      </main>
    );
  const switchTo = (id: string) => {
    if (!mayDropEdits()) return false;
    newWorkingCopy();
    setSavedChoices(null);
    setOpened(null);
    setPlanName('');
    setPlayerId(id);
    setTargets(new Map());
    setIncome({});
    setStockEdits({});
    setTimedOn(new Set());
    setDraft(null);
    save.reset();
    // Another account's plan would be a new one, not this one written over.
    setPlanId(null);
    keep.reset();
    if (wantedPlan) {
      settle('#/planner');
      replaceHash('#/planner');
    }
    return true;
  };
  const bar = scratch ? null : (
    <AccountBar
      accounts={listed}
      current={account}
      onPick={switchTo}
      onStart={(who) => {
        if (!switchTo(who.playerId)) return;
        setDraft(blankAccount(who.playerId, who.name, who.serverId));
      }}
    />
  );
  if (!account) {
    return (
      <main>
        <h2>{t('Material planner')}</h2>
        <p className="empty">
          {t(
            "No account to plan for yet. A character's levels, items and buffs arrive with its next login the collector sees — or enter them by hand:",
          )}
        </p>
        {bar}
      </main>
    );
  }

  const edit = (next: Account) => setDraft(next);
  const dropTarget = (key: string) =>
    setTargets((cur) => {
      const next = new Map(cur);
      next.delete(key);
      return next;
    });
  const levelEditor = (field: 'buildings' | 'science', kind: 'building' | 'research') =>
    manual
      ? (subject: string, level: number) => {
          edit({ ...account, [field]: { ...account[field], [subject]: level } });
          dropTarget(`${kind}:${subject}`);
        }
      : undefined;

  const tierMap = tiers.data ?? new Map();
  const set = (target: Target) => setTargets((cur) => withTarget(cur, target));
  const remove = dropTarget;
  const have = (type: string, id: string) =>
    (manual ? undefined : stockEdits[`${type}:${id}`]) ??
    (type === 'item' ? account.items[id] : account.resources[id]) ??
    0;
  const setHave = (type: string, id: string, amount: number) => {
    if (!manual) {
      setStockEdits({ ...stockEdits, [`${type}:${id}`]: amount });
    } else if (type === 'item') {
      edit({ ...account, items: { ...account.items, [id]: amount } });
    } else {
      edit({ ...account, resources: { ...account.resources, [id]: amount } });
    }
  };
  const setEffect = (id: string, value: number) =>
    edit({ ...account, effects: { ...account.effects, [id]: value } });
  const nameOf = (type: string, id: string) =>
    type === 'counter'
      ? counterName(id, t)
      : ((type === 'item' ? names.data?.items.get(id) : names.data?.resources.get(id)) ??
        `${type} ${id}`);
  const shown = (target: Target, level: number) =>
    target.kind === 'building'
      ? levelText(tierMap, target.subject, level)
      : target.kind === 'chip'
        ? chipLabel(level)
        : String(level);

  return (
    <main className="planner-screen">
      <div className="entity entity--line">
        <header className="entity-head">
          <span aria-hidden="true" className="entity-mark">
            PL
          </span>
          <div>
            <h2>{t('Material planner')}</h2>
            <p className="entity-meta entity-keep">
              <span>{account.name}</span>
              <span>
                {scratch
                  ? t('Nothing is saved')
                  : manual
                    ? t('Entered by hand')
                    : t('From the login')}
              </span>
              <span>{t("Costs are the game's own")}</span>
            </p>
          </div>
        </header>
        {base && (
          <div className="strip">
            {plannerStrip(base, extra, targets.size, t).map((cell, index) => (
              <StatTile
                hero={index === 0}
                key={cell.label}
                label={cell.label}
                note={cell.note}
                value={cell.value}
              />
            ))}
          </div>
        )}
        {!manual && (
          <p className="entity-foot">
            {t(
              "Levels, stock and buffs are {name}'s, from the login the collector saw at {time} UTC. A buff or stock figure typed over it below lasts for the visit; a plan you save keeps what you chose to raise.",
              { name: account.name, time: account.capturedAt.slice(0, 16).replace('T', ' ') },
            )}
          </p>
        )}
      </div>

      {bar}
      {scratch && (
        <section aria-label={t('Your levels')} className="planner-manual">
          <span>
            {t(
              'Type the level you are at now in each list under What to raise, then pick the level you want. Your levels, buffs and stock are not saved; a plan you save keeps what you chose.',
            )}
          </span>
        </section>
      )}
      {manual && !scratch && (
        <ManualBanner
          account={account}
          dirty={dirty}
          error={save.error ? save.error.message : null}
          onDiscard={() => {
            setDraft(null);
            if (!listed.some((a) => a.playerId === account.playerId)) setPlayerId(null);
          }}
          onSave={() => save.mutate(account)}
          saving={save.isPending}
        />
      )}

      {/* What every figure below is worked out from, kept short: the buffs on
          one line, the stock list folded away until it is wanted. */}
      <section
        aria-labelledby="planner-buffs"
        className="planner-settings"
        data-tour="planner-settings"
      >
        <h3 id="planner-buffs">{t('Buffs and stock')}</h3>
        {manual && (
          <div className="planner-buffs">
            <span
              className="planner-buffs-label"
              title={t('The totals the game shows under Detail → Develop')}
            >
              {t('Yours')}
            </span>
            <BuffInput
              label={t('Build speed')}
              onChange={(v) => setEffect(EFFECT_IDS.constructionSpeed, v)}
              value={account.effects[EFFECT_IDS.constructionSpeed] ?? 0}
            />
            <BuffInput
              label={t('Research speed')}
              onChange={(v) => setEffect(EFFECT_IDS.researchSpeed, v)}
              value={account.effects[EFFECT_IDS.researchSpeed] ?? 0}
            />
            <BuffInput
              label={t('Cost reduction')}
              onChange={(v) => setEffect(EFFECT_IDS.costReduction, v)}
              value={account.effects[EFFECT_IDS.costReduction] ?? 0}
            />
          </div>
        )}
        <div className="planner-buffs">
          <span
            className="planner-buffs-label"
            title={t("A presidential or emergency-project buff, on top of the account's own")}
          >
            {t('Added on top')}
          </span>
          <BuffInput
            label={t('Build speed')}
            onChange={(v) => setExtra({ ...extra, constructionSpeed: v })}
            value={extra.constructionSpeed}
          />
          <BuffInput
            label={t('Research speed')}
            onChange={(v) => setExtra({ ...extra, researchSpeed: v })}
            value={extra.researchSpeed}
          />
          <BuffInput
            label={t('Cost reduction')}
            onChange={(v) => setExtra({ ...extra, costReduction: v })}
            value={extra.costReduction}
          />
        </div>
        {activeTimed.length > 0 && (
          <fieldset className="row">
            <legend className="subtle">{t('Timed buffs running at that login')}</legend>
            {activeTimed.map((timed, i) => (
              <label key={`${timed.effect}-${i}`}>
                <input
                  checked={timedOn.has(i)}
                  onChange={() =>
                    setTimedOn((cur) => {
                      const next = new Set(cur);
                      if (next.has(i)) next.delete(i);
                      else next.add(i);
                      return next;
                    })
                  }
                  type="checkbox"
                />{' '}
                {t('effect {effect} +{value} (until {end})', {
                  effect: timed.effect,
                  value: timed.value,
                  end: new Date(timed.end).toISOString().slice(5, 16).replace('T', ' '),
                })}
              </label>
            ))}
          </fieldset>
        )}
        <StockPanel
          edited={manual ? new Set() : new Set(Object.keys(stockEdits))}
          have={have}
          onHave={setHave}
        />
      </section>

      <section aria-labelledby="planner-goals" data-tour="planner-goals">
        <h3 id="planner-goals" tabIndex={-1}>
          {t('What to raise')}
        </h3>
        {atTimeline && !hasGoals && (
          <p className="timeline-start">
            <strong>{t('Resource timeline')}</strong>{' '}
            {t('Choose a target below or open a saved plan.')}{' '}
            <a href={ACCOUNT_PLANS}>{t('My account → Plans')}</a>
          </p>
        )}
        <Tabs
          label={t('Kind of thing to raise')}
          className="planner-tabs"
          items={SECTIONS.map(([value, label]) => ({ id: value, label: t(label) }))}
          value={section}
          onChange={setSection}
        />
        <div className="planner-picker" role="tabpanel">
          {section === 'building' && (
            <BuildingPicker
              levels={account.buildings}
              onCurrent={levelEditor('buildings', 'building')}
              onSet={set}
              targets={targets}
              tiers={tierMap}
            />
          )}
          {section === 'research' && (
            <ResearchPicker
              account={account}
              levels={account.science}
              onCurrent={levelEditor('science', 'research')}
              onSet={set}
              targets={targets}
              tiers={tierMap}
            />
          )}
          {section === 'vehicle' && (
            <>
              <VehiclePicker account={account} onSet={set} targets={targets} />
              <ChipPicker onSet={set} targets={targets} />
            </>
          )}
          {section === 'pets' && <PetPicker account={account} onSet={set} targets={targets} />}
          {section === 'heroes' && (
            <HeroCards
              account={account}
              onEdit={
                manual
                  ? (next) => {
                      // A changed level now makes old targets on heroes wrong.
                      setTargets(
                        (cur) =>
                          new Map(
                            [...cur].filter(
                              ([, target]) =>
                                !['hero', 'hero_gear', 'exclusive'].includes(target.kind),
                            ),
                          ),
                      );
                      edit(next);
                    }
                  : undefined
              }
              onSet={set}
              targets={targets}
            />
          )}
        </div>

        {targets.size > 0 && (
          <ul className="chips planner-chosen" aria-label={t('Chosen')}>
            {[...targets.entries()].map(([key, target]) => (
              <li key={key}>
                <button
                  className="filter-chip"
                  onClick={() => remove(key)}
                  title={t('Remove')}
                  type="button"
                >
                  {targetText(target, shown, t)} ✕
                </button>
              </li>
            ))}
          </ul>
        )}
        <label>
          <input
            checked={withPrereqs}
            onChange={(e) => setWithPrereqs(e.target.checked)}
            type="checkbox"
          />{' '}
          {t('Include the buildings a building needs first')}
        </label>

        {/* Saving keeps the choices, not the account: opened again, the plan
              is costed against the account as it is then. */}
        <form
          id="planner-save"
          className="planner-save"
          onSubmit={(e) => {
            e.preventDefault();
            if (!canSave) return;
            keep.mutate({
              ...choices,
              planId,
              playerId: account.playerId,
              accountName: account.name,
            });
          }}
        >
          <label>
            {t('Plan name')}{' '}
            <input
              id="planner-name"
              maxLength={80}
              onChange={(e) => setPlanName(e.target.value)}
              placeholder={t('e.g. HQ 31 push')}
              value={planName}
            />
          </label>
          <button disabled={!canSave} type="submit">
            {keep.isPending ? t('Saving…') : planId === null ? t('Save plan') : t('Save changes')}
          </button>
          {planId !== null && (
            <button
              disabled={keep.isPending}
              onClick={() => {
                setPlanId(null);
                setSavedChoices(null);
                keep.reset();
              }}
              title={t('Stop writing over the saved plan: the next Save makes a new one')}
              type="button"
            >
              {t('Save as a new plan')}
            </button>
          )}
          {changed && !keep.isPending && (
            <output className="timeline-unsaved">{t('Unsaved changes')}</output>
          )}
          {!changed && keep.isSuccess && planId !== null && (
            <output className="subtle">
              {rich(t('Saved. It is under {link}.'), {
                link: <a href={ACCOUNT_PLANS}>{t('My account → Plans')}</a>,
              })}
            </output>
          )}
          {keep.isError && (
            <span className="error">
              {t('Could not save: {message}', { message: keep.error.message })}
            </span>
          )}
          {wantedPlan !== null && plans.isSuccess && opened !== wantedPlan && (
            <span className="error">{t('That saved plan is not there any more.')}</span>
          )}
        </form>
      </section>

      {goals.length > 0 && (
        <section aria-labelledby="planner-result">
          <h3 id="planner-result" tabIndex={-1}>
            {t('What it takes')}
          </h3>
          {book.isPending && <p className="empty">{t('Adding it up…')}</p>}
          {book.isError && (
            <p className="error" role="alert">
              {t('Could not load costs: {message}', { message: book.error.message })}
            </p>
          )}
          {planned && buffs && (
            <>
              {planned.gaps.length > 0 && (
                <p className="error" role="alert">
                  {t("Past the game's maximum or not in the catalogue: {list}.", {
                    list: planned.gaps
                      .map((g) =>
                        t('{kind} {subject} level {level}', {
                          kind: g.kind,
                          subject: g.subject,
                          level: g.level,
                        }),
                      )
                      .join(', '),
                  })}
                </p>
              )}
              {stages ? (
                <ResourceTimeline
                  key={`${account.playerId}:${revision}`}
                  stages={stages}
                  previous={previousStages}
                  saveStatus={
                    <div className="timeline-save">
                      <span className={changed ? 'timeline-unsaved' : 'subtle'}>
                        {keep.isPending
                          ? t('Saving…')
                          : changed
                            ? t('Unsaved changes')
                            : t('Saved')}
                      </span>
                      {changed &&
                        (planName.trim() ? (
                          <button type="submit" form="planner-save" disabled={!canSave}>
                            {planId === null
                              ? t('Save plan')
                              : t('Save changes to “{name}”', { name: planName })}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => document.getElementById('planner-name')?.focus()}
                          >
                            {t('Plan name')}
                          </button>
                        ))}
                      {keep.isError && (
                        <span className="error">
                          {t('Could not save: {message}', { message: keep.error.message })}
                        </span>
                      )}
                    </div>
                  }
                  income={income}
                  onIncome={(key, raw) => setIncome((prev) => ({ ...prev, [key]: raw }))}
                  onMove={(index, delta) => {
                    setPreviousOrder(targets);
                    setTargets((cur) => moveTarget(cur, index, delta));
                  }}
                  have={have}
                  nameOf={nameOf}
                  labelOf={(target) => targetText(target, shown, t)}
                />
              ) : (
                <p className="error" role="alert">
                  {t('Check missing prices and discounts before estimating dates.')}
                </p>
              )}
              <Breakdown
                buffs={buffs}
                goalNames={goalNames}
                have={have}
                nameOf={nameOf}
                steps={planned.steps}
                tiers={tierMap}
              />
              <p className="note">
                {t(
                  'Have is the Stock list at the top of the page; change a figure there. Construction cost reduction applies to building resources, not to items such as Precision Parts.',
                )}
              </p>
            </>
          )}
        </section>
      )}
    </main>
  );
}
