// The Ragnarok capture plan: planners (hive.plan) keep several plans and make
// one live; members read the live one.

import { useEffect, useState } from 'react';
import { Tabs } from '../../components/ui/Tabs';
import { useT } from '../../lib/i18n';
import { isAllowed, usePermissions } from '../../lib/permissions';
import { useSeasons } from '../../lib/seasons';
import { useActiveAlliance } from '../../lib/useMyAlliances';
import { useSession } from '../../lib/useSession';
import { PlanBar } from './PlanBar';
import { usePlanDetail, usePlans } from './data';
import { campLabel } from './labels';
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

  const kept = (plans.data ?? []).filter((p) => p.deletedAt === null);
  const live = kept.find((p) => p.isLive) ?? null;
  const plan = mayPlan ? (kept.find((p) => p.planId === chosen) ?? live ?? kept[0] ?? null) : live;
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
    const season = seasons.data?.find((s) => s.id === plan.seasonId);
    return (
      <p className="capture-summary">
        {[
          plan.name,
          season?.name,
          campLabel(plan.camp, t),
          t('Steps: {count}', { count: detail.data.draft.steps.length }),
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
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
            onChoose={setChosen}
            plan={plan}
            plans={plans.data}
            seasons={seasons.data}
          />
        )}
        <Tabs
          items={[
            { id: 'plan', label: t('Plan') },
            { id: 'groups', label: t('Groups') },
            { id: 'mine', label: t('My steps') },
          ]}
          label={t('Capture plan sections')}
          onChange={setPickedTab}
          value={tab}
        />
        {summary()}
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
