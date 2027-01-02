import { useState } from 'react';
import { useNow } from '../../components/shell/useShellNav';
import { readAmount } from '../../lib/gameAmount';
import { useT } from '../../lib/i18n';
import { isTabShown, useTabVisibility } from '../../lib/tabVisibility';
import { useSession } from '../../lib/useSession';
import { VsOptimizer } from '../eventGuide/VsOptimizer';
import { useEventGuide } from '../eventGuide/data';
import { exact } from './format';
import type { Target } from './targets';
import { type Bill, type Income, type Stage, finishTimes, forecast, readyDate } from './timeline';
import './timeline.css';

interface Props {
  stages: readonly Stage[];
  income: Income;
  onIncome: (key: string, value: string) => void;
  onMove: (index: number, delta: 1 | -1) => void;
  have: (type: string, id: string) => number;
  nameOf: (type: string, id: string) => string;
  labelOf: (target: Target) => string;
}

function PlanVs({ stock }: { stock: ReturnType<typeof forecast>['reserves'] }) {
  const t = useT();
  const guide = useEventGuide();
  if (guide.error)
    return (
      <p className="error" role="alert">
        {t('Could not load the guide: {error}', { error: guide.error.message })}
      </p>
    );
  if (!guide.data) return <p className="empty loading">{t('Loading…')}</p>;
  return <VsOptimizer guide={guide.data} stock={stock} />;
}

export function ResourceTimeline({
  stages,
  income,
  onIncome,
  onMove,
  have,
  nameOf,
  labelOf,
}: Props) {
  const t = useT();
  const [counters, setCounters] = useState<Record<string, string>>({});
  const [showVs, setShowVs] = useState(false);
  const { data: session } = useSession();
  const rules = useTabVisibility();
  const mayViewGuide =
    session && session.role !== 'viewer' && isTabShown(rules, 'eventGuide', session.role);
  const { schedule, materials, reserves } = forecast(
    stages,
    (m) => (m.type === 'counter' ? readAmount(counters[m.key] ?? '') : have(m.type, m.id)),
    income,
  );
  const end = schedule.at(-1);
  const now = useNow(30000);
  const finishes = finishTimes(now, schedule);
  const hasTime = schedule.some((s) => s.seconds !== 0);
  if (!end) return null;
  function when(days: number | null) {
    if (days === 0) return t('Ready now');
    if (days === null) return t('Unknown');
    const date = readyDate(now, days);
    return [date, t('{days} d', { days: exact(days) })].filter(Boolean).join(' · ');
  }
  const materialName = (m: Bill) =>
    m.chip === undefined ? nameOf(m.type, m.id) : `${m.chip} · ${nameOf(m.type, m.id)}`;
  const invalidStock = (m: (typeof materials)[number]) =>
    m.owned === null && (m.type !== 'counter' || !!counters[m.key]?.trim());
  const invalid = materials.some((m) => m.rate === null || invalidStock(m));
  return (
    <section className="resource-timeline" aria-labelledby="resource-timeline-heading">
      <header>
        <h4 id="resource-timeline-heading">{t('Resource timeline')}</h4>
        <output>
          {t('All goals')} · {when(end.days)}
        </output>
      </header>
      <p className="subtle">
        {t(
          'Material dates assume one day of income at each server reset. Leave income blank to see just the shortfall.',
        )}
      </p>
      {hasTime && (
        <p className="subtle">
          {t(
            'One queue, no speedups. Each goal starts with all its materials ready. Finish times use the server clock.',
          )}
        </p>
      )}
      <ol className="timeline-goals">
        {schedule.map((stage, i) => {
          const name = labelOf(stage.target);
          return (
            <li key={stage.key}>
              <div className="timeline-goal">
                <span className="timeline-rank">{i + 1}</span>
                <div>
                  <strong>{name}</strong>
                  <div className="timeline-dates">
                    <span>
                      {t('In priority order')} <b>{when(stage.days)}</b>
                    </span>
                    {i > 0 && (
                      <span>
                        {t('On its own')} <b>{when(stage.alone)}</b>
                      </span>
                    )}
                    {stage.days !== null && stage.alone !== null && stage.days > stage.alone && (
                      <span className="timeline-delay">
                        +{t('{days} d', { days: stage.days - stage.alone })}
                      </span>
                    )}
                  </div>
                  {hasTime && (
                    <div>
                      {t('Estimated finish')} · {finishes[i] ?? t('Unknown')}
                    </div>
                  )}
                  {stage.limits.length > 0 && (
                    <div className="subtle">
                      {t('Waiting on')} · {stage.limits.map((m) => materialName(m)).join(', ')}
                    </div>
                  )}
                </div>
                {schedule.length > 1 && (
                  <div className="timeline-reorder">
                    <button
                      type="button"
                      onClick={() => onMove(i, -1)}
                      aria-label={`${t('Move up')} · ${name}`}
                      disabled={i === 0}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      onClick={() => onMove(i, 1)}
                      aria-label={`${t('Move down')} · ${name}`}
                      disabled={i === schedule.length - 1}
                    >
                      ↓
                    </button>
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {invalid && (
        <p role="alert" className="error">
          {t('Enter a non-negative whole amount.')}
        </p>
      )}
      <div className="timeline-materials">
        {materials.map((m) => {
          const name = materialName(m);
          return (
            <div className="timeline-material" key={m.key}>
              <div className="timeline-name">
                <strong>{name}</strong>
                <span className="subtle">
                  {t('Needed')} {exact(m.amount)} · {t('Have')}{' '}
                  {m.owned === null ? '—' : exact(m.owned)}
                </span>
                {m.owned !== null && m.amount > 0 && (
                  <progress
                    aria-label={`${name} · ${t('Covered')}`}
                    max={m.amount}
                    value={Math.min(m.amount, m.owned)}
                  />
                )}
              </div>
              <div>
                <span>{t('Shortfall')}</span>
                <strong className={m.missing ? 'error' : undefined}>
                  {m.missing === null ? '—' : exact(m.missing)}
                </strong>
                {m.days !== null && m.days > 0 && (
                  <span className="subtle">{t('{days} d', { days: exact(m.days) })}</span>
                )}
              </div>
              {m.type === 'counter' && (
                <label>
                  {t('Have')}
                  <input
                    aria-label={`${name} · ${t('Have')}`}
                    value={counters[m.key] ?? ''}
                    maxLength={64}
                    autoComplete="off"
                    placeholder="—"
                    aria-invalid={invalidStock(m) || undefined}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setCounters((prev) => ({ ...prev, [m.key]: raw }));
                    }}
                  />
                </label>
              )}
              <label>
                {t('Daily income')}
                <input
                  aria-label={`${name} · ${t('Daily income')}`}
                  value={income[m.key] ?? ''}
                  maxLength={64}
                  autoComplete="off"
                  placeholder="—"
                  aria-invalid={m.rate === null || undefined}
                  onChange={(e) => onIncome(m.key, e.target.value)}
                />
              </label>
            </div>
          );
        })}
      </div>
      <p className="subtle">
        {t(
          'Save plan keeps the order and daily income. Chip counts entered here last for this visit.',
        )}
      </p>
      {mayViewGuide && reserves.size > 0 && !invalid && (
        <div className="timeline-vs">
          <button type="button" aria-expanded={showVs} onClick={() => setShowVs(!showVs)}>
            {showVs ? t('Hide') : t('Plan VS spending after reserving these materials')}
          </button>
          {showVs && <PlanVs stock={reserves} />}
        </div>
      )}
    </section>
  );
}
