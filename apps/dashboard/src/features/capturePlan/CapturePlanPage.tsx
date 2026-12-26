// The Ragnarok capture plan: planners (hive.plan) keep several plans and make
// one live; members read the live one.

import { useCallback, useEffect, useRef, useState } from 'react';
import { Tabs } from '../../components/ui/Tabs';
import { useT } from '../../lib/i18n';
import { isAllowed, usePermissions } from '../../lib/permissions';
import { useSeasons } from '../../lib/seasons';
import { useLeaveGuard } from '../../lib/useLeaveGuard';
import { useActiveAlliance } from '../../lib/useMyAlliances';
import { useSession } from '../../lib/useSession';
import { MySteps } from './MyStepsTab';
import { PlanBar } from './PlanBar';
import { PlanEditor } from './PlanEditor';
import { PlanSummary } from './PlanSummary';
import { type CapturePlan, usePlanDetail, usePlans } from './data';
import './capturePlan.css';

type CaptureTab = 'plan' | 'groups' | 'mine';

export function CapturePlanPage() {
  const t = useT();
  const { data: session } = useSession();
  const { data: permissions } = usePermissions();
  const { active } = useActiveAlliance();
  const mayPlan = isAllowed(permissions?.grants, session?.role, 'hive.plan');
  const plans = usePlans(active?.alliance_id ?? null);
  const seasons = useSeasons();
  const [chosen, setChosen] = useState<string | null>(null);
  // Null until somebody picks: permissions arrive after the first render.
  const [pickedTab, setPickedTab] = useState<CaptureTab | null>(null);
  const tab = pickedTab ?? (mayPlan ? 'plan' : 'mine');
  const [unsaved, setUnsaved] = useState(false);
  // The same, readable by a write that lands after the render it started in.
  const edits = useRef<{ unsaved: boolean; revision: unknown }>({
    unsaved: false,
    revision: null,
  });
  const report = useCallback((isUnsaved: boolean, revision: unknown) => {
    edits.current = { unsaved: isUnsaved, revision };
    setUnsaved(isUnsaved);
  }, []);
  const latestEdits = useCallback(() => edits.current, []);
  const [removing, setRemoving] = useState<string | null>(null);
  // The open plan as the list last had it, to keep it on screen with its draft.
  const [last, setLast] = useState<{ allianceId: string | null; plan: CapturePlan } | null>(null);
  useLeaveGuard(unsaved, t('Leave without saving? What you changed here will be lost.'));

  const kept = (plans.data ?? []).filter((p) => p.deletedAt === null);
  const live = kept.find((p) => p.isLive) ?? null;
  const found = kept.find((p) => p.planId === chosen);
  const allianceId = active?.alliance_id ?? null;
  // Somebody else deleted the open plan while it held unsaved edits.
  const held =
    mayPlan &&
    unsaved &&
    found === undefined &&
    removing !== chosen &&
    last?.allianceId === allianceId &&
    last.plan.planId === chosen
      ? last.plan
      : null;
  const plan = mayPlan ? (found ?? held ?? live ?? kept[0] ?? null) : live;
  useEffect(() => {
    if (found) setLast({ allianceId, plan: found });
  }, [allianceId, found]);
  // Pin whatever plan is on screen, again after the pinned one is gone. Left
  // unpinned, a refetch that brings a newly live plan would swap an open editor
  // for another plan without a word. Whoever chooses a new plan re-reads the
  // list first, or this would pin the old one straight back.
  const shownPlanId = plan?.planId ?? null;
  useEffect(() => {
    if (shownPlanId !== null && chosen !== shownPlanId) setChosen(shownPlanId);
  }, [chosen, shownPlanId]);
  const detail = usePlanDetail(shownPlanId);

  // A failed refetch keeps what was read before, so each error is its own line:
  // the screen below it stays mounted, and with it anything unsaved.
  const plansError = plans.error && (
    <p className="error">{t('Could not load plans: {error}', { error: plans.error.message })}</p>
  );
  const seasonsError = seasons.error && (
    <p className="error">
      {t('Could not load the seasons: {error}', { error: seasons.error.message })}
    </p>
  );
  const detailError = detail.error && (
    <p className="error">
      {t('Could not load the plan: {error}', { error: detail.error.message })}
    </p>
  );

  const summary = () => {
    if (plan === null) {
      return (
        <p className="empty">
          {mayPlan
            ? t('No capture plan yet. Start one above.')
            : t(
                'No capture plan is live yet. Your steps will appear here when officers make one live.',
              )}
        </p>
      );
    }
    if (!detail.data) {
      if (detail.error) return detailError;
      if (detail.isPending) return <p className="empty loading">{t('Loading…')}</p>;
      return <p className="empty">{t('This plan is no longer there.')}</p>;
    }
    return (
      <PlanSummary
        plan={plan}
        seasons={seasons.data ?? []}
        steps={detail.data.draft.steps.length}
      />
    );
  };

  const body = () => {
    if (!plans.data || !seasons.data)
      return plansError ?? seasonsError ?? <p className="empty loading">{t('Loading…')}</p>;
    return (
      <>
        {plansError}
        {seasonsError}
        {detail.data && detailError}
        {mayPlan && (
          <PlanBar
            detail={detail.data ?? null}
            gone={held !== null}
            latestEdits={latestEdits}
            onChoose={setChosen}
            onRemoving={setRemoving}
            plan={plan}
            plans={plans.data}
            seasons={seasons.data}
            unsaved={unsaved}
          />
        )}
        <Tabs
          items={[
            { id: 'plan', label: t('Plan') },
            { id: 'groups', label: t('[capture] Groups') },
            { id: 'mine', label: t('My steps') },
          ]}
          label={t('Capture plan sections')}
          onChange={setPickedTab}
          value={tab}
        />
        {plan !== null && (
          // Stays mounted behind My steps, so switching tabs loses no edit.
          <div hidden={tab === 'mine'}>
            <PlanEditor
              deleted={held !== null}
              key={plan.planId}
              onDiscard={() => setChosen(null)}
              onUnsaved={report}
              plan={plan}
              readOnly={!mayPlan}
              seasons={seasons.data}
              tab={tab === 'groups' ? 'groups' : 'plan'}
            />
          </div>
        )}
        {(plan === null || tab === 'mine') && summary()}
        {tab === 'mine' && plan !== null && detail.data && (
          <MySteps
            detail={detail.data}
            key={plan.planId}
            mayPlan={mayPlan}
            startsAt={
              seasons.data.find((s) => s.id === detail.data?.draft.seasonId)?.startsAt ?? null
            }
            unsaved={unsaved}
          />
        )}
      </>
    );
  };

  return (
    <section aria-labelledby="capture-plan-heading" className="participation-screen">
      <div className="entity">
        <header className="entity-head">
          <span aria-hidden="true" className="entity-mark">
            CP
          </span>
          <div>
            <h2 id="capture-plan-heading">{t('Capture plan')}</h2>
            <p className="entity-meta">
              <span>
                {t('Which sites of the Ragnarok map we take, on which day, and who goes')}
              </span>
            </p>
          </div>
        </header>
      </div>
      <div className="panel">{body()}</div>
    </section>
  );
}
