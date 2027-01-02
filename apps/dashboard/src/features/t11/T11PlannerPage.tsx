import { resetWeekStart } from '@dw/game-clock';
import { type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { SortableTh } from '../../components/SortableTh';
import { TableSearch } from '../../components/TableSearch';
import { Cell, CellGrid } from '../../components/console/Cell';
import { StepTable } from '../../components/console/StepTable';
import { Select } from '../../components/ui/Select';
import { compactNumber } from '../../lib/compactNumber';
import { useLanguage, useT } from '../../lib/i18n';
import { type SortState, nextSort, searchRows, sortRows } from '../../lib/tableControls';
import { ARMOR_PIECES, BUILDING_IDS, type BuildingId, T11_DATA_METADATA } from './data';
import {
  ATTEMPTS,
  type AmountKey,
  type ParsedForm,
  STORAGE_KEY,
  type T11Form,
  defaultForm,
  exampleForm,
  hasAttempts,
  parseForm,
  readSavedForm,
  resetAttempts,
} from './form';
import { t11Labels } from './labels';
import { type StrategyResult, simulateStrategiesAsync } from './simulation';
import './t11.css';

const compact = compactNumber(2).format;
const WEEK_MS = 7 * 24 * 60 * 60_000;
const LEVELS = [3, 4, 5, 6, 7, 8, 9, 10];
const STAGES = [0, 1, 2, 3, 4, 5];

function Field({
  label,
  value,
  onChange,
  invalid = false,
  hint,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  invalid?: boolean;
  hint?: string;
  placeholder?: string;
}) {
  const id = useId();
  return (
    <div className="t11-field">
      <label htmlFor={id}>{label}</label>
      <input
        autoComplete="off"
        aria-describedby={hint ? `${id}-hint` : undefined}
        aria-invalid={invalid || undefined}
        id={id}
        inputMode="decimal"
        maxLength={40}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        value={value}
      />
      {hint && (
        <span className="t11-hint" id={`${id}-hint`}>
          {hint}
        </span>
      )}
    </div>
  );
}

function Pick({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string | number;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="t11-field">
      <label htmlFor={id}>{label}</label>
      <Select id={id} onChange={onChange} value={value}>
        {children}
      </Select>
    </div>
  );
}

type Run = {
  results: StrategyResult[];
  form: T11Form;
  parsed: Extract<ParsedForm, { ok: true }>;
  at: Date;
};

export function T11PlannerPage() {
  const t = useT();
  const [restored] = useState(readSavedForm);
  const [form, setForm] = useState<T11Form>(() => restored?.form ?? defaultForm());
  const [savedAt, setSavedAt] = useState(restored?.savedAt ?? null);
  const [week, setWeek] = useState(() => resetWeekStart(new Date()).getTime());
  const [countsWeek, setCountsWeek] = useState(restored ? restored.week : week);
  const reviewCounts = countsWeek !== week && hasAttempts(form);
  const [run, setRun] = useState<Run | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<
    'saved' | 'saveFailed' | 'example' | 'reset' | 'failed' | null
  >(null);
  const active = useRef<AbortController | null>(null);
  const parsed = useMemo(() => parseForm(form), [form]);

  useEffect(() => () => active.current?.abort(), []);

  // A tab can remain open (or asleep) across Monday 02:00 UTC. Expire old
  // comparisons and recheck on use in case the browser delayed its timer.
  const checkWeek = useCallback(() => {
    const current = resetWeekStart(new Date()).getTime();
    if (current === week) return false;
    active.current?.abort();
    active.current = null;
    setBusy(false);
    setRun(null);
    setWeek(current);
    return true;
  }, [week]);

  useEffect(() => {
    const timer = window.setTimeout(checkWeek, week + WEEK_MS - Date.now());
    window.addEventListener('focus', checkWeek);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', checkWeek);
    };
  }, [week, checkWeek]);

  const change = (next: T11Form) => {
    if (!hasAttempts(form) || !hasAttempts(next)) setCountsWeek(week);
    active.current?.abort();
    active.current = null;
    setBusy(false);
    setRun(null);
    setNotice(null);
    setForm(next);
  };
  const compare = async () => {
    if (!parsed.ok || reviewCounts || checkWeek()) return;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setNotice(null);
    setRun(null);
    const at = new Date();
    try {
      const results = await simulateStrategiesAsync(parsed.simulation, {
        trials: 1000,
        seed: 20261231,
        signal: controller.signal,
      });
      if (active.current === controller && !controller.signal.aborted) {
        setRun({ results, form, parsed, at });
      }
    } catch {
      if (!controller.signal.aborted && active.current === controller) setNotice('failed');
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  };
  const save = () => {
    if (!parsed.ok || reviewCounts || checkWeek()) return;
    try {
      const savedAt = new Date();
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, savedAt, form }));
      setSavedAt(savedAt);
      setNotice('saved');
    } catch {
      setNotice('saveFailed');
    }
  };
  const clearSaved = () => {
    if (!window.confirm(t('Delete the saved copy on this device? Current inputs will stay.')))
      return;
    try {
      window.localStorage.removeItem(STORAGE_KEY);
      setSavedAt(null);
      setNotice('reset');
    } catch {
      setNotice('saveFailed');
    }
  };

  return (
    <section aria-labelledby="t11-heading" className="t11-screen">
      <header className="entity-head t11-heading">
        <span aria-hidden="true" className="entity-mark">
          T11
        </span>
        <div>
          <h2 id="t11-heading">{t('T11 Planner')}</h2>
          <p className="entity-meta">
            {t('Plan the unlock. Keep the next industry upgrade within reach.')}
          </p>
        </div>
      </header>
      <div className="t11-toolbar">
        <button
          onClick={() => {
            change(exampleForm());
            setNotice('example');
          }}
          type="button"
        >
          {t('Load example')}
        </button>
        <button disabled={!parsed.ok || reviewCounts} onClick={save} type="button">
          {t('Save on this device')}
        </button>
        <div className="t11-toolbar t11-clear">
          <button
            type="button"
            onClick={() => {
              if (window.confirm(t('Reset current inputs? Your saved copy will stay.'))) {
                change(defaultForm());
              }
            }}
          >
            {t('Reset current inputs')}
          </button>
          <button onClick={clearSaved} type="button">
            {t('Clear saved inputs')}
          </button>
        </div>
        <span className="t11-hint">
          {t('Your figures stay in this browser. Saved inputs are not linked to a game account.')}
        </span>
      </div>
      {savedAt && (
        <span className="t11-hint">
          {t('Inventory saved {date} UTC', {
            date: savedAt.toISOString().slice(0, 16).replace('T', ' '),
          })}
        </span>
      )}
      {reviewCounts && (
        <section className="t11-card" role="alert">
          <h3>{t('Check this week’s forge counts')}</h3>
          <p>
            {t(
              'The counts are from another week or an undated save. Reset them or confirm this week’s usage. Stock and limits stay unchanged.',
            )}
          </p>
          <p className="t11-hint">
            {ATTEMPTS.map((key, index) => `${t11Labels(t).heats[index]} ${form.amounts[key]}`).join(
              ' · ',
            )}
          </p>
          <div className="t11-toolbar">
            <button className="primary" type="button" onClick={() => change(resetAttempts(form))}>
              {t('Reset all four counts to zero')}
            </button>
            <button type="button" onClick={() => setCountsWeek(week)}>
              {t('Use these counts this week')}
            </button>
          </div>
        </section>
      )}
      <div aria-live="polite" className="t11-status">
        {notice === 'saved' && t('Inputs saved on this device.')}
        {notice === 'saveFailed' &&
          t('Browser storage is unavailable. Keep this tab open to retain your inputs.')}
        {notice === 'example' &&
          t('Example values loaded. Replace them with your own account figures.')}
        {notice === 'reset' && t('Saved inputs cleared.')}
        {notice === 'failed' && t('The comparison could not finish. Try again.')}
      </div>

      <div className="t11-layout">
        <Inputs form={form} parsed={parsed} change={change} />
        <div className="t11-results">
          {parsed.ok ? (
            <BudgetSummary form={form} parsed={parsed} />
          ) : (
            <div className="t11-card t11-error" role="alert">
              <h3>{t('Check your inputs')}</h3>
              {parsed.reason === 'amounts' && (
                <p>
                  {t(
                    'Use non-negative whole amounts. Counts and limits must stay within the shown ranges.',
                  )}
                </p>
              )}
              {parsed.reason === 'buildings' && (
                <p>
                  {t(
                    'A remaining step cost cannot exceed the full cost of that next industry level.',
                  )}
                </p>
              )}
              {parsed.reason === 'repairs' && <p>{t('Repair stages must be between 0 and 5.')}</p>}
              {parsed.reason === 'forge' && (
                <p>
                  {t(
                    'Used attempts cannot exceed their limits. Complete each lower heat before entering the next.',
                  )}
                </p>
              )}
            </div>
          )}
          <div className="t11-card t11-run">
            <div>
              <h3>{t('Compare forging strategies')}</h3>
              <p className="t11-hint">
                {t('Each strategy stops as soon as the missing hammers are obtained.')}
              </p>
            </div>
            {busy ? (
              <button
                onClick={() => {
                  active.current?.abort();
                  active.current = null;
                  setBusy(false);
                }}
                type="button"
              >
                {t('Cancel calculation')}
              </button>
            ) : (
              <button
                className="primary"
                disabled={!parsed.ok || reviewCounts}
                onClick={compare}
                type="button"
              >
                {t('Compare strategies')}
              </button>
            )}
          </div>
          {busy && (
            <output aria-live="polite">{t('Comparing 1,000 possible runs per strategy…')}</output>
          )}
          {run && <Comparison run={run} />}
          {!run && !busy && parsed.ok && (
            <div className="t11-empty">
              <strong>{t('How much sooner, and at what cost?')}</strong>
              <p>
                {t(
                  'Compare saving, green, yellow, orange and red forging with the same stock and weekly income.',
                )}
              </p>
            </div>
          )}
        </div>
      </div>
      <details className="t11-card t11-assumptions">
        <summary>{t('How the estimates work')}</summary>
        <ul>
          <li>
            {t(
              'Week 0 uses the stock and remaining attempts you enter. Weekly income arrives at each following Monday 02:00 UTC reset.',
            )}
          </li>
          <li>
            {t(
              'Drop odds are community estimates. Runs assume independent drops; the probabilities are model estimates, not guarantees.',
            )}
          </li>
          <li>
            {t(
              'The construction figure is a precision-parts reserve. Other resources, build time, training and refinement are separate.',
            )}
          </li>
          <li>
            {t(
              'Building readiness means the reserve stays funded through the remaining modeled forging. A temporary surplus is not counted.',
            )}
          </li>
          <li>
            {t(
              'The model looks ahead 104 resets. An unreached percentile is shown as a dash, not as a completion date.',
            )}
          </li>
        </ul>
        <p className="t11-hint">{t('Data version: {date}', { date: T11_DATA_METADATA.version })}</p>
        <div className="t11-source-links">
          {T11_DATA_METADATA.sources.map((source) => (
            <a href={source.url} key={source.id} rel="noreferrer" target="_blank">
              {new URL(source.url).hostname}
            </a>
          ))}
        </div>
      </details>
    </section>
  );
}

function Inputs({
  form,
  parsed,
  change,
}: { form: T11Form; parsed: ParsedForm; change: (next: T11Form) => void }) {
  const t = useT();
  const labels = t11Labels(t);
  const bad = new Set(parsed.ok ? [] : parsed.fields);
  const amount = (key: AmountKey, label: string, hint?: string) => (
    <Field
      hint={hint}
      invalid={bad.has(key)}
      label={label}
      onChange={(value) => change({ ...form, amounts: { ...form.amounts, [key]: value } })}
      value={form.amounts[key]}
    />
  );
  const setBuildings = (level: number) =>
    change({
      ...form,
      buildings: Object.fromEntries(BUILDING_IDS.map((id) => [id, level])) as T11Form['buildings'],
      nextRemaining: Object.fromEntries(
        BUILDING_IDS.map((id) => [id, '']),
      ) as T11Form['nextRemaining'],
    });
  return (
    <div className="t11-inputs">
      <section className="t11-card">
        <h3>{t('Your stock and income')}</h3>
        <p className="t11-hint">
          {t('Enter full amounts, or use K / M / B. For example: 1,000 or 1.5M.')}
        </p>
        <div className="t11-fields">
          {amount('parts', t('Precision parts held'))}
          {amount('weeklyParts', t('Net parts per week'))}
          {amount('hammers', t('Unspent hammers held'))}
          {amount('reserveParts', t('Protected spare parts'))}
        </div>
        <p className="t11-hint">
          {t(
            'Net income is after other recurring spending, before the forging compared here. Protected spare parts are kept in addition to the building goal.',
          )}
        </p>
      </section>
      <section className="t11-card">
        <h3>{t('Your industry target')}</h3>
        <div className="t11-fields">
          <Pick
            label={t('Target industry level')}
            value={form.target}
            onChange={(value) => change({ ...form, target: Number(value) as T11Form['target'] })}
          >
            {[5, 8, 10].map((level) => (
              <option key={level} value={level}>
                I{level}
              </option>
            ))}
          </Pick>
          <Pick
            label={t('Main troop type')}
            value={form.main}
            onChange={(value) => change({ ...form, main: value as T11Form['main'] })}
          >
            <option value="fighter">{t('Fighter')}</option>
            <option value="shooter">{t('Shooter')}</option>
            <option value="rider">{t('Rider')}</option>
          </Pick>
        </div>
        <Pick
          label={t('Buildings to include')}
          value={form.scope}
          onChange={(value) => change({ ...form, scope: value as T11Form['scope'] })}
        >
          {Object.entries(labels.scope).map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </Pick>
        <div className="t11-toolbar">
          <span className="t11-hint">{t('Set all current buildings')}</span>
          {[3, 4, 5].map((level) => (
            <button key={level} onClick={() => setBuildings(level)} type="button">
              I{level}
            </button>
          ))}
        </div>
        <details>
          <summary>{t('Edit individual buildings')}</summary>
          <p className="t11-hint">
            {t(
              'Select the last fully completed industry level. If the next level is in progress, enter its remaining parts; leave blank for its full cost.',
            )}
          </p>
          {BUILDING_IDS.map((id) => (
            <div className="t11-building" key={id}>
              <Pick
                label={labels.buildings[id]}
                value={form.buildings[id]}
                onChange={(value) =>
                  change({
                    ...form,
                    buildings: { ...form.buildings, [id]: Number(value) },
                    nextRemaining: { ...form.nextRemaining, [id]: '' },
                  })
                }
              >
                {LEVELS.map((level) => (
                  <option key={level} value={level}>
                    I{level}
                  </option>
                ))}
              </Pick>
              {form.buildings[id] < 10 && (
                <Field
                  invalid={bad.has(`next-${id}`)}
                  label={t('{building}: next level parts remaining', {
                    building: labels.buildings[id],
                  })}
                  onChange={(value) =>
                    change({ ...form, nextRemaining: { ...form.nextRemaining, [id]: value } })
                  }
                  placeholder={t('Full cost')}
                  value={form.nextRemaining[id]}
                />
              )}
            </div>
          ))}
        </details>
      </section>
      <section className="t11-card">
        <h3>{t('Armor repair progress')}</h3>
        <p className="t11-hint">
          {t(
            'Basic unlock only: six parts repaired to stage 5. Post-unlock star refinement is separate.',
          )}
        </p>
        <div className="t11-fields">
          {ARMOR_PIECES.map((piece) => (
            <Pick
              key={piece.id}
              label={labels.pieces[piece.id]}
              value={form.repairs[piece.id]}
              onChange={(value) =>
                change({ ...form, repairs: { ...form.repairs, [piece.id]: Number(value) } })
              }
            >
              {STAGES.map((stage) => (
                <option key={stage} value={stage}>
                  {stage} / 5
                </option>
              ))}
            </Pick>
          ))}
          {amount('medals', t('Wisdom medals held'))}
          {amount('coins', t('Coins held'))}
        </div>
        <label className="t11-check">
          <input
            checked={form.serverOpen}
            onChange={(event) => change({ ...form, serverOpen: event.target.checked })}
            type="checkbox"
          />
          {t('T11 content is open on my server')}
        </label>
      </section>
      <section className="t11-card">
        <h3>{t('Forge budget and timing')}</h3>
        <div className="t11-fields">
          {amount('weeklyForgePartsCap', t('Maximum forging parts per week'))}
          {amount(
            'deadlineResets',
            t('Compare after this many resets'),
            t('0 = this week; maximum 52'),
          )}
          {amount('coils', t('Coils held'))}
          {amount('weeklyCoils', t('Coils gained per week'))}
          {amount(
            'redCap',
            t('Maximum red attempts per week'),
            t('Your chosen limit, not a shop purchase limit.'),
          )}
        </div>
        <details>
          <summary>{t('Heat limits and this week’s usage')}</summary>
          <p className="t11-hint">
            {t(
              'Use the limits shown in your game after research. Research raises the allowance; each attempt still costs parts.',
            )}
          </p>
          <div className="t11-fields">
            {amount('greenCap', t('Green attempt limit'), t('1–100'))}
            {amount('yellowCap', t('Yellow attempt limit'), t('1–100'))}
            {amount('orangeCap', t('Orange attempt limit'), t('1–100'))}
            {amount('greenUsed', t('Green attempts already used'))}
            {amount('yellowUsed', t('Yellow attempts already used'))}
            {amount('orangeUsed', t('Orange attempts already used'))}
            {amount('redUsed', t('Red attempts already used'))}
          </div>
          <p className="t11-hint">
            {t(
              'Current stock is what remains now. Used attempts reduce this week’s allowance and budget; their cost is not deducted from your stock again.',
            )}
          </p>
        </details>
      </section>
    </div>
  );
}

function BudgetSummary({
  form,
  parsed,
}: { form: T11Form; parsed: Extract<ParsedForm, { ok: true }> }) {
  const t = useT();
  const labels = t11Labels(t);
  const { repair, building, simulation, amounts } = parsed;
  const short = (needed: number, have: number) => Math.max(0, needed - have);
  return (
    <div className="t11-summary">
      <CellGrid columns={2}>
        <Cell
          hero
          label={t('Hammers still to obtain')}
          value={simulation.remainingHammers.toLocaleString()}
          context={t('Unspent stock already deducted')}
        />
        <Cell
          hero
          label={t('Building parts to reserve')}
          value={building.totalParts.toLocaleString()}
          context={t('Target I{level}', { level: form.target })}
        />
        <Cell
          label={t('Wisdom medals short')}
          value={compact(short(repair.totals.medals, amounts.medals))}
          context={t('Remaining repair cost: {amount}', { amount: compact(repair.totals.medals) })}
        />
        <Cell
          label={t('Coins short')}
          value={compact(short(repair.totals.coins, amounts.coins))}
          context={t('Remaining repair cost: {amount}', { amount: compact(repair.totals.coins) })}
        />
      </CellGrid>
      {!simulation.workshopAvailable && (
        <div className="t11-callout">
          <p>
            {t(
              'Forging requires Watchtower I5 and open T11 content. You can still compare the building reserve while it is locked.',
            )}
          </p>
          <p>
            {t(
              'This model does not automatically upgrade the watchtower or open server content. Update those inputs and compare again when the workshop becomes available.',
            )}
          </p>
        </div>
      )}
      {(short(repair.totals.medals, amounts.medals) > 0 ||
        short(repair.totals.coins, amounts.coins) > 0) && (
        <p className="t11-hint">
          {t(
            'The simulation covers hammers and building parts. Armor repairs also require medals and coins.',
          )}
        </p>
      )}
      <details className="t11-card">
        <summary>{t('Repair and building cost breakdown')}</summary>
        <h4>{t('Remaining repair costs')}</h4>
        <StepTable
          rows={repair.rows}
          rowKey={(row) => row.id}
          columns={[
            { key: 'piece', header: t('Armor part'), cell: (row) => labels.pieces[row.id] },
            {
              key: 'stage',
              header: t('Current stage'),
              cell: (row) => `${row.currentStage} / 5`,
              numeric: true,
            },
            {
              key: 'hammers',
              header: t('Hammers'),
              cell: (row) => row.hammers.toLocaleString(),
              numeric: true,
            },
            {
              key: 'medals',
              header: t('Wisdom medals'),
              cell: (row) => row.medals.toLocaleString(),
              numeric: true,
            },
            {
              key: 'coins',
              header: t('Coins'),
              cell: (row) => <span title={row.coins.toLocaleString()}>{compact(row.coins)}</span>,
              numeric: true,
            },
          ]}
        />
        <h4>{t('Construction parts, including prerequisites')}</h4>
        <StepTable
          rows={building.rows}
          rowKey={(row) => row.id}
          columns={[
            {
              key: 'building',
              header: t('Building'),
              cell: (row) => labels.buildings[row.id as BuildingId],
            },
            {
              key: 'from',
              header: t('Current'),
              cell: (row) => `I${row.currentLevel}`,
              numeric: true,
            },
            { key: 'to', header: t('Target'), cell: (row) => `I${row.targetLevel}`, numeric: true },
            {
              key: 'parts',
              header: t('Precision parts'),
              cell: (row) => row.parts.toLocaleString(),
              numeric: true,
            },
          ]}
        />
      </details>
    </div>
  );
}

function Comparison({ run }: { run: Run }) {
  const t = useT();
  const { language } = useLanguage();
  const labels = t11Labels(t);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortState | null>(null);
  const [onlyFunded, setOnlyFunded] = useState(false);
  const [hammerOnly, setHammerOnly] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const table = useRef<HTMLDivElement>(null);
  const selectGoal = (hammer: boolean) => {
    if (hammer === hammerOnly) return;
    setHammerOnly(hammer);
    setSort(null);
    if (table.current) table.current.scrollLeft = 0;
  };
  const reset = (n: number | null) =>
    n === null ? '—' : n === 0 ? t('This week') : t('{count} resets', { count: n });
  const date = (n: number | null) => {
    if (n === null) return '';
    if (n === 0) return t('Current week');
    return new Date(resetWeekStart(run.at).getTime() + n * WEEK_MS).toLocaleDateString(language, {
      timeZone: 'UTC',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  };
  const percent = (n: number) => `${(n * 100).toFixed(1)}%`;
  const flattened = run.results.map((row) => ({
    ...row,
    name: labels.strategies[row.strategy],
    probability: row.hammerReadyByDeadline,
    jointP50: row.jointReadyResets.p50,
    jointP90: row.jointReadyResets.p90,
    p50: row.hammerReadyResets.p50,
    p90: row.hammerReadyResets.p90,
    parts: row.meanPartsSpentThroughHorizon,
    coils: row.meanCoilsSpentThroughHorizon,
    funding: row.buildingReadyResets.p50,
    delay: row.buildingDelayResets.p50,
    gap: row.deadline.meanPartShortfall,
  }));
  const chance = hammerOnly ? 'probability' : 'jointReadyByDeadline';
  const p90 = hammerOnly ? 'p90' : 'jointP90';
  const highest = Math.max(...flattened.map((row) => row[chance]));
  const firstP90 = Math.min(...flattened.map((row) => row[p90] ?? Number.POSITIVE_INFINITY));
  const fastest = flattened.filter((row) => row[p90] === firstP90).map((row) => row.name);
  const filtered = onlyFunded
    ? flattened.filter((row) => row.buildingReadyByDeadline >= 0.9)
    : flattened;
  const shown = sortRows(searchRows(filtered, query, ['name']), sort);
  const head = (key: string, title: string, numeric = true) => (
    <SortableTh
      className={key === 'name' ? 'label' : ''}
      numeric={numeric}
      onSort={(key) => setSort(nextSort(sort, key))}
      sort={sort}
      sortKey={key}
    >
      {title}
    </SortableTh>
  );
  const timing = (value: number | null) => (
    <td className="num">
      <span>{reset(value)}</span>
      {expanded && <small>{date(value)}</small>}
    </td>
  );
  const baseline = run.results[0]?.baselineBuildingReadyReset ?? null;

  return (
    <section aria-labelledby="t11-comparison-title" className="t11-comparison">
      <div className="t11-section-title">
        <h3 id="t11-comparison-title">{t('One budget, five strategies')}</h3>
        <span className="t11-badge">
          {t('After {count} resets', { count: run.parsed.simulation.deadlineResets })}
        </span>
      </div>
      <p className="t11-hint">
        {t('Saving all parts funds the building reserve in: {time}.', { time: reset(baseline) })}
      </p>
      <div className="t11-bars">
        <div className="t11-toolbar">
          <button
            type="button"
            aria-pressed={!hammerOnly}
            className={!hammerOnly ? 'primary' : undefined}
            onClick={() => selectGoal(false)}
          >
            {t('Both goals by deadline')}
          </button>
          <button
            type="button"
            aria-pressed={hammerOnly}
            className={hammerOnly ? 'primary' : undefined}
            onClick={() => selectGoal(true)}
          >
            {t('Hammer chance')}
          </button>
        </div>
        <div aria-live="polite" aria-atomic="true">
          <strong>
            {hammerOnly ? t('Hammer chance') : t('Both goals by deadline')} ·{' '}
            {t('Best at {time} · {chance}', {
              time: reset(run.parsed.simulation.deadlineResets),
              chance: percent(highest),
            })}
          </strong>
          <p className="t11-hint">
            {hammerOnly
              ? t('Hammer results exclude the building reserve.')
              : t(
                  'Both goals means enough hammers and a lasting building reserve in the same run.',
                )}
          </p>
          <p className="t11-timing">
            {fastest.length > 0
              ? hammerOnly
                ? t('Earliest 90% hammer readiness · {time} · {strategies}', {
                    time: reset(firstP90),
                    strategies: fastest.join(' / '),
                  })
                : t('Earliest 90% readiness for both goals · {time} · {strategies}', {
                    time: reset(firstP90),
                    strategies: fastest.join(' / '),
                  })
              : hammerOnly
                ? t('No strategy reaches the hammer goal in 90% of runs within 104 resets.')
                : t('No strategy reaches both goals in 90% of runs within 104 resets.')}
          </p>
        </div>
        <fieldset
          className="t11-chart"
          aria-label={
            hammerOnly
              ? t('Chance of obtaining the missing hammers by the comparison date')
              : t('Both goals by deadline')
          }
        >
          {flattened.map((row) => {
            const probability = row[chance];
            return (
              <div className="t11-bar-row" key={row.strategy}>
                <span>{row.name}</span>
                <div className="t11-bar-track">
                  <div
                    className={`t11-bar-fill t11-${row.strategy}`}
                    style={{ width: `${probability * 100}%` }}
                  />
                </div>
                <strong>{percent(probability)}</strong>
              </div>
            );
          })}
        </fieldset>
      </div>
      <TableSearch
        label={t('Search strategies')}
        onChange={setQuery}
        shown={shown.length}
        total={flattened.length}
        unit={t('strategies')}
        value={query}
        filtered={onlyFunded}
      >
        <label className="t11-check">
          <input
            checked={onlyFunded}
            onChange={(event) => setOnlyFunded(event.target.checked)}
            type="checkbox"
          />
          {t('Building budget covered in at least 90% of runs')}
        </label>
      </TableSearch>
      <button
        className="t11-columns"
        type="button"
        aria-expanded={expanded}
        onClick={() => {
          setExpanded(!expanded);
          if (sort && !['name', chance, p90].includes(sort.key)) setSort(null);
          if (table.current) table.current.scrollLeft = 0;
        }}
      >
        {expanded ? t('Show summary') : t('Show all columns')}
      </button>
      <div className="table-wrap t11-table-wrap" ref={table}>
        <table className={expanded ? 't11-table' : 't11-table t11-compact'}>
          <caption className="visually-hidden">
            {t('Hammer timing, forge spending and construction reserve comparison')}
          </caption>
          <thead>
            <tr>
              {head('name', t('Strategy'), false)}
              {head(chance, hammerOnly ? t('Hammer chance') : t('Both goals by deadline'))}
              {head(p90, hammerOnly ? t('Hammer P90') : t('Both goals P90'))}
              {expanded && (
                <>
                  {head(
                    hammerOnly ? 'jointReadyByDeadline' : 'probability',
                    hammerOnly ? t('Both goals by deadline') : t('Hammer chance'),
                  )}
                  {head(
                    hammerOnly ? 'jointP90' : 'p90',
                    hammerOnly ? t('Both goals P90') : t('Hammer P90'),
                  )}
                  {head('jointP50', t('Both goals P50'))}
                  {head('p50', t('Hammer P50'))}
                  {head('parts', t('Parts spent'))}
                  {head('coils', t('Coils spent'))}
                  {head('funding', t('Building reserve P50'))}
                  {head('delay', t('Extra resets'))}
                  {head('gap', t('Parts short at deadline'))}
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => (
              <tr key={row.strategy}>
                <th className="label" scope="row">
                  {row.name}
                </th>
                <td className="num">{percent(row[chance])}</td>
                {timing(row[p90])}
                {expanded && (
                  <>
                    <td className="num">
                      {percent(hammerOnly ? row.jointReadyByDeadline : row.probability)}
                    </td>
                    {timing(hammerOnly ? row.jointP90 : row.p90)}
                    {timing(row.jointP50)}
                    {timing(row.p50)}
                    <td className="num">{Math.round(row.parts).toLocaleString(language)}</td>
                    <td className="num">{row.coils.toFixed(1)}</td>
                    {timing(row.funding)}
                    <td className="num">{row.delay === null ? '—' : `+${row.delay}`}</td>
                    <td className="num">{Math.round(row.gap).toLocaleString(language)}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {shown.length === 0 && (
          <p className="t11-hint">{t('No strategies match these filters.')}</p>
        )}
      </div>
      <p className="t11-hint">
        {t(
          'P50 and P90 are the reset counts by which 50% and 90% of modeled runs reach the target. A dash means the target was not reached within 104 resets, or sustained funding could not be confirmed.',
        )}
      </p>
      {expanded && (
        <p className="t11-hint">
          {t(
            'Spending and deadline shortages are averages. Spending stops at the hammer goal, or at 104 resets for unfinished runs.',
          )}
        </p>
      )}
      <p className="t11-callout">
        {t(
          'A faster hammer target does not mean a free upgrade. Keep the construction reserve and the medal and coin shortfalls in view.',
        )}
      </p>
    </section>
  );
}
