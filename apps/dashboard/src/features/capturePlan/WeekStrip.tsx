// One week of the plan: each day with what is planned on it and what to fix.

import { useT } from '../../lib/i18n';
import type { Step, Verdict } from './checks';
import { PLAN_DAYS, weekOf } from './days';
import { dayDate } from './labels';

export function WeekStrip({
  day,
  startsAt,
  steps,
  verdicts,
  onPick,
}: {
  day: number;
  startsAt: string | null;
  steps: readonly Step[];
  verdicts: ReadonlyMap<number, Verdict>;
  onPick: (day: number) => void;
}) {
  const t = useT();
  const week = weekOf(day);
  const first = (week - 1) * 7 + 1;
  const days = Array.from({ length: 7 }, (_, at) => first + at).filter((d) => d <= PLAN_DAYS);
  const title = t('Week {week}', { week });

  return (
    <div className="capture-week">
      <div className="row">
        <button
          aria-label={t('Previous week')}
          disabled={week === 1}
          onClick={() => onPick(Math.max(day - 7, 1))}
          type="button"
        >
          ‹
        </button>
        <strong>{title}</strong>
        <button
          aria-label={t('Next week')}
          disabled={week === weekOf(PLAN_DAYS)}
          onClick={() => onPick(Math.min(day + 7, PLAN_DAYS))}
          type="button"
        >
          ›
        </button>
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: a row of toggles, not a form's fieldset */}
      <div aria-label={title} className="capture-days" role="group">
        {days.map((d) => {
          const on = dayDate(startsAt, d);
          const ofDay = steps.filter((step) => step.day === d);
          const ours = ofDay.filter((step) => step.takenBy === 'us').length;
          const toFix = ofDay.filter(
            (step) => verdicts.get(step.siteId)?.level === 'problem',
          ).length;
          return (
            <button aria-pressed={d === day} key={d} onClick={() => onPick(d)} type="button">
              <b>{on ? `${on.weekday} ${d}` : t('Day {day}', { day: d })}</b>
              {on && <span className="capture-days__date">{on.date}</span>}
              <span>{ours === 0 ? '–' : t('Sites: {count}', { count: ours })}</span>
              {toFix > 0 && <em>{t('{count} to fix', { count: toFix })}</em>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
