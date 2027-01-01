import { useId } from 'react';
import { Select } from '../../components/ui/Select';
import { useT } from '../../lib/i18n';
import { RankShape } from '../planner/RankGlyphs';
import { CHIP_SUBSTEPS, chipLabel, chipLevel, chipStarChoice } from './chips';

interface PositionProps {
  label: string;
  value: number;
  min: number;
  max: number;
  cap: number;
  onPick: (next: number) => void;
}

function Position({ label, value, min, max, cap, onPick }: PositionProps) {
  const id = useId();
  const t = useT();
  const star = Math.floor(value / CHIP_SUBSTEPS);
  const step = value % CHIP_SUBSTEPS;
  const stars = Array.from({ length: Math.floor(cap / CHIP_SUBSTEPS) + 1 }, (_, i) => i);
  const steps = Array.from({ length: CHIP_SUBSTEPS }, (_, i) => i).filter(
    (i) => chipLevel(star, i) >= min && chipLevel(star, i) <= max,
  );
  const chooseStar = (n: number) => onPick(chipStarChoice(n, min, max));
  return (
    <fieldset className="calc-chip-position">
      <legend>{label}</legend>
      <div className="calc-chip-stars">
        {stars.slice(1).map((n) => {
          const next = chipStarChoice(n, min, max);
          return (
            <button
              type="button"
              key={n}
              title={Math.floor(next / CHIP_SUBSTEPS) === n ? chipLabel(next) : undefined}
              disabled={Math.floor(next / CHIP_SUBSTEPS) !== n}
              aria-label={`${n}★`}
              aria-pressed={star === n}
              onClick={() => chooseStar(n)}
            >
              <RankShape shape="star" filled={n <= star ? 5 : 0} />
            </button>
          );
        })}
      </div>
      <div className="calc-chip-controls">
        <button
          type="button"
          aria-label={t('Previous step')}
          disabled={value <= min}
          onClick={() => onPick(value - 1)}
        >
          −
        </button>
        <Select
          id={`${id}-stars`}
          aria-label={t('Stars')}
          value={star}
          onChange={(v) => chooseStar(Number(v))}
        >
          {stars
            .filter((n) => chipLevel(n, 0) <= max && chipLevel(n + 1, 0) > min)
            .map((n) => (
              <option key={n} value={n}>
                {n}★
              </option>
            ))}
        </Select>
        <Select
          id={`${id}-step`}
          aria-label={t('Step')}
          value={step}
          onChange={(v) => onPick(chipLevel(star, Number(v)))}
        >
          {steps.map((n) => (
            <option key={n} value={n}>
              {n}/{CHIP_SUBSTEPS}
            </option>
          ))}
        </Select>
        <button
          type="button"
          aria-label={t('Next step')}
          disabled={value >= max}
          onClick={() => onPick(value + 1)}
        >
          +
        </button>
      </div>
    </fieldset>
  );
}

interface ChipProps {
  from: number;
  to: number;
  max: number;
  onRange: (from: number, to: number) => void;
}

export function ChipStagePicker({ from, to, max, onRange }: ChipProps) {
  const t = useT();
  const next = chipLevel(Math.floor(from / CHIP_SUBSTEPS) + 1, 0);
  const targets = [...new Set([from + 1, next, max])].filter((level) => level <= max);
  return (
    <section className="calc-card calc-chip">
      <h3>{t('Stage')}</h3>
      <Position
        label={t('Current')}
        value={from}
        min={0}
        max={max - 1}
        cap={max}
        onPick={(n) => onRange(n, Math.max(n + 1, to))}
      />
      <Position
        label={t('Target')}
        value={to}
        min={from + 1}
        max={max}
        cap={max}
        onPick={(n) => onRange(from, n)}
      />
      {targets.length > 1 && (
        <div className="calc-shortcuts">
          {targets.map((n) => (
            <button
              key={n}
              type="button"
              aria-pressed={n === to}
              title={chipLabel(n)}
              onClick={() => onRange(from, n)}
            >
              {n === max ? t('Max') : n === next ? `${n / CHIP_SUBSTEPS}★` : '+1'}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
