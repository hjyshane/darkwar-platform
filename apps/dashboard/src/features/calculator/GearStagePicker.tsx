import { useId } from 'react';
import { Select } from '../../components/ui/Select';
import { useT } from '../../lib/i18n';
import { GEAR_MAX_AWAKENING } from '../../lib/troops';
import { GearPentagon, gearSegments } from '../planner/RankGlyphs';
import { AWAKENING_ZERO, STEPS_PER_RANK, gearStageText } from './gear';

interface StageProps {
  label: string;
  min: number;
  max: number;
  value: number;
  onChange: (next: number) => void;
}

function Stage({ label, min, max, value, onChange }: StageProps) {
  const t = useT();
  const id = useId();
  const { awakening } = gearSegments(value);
  const name = (level: number) => gearStageText(level, t);
  return (
    <div className="calc-stage">
      <div className="field">
        <label htmlFor={id}>{label}</label>
        <Select id={id} value={value} onChange={(next) => onChange(Number(next))}>
          {Array.from({ length: max - min + 1 }, (_, i) => min + i).map((level) => (
            <option key={level} value={level}>
              {name(level)}
            </option>
          ))}
        </Select>
      </div>
      <fieldset className="calc-pentagons" aria-label={label}>
        <button
          type="button"
          disabled={value <= min}
          aria-label={t('Previous step')}
          onClick={() => onChange(value - 1)}
        >
          −
        </button>
        {Array.from({ length: GEAR_MAX_AWAKENING }, (_, i) => {
          const end = AWAKENING_ZERO + (i + 1) * STEPS_PER_RANK;
          const filled = Math.min(STEPS_PER_RANK, Math.max(0, awakening - i * STEPS_PER_RANK));
          return (
            <button
              type="button"
              key={end}
              disabled={end < min || end > max}
              aria-pressed={value === end}
              aria-label={name(end)}
              title={name(end)}
              onClick={() => onChange(end)}
            >
              <GearPentagon filled={filled} />
            </button>
          );
        })}
        <button
          type="button"
          disabled={value >= max}
          aria-label={t('Next step')}
          onClick={() => onChange(value + 1)}
        >
          +
        </button>
      </fieldset>
    </div>
  );
}

interface RangeProps {
  from: number;
  to: number;
  max: number;
  onRange: (from: number, to: number) => void;
}

export function GearStagePicker({ from, to, max, onRange }: RangeProps) {
  const t = useT();
  const first = AWAKENING_ZERO;
  const last = first + STEPS_PER_RANK * GEAR_MAX_AWAKENING;
  const presets = [
    [first - 1, first],
    [first, last],
  ] as const;
  return (
    <section className="calc-card calc-gear">
      <h3>{t('Stage')}</h3>
      <Stage
        label={t('Current')}
        min={0}
        max={max - 1}
        value={from}
        onChange={(next) => onRange(next, Math.max(to, next + 1))}
      />
      <Stage
        label={t('Target')}
        min={from + 1}
        max={max}
        value={to}
        onChange={(next) => onRange(from, next)}
      />
      <p className="calc-hint">
        {t('Select a pentagon for a full rank. Use − and + to move one step at a time.')}
      </p>
      {max >= first && (
        <div className="calc-shortcuts">
          {presets.map(
            ([start, end]) =>
              end <= max && (
                <button
                  key={end}
                  type="button"
                  aria-pressed={start === from && end === to}
                  onClick={() => onRange(start, end)}
                >
                  {gearStageText(start, t)} → {gearStageText(end, t)}
                </button>
              ),
          )}
        </div>
      )}
    </section>
  );
}
