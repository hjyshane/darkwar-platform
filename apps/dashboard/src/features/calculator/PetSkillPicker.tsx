import { useId } from 'react';
import { Select } from '../../components/ui/Select';
import { useT } from '../../lib/i18n';
import { PET_INTERVAL, atMilestone, petSkillAt, petSkillRange } from './petSkills';
import type { CalculatorState } from './url';

interface Props {
  state: CalculatorState;
  max: number;
  onChange: (state: CalculatorState) => void;
}

export function PetSkillPicker({ state, max, onChange }: Props) {
  const t = useT();
  const id = useId();
  const now = petSkillAt(state.from, state.completed);
  const first = petSkillAt(state.from);
  const target = state.to / PET_INTERVAL;
  const top = Math.floor(max / PET_INTERVAL);
  const next = Math.min(now + 1, top);
  function setCurrent(from: number, completed: boolean) {
    onChange(petSkillRange({ ...state, from, completed }, max));
  }
  return (
    <section className="calc-card calc-pet">
      <h3>
        {t('Skills')} · {t('Breakthrough')}
      </h3>
      <div className="calc-pair">
        <div className="field">
          <label htmlFor={`${id}-level`}>{t('Pet level')}</label>
          <Select
            id={`${id}-level`}
            value={state.from}
            onChange={(v) => setCurrent(Number(v), false)}
          >
            {Array.from({ length: max }, (_, i) => i + 1).map((level) => (
              <option key={level} value={level}>
                {level}
              </option>
            ))}
          </Select>
        </div>
        <div className="field">
          <label htmlFor={`${id}-skill`}>{t('Current skill')}</label>
          <Select
            id={`${id}-skill`}
            disabled={!atMilestone(state.from)}
            value={now}
            onChange={(v) => setCurrent(state.from, Number(v) > first)}
          >
            <option value={first}>{first}</option>
            {atMilestone(state.from) && <option value={first + 1}>{first + 1}</option>}
          </Select>
        </div>
      </div>
      {atMilestone(state.from) && (
        <p className="calc-hint">
          {t('Breakthrough')} · Lv. {state.from} · {state.completed ? t('Done') : t('Pending')}
        </p>
      )}
      <div className="field">
        <label htmlFor={`${id}-target`}>{t('Target skill')}</label>
        <Select
          id={`${id}-target`}
          disabled={now >= top}
          value={target}
          onChange={(v) => onChange({ ...state, to: Number(v) * PET_INTERVAL })}
        >
          {Array.from({ length: top - next + 1 }, (_, i) => next + i).map((n) => (
            <option key={n} value={n}>
              {n} · {t('Pet level')} {n * PET_INTERVAL}
            </option>
          ))}
        </Select>
      </div>
      <p className="calc-hint">
        {t(
          'Includes the target breakthrough. At each tenth level, select the skill you already have.',
        )}
      </p>
      {next < top && (
        <div className="calc-shortcuts">
          <button
            type="button"
            aria-pressed={target === next}
            onClick={() => onChange({ ...state, to: next * PET_INTERVAL })}
          >
            +1
          </button>
          <button
            type="button"
            aria-pressed={target === top}
            onClick={() => onChange({ ...state, to: top * PET_INTERVAL })}
          >
            {t('Max')}
          </button>
        </div>
      )}
    </section>
  );
}
