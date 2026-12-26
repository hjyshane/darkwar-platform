// The Plan tab: one plan's draft, day by day, on the map and as a list. It stays
// mounted behind the other tabs, so what is not saved yet is not lost.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useT } from '../../lib/i18n';
import type { Season } from '../../lib/seasons';
import { useAssignableMembers } from '../hive/hiveFormations';
import { CaptureList } from './CaptureList';
import { EditorBar } from './EditorBar';
import { EditorNotices } from './EditorNotices';
import { type Brush, MapPanel } from './MapPanel';
import { PlanSummary } from './PlanSummary';
import { WeekStrip } from './WeekStrip';
import { type Step, attackableOn, checkPlan } from './checks';
import { type CapturePlan, usePlanDetail } from './data';
import { PLAN_DAYS, dayOn } from './days';
import { shiftDay, tapSite } from './draft';
import { SITES } from './sites';
import { usePlanDraft } from './usePlanDraft';

const NO_STEPS: readonly Step[] = [];

export function PlanEditor({
  plan,
  seasons,
  tab,
  readOnly,
  deleted = false,
  onDiscard,
  onUnsaved,
}: {
  plan: CapturePlan;
  seasons: readonly Season[];
  tab: 'plan' | 'groups';
  readOnly: boolean;
  /** Somebody else deleted this plan; only the draft is left of it. */
  deleted?: boolean;
  /** Leaves a deleted plan, dropping its draft. */
  onDiscard?: () => void;
  onUnsaved: (unsaved: boolean) => void;
}) {
  const t = useT();
  const detail = usePlanDetail(plan.planId);
  const roster = useAssignableMembers();
  const rosterIds = useMemo(
    () => (roster.data ? new Set(roster.data.map((member) => member.playerId)) : null),
    [roster.data],
  );
  const planDraft = usePlanDraft({
    planId: plan.planId,
    detail: detail.data,
    rosterIds,
    readOnly,
  });
  const { draft, change, unsaved } = planDraft;

  const startsAtOf = (seasonId: number) => seasons.find((s) => s.id === seasonId)?.startsAt ?? null;
  const startsAt = startsAtOf(draft?.seasonId ?? plan.seasonId);
  const [day, setDay] = useState(() => dayOn(startsAtOf(plan.seasonId), new Date()));
  const [open, setOpen] = useState<number | null>(null);
  const [brush, setBrush] = useState<Brush>('us');

  useEffect(() => onUnsaved(unsaved), [unsaved, onUnsaved]);
  useEffect(() => () => onUnsaved(false), [onUnsaved]);

  const camp = draft?.camp ?? plan.camp;
  const steps = draft?.steps ?? NO_STEPS;
  const input = useMemo(() => ({ sites: SITES, camp, startsAt, steps }), [camp, startsAt, steps]);
  const verdicts = useMemo(() => checkPlan(input), [input]);
  const attackable = useMemo(() => attackableOn(input, day), [input, day]);

  const tap = (siteId: number) => {
    if (!draft) return;
    const step = draft.steps.find((s) => s.siteId === siteId);
    if (readOnly || brush === 'look') {
      if (!step) return;
      setDay(step.day);
      setOpen(siteId);
      return;
    }
    const next = tapSite(draft, siteId, day, brush);
    change(() => next);
    setOpen(next.steps.some((s) => s.siteId === siteId) ? siteId : null);
  };
  // The map gets one `onTap` for its whole life; it reads the latest `tap`.
  const latestTap = useRef(tap);
  useLayoutEffect(() => {
    latestTap.current = tap;
  });
  const onTap = useCallback((siteId: number) => latestTap.current(siteId), []);

  if (!draft) {
    if (detail.error) {
      return (
        <p className="error">
          {t('Could not load the plan: {error}', { error: detail.error.message })}
        </p>
      );
    }
    if (detail.isPending) return <p className="empty loading">{t('Loading…')}</p>;
    return <p className="empty">{t('This plan is no longer there.')}</p>;
  }

  const nameOf = (playerId: string) =>
    roster.data?.find((member) => member.playerId === playerId)?.name ??
    detail.data?.names.get(playerId) ??
    '?';

  /** The open step keeps being looked at when it changes day. */
  const shift = (siteId: number, by: -1 | 1) => {
    const step = draft.steps.find((s) => s.siteId === siteId);
    if (!step || step.day + by < 1 || step.day + by > PLAN_DAYS) return;
    change((d) => shiftDay(d, siteId, by));
    setDay(step.day + by);
  };

  return (
    <>
      <EditorNotices
        conflict={planDraft.conflict}
        deleted={deleted}
        dropped={planDraft.dropped.map(nameOf)}
        error={planDraft.save.error}
        onDiscard={onDiscard}
        onReload={planDraft.reload}
      />
      {tab === 'groups' ? (
        <PlanSummary plan={plan} seasons={seasons} steps={draft.steps.length} />
      ) : (
        <>
          <EditorBar
            canSave={unsaved && !deleted && !planDraft.save.isPending}
            canUndo={planDraft.canUndo}
            draft={draft}
            onChange={change}
            onSave={() => planDraft.save.mutate({ version: planDraft.version, draft })}
            onUndo={planDraft.undo}
            readOnly={readOnly}
            saving={planDraft.save.isPending}
            seasons={seasons}
            verdicts={verdicts}
          />
          <WeekStrip
            day={day}
            onPick={setDay}
            startsAt={startsAt}
            steps={draft.steps}
            verdicts={verdicts}
          />
          <div className="capture-main">
            <MapPanel
              attackable={attackable}
              brush={brush}
              camp={draft.camp}
              day={day}
              onBrush={setBrush}
              onTap={onTap}
              readOnly={readOnly}
              selected={draft.steps.some((s) => s.siteId === open) ? open : null}
              sites={SITES}
              steps={draft.steps}
              verdicts={verdicts}
            />
            <CaptureList
              day={day}
              draft={draft}
              members={roster.data ?? []}
              nameOf={nameOf}
              onChange={change}
              onOpen={setOpen}
              onShift={shift}
              open={open}
              readOnly={readOnly}
              startsAt={startsAt}
              verdicts={verdicts}
            />
          </div>
        </>
      )}
    </>
  );
}
