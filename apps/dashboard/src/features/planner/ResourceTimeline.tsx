import { type ReactNode, useState } from 'react';
import { useNow } from '../../components/shell/useShellNav';
import { readAmount } from '../../lib/gameAmount';
import { useT } from '../../lib/i18n';
import { isTabShown, useTabVisibility } from '../../lib/tabVisibility';
import { useSession } from '../../lib/useSession';
import { VsOptimizer } from '../eventGuide/VsOptimizer';
import { useEventGuide } from '../eventGuide/data';
import { exact } from './format';
import type { Target } from './targets';
import {
  type Bill,
  type Income,
  type Stage,
  finishDeltaMinutes,
  finishTimes,
  forecast,
  readyDate,
} from './timeline';
import './timeline.css';

interface Props {
  stages: readonly Stage[];
  income: Income;
  previous?: readonly Stage[] | null;
  saveStatus?: ReactNode;
  onIncome: (key: string, value: string) => void;
  onMove: (index: number, delta: 1 | -1) => void;
  have: (type: string, id: string) => number;
  nameOf: (type: string, id: string) => string;
  labelOf: (target: Target) => string;
}

function PlanVs({
  stock,
  stages,
}: { stock: ReturnType<typeof forecast>['reserves']; stages: readonly Stage[] }) {
  const t = useT();
  const guide = useEventGuide();
  if (guide.error)
    return (
      <p className="error" role="alert">
        {t('Could not load the guide: {error}', { error: guide.error.message })}
      </p>
    );
  if (!guide.data) return <p className="empty loading">{t('Loading…')}</p>;
  // A shared item can be needed by several goals. Name the first one
  // whose cumulative bill the proposed balance no longer covers.
  return (
    <VsOptimizer
      guide={guide.data}
      stock={stock}
      goalFor={(key, left) =>
        stages.find((stage) => stage.combined.some((m) => m.key === key && m.amount > left))?.target
          .name
      }
    />
  );
}

export function ResourceTimeline({
  stages,
  previous,
  saveStatus,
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
  const [visited, setVisited] = useState(false);
  const { data: session } = useSession();
  const rules = useTabVisibility();
  const mayViewGuide =
    session && session.role !== 'viewer' && isTabShown(rules, 'eventGuide', session.role);
  const balance = (m: Bill) =>
    m.type === 'counter' ? readAmount(counters[m.key] ?? '') : have(m.type, m.id);
  const { schedule, materials, reserves } = forecast(stages, balance, income);
  const end = schedule.at(-1);
  const now = useNow(30000);
  const finishes = finishTimes(now, schedule);
  const hasTime = schedule.some((s) => s.seconds !== 0);
  if (!end) return null;
  const finish = finishes.at(-1);
  const delta = previous
    ? finishDeltaMinutes(
        finishTimes(now, forecast(previous, balance, income).schedule).at(-1),
        finish,
      )
    : null;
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
  // Never collapse a counter while the reader is typing its stock.
  const fullyCovered = (m: (typeof materials)[number]) => m.missing === 0 && m.type !== 'counter';
  const waiting = new Set(end.limits.map((m) => m.key));
  const needed = materials.filter((m) => !fullyCovered(m));
  const covered = materials.filter(fullyCovered);
  const grid = (entries: typeof materials) => (
    <div className="timeline-materials">
      {entries.map((m) => {
        const name = materialName(m);
        return (
          <div className="timeline-material" key={m.key} data-limiting={waiting.has(m.key)}>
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
  );
  return (
    <section className="resource-timeline" aria-labelledby="resource-timeline-heading">
      <header>
        <h4 id="resource-timeline-heading">{t('Resource timeline')}</h4>
      </header>
      <output className="timeline-overview">
        <span>
          {t('All materials ready')}
          <b>{when(end.days)}</b>
        </span>
        {hasTime && (
          <span>
            {t('Last goal complete')}
            <b>{finish ?? t('Unknown')}</b>
          </span>
        )}
        {hasTime && delta !== null && (
          <span className="timeline-difference">
            {t('Compared with previous order')} · {delta > 0 ? '+' : delta < 0 ? '−' : ''}
            {t('{hours} h {minutes} min', {
              hours: exact(Math.floor(Math.abs(delta) / 60)),
              minutes: Math.abs(delta) % 60,
            })}
          </span>
        )}
      </output>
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
      {grid(needed)}
      {covered.length > 0 && (
        <details className="timeline-covered">
          <summary>
            {t('Covered')} · {covered.length}
          </summary>
          {grid(covered)}
        </details>
      )}
      {saveStatus}
      <p className="subtle">
        {t(
          'Save plan keeps the order and daily income. Chip counts entered here last for this visit.',
        )}
      </p>
      {mayViewGuide && reserves.size > 0 && (
        <div className="timeline-vs">
          <button
            type="button"
            disabled={invalid}
            aria-expanded={showVs && !invalid}
            onClick={() => {
              setVisited(true);
              setShowVs(!showVs);
            }}
          >
            {t('Plan VS spending after reserving these materials')}
            <span aria-hidden="true">{showVs && !invalid ? '−' : '+'}</span>
          </button>
          <div hidden={!showVs || invalid}>
            {visited && <PlanVs stock={reserves} stages={stages} />}
          </div>
        </div>
      )}
    </section>
  );
}
