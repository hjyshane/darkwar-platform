// The small pieces the four tools share.

import type { ReactNode } from 'react';
import { useT } from '../../../lib/i18n';
import { ART_SIZES, type ArtSize } from './grid';
import { MOVEMENTS, type Movement, SPEEDS } from './lights';

export function Choice<T extends string | number>({
  legend,
  options,
  value,
  onChange,
  children,
}: {
  legend: string;
  options: readonly { id: T; label: string; swatch?: string }[];
  value: T | null;
  onChange: (id: T) => void;
  children?: ReactNode;
}) {
  const t = useT();
  return (
    <fieldset className="text-studio__set">
      <legend>{legend}</legend>
      {options.map((option) => (
        <button
          aria-pressed={option.id === value}
          className="text-studio__choice"
          key={option.id}
          onClick={() => onChange(option.id)}
          type="button"
        >
          {option.swatch !== undefined && (
            <span
              aria-hidden="true"
              className="text-studio__strip"
              style={{ background: option.swatch }}
            />
          )}
          {t(option.label)}
        </button>
      ))}
      {children}
    </fieldset>
  );
}

export function Slider({
  label,
  value,
  onChange,
  min = 0,
  max = 100,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
}) {
  return (
    <label className="text-art__slider">
      <span>{label}</span>
      <input
        max={max}
        min={min}
        onChange={(event) => onChange(Number(event.target.value))}
        type="range"
        value={value}
      />
    </label>
  );
}

export function ColourPick({
  label,
  value,
  onChange,
}: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="text-studio__check">
      {label}
      <input onChange={(event) => onChange(event.target.value)} type="color" value={value} />
    </label>
  );
}

export function SizeChoice({
  size,
  onChange,
}: { size: ArtSize; onChange: (size: ArtSize) => void }) {
  const t = useT();
  return (
    <div>
      <Choice
        legend={t('Size')}
        onChange={(id) => onChange(ART_SIZES.find((one) => one.id === id) ?? size)}
        options={ART_SIZES}
        value={size.id}
      />
      <p className="subtle">{t(size.hint)}</p>
    </div>
  );
}

export function LightChoice({
  movement,
  fps,
  onMovement,
  onFps,
}: {
  movement: Movement;
  fps: number;
  onMovement: (movement: Movement) => void;
  onFps: (fps: number) => void;
}) {
  const t = useT();
  return (
    <>
      <Choice legend={t('Lights')} onChange={onMovement} options={MOVEMENTS} value={movement} />
      {movement !== 'steady' && <SpeedChoice fps={fps} onChange={onFps} />}
    </>
  );
}

export function SpeedChoice({ fps, onChange }: { fps: number; onChange: (fps: number) => void }) {
  const t = useT();
  return (
    <Choice
      legend={t('Speed')}
      onChange={onChange}
      options={SPEEDS.map((speed) => ({ id: speed.fps, label: speed.label }))}
      value={fps}
    />
  );
}
