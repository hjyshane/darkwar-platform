// The ready-made layouts, as pictures. A list of names ("Nine blocks", "Split
// diamond") asks an officer to pick each in turn to find out what it is; a
// row of small hives, drawn with their own roster's number of bases, is
// recognised at a glance.

import { useMemo } from 'react';
import { footprintOf, isMemberBase, offsetKey } from '../../lib/hiveFormation';
import { useT } from '../../lib/i18n';
import { PRESET_LAYOUTS, type PresetLayout, presetTiles } from './presets';
import type { ShapeTile } from './shapeStamp';

/** The fewest bases a picture is drawn with. A handful sits the same way round
 * Frankie in every shape, so a small roster would see thirteen like pictures;
 * the preview under the picker shows the real number. */
const PICTURE_MIN_BASES = 60;

/** Every tile as a rectangle, north up, and the box round them all. */
function picture(tiles: readonly ShapeTile[]) {
  const boxes = tiles.map((tile) => ({
    tile,
    box: footprintOf({ x: tile.dx, y: tile.dy }, tile.spanX, tile.spanY),
  }));
  const left = Math.min(...boxes.map(({ box }) => box.x0)) - 1;
  const right = Math.max(...boxes.map(({ box }) => box.x1)) + 2;
  // y counts north on the map and down on screen, as in LayoutPreview.
  const top = -(Math.max(...boxes.map(({ box }) => box.y1)) + 2);
  const bottom = -(Math.min(...boxes.map(({ box }) => box.y0)) - 1);
  return { boxes, viewBox: `${left} ${top} ${right - left} ${bottom - top}` };
}

export function LayoutPicker({
  bases,
  chosen,
  onChoose,
}: {
  bases: number;
  /** The id of the layout picked. */
  chosen: string;
  onChoose: (layout: PresetLayout) => void;
}) {
  const t = useT();
  const drawn = Math.max(bases, PICTURE_MIN_BASES);
  const pictures = useMemo(
    () =>
      PRESET_LAYOUTS.map((layout) => ({
        layout,
        ...picture(presetTiles({ ...layout, bases: drawn })),
      })),
    [drawn],
  );
  return (
    <fieldset className="layout-picker">
      <legend>{t('Shape')}</legend>
      <div className="layout-picker__choices">
        {pictures.map(({ layout, boxes, viewBox }) => (
          <button
            aria-pressed={layout.id === chosen}
            className="layout-picker__choice"
            key={layout.id}
            onClick={() => onChoose(layout)}
            type="button"
          >
            <svg aria-hidden="true" viewBox={viewBox}>
              {boxes.map(({ tile, box }) => (
                <rect
                  className={
                    isMemberBase(tile) ? 'layout-picker__base' : 'layout-picker__base--structure'
                  }
                  height={box.y1 - box.y0 + 1 - 0.4}
                  key={offsetKey(tile)}
                  width={box.x1 - box.x0 + 1 - 0.4}
                  x={box.x0 + 0.2}
                  y={-(box.y1 + 1) + 0.2}
                />
              ))}
            </svg>
            <span>{t(layout.label)}</span>
          </button>
        ))}
      </div>
    </fieldset>
  );
}
