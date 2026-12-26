import { useCallback, useState } from 'react';
import { useT } from '../../../lib/i18n';
import { ArtOutput } from './ArtOutput';
import { Choice, ColourPick, SpeedChoice } from './controls';
import { SIGN, signCode } from './neon';
import { LOOKS, type Look, maskCells, paintWords } from './raster';
import { useArt } from './useArt';

/** The longer of the two lengths seen: a sign has nothing to give up. */
const LIMIT = 32000;

export const SIGN_COLOURS = [
  { id: '#36e2ff', label: 'Cyan', swatch: '#36e2ff' },
  { id: '#ffd34d', label: 'Gold', swatch: '#ffd34d' },
  { id: '#ff6ec7', label: 'Pink', swatch: '#ff6ec7' },
  { id: '#6dff8a', label: 'Green', swatch: '#6dff8a' },
  { id: '#ff5a4d', label: 'Red', swatch: '#ff5a4d' },
  { id: '#ffffff', label: 'White', swatch: '#ffffff' },
] as const;

/** A word spelled out in lamps. */
export function NeonPanel({ active }: { active: boolean }) {
  const t = useT();
  const [text, setText] = useState('CBFW');
  const [look, setLook] = useState<Look>(LOOKS[1] as Look);
  const [colour, setColour] = useState<string>(SIGN_COLOURS[0].id);
  const [background, setBackground] = useState('#0a1030');
  const [steady, setSteady] = useState(false);
  const [fps, setFps] = useState(4);

  const make = useCallback(() => {
    const lamps = maskCells(SIGN, (context, width, height) =>
      paintWords(context, width, height, { text, look, tall: 0.74, wide: 0.94, x: 0.5, y: 0.5 }),
    );
    return signCode({ lamps, colour, background, fps: steady ? 0 : fps }, LIMIT);
  }, [text, look, colour, background, steady, fps]);
  const art = useArt(make);

  return (
    <div className="text-studio__body text-art">
      <div className="text-studio__panel">
        <label className="text-art__field">
          <span>{t('Words on the sign')}</span>
          <input maxLength={16} onChange={(event) => setText(event.target.value)} value={text} />
        </label>
        <Choice
          legend={t('Lettering')}
          onChange={(id) => setLook(LOOKS.find((one) => one.id === id) ?? look)}
          options={LOOKS}
          value={look.id}
        />
        <Choice
          legend={t('Colour')}
          onChange={setColour}
          options={SIGN_COLOURS}
          value={colour as (typeof SIGN_COLOURS)[number]['id']}
        >
          <ColourPick label={t('Your own')} onChange={setColour} value={colour} />
        </Choice>
        <ColourPick label={t('Background')} onChange={setBackground} value={background} />
        <Choice
          legend={t('Lights')}
          onChange={(id) => setSteady(id === 'steady')}
          options={[
            { id: 'flicker', label: 'Flicker' },
            { id: 'steady', label: 'Steady' },
          ]}
          value={steady ? 'steady' : 'flicker'}
        />
        {!steady && <SpeedChoice fps={fps} onChange={setFps} />}
      </div>
      <ArtOutput active={active} art={art} fileName="neon-sign.txt" limit={LIMIT} />
    </div>
  );
}
