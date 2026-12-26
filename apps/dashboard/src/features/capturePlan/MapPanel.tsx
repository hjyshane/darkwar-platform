// The map with what a tap does above it and the colour key below.

import { type ComponentProps, useId } from 'react';
import { useT } from '../../lib/i18n';
import { CaptureMap } from './CaptureMap';

/** What a tap on a site does. */
export type Brush = 'us' | 'ally' | 'look';

export function MapPanel({
  brush,
  onBrush,
  readOnly,
  ...map
}: ComponentProps<typeof CaptureMap> & {
  brush: Brush;
  onBrush: (brush: Brush) => void;
  readOnly: boolean;
}) {
  const t = useT();
  const label = useId();
  const brushes: readonly [Brush, string][] = [
    ['us', t('We take it')],
    ['ally', t('Ally takes it')],
    ['look', t('[capture] Look')],
  ];
  const key: readonly [string, string][] = [
    ['us', t('We take it (day)')],
    ['ally', t('Ally takes it')],
    ['attackable', t('Can attack this day')],
    ['open', t('Pass open')],
    ['shut', t('Pass closed')],
  ];

  return (
    <div className="capture-panel">
      {!readOnly && (
        // biome-ignore lint/a11y/useSemanticElements: a row of toggles, not a form's fieldset
        <div aria-labelledby={label} className="row" role="group">
          <span className="subtle" id={label}>
            {t('A tap on a site')}
          </span>
          {brushes.map(([id, name]) => (
            <button
              aria-pressed={brush === id}
              className="filter-chip"
              key={id}
              onClick={() => onBrush(id)}
              type="button"
            >
              {name}
            </button>
          ))}
        </div>
      )}
      <CaptureMap {...map} />
      <ul className="capture-key">
        {key.map(([id, name]) => (
          <li key={id}>
            <i className={`capture-key__${id}`} />
            <span>{name}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
