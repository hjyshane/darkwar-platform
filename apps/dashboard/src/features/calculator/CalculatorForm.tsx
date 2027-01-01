// The calculator's form: what to price, between which levels, with which
// buffs. Stock stays separate from the address, as do search terms.

import { useId } from 'react';
import { Select } from '../../components/ui/Select';
import { rich, useT } from '../../lib/i18n';
import { GEAR_MAX_LEVEL } from '../../lib/troops';
import type { Subject } from '../planner/data';
import type { Tiers } from '../planner/levels';
import { ChipStagePicker } from './ChipStagePicker';
import { PetSkillPicker } from './PetSkillPicker';
import { RankStagePicker } from './RankStagePicker';
import { PROMOTE, gearTrackName, isPromotion } from './gear';
import {
  type FormKind,
  KIND_OPTIONS,
  VEHICLE_TRACKS,
  buffFields,
  hasPrerequisites,
  isVehicleTrack,
  levelFloor,
  levelName,
} from './model';
import { atMilestone, petSkillRange } from './petSkills';
import type { SeasonGroup } from './seasons';
import type { TreeGroup } from './trees';
import type { CalculatorState } from './url';

export interface CalculatorFormProps {
  state: CalculatorState;
  formKind: FormKind;
  /** The subjects offered under the chosen kind (and season). */
  pool: ReadonlyArray<Subject>;
  found: ReadonlyArray<Subject>;
  query: string;
  onQuery: (query: string) => void;
  onPick: (id: string) => void;
  /** The subject the address names, when the catalogue has it. */
  current: Subject | null;
  /** Season groups, when the form kind is `season`. */
  seasons: ReadonlyArray<SeasonGroup>;
  gameSeason: number | null;
  /** Research trees, when the kind is research and the tabs are known. */
  trees: ReadonlyArray<TreeGroup>;
  tree: number | null;
  tiers: Tiers;
  loading: boolean;
  onKind: (kind: FormKind) => void;
  onSeason: (gameSeason: number) => void;
  onTree: (tabId: number) => void;
  onChange: (next: CalculatorState) => void;
}

function levels(from: number, to: number): number[] {
  return Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);
}

function percent(value: string, max: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(0, n)) : 0;
}

export function CalculatorForm({
  state,
  formKind,
  pool,
  found,
  query,
  onQuery,
  onPick,
  current,
  seasons,
  gameSeason,
  trees,
  tree,
  tiers,
  loading,
  onKind,
  onSeason,
  onTree,
  onChange,
}: CalculatorFormProps) {
  const t = useT();
  const id = useId();
  const fields = buffFields(state.kind);
  const floor = levelFloor(state.kind);
  // The chosen subject stays listed while the search hides it, so the
  // dropdown never shows a value it does not contain.
  const options =
    current !== null && !found.some((s) => s.subject === current.subject)
      ? [current, ...found]
      : found;
  const name = (level: number) => levelName(state.kind, state.subject ?? '', level, tiers, t);

  const promotion = isPromotion(state.kind, state.subject);
  const vehicle = isVehicleTrack(formKind);
  const pet = state.kind === 'pet';
  const chip = state.kind === 'chip';
  const training = pet && !!state.training;
  const skill = pet && !!state.skill && !training;
  const ranked = promotion || state.kind === 'exclusive';
  const canPromote =
    state.kind === 'hero_gear' &&
    state.subject === 'level:q5' &&
    state.to === GEAR_MAX_LEVEL &&
    pool.some((s) => s.subject === PROMOTE);
  const shortcuts: { label: string; to: number }[] = [];
  if (current !== null && !promotion && !chip && !skill) {
    // One button per destination, even when a tier is also +5 or Max.
    const add = (label: string, to: number) => {
      if (to <= state.from || to > current.maxLevel) return;
      const same = shortcuts.find((shortcut) => shortcut.to === to);
      if (same) same.label += ` · ${label}`;
      else shortcuts.push({ label, to });
    };
    for (const count of [1, 5]) {
      if (state.from + count < current.maxLevel) {
        add(`+${count}`, state.from + count);
      }
    }
    // A tier button means the first level in that tier. Some ladders have
    // several substeps per tier, and the catalogue need not arrive sorted.
    const ladder = state.kind === 'building' ? tiers.get(current.subject) : undefined;
    if (ladder) {
      for (const tier of [5, 8, 10]) {
        const to = Math.min(
          ...[...ladder].filter(([, value]) => value === tier).map(([level]) => level),
        );
        add(`i${tier}`, to);
      }
    }
    add(t('Max'), current.maxLevel);
  }

  const levelShortcuts = shortcuts.length > 1 && (
    <fieldset className="calc-shortcuts" aria-label={t('Levels')}>
      {shortcuts.map(({ label, to }) => (
        <button
          key={to}
          type="button"
          title={name(to)}
          aria-pressed={state.to === to}
          onClick={() => onChange({ ...state, to })}
        >
          {label}
        </button>
      ))}
    </fieldset>
  );
  return (
    <form
      className="calc-form calc-inputs"
      data-tour="calc-form"
      onSubmit={(event) => event.preventDefault()}
    >
      <section className="calc-card">
        {!training && <h3>{t('What to raise')}</h3>}
        <div className="field">
          <label htmlFor={`${id}-kind`}>{t('Kind')}</label>
          <Select
            id={`${id}-kind`}
            onChange={(v) => onKind(v as FormKind)}
            value={vehicle ? 'vehicle' : formKind}
          >
            {KIND_OPTIONS.map((kind) => (
              <option key={kind.id} value={kind.id}>
                {t(kind.label)}
              </option>
            ))}
          </Select>
        </div>

        {vehicle && (
          <fieldset className="calc-tracks" aria-label={t('Vehicle')}>
            {VEHICLE_TRACKS.map((track) => (
              <button
                type="button"
                key={track.id}
                aria-pressed={state.kind === track.id}
                onClick={() => {
                  if (state.kind !== track.id) onKind(track.id);
                }}
              >
                {t(track.label)}
              </button>
            ))}
          </fieldset>
        )}
        {pet && (
          <fieldset className="calc-tracks" aria-label={t('Pet')}>
            <button
              type="button"
              aria-pressed={!skill && !training}
              onClick={() => {
                if (!skill && !training) return;
                const from = Math.max(1, Math.min(state.from, (current?.maxLevel ?? 2) - 1));
                onChange({
                  ...state,
                  skill: false,
                  training: false,
                  from,
                  to: Math.max(state.to, from + 1),
                  completed: from === state.from && state.completed,
                });
              }}
            >
              {t('Level')}
            </button>
            <button
              type="button"
              aria-pressed={skill}
              onClick={() => {
                if (skill) return;
                const next = { ...state, skill: true, training: false };
                onChange(current ? petSkillRange(next, current.maxLevel) : next);
              }}
            >
              {t('Breakthrough')}
            </button>
            <button
              type="button"
              aria-pressed={training}
              onClick={() => {
                if (!training) onChange({ ...state, training: true });
              }}
            >
              {t('Skills')}
            </button>
          </fieldset>
        )}

        {formKind === 'season' && seasons.length > 0 && (
          <div className="field">
            <label htmlFor={`${id}-season`}>{t('Season')}</label>
            <Select
              id={`${id}-season`}
              onChange={(v) => onSeason(Number(v))}
              value={gameSeason ?? seasons[0]?.gameSeason ?? ''}
            >
              {seasons.map((season) => (
                <option key={season.gameSeason} value={season.gameSeason}>
                  {season.label}
                </option>
              ))}
            </Select>
          </div>
        )}

        {trees.length > 0 && (
          <div className="field">
            <label htmlFor={`${id}-tree`}>{t('Tree')}</label>
            <Select id={`${id}-tree`} onChange={(v) => onTree(Number(v))} value={tree ?? ''}>
              {trees.map((group) => (
                <option key={group.tabId} value={group.tabId}>
                  {group.label} ({group.subjects.length})
                </option>
              ))}
            </Select>
          </div>
        )}

        {pool.length > 8 && (
          <div className="field">
            <label htmlFor={`${id}-find`}>{t('Find')}</label>
            <input
              autoComplete="off"
              id={`${id}-find`}
              onChange={(event) => onQuery(event.target.value)}
              placeholder={t('Name, English or Korean')}
              type="search"
              value={query}
            />
          </div>
        )}

        {!training && !(vehicle && !chip && current && pool.length === 1) && (
          <div className="field">
            <label htmlFor={`${id}-subject`}>{pet || chip ? t('Grade') : t('Subject')}</label>
            <Select
              disabled={loading}
              id={`${id}-subject`}
              onChange={onPick}
              value={current?.subject ?? ''}
            >
              <option value="">
                {loading ? t('Loading…') : t('Choose ({count})', { count: found.length })}
              </option>
              {options.map((s) => (
                <option key={s.subject} value={s.subject}>
                  {s.name}
                </option>
              ))}
            </Select>
          </div>
        )}
      </section>
      {current && chip && (
        <ChipStagePicker
          from={state.from}
          to={state.to}
          max={current.maxLevel}
          onRange={(from, to) => onChange({ ...state, from, to })}
        />
      )}
      {current && skill && (
        <PetSkillPicker state={state} max={current.maxLevel} onChange={onChange} />
      )}
      {current !== null && ranked && (
        <RankStagePicker
          weapon={state.kind === 'exclusive'}
          name={name}
          shortcuts={levelShortcuts}
          from={state.from}
          to={state.to}
          max={current.maxLevel}
          onRange={(from, to) => onChange({ ...state, from, to })}
        />
      )}
      {current !== null && !ranked && !chip && !skill && !training && (
        <section className="calc-card">
          <h3>{t('Levels')}</h3>
          <div className="calc-pair">
            <div className="field">
              <label htmlFor={`${id}-from`}>{t('Current')}</label>
              <Select
                id={`${id}-from`}
                onChange={(v) => {
                  const from = Number(v);
                  onChange({ ...state, from, to: Math.max(state.to, from + 1), completed: false });
                }}
                value={state.from}
              >
                {levels(floor, current.maxLevel - 1).map((level) => (
                  <option key={level} value={level}>
                    {name(level)}
                  </option>
                ))}
              </Select>
            </div>
            <div className="field">
              <label htmlFor={`${id}-to`}>{t('Target')}</label>
              <Select
                id={`${id}-to`}
                onChange={(v) => onChange({ ...state, to: Number(v) })}
                value={state.to}
              >
                {levels(state.from + 1, current.maxLevel).map((level) => (
                  <option key={level} value={level}>
                    {name(level)}
                  </option>
                ))}
              </Select>
            </div>
          </div>
          {pet && atMilestone(state.from) && (
            <label className="calc-check">
              <input
                type="checkbox"
                checked={!!state.completed}
                onChange={(event) => onChange({ ...state, completed: event.target.checked })}
              />
              {t('Breakthrough completed at Lv. {level}', { level: state.from })}
            </label>
          )}
          {levelShortcuts}
          {canPromote && (
            <button type="button" className="calc-promote-link" onClick={() => onPick(PROMOTE)}>
              {gearTrackName(t)} <span aria-hidden="true">→</span>
            </button>
          )}
        </section>
      )}

      {(fields.speed || fields.cost) && (
        <section className="calc-card">
          <div className="calc-title">
            <h3>{t('Upgrade bonuses')}</h3>
            {(state.speed > 0 || state.cost > 0) && (
              <button
                className="calc-clear"
                type="button"
                onClick={() => onChange({ ...state, speed: 0, cost: 0 })}
              >
                {t('Clear bonuses')}
              </button>
            )}
          </div>
          <div className="calc-pair">
            {fields.speed && (
              <div className="field">
                <label htmlFor={`${id}-speed`}>{t('Speed bonus %')}</label>
                <input
                  id={`${id}-speed`}
                  inputMode="decimal"
                  min={0}
                  onChange={(event) =>
                    onChange({ ...state, speed: percent(event.target.value, 10_000) })
                  }
                  step="any"
                  type="number"
                  value={state.speed}
                />
              </div>
            )}
            {fields.cost && (
              <div className="field">
                <label htmlFor={`${id}-cost`}>{t('Cost reduction %')}</label>
                <input
                  id={`${id}-cost`}
                  inputMode="decimal"
                  max={100}
                  min={0}
                  onChange={(event) =>
                    onChange({ ...state, cost: percent(event.target.value, 100) })
                  }
                  step="any"
                  type="number"
                  value={state.cost}
                />
              </div>
            )}
          </div>
          {hasPrerequisites(state.kind) && (
            <details className="calc-advanced" open={state.prereqs || undefined}>
              <summary>{t('Advanced')}</summary>
              <label className="calc-check">
                <input
                  checked={state.prereqs}
                  onChange={(event) => onChange({ ...state, prereqs: event.target.checked })}
                  type="checkbox"
                />
                {t('Include what it needs first')}
              </label>
              <p className="calc-hint">
                {state.kind === 'research'
                  ? t('The research and buildings this range asks for, priced with it.')
                  : t('The other buildings this range asks for, priced with it.')}{' '}
                {rich(t("For one account's own levels and stock, open the {planner}."), {
                  planner: <a href="#/planner">{t('planner')}</a>,
                })}
              </p>
            </details>
          )}
        </section>
      )}
    </form>
  );
}
