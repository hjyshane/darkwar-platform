import { useId, useState } from 'react';
import { useNow } from '../../components/shell/useShellNav';
import { readAmount } from '../../lib/gameAmount';
import { useT } from '../../lib/i18n';
import { SERVER_ZONE, zonedDayKey } from '../../lib/timezone';
import { exact } from '../planner/format';
import type { EventGuide } from './data';
import { DUEL, SURVIVAL, type Theme, actionText, serverNow, themesOf, weekGrid } from './guide';
import { useRefCatalogue, useScoreItems } from './guideData';
import { type VsRow, type VsStock, duelMaterials, optimizeVs } from './vsPlan';
import './vsOptimizer.css';

interface Props {
  guide: EventGuide;
  stock?: VsStock;
}

interface TodayProps extends Props {
  duel: Theme;
  prepId: string | null;
}

/** Inline in the planner. The caller controls guide access and supplies only
 * the current user's in-memory stock. No writes, links or persisted drafts. */
export function VsOptimizer({ guide, stock }: Props) {
  const t = useT();
  const now = useNow(15_000);
  const { weekday, slot } = serverNow(now);
  const duel = themesOf(guide.themes, DUEL).find((row) => row.day === weekday);
  if (!duel) {
    return (
      <p className="subtle">
        {weekday === 7
          ? t('No Alliance Duel on Sunday.')
          : t("Today's Duel theme has not been loaded from the game yet.")}
      </p>
    );
  }
  const prepId = weekGrid(guide.calendar, SURVIVAL)[slot - 1]?.[weekday - 1] ?? null;
  return (
    <VsForToday
      key={zonedDayKey(now.toISOString(), SERVER_ZONE)}
      duel={duel}
      guide={guide}
      prepId={prepId}
      stock={stock}
    />
  );
}

/** Game guide already knows what is running. Load mappings only on demand. */
export function VsForToday(props: TodayProps) {
  const t = useT();
  const [open, setOpen] = useState(props.stock !== undefined);
  const [visited, setVisited] = useState(open);
  const id = useId();
  return (
    <div className="vs-plan">
      <button
        aria-controls={id}
        aria-expanded={open}
        className="vs-toggle"
        onClick={() => {
          setVisited(true);
          setOpen(!open);
        }}
        type="button"
      >
        {t('VS resource optimizer')}
        <span aria-hidden="true">{open ? '−' : '+'}</span>
      </button>
      <div hidden={!open} id={id}>
        {visited && <MappedDuel {...props} />}
      </div>
    </div>
  );
}

function MappedDuel({ guide, duel, prepId, stock }: TodayProps) {
  const t = useT();
  const map = useScoreItems();
  if (map.isPending) return <p className="empty loading">{t('Loading…')}</p>;
  if (map.error) {
    return (
      <p className="error" role="alert">
        {t('Could not load the guide: {error}', { error: map.error.message })}{' '}
        <button onClick={() => void map.refetch()} type="button">
          {t('Try again')}
        </button>
      </p>
    );
  }
  const rows = duelMaterials(guide.scores, map.data, duel.event_id, prepId);
  if (!rows.length) {
    return (
      <p className="subtle">
        {t(
          'No confirmed item units for this Duel. An officer can link items to scoring actions in Event guides.',
        )}
      </p>
    );
  }
  // Reset stock edits when a new plan is supplied. A four-hour slot change
  // only switches the second event, so it need not discard the Duel inputs.
  const seed = rows.map(({ key }) => [key, stock?.get(key)?.owned, stock?.get(key)?.reserve]);
  return (
    <DuelForm key={JSON.stringify([duel.event_id, seed])} duel={duel} rows={rows} stock={stock} />
  );
}

function Amount({
  label,
  value,
  onChange,
  base = 0,
  positive = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  base?: number;
  positive?: boolean;
}) {
  const parsed = readAmount(value || String(base));
  return (
    <label>
      {label}
      <input
        type="text"
        autoComplete="off"
        inputMode="numeric"
        value={value}
        aria-invalid={parsed === null || (positive && parsed === 0)}
        onChange={(event) => onChange(event.target.value)}
        placeholder={exact(base)}
      />
    </label>
  );
}

function DuelForm({ duel, rows, stock }: { duel: Theme; rows: VsRow[]; stock?: VsStock }) {
  const t = useT();
  const names = useRefCatalogue(rows.map((row) => row.item)).data?.catalogue.names;
  const [current, setCurrent] = useState('');
  const [target, setTarget] = useState(duel.min_day_score ? String(duel.min_day_score) : '');
  const [preferred, setPreferred] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const edit = (key: string) => (text: string) => setFields((old) => ({ ...old, [key]: text }));
  const items = rows.map(({ key, duel, prep }) => {
    const seed = stock?.get(key);
    const have = fields[`have:${key}`] ?? String(seed?.owned ?? '');
    const keep = fields[`keep:${key}`] ?? String(seed?.reserve ?? '');
    const rate = fields[`duel:${duel.score_id}`] ?? '';
    const secondRate = prep ? (fields[`prep:${prep.score_id}`] ?? '') : '';
    return {
      key,
      have,
      keep,
      rate,
      secondRate,
      duel,
      prep,
      owned: readAmount(have || '0') ?? Number.NaN,
      reserve: readAmount(keep || '0') ?? Number.NaN,
      per: duel.per_value,
      points: readAmount(rate || String(duel.points)) ?? Number.NaN,
      prepPoints: prep ? (readAmount(secondRate || String(prep.points)) ?? Number.NaN) : null,
    };
  });
  const start = readAmount(current || '0') ?? Number.NaN;
  const goal = readAmount(target || '0') ?? Number.NaN;
  const result = optimizeVs(start, goal, items, preferred);
  const plan = result.kind === 'plan' && goal > 0 ? result : null;
  return (
    <div className="vs-body">
      <div className="vs-inputs">
        <Amount label={t('Current Duel score')} value={current} onChange={setCurrent} />
        <Amount label={t('Target Duel score')} value={target} onChange={setTarget} />
      </div>
      <p className="subtle">
        {t(
          'Only confirmed item units count. Enter your in-game points per action to include bonuses.',
        )}{' '}
        {t('Set aside a reserve for each item. For equal scores, choose one item to save first.')}
      </p>
      <div aria-live="polite" className="vs-result">
        {result.kind === 'invalid' && (
          <p className="error">{t('Use whole amounts and positive points per action.')}</p>
        )}
        {result.kind === 'large' && (
          <p className="error">
            {t('Too many combinations or points. Reduce the target or available stock.')}
          </p>
        )}
        {result.kind === 'plan' && goal === 0 && (
          <p>{t('Enter a target score to see what to use.')}</p>
        )}
        {plan && (
          <>
            <strong>
              {start >= goal
                ? t('Target reached. No items needed.')
                : plan.short > 0
                  ? t('At most {score} points. Still short by {gap}.', {
                      score: exact(start + plan.duel),
                      gap: exact(plan.short),
                    })
                  : plan.excess === 0
                    ? t('Projected score {score}', { score: exact(start + plan.duel) })
                    : t('Projected score {score} · {extra} over target', {
                        score: exact(start + plan.duel),
                        extra: exact(plan.excess),
                      })}
            </strong>
            {goal > start && (
              <span>
                {t('Needed')} {exact(goal - start)} · Alliance Duel +{exact(plan.duel)}
                {plan.prep !== null && <> · Survival Preparedness +{exact(plan.prep)}</>}
              </span>
            )}
          </>
        )}
      </div>
      {items.map(
        ({ key, duel, prep, have, keep, owned, reserve, rate, secondRate, per }, index) => {
          const row = plan?.rows[index];
          const action = actionText(duel.action, per, t);
          const name = names?.get(key) ?? key;
          return (
            <fieldset key={key} className="vs-material">
              <legend>{name}</legend>
              <div className="vs-action">
                <span>{action}</span>
                <button
                  type="button"
                  aria-pressed={key === preferred}
                  onClick={() => setPreferred(key === preferred ? null : key)}
                >
                  {t('[vs] Save first')}
                </button>
              </div>
              <div className="vs-inputs">
                <Amount label={t('Have')} value={have} onChange={edit(`have:${key}`)} />
                <Amount label={t('Keep for later')} value={keep} onChange={edit(`keep:${key}`)} />
                <Amount
                  label={`Alliance Duel · ${t('Points per {count}', { count: exact(per) })}`}
                  value={rate}
                  base={duel.points}
                  positive
                  onChange={edit(`duel:${duel.score_id}`)}
                />
                {prep && (
                  <Amount
                    label={`Survival Preparedness · ${t('Points per {count}', { count: exact(per) })}`}
                    value={secondRate}
                    base={prep.points}
                    positive
                    onChange={edit(`prep:${prep.score_id}`)}
                  />
                )}
              </div>
              {reserve > owned && (
                <p className="error">{t('Reserve exceeds stock. None available.')}</p>
              )}
              {row && plan?.short === 0 && (
                <div className="vs-use" data-used={row.used > 0}>
                  <strong>
                    {t('Use')} {exact(row.used)}
                  </strong>
                  <span>
                    +{exact(row.points)} · {t('{count} left', { count: exact(row.left) })}
                  </span>
                </div>
              )}
            </fieldset>
          );
        },
      )}
    </div>
  );
}
