// A picture of a layout before it becomes a plan: every tile at its size,
// north up, Frankie and other ground dashed, the bases with somebody on them
// filled. Small and static on purpose — the editor is where tiles are moved;
// this only has to answer "is that the shape I meant?" before Create.
//
// A PRESET'S GAPS are set here too: a marker on the top edge for each line
// between columns and on the left edge for each line between rows, showing
// how many tiles are open there. Each is a picker rather than a button that
// steps on a click: opening a gap resizes the picture and moves every
// marker, so a second click in the same place lands on a different line.

import { Select } from '../../components/ui/Select';
import { footprintOf, isMemberBase, offsetKey } from '../../lib/hiveFormation';
import { useT } from '../../lib/i18n';
import { type GapLine, gapChoices } from './presets';
import type { ShapeTile } from './shapeStamp';

/** Tiles of room along the top and left edges for the gap markers. */
const RULER = 2.5;

export function LayoutPreview({
  tiles,
  filled,
  gaps,
  onGap,
}: {
  tiles: readonly ShapeTile[];
  /** Offsets (`offsetKey`) of the bases somebody will stand on. */
  filled: ReadonlySet<string>;
  /** Lines a gap can open on, each with a marker on the picture's edge. */
  gaps?: readonly GapLine[] | undefined;
  onGap?: (line: GapLine, width: number) => void;
}) {
  const t = useT();
  if (tiles.length === 0) {
    return <p className="empty">{t('Nothing to show yet.')}</p>;
  }
  const boxes = tiles.map((tile) => ({
    tile,
    box: footprintOf({ x: tile.dx, y: tile.dy }, tile.spanX, tile.spanY),
  }));
  const ruler = gaps !== undefined && gaps.length > 0 ? RULER : 0;
  // y counts north on the map and down on screen, so it is flipped: a tile
  // row y is drawn from -(y + 1) to -y.
  const left = Math.min(...boxes.map(({ box }) => box.x0)) - 1 - ruler;
  const right = Math.max(...boxes.map(({ box }) => box.x1)) + 2;
  const top = -(Math.max(...boxes.map(({ box }) => box.y1)) + 2) - ruler;
  const bottom = -(Math.min(...boxes.map(({ box }) => box.y0)) - 1);
  const width = right - left;
  const height = bottom - top;
  const bases = tiles.filter(isMemberBase).length;

  const widthText = (line: GapLine) =>
    line.width === 0
      ? t('no gap')
      : line.width === 1
        ? t('1 tile wide')
        : t('{count} tiles wide', { count: line.width });
  const describe = (line: GapLine) =>
    line.axis === 'x'
      ? line.index === 0
        ? t("Gap through Frankie's middle, between columns: {width}. Click to change it.", {
            width: widthText(line),
          })
        : t('Gap {number} out from Frankie, between columns: {width}. Click to change it.', {
            number: line.index,
            width: widthText(line),
          })
      : t('Gap {number} out from Frankie, between rows: {width}. Click to change it.', {
          number: line.index + 1,
          width: widthText(line),
        });

  return (
    // The box keeps the picture's own proportions, so a marker placed by
    // percentage lands on the line it belongs to at any size.
    <div
      className="hive-preview"
      style={{
        aspectRatio: `${width} / ${height}`,
        width: `min(100%, 28rem, ${((24 * width) / height).toFixed(2)}rem)`,
      }}
    >
      <svg
        aria-label={t('Preview: {bases} bases', { bases })}
        className="hive-preview__map"
        role="img"
        viewBox={`${left} ${top} ${width} ${height}`}
      >
        {boxes.map(({ tile, box }) => {
          const kind = !isMemberBase(tile)
            ? 'structure'
            : filled.has(offsetKey(tile))
              ? 'filled'
              : 'empty';
          return (
            <rect
              className={`hive-preview__tile hive-preview__tile--${kind}`}
              height={box.y1 - box.y0 + 1 - 0.3}
              key={offsetKey(tile)}
              width={box.x1 - box.x0 + 1 - 0.3}
              x={box.x0 + 0.15}
              y={-(box.y1 + 1) + 0.15}
            />
          );
        })}
      </svg>
      {gaps?.map((line) => {
        // A line runs halfway between two base centres; a tile's middle is
        // its offset + 0.5, flipped for rows.
        const x = line.axis === 'x' ? line.at + 0.5 : left + ruler / 2;
        const y = line.axis === 'y' ? -(line.at + 0.5) : top + ruler / 2;
        const label = describe(line);
        return (
          <span
            className="hive-preview__gap"
            key={`${line.axis}:${line.at}`}
            style={{
              left: `${(((x - left) / width) * 100).toFixed(3)}%`,
              top: `${(((y - top) / height) * 100).toFixed(3)}%`,
            }}
          >
            <Select
              aria-label={label}
              className={`hive-preview__pick${line.width > 0 ? ' hive-preview__pick--open' : ''}`}
              onChange={(chosen) => onGap?.(line, Number(chosen))}
              title={label}
              value={line.width}
            >
              {gapChoices(line).map((choice) => (
                <option key={choice} value={choice}>
                  {choice}
                </option>
              ))}
            </Select>
          </span>
        );
      })}
    </div>
  );
}
