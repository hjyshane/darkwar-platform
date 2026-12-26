import { type Dispatch, type PointerEvent, type SetStateAction, useEffect, useRef } from 'react';
import { useT } from '../../../lib/i18n';
import { CELL, COLUMNS } from './grid';

/** Points as shares of the pad, 0 to 1, so a stroke fits any size. */
export type Stroke = readonly { x: number; y: number }[];

const PEN = 11;

export function paintStrokes(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  strokes: readonly Stroke[],
): void {
  context.strokeStyle = '#ffffff';
  context.lineWidth = PEN;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  for (const stroke of strokes) {
    context.beginPath();
    stroke.forEach((point, index) => {
      if (index === 0) context.moveTo(point.x * width, point.y * height);
      // Also from the first point to itself, so a tap leaves a dot.
      context.lineTo(point.x * width, point.y * height);
    });
    context.stroke();
  }
}

/** Sign with a finger, a pen or the mouse. */
export function DrawPad({
  rows,
  strokes,
  onChange,
}: {
  rows: number;
  strokes: readonly Stroke[];
  /** Given functions: several moves can arrive before the next render. */
  onChange: Dispatch<SetStateAction<readonly Stroke[]>>;
}) {
  const t = useT();
  const canvas = useRef<HTMLCanvasElement>(null);
  // The one finger, pen or mouse that is signing; a resting palm is not.
  const pointer = useRef<number | null>(null);

  // A new height empties the canvas, so a change of `rows` redraws as well.
  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context) return;
    const width = COLUMNS * CELL.width;
    const height = rows * CELL.height;
    context.clearRect(0, 0, width, height);
    paintStrokes(context, width, height, strokes);
  }, [rows, strokes]);

  function pointOf(event: PointerEvent<HTMLCanvasElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    return {
      x: (event.clientX - box.left) / box.width,
      y: (event.clientY - box.top) / box.height,
    };
  }

  function lift(event: PointerEvent) {
    if (pointer.current === event.pointerId) pointer.current = null;
  }

  return (
    <div className="text-art__pad">
      <canvas
        aria-label={t('Sign here')}
        height={rows * CELL.height}
        onPointerCancel={lift}
        onPointerDown={(event) => {
          if (event.button !== 0 || pointer.current !== null) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          pointer.current = event.pointerId;
          const point = pointOf(event);
          onChange((old) => [...old, [point]]);
        }}
        onPointerMove={(event) => {
          if (pointer.current !== event.pointerId) return;
          const point = pointOf(event);
          onChange((old) => [...old.slice(0, -1), [...(old[old.length - 1] ?? []), point]]);
        }}
        onPointerUp={lift}
        ref={canvas}
        role="img"
        width={COLUMNS * CELL.width}
      />
      <div className="text-studio__toolbar">
        <button
          disabled={strokes.length === 0}
          onClick={() => onChange((old) => old.slice(0, -1))}
          type="button"
        >
          {t('Take back a stroke')}
        </button>
        <button disabled={strokes.length === 0} onClick={() => onChange([])} type="button">
          {t('Clear')}
        </button>
      </div>
    </div>
  );
}
