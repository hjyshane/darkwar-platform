// Pictures to put a name on, drawn here rather than taken from anywhere.
// Broad shapes and few colours: a picture has some two hundred cells across
// and two dozen down, and every change of colour costs code.

import type { Twinkle } from './compose';

export interface Scene {
  label: string;
  paint: (context: CanvasRenderingContext2D, width: number, height: number) => void;
  twinkles: readonly Twinkle[];
}

/** The same "random" numbers every time, so a scene never changes under you. */
function scatter(seed: number, count: number): number[] {
  let state = seed;
  return Array.from({ length: count }, () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  });
}

function sky(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  colours: readonly string[],
): void {
  const fill = context.createLinearGradient(0, 0, 0, height);
  colours.forEach((colour, index) => fill.addColorStop(index / (colours.length - 1), colour));
  context.fillStyle = fill;
  context.fillRect(0, 0, width, height);
}

function disc(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  colour: string,
): void {
  context.fillStyle = colour;
  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
  context.fill();
}

/** A ridge along the bottom: `peaks` are heights from 0 to 1. */
function ridge(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  peaks: readonly number[],
  colour: string,
): void {
  context.fillStyle = colour;
  context.beginPath();
  context.moveTo(0, height);
  peaks.forEach((peak, index) =>
    context.lineTo((index / (peaks.length - 1)) * width, height * (1 - peak)),
  );
  context.lineTo(width, height);
  context.fill();
}

function stars(seed: number, count: number, depth: number, tint = '#ffffff'): Twinkle[] {
  const xs = scatter(seed, count);
  const ys = scatter(seed + 7, count);
  return xs.map((x, index) => ({ x, y: (ys[index] ?? 0) * depth, tint }));
}

const TOWERS = scatter(41, 26);

export const SCENES: readonly Scene[] = [
  {
    label: 'Starry night',
    paint: (context, width, height) => {
      sky(context, width, height, ['#050a1f', '#101c45', '#2a2f66']);
      disc(context, width * 0.93, height * 0.22, height * 0.14, '#f2ead0');
      disc(context, width * 0.943, height * 0.18, height * 0.12, '#0a1330');
      ridge(context, width, height, [0.2, 0.34, 0.18, 0.4, 0.22, 0.3, 0.16, 0.36, 0.2], '#0b1026');
    },
    twinkles: stars(11, 34, 0.6),
  },
  {
    label: 'Night city',
    paint: (context, width, height) => {
      sky(context, width, height, ['#120b2e', '#3b1650', '#8a2c5c']);
      const wide = width / TOWERS.length;
      TOWERS.forEach((tower, index) => {
        const tall = height * (0.18 + tower * 0.42);
        context.fillStyle = index % 2 === 0 ? '#0d0a20' : '#17112f';
        context.fillRect(index * wide, height - tall, wide + 1, tall);
      });
    },
    twinkles: TOWERS.flatMap((tower, index) =>
      tower < 0.25
        ? []
        : [
            { x: (index + 0.3) / TOWERS.length, y: 0.86, tint: '#ffd98a' },
            { x: (index + 0.7) / TOWERS.length, y: 0.96 - tower * 0.36, tint: '#ffd98a' },
          ],
    ),
  },
  {
    label: 'Sunset sea',
    paint: (context, width, height) => {
      sky(context, width, height, ['#3b1d5e', '#b23a5b', '#ff8a4c', '#ffd07a']);
      disc(context, width * 0.5, height * 0.62, height * 0.2, '#fff0b8');
      context.fillStyle = '#1c2f5c';
      context.fillRect(0, height * 0.62, width, height);
      context.fillStyle = '#ffb867';
      [0.68, 0.78, 0.9].forEach((y, index) =>
        context.fillRect(
          width * (0.42 + index * 0.02),
          height * y,
          width * (0.16 - index * 0.04),
          height * 0.045,
        ),
      );
    },
    twinkles: scatter(23, 18).map((x, index) => ({
      x,
      y: 0.7 + (index % 6) * 0.05,
      tint: '#ffd9a0',
    })),
  },
  {
    label: 'Aurora',
    paint: (context, width, height) => {
      sky(context, width, height, ['#04121f', '#062a35', '#07181f']);
      ['#1f9e7a', '#35d49a', '#7a5cd6'].forEach((colour, band) => {
        context.strokeStyle = colour;
        context.globalAlpha = 0.55;
        context.lineWidth = height * 0.13;
        context.beginPath();
        for (let step = 0; step <= 40; step++) {
          const x = (step / 40) * width;
          const y = height * (0.2 + band * 0.13 + 0.09 * Math.sin(step / 5 + band * 1.7));
          if (step === 0) context.moveTo(x, y);
          else context.lineTo(x, y);
        }
        context.stroke();
      });
      context.globalAlpha = 1;
      ridge(context, width, height, [0.14, 0.26, 0.2, 0.32, 0.16, 0.28, 0.18], '#030b12');
    },
    twinkles: stars(57, 22, 0.55, '#bfffe6'),
  },
  {
    label: 'Embers',
    paint: (context, width, height) => {
      sky(context, width, height, ['#0a0505', '#2b0b08', '#7a1c0a', '#d9480f']);
      ridge(context, width, height, [0.1, 0.2, 0.08, 0.24, 0.12, 0.18, 0.06, 0.22, 0.1], '#1a0705');
    },
    twinkles: stars(83, 30, 0.8, '#ffb066'),
  },
];
