import { useCallback, useMemo, useState } from 'react';
import { useT } from '../../../lib/i18n';
import { ArtOutput } from './ArtOutput';
import { PictureInput } from './PictureInput';
import { type Layer, bannerCode } from './compose';
import { Choice, ColourPick, LightChoice, SizeChoice, Slider } from './controls';
import { ART_SIZES, type ArtSize, CELL, COLUMNS } from './grid';
import type { Movement } from './lights';
import {
  LOOKS,
  type Look,
  type Picture,
  maskCells,
  paintCells,
  paintPicture,
  paintWords,
} from './raster';
import { SCENES } from './scenes';
import { useArt } from './useArt';

const OWN = -1;

/** A name in lights over a scene or the reader's own picture. */
export function BannerPanel({ active }: { active: boolean }) {
  const t = useT();
  const [scene, setScene] = useState(0);
  const [picture, setPicture] = useState<Picture | null>(null);
  const [text, setText] = useState('CBFW');
  const [look, setLook] = useState<Look>(LOOKS[0] as Look);
  const [colours, setColours] = useState<readonly string[]>(['#ffffff', '#ffd34d']);
  const [movement, setMovement] = useState<Movement>('flicker');
  const [fps, setFps] = useState(4);
  const [tall, setTall] = useState(45);
  const [x, setX] = useState(50);
  const [y, setY] = useState(45);
  const [size, setSize] = useState<ArtSize>(ART_SIZES[1] as ArtSize);

  const base = useMemo(
    () =>
      paintCells(size.rows, (context, width, height) => {
        if (scene !== OWN) {
          SCENES[scene]?.paint(context, width, height);
        } else if (picture !== null) {
          paintPicture(context, width, height, picture, {
            zoom: 1,
            x: 0.5,
            y: 0.5,
            whole: false,
            back: '#000000',
          });
        }
      }),
    [scene, picture, size.rows],
  );
  const make = useCallback(() => {
    const mask = maskCells(
      { columns: COLUMNS, rows: size.rows, cell: CELL },
      (context, width, height) =>
        paintWords(context, width, height, {
          text,
          look,
          tall: tall / 100,
          wide: 0.94,
          x: x / 100,
          y: y / 100,
        }),
    );
    const name: Layer = { mask, colours, movement, fps };
    return bannerCode(base, size, [name], SCENES[scene]?.twinkles ?? []);
  }, [base, size, text, look, colours, movement, fps, tall, x, y, scene]);
  const art = useArt(make);

  return (
    <div className="text-studio__body text-art">
      <div className="text-studio__panel">
        <label className="text-art__field">
          <span>{t('Name')}</span>
          <input maxLength={20} onChange={(event) => setText(event.target.value)} value={text} />
        </label>
        <Choice
          legend={t('Scene')}
          onChange={setScene}
          options={[
            ...SCENES.map((one, index) => ({ id: index, label: one.label })),
            { id: OWN, label: 'Your own picture' },
          ]}
          value={scene}
        />
        {scene === OWN && <PictureInput onPicture={setPicture} />}
        <Choice
          legend={t('Lettering')}
          onChange={(id) => setLook(LOOKS.find((one) => one.id === id) ?? look)}
          options={LOOKS}
          value={look.id}
        />
        <div className="text-studio__set">
          <ColourPick
            label={t('From')}
            onChange={(from) => setColours([from, colours[1] ?? from])}
            value={colours[0] ?? '#ffffff'}
          />
          <ColourPick
            label={t('To')}
            onChange={(to) => setColours([colours[0] ?? to, to])}
            value={colours[1] ?? '#ffffff'}
          />
        </div>
        <LightChoice fps={fps} movement={movement} onFps={setFps} onMovement={setMovement} />
        <div className="text-art__sliders">
          <Slider label={t('Letter height')} max={90} min={20} onChange={setTall} value={tall} />
          <Slider label={t('Left to right')} onChange={setX} value={x} />
          <Slider label={t('Top to bottom')} onChange={setY} value={y} />
        </div>
        <SizeChoice onChange={setSize} size={size} />
      </div>
      <ArtOutput active={active} art={art} fileName="banner.txt" limit={size.limit} />
    </div>
  );
}
