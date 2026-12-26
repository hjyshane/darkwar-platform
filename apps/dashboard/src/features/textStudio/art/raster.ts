// From a canvas to cells: the only part of the art tools that needs a browser.
// Everything is drawn at one pixel to one of the game's units and averaged
// over each cell. A picture is read here and never leaves the device.

import { CELL, COLUMNS, type Rgb } from './grid';

type Paint = (context: CanvasRenderingContext2D, width: number, height: number) => void;

interface Shape {
  columns: number;
  rows: number;
  cell: { width: number; height: number };
}

/** Red, green, blue and alpha, averaged over every cell. */
export function averages(data: ArrayLike<number>, shape: Shape): number[][] {
  const { columns, rows, cell } = shape;
  const width = columns * cell.width;
  return Array.from({ length: columns * rows }, (_, index) => {
    const left = (index % columns) * cell.width;
    const top = Math.floor(index / columns) * cell.height;
    const sum = [0, 0, 0, 0];
    for (let y = top; y < top + cell.height; y++) {
      for (let x = left; x < left + cell.width; x++) {
        for (let part = 0; part < 4; part++) {
          sum[part] = (sum[part] ?? 0) + (data[(y * width + x) * 4 + part] ?? 0);
        }
      }
    }
    return sum.map((total) => total / (cell.width * cell.height));
  });
}

function sample(shape: Shape, paint: Paint): number[][] {
  const width = shape.columns * shape.cell.width;
  const height = shape.rows * shape.cell.height;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (context === null) {
    return Array.from({ length: shape.columns * shape.rows }, () => [0, 0, 0, 0]);
  }
  paint(context, width, height);
  return averages(context.getImageData(0, 0, width, height).data, shape);
}

/** A picture's colours, cell by cell. */
export function paintCells(rows: number, paint: Paint): Rgb[] {
  return sample({ columns: COLUMNS, rows, cell: CELL }, paint).map(
    ([red = 0, green = 0, blue = 0]) => [red, green, blue],
  );
}

/** The cells something drawn covers: more than two fifths of one counts. */
export function maskCells(shape: Shape, paint: Paint): boolean[] {
  return sample(shape, paint).map((cell) => (cell[3] ?? 0) > 102);
}

export interface Look {
  id: 'heavy' | 'serif' | 'script' | 'plain';
  label: string;
  font: string;
  /** Units to thicken by: a thin stroke falls between two rows. */
  thicken?: number;
}

/** Fonts the reader's own device has; nothing is downloaded. */
export const LOOKS: readonly Look[] = [
  {
    id: 'heavy',
    label: 'Heavy',
    font: '900 {size}px "Arial Black", Impact, system-ui, sans-serif',
  },
  { id: 'plain', label: 'Plain', font: '700 {size}px Arial, system-ui, sans-serif' },
  { id: 'serif', label: 'Serif', font: '700 {size}px Georgia, "Times New Roman", serif' },
  {
    id: 'script',
    label: 'Handwriting',
    font: 'italic 700 {size}px "Segoe Script", "Snell Roundhand", "Brush Script MT", cursive',
    thicken: 4,
  },
];

export interface Words {
  text: string;
  look: Look;
  /** Height of the letters, and the widest they may be, as shares of the area. */
  tall: number;
  wide: number;
  /** Where in the space left over: 0 is left or top, 1 right or bottom. */
  x: number;
  y: number;
}

/** Draw words filling the height asked for, or less when they are too wide. */
export function paintWords(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  words: Words,
): void {
  if (words.text.trim() === '') return;
  const probe = 100;
  const fontAt = (size: number) => words.look.font.replace('{size}', String(size));
  const boxAt = (size: number) => {
    context.font = fontAt(size);
    const box = context.measureText(words.text);
    return {
      left: box.actualBoundingBoxLeft,
      up: box.actualBoundingBoxAscent,
      wide: box.actualBoundingBoxLeft + box.actualBoundingBoxRight,
      tall: box.actualBoundingBoxAscent + box.actualBoundingBoxDescent,
    };
  };
  const tried = boxAt(probe);
  if (tried.wide <= 0 || tried.tall <= 0) return;
  const scale = Math.min((words.tall * height) / tried.tall, (words.wide * width) / tried.wide);
  const box = boxAt(probe * scale);
  const left = words.x * (width - box.wide) + box.left;
  const top = words.y * (height - box.tall) + box.up;
  context.fillStyle = '#ffffff';
  context.fillText(words.text, left, top);
  if (words.look.thicken !== undefined) {
    context.strokeStyle = '#ffffff';
    context.lineWidth = words.look.thicken;
    context.lineJoin = 'round';
    context.strokeText(words.text, left, top);
  }
}

export interface Crop {
  /** 1 fills the frame; more comes closer. */
  zoom: number;
  x: number;
  y: number;
  /** Show all of the picture, with this colour beside it. */
  whole: boolean;
  back: string;
}

export interface Picture {
  image: CanvasImageSource;
  width: number;
  height: number;
}

export function paintPicture(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  picture: Picture,
  crop: Crop,
): void {
  const across = width / picture.width;
  const down = height / picture.height;
  const scale = crop.whole ? Math.min(across, down) : Math.max(across, down) * crop.zoom;
  const drawnWidth = picture.width * scale;
  const drawnHeight = picture.height * scale;
  context.fillStyle = crop.back;
  context.fillRect(0, 0, width, height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(
    picture.image,
    (width - drawnWidth) * (crop.whole ? 0.5 : crop.x),
    (height - drawnHeight) * (crop.whole ? 0.5 : crop.y),
    drawnWidth,
    drawnHeight,
  );
}

/** Brighter or darker, livelier or greyer; 1 leaves the colours alone. */
export function tune(cells: readonly Rgb[], brightness: number, colour: number): Rgb[] {
  const clamp = (value: number) => Math.min(255, Math.max(0, value));
  return cells.map((cell) => {
    const grey = 0.3 * cell[0] + 0.59 * cell[1] + 0.11 * cell[2];
    const part = (index: 0 | 1 | 2) => clamp((grey + (cell[index] - grey) * colour) * brightness);
    return [part(0), part(1), part(2)];
  });
}
