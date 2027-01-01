import { type ReactNode, useId } from 'react';
import { Select } from '../../components/ui/Select';
import { useT } from '../../lib/i18n';
import { GEAR_MAX_AWAKENING, WEAPON_MAX_STAR } from '../../lib/troops';
import {
  RankShape,
  WEAPON_PENTAGONS,
  WEAPON_STAR_END,
  gearSegments,
  weaponSegments,
} from '../planner/RankGlyphs';
import { AWAKENING_ZERO, STEPS_PER_RANK } from './gear';

interface Track {
  weapon: boolean;
  name: (level: number) => string;
}

interface StageProps extends Track {
  label: string;
  min: number;
  max: number;
  value: number;
  onChange: (next: number) => void;
}

function Stage({ label, min, max, value, onChange, weapon, name }: StageProps) {
  const t = useT();
  const id = useId();
  const segments = weapon ? weaponSegments(value) : gearSegments(value);

  function row(shape: 'star' | 'pentagon', count: number, offset: number, reached: number) {
    return (
      <div className="calc-rank-row">
        {Array.from({ length: count }, (_, i) => {
          const end = offset + (i + 1) * STEPS_PER_RANK;
          const filled = Math.min(STEPS_PER_RANK, Math.max(0, reached - i * STEPS_PER_RANK));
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
              <RankShape shape={shape} filled={filled} />
            </button>
          );
        })}
      </div>
    );
  }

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
      <fieldset className="calc-ranks" aria-label={label}>
        <button
          type="button"
          disabled={value <= min}
          aria-label={t('Previous step')}
          onClick={() => onChange(value - 1)}
        >
          −
        </button>
        <div className="calc-rank-rows">
          {'stars' in segments && row('star', WEAPON_MAX_STAR, 0, segments.stars)}
          {weapon
            ? row('pentagon', WEAPON_PENTAGONS, WEAPON_STAR_END, segments.awakening)
            : row('pentagon', GEAR_MAX_AWAKENING, AWAKENING_ZERO, segments.awakening)}
        </div>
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

interface RangeProps extends Track {
  from: number;
  to: number;
  max: number;
  shortcuts: ReactNode;
  onRange: (from: number, to: number) => void;
}

export function RankStagePicker({ from, to, max, onRange, weapon, name, shortcuts }: RangeProps) {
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
        weapon={weapon}
        name={name}
        label={t('Current')}
        min={0}
        max={max - 1}
        value={from}
        onChange={(next) => onRange(next, Math.max(to, next + 1))}
      />
      <Stage
        weapon={weapon}
        name={name}
        label={t('Target')}
        min={from + 1}
        max={max}
        value={to}
        onChange={(next) => onRange(from, next)}
      />
      <p className="calc-hint">
        {weapon
          ? t('Select a star or pentagon for a full rank. Use − and + to move one step at a time.')
          : t('Select a pentagon for a full rank. Use − and + to move one step at a time.')}
      </p>
      {weapon
        ? shortcuts
        : max >= first && (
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
                      {name(start)} → {name(end)}
                    </button>
                  ),
              )}
            </div>
          )}
    </section>
  );
}
