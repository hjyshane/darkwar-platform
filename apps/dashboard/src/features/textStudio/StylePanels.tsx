// Tools › Text studio: the four drawers under the code box - fades, effects,
// letters, background. Each button restyles the selection, or all of the text
// when nothing is selected; the page does the editing (`Restyle`), this only
// says what.

import { type ReactNode, useId, useState } from 'react';
import { useT } from '../../lib/i18n';
import { BACKGROUNDS, type Background, ORNAMENTS } from './background';
import { ICONS } from './icons';
import {
  EFFECTS,
  FADES,
  FONTS,
  capitalise,
  effect,
  enclose,
  fade,
  font,
  straighten,
  upperCase,
} from './letters';

export type Restyle = (change: (text: string) => string) => void;

const gradient = (colours: readonly string[]) => `linear-gradient(90deg, ${colours.join(', ')})`;

function FadePanel({ restyle }: { restyle: Restyle }) {
  const t = useT();
  const [short, setShort] = useState(false);
  const [colours, setColours] = useState<readonly string[]>(['#ffd34d', '#ff4d4d']);
  return (
    <>
      <div className="text-studio__choices">
        {FADES.map((one) => (
          <button
            className="text-studio__choice"
            key={one.label}
            onClick={() => restyle((text) => fade(text, one.colours, short))}
            type="button"
          >
            <span
              aria-hidden="true"
              className="text-studio__strip"
              style={{ background: gradient(one.colours) }}
            />
            {t(one.label)}
          </button>
        ))}
      </div>
      <div className="text-studio__toolbar">
        {colours.map((colour, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a stop is its place.
          <label className="text-studio__picker" key={index}>
            <span className="visually-hidden">{t('Fade colour {n}', { n: index + 1 })}</span>
            <input
              onChange={(event) =>
                setColours(colours.map((old, i) => (i === index ? event.target.value : old)))
              }
              type="color"
              value={colour}
            />
          </label>
        ))}
        <button
          aria-label={t('Add a colour to the fade')}
          disabled={colours.length >= 4}
          onClick={() => setColours([...colours, '#4dd2ff'])}
          type="button"
        >
          +
        </button>
        <button
          aria-label={t('Take the last colour off the fade')}
          disabled={colours.length <= 2}
          onClick={() => setColours(colours.slice(0, -1))}
          type="button"
        >
          −
        </button>
        <button onClick={() => restyle((text) => fade(text, colours, short))} type="button">
          {t('Apply this fade')}
        </button>
        <label className="text-studio__check">
          <input
            checked={short}
            onChange={(event) => setShort(event.target.checked)}
            type="checkbox"
          />
          {t('Shorter code, coarser fade')}
        </label>
      </div>
    </>
  );
}

const SPACINGS = [3, 6, 12] as const;
export const BADGES = [
  { label: 'Gold', colour: '#ffc93366' },
  { label: 'Red', colour: '#ff4d4d66' },
  { label: 'Blue', colour: '#3d8bff66' },
  { label: 'Green', colour: '#3ddc7b66' },
] as const;

function EffectPanel({ restyle, insert }: { restyle: Restyle; insert: (code: string) => void }) {
  const t = useT();
  return (
    <>
      <div className="text-studio__choices">
        {EFFECTS.map((one) => (
          <button
            key={one.id}
            onClick={() => restyle((text) => effect(text, one.id))}
            type="button"
          >
            {t(one.label)}
          </button>
        ))}
        <button onClick={() => restyle(straighten)} type="button">
          {t('Straighten')}
        </button>
      </div>
      <fieldset className="text-studio__set">
        <legend>{t('Letter spacing')}</legend>
        <button onClick={() => restyle((text) => enclose(text, 'cspace', null))} type="button">
          0
        </button>
        {SPACINGS.map((units) => (
          <button
            key={units}
            onClick={() => restyle((text) => enclose(text, 'cspace', String(units)))}
            type="button"
          >
            +{units}
          </button>
        ))}
      </fieldset>
      <fieldset className="text-studio__set">
        <legend>{t('Colour behind the text')}</legend>
        <button onClick={() => restyle((text) => enclose(text, 'mark', null))} type="button">
          {t('None')}
        </button>
        {BADGES.map((badge) => (
          <button
            key={badge.colour}
            onClick={() => restyle((text) => enclose(text, 'mark', badge.colour))}
            style={{ boxShadow: `inset 0 -4px 0 ${badge.colour.slice(0, 7)}` }}
            type="button"
          >
            {t(badge.label)}
          </button>
        ))}
      </fieldset>
      <fieldset className="text-studio__set">
        <legend>{t('Game icons')}</legend>
        {ICONS.map((icon) => (
          <button
            key={icon.index}
            onClick={() => insert(`<sprite index=${icon.index}>`)}
            type="button"
          >
            {icon.stand} {t(icon.label)}
          </button>
        ))}
      </fieldset>
    </>
  );
}

function FontPanel({ restyle }: { restyle: Restyle }) {
  const t = useT();
  return (
    <>
      <div className="text-studio__choices">
        {FONTS.map((one) => (
          <button key={one.id} onClick={() => restyle((text) => font(text, one.id))} type="button">
            <span aria-hidden="true">{font('Abc', one.id)}</span> {t(one.label)}
          </button>
        ))}
        <button onClick={() => restyle(upperCase)} type="button">
          {t('ALL CAPITALS')}
        </button>
        <button onClick={() => restyle(capitalise)} type="button">
          {t('Capitalise Each Word')}
        </button>
      </div>
      <p className="subtle">
        {t(
          'These are other letters, not codes, so they add nothing to the length. Only A–Z and digits have them; a phone or game font without them shows empty boxes.',
        )}
      </p>
    </>
  );
}

interface BackgroundPanelProps {
  /** What is on the text now. */
  background: Background | null;
  /** The last design picked, for when there is none. */
  chosen: Background;
  onChoose: (next: Background) => void;
  /** `dragging` while a colour picker is still open and moving. */
  onBackground: (next: Background | null, dragging?: boolean) => void;
}

function BackgroundPanel({ background, chosen, onChoose, onBackground }: BackgroundPanelProps) {
  const t = useT();
  const current = background ?? chosen;
  const change = (part: Partial<Background>, dragging = false) => {
    const next = { ...current, ...part };
    // The pickers only choose until there is a background to change.
    if (background === null) onChoose(next);
    else onBackground(next, dragging);
  };
  return (
    <>
      <div className="text-studio__choices">
        {BACKGROUNDS.map(({ label, ...preset }) => {
          const pair = preset.ornament === null ? undefined : ORNAMENTS[preset.ornament];
          return (
            <button
              className="text-studio__scene"
              key={label}
              onClick={() => onBackground(preset)}
              style={{ background: preset.colour }}
              type="button"
            >
              <span aria-hidden="true" style={{ color: preset.ornamentColour }}>
                {pair?.[0]}
              </span>{' '}
              {t(label)}{' '}
              <span aria-hidden="true" style={{ color: preset.ornamentColour }}>
                {pair?.[1]}
              </span>
            </button>
          );
        })}
      </div>
      <div className="text-studio__toolbar">
        <label className="text-studio__check">
          {t('Background colour')}
          <input
            onChange={(event) => change({ colour: event.target.value }, true)}
            type="color"
            value={current.colour}
          />
        </label>
        <label className="text-studio__check">
          {t('Ornament colour')}
          <input
            onChange={(event) => change({ ornamentColour: event.target.value }, true)}
            type="color"
            value={current.ornamentColour}
          />
        </label>
        {background === null ? (
          <button onClick={() => onBackground(current)} type="button">
            {t('Add this background')}
          </button>
        ) : (
          <button onClick={() => onBackground(null)} type="button">
            {t('Remove the background')}
          </button>
        )}
      </div>
      <fieldset className="text-studio__set">
        <legend>{t('Ornaments')}</legend>
        <button
          aria-pressed={current.ornament === null}
          onClick={() => change({ ornament: null })}
          type="button"
        >
          {t('None')}
        </button>
        {ORNAMENTS.map((pair, index) => (
          <button
            aria-label={t('Ornament {mark}', { mark: pair.join(' ') })}
            aria-pressed={current.ornament === index}
            key={pair[0]}
            onClick={() => change({ ornament: index })}
            type="button"
          >
            {pair.join(' ')}
          </button>
        ))}
      </fieldset>
    </>
  );
}

type PanelId = 'fade' | 'effects' | 'letters' | 'background';

interface StylePanelsProps extends BackgroundPanelProps {
  restyle: Restyle;
  insert: (code: string) => void;
}

export function StylePanels({ restyle, insert, ...design }: StylePanelsProps) {
  const t = useT();
  const id = useId();
  const [open, setOpen] = useState<PanelId | null>(null);
  const names: readonly [PanelId, string][] = [
    ['fade', t('Fade')],
    ['effects', t('Effects')],
    ['letters', t('Letters')],
    ['background', t('Background')],
  ];
  const panels: Record<PanelId, ReactNode> = {
    fade: <FadePanel restyle={restyle} />,
    effects: <EffectPanel insert={insert} restyle={restyle} />,
    letters: <FontPanel restyle={restyle} />,
    background: <BackgroundPanel {...design} />,
  };
  return (
    <div className="text-studio__styles">
      <div aria-label={t('Styles')} className="text-studio__toolbar" role="toolbar">
        {names.map(([panel, name]) => (
          <button
            aria-controls={open === panel ? id : undefined}
            aria-expanded={open === panel}
            key={panel}
            onClick={() => setOpen(open === panel ? null : panel)}
            type="button"
          >
            {name} <span aria-hidden="true">{open === panel ? '▴' : '▾'}</span>
          </button>
        ))}
      </div>
      {open !== null && (
        <div className="text-studio__panel" id={id}>
          {panels[open]}
          <p className="subtle">
            {open === 'background'
              ? t('The background goes behind the whole text and centres it.')
              : t('Select some text to style only that; with nothing selected, all of it changes.')}
          </p>
          {(open === 'effects' || open === 'background') && (
            <p className="subtle">
              {t(
                'Made for profile bios. Whether an alliance notice or description shows these is not confirmed: paste it into the game and look before you save it there.',
              )}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
