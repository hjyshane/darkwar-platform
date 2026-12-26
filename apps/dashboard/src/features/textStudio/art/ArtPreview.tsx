import { useEffect, useRef, useState } from 'react';
import { useT } from '../../../lib/i18n';
import type { Drawn } from './grid';
import { frameAt } from './lights';

const TICK_MS = 100;

const calm = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

function paint(canvas: HTMLCanvasElement, drawn: Drawn, seconds: number): void {
  const context = canvas.getContext('2d');
  if (context === null) return;
  const { columns, cell, colours, lights } = drawn;
  const left = (index: number) => (index % columns) * cell.width;
  const top = (index: number) => Math.floor(index / columns) * cell.height;
  colours.forEach((colour, index) => {
    context.fillStyle = colour;
    context.fillRect(left(index), top(index), cell.width, cell.height);
  });
  for (const [index, light] of lights) {
    const { colour, cover } = frameAt(light, seconds);
    context.fillStyle = `rgb(${colour.join(' ')} / ${cover + 0.2})`;
    context.beginPath();
    context.arc(left(index) + cell.width / 2, top(index) + cell.height / 2, 3, 0, Math.PI * 2);
    context.fill();
  }
}

/** The cells and lights a code draws, moving when the lights do. */
export function ArtPreview({ drawn, active }: { drawn: Drawn; active: boolean }) {
  const t = useT();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [playing, setPlaying] = useState(() => !calm());
  const moves = [...drawn.lights.values()].some((light) => light.fps > 0);

  useEffect(() => {
    const element = canvas.current;
    if (element === null || !active) return;
    const began = performance.now();
    paint(element, drawn, 0);
    if (!playing || !moves) return;
    const timer = setInterval(
      () => paint(element, drawn, (performance.now() - began) / 1000),
      TICK_MS,
    );
    return () => clearInterval(timer);
  }, [drawn, active, playing, moves]);

  return (
    <div className="text-art__preview">
      <canvas
        aria-label={t('Preview')}
        height={drawn.rows * drawn.cell.height}
        ref={canvas}
        role="img"
        width={drawn.columns * drawn.cell.width}
      />
      {moves && (
        <button onClick={() => setPlaying(!playing)} type="button">
          {playing ? t('Stop the lights') : t('Play the lights')}
        </button>
      )}
    </div>
  );
}
