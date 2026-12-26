// A plan in one line: what My steps names above the steps, and what stands in
// for the editor when there is no plan to edit.

import { useT } from '../../lib/i18n';
import type { Season } from '../../lib/seasons';
import type { CapturePlan } from './data';
import { campLabel } from './labels';

export function PlanSummary({
  plan,
  seasons,
  steps,
}: {
  plan: CapturePlan;
  seasons: readonly Season[];
  steps: number;
}) {
  const t = useT();
  const season = seasons.find((s) => s.id === plan.seasonId);
  return (
    <p className="capture-summary">
      {[plan.name, season?.name, campLabel(plan.camp, t), t('Steps: {count}', { count: steps })]
        .filter(Boolean)
        .join(' · ')}
    </p>
  );
}
