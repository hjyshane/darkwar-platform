import { useCallback, useState } from 'react';
import { useT } from '../../../lib/i18n';
import { ArtOutput } from './ArtOutput';
import { PictureInput } from './PictureInput';
import { Choice, ColourPick, SizeChoice, Slider } from './controls';
import { ART_SIZES, type ArtSize, COLUMNS, pictureCode } from './grid';
import { type Picture, paintCells, paintPicture, tune } from './raster';
import { useArt } from './useArt';

const NORMAL = ART_SIZES[1] as ArtSize;

/** A picture turned into coloured cells. */
export function PicturePanel({ active }: { active: boolean }) {
  const t = useT();
  const [picture, setPicture] = useState<Picture | null>(null);
  const [size, setSize] = useState(NORMAL);
  const [whole, setWhole] = useState(false);
  const [back, setBack] = useState('#10141c');
  const [zoom, setZoom] = useState(100);
  const [x, setX] = useState(50);
  const [y, setY] = useState(50);
  const [brightness, setBrightness] = useState(100);
  const [colour, setColour] = useState(100);

  const make = useCallback(() => {
    if (picture === null) return null;
    const cells = paintCells(size.rows, (context, width, height) =>
      paintPicture(context, width, height, picture, {
        zoom: zoom / 100,
        x: x / 100,
        y: y / 100,
        whole,
        back,
      }),
    );
    return pictureCode(
      {
        columns: COLUMNS,
        rows: size.rows,
        cells: tune(cells, brightness / 100, colour / 100),
        lights: new Map(),
      },
      size.limit,
    );
  }, [picture, size, whole, back, zoom, x, y, brightness, colour]);
  const art = useArt(make);

  return (
    <div className="text-studio__body text-art">
      <div className="text-studio__panel">
        <PictureInput onPicture={setPicture} />
        {picture !== null && (
          <>
            <Choice
              legend={t('Fit')}
              onChange={(id) => setWhole(id === 'whole')}
              options={[
                { id: 'fill', label: 'Fill the frame' },
                { id: 'whole', label: 'Whole picture' },
              ]}
              value={whole ? 'whole' : 'fill'}
            >
              {whole && <ColourPick label={t('Background')} onChange={setBack} value={back} />}
            </Choice>
            {!whole && (
              <div className="text-art__sliders">
                <Slider label={t('Zoom')} max={400} min={100} onChange={setZoom} value={zoom} />
                <Slider label={t('Left to right')} onChange={setX} value={x} />
                <Slider label={t('Top to bottom')} onChange={setY} value={y} />
              </div>
            )}
            <div className="text-art__sliders">
              <Slider
                label={t('Brightness')}
                max={180}
                min={40}
                onChange={setBrightness}
                value={brightness}
              />
              <Slider
                label={t('Strength of colour')}
                max={200}
                onChange={setColour}
                value={colour}
              />
            </div>
            <SizeChoice onChange={setSize} size={size} />
          </>
        )}
      </div>
      {art === null ? (
        <p className="empty">{t('Choose a picture to begin.')}</p>
      ) : (
        <ArtOutput active={active} art={art} fileName="picture.txt" limit={size.limit} />
      )}
    </div>
  );
}
