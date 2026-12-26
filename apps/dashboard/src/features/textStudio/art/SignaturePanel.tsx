import { useCallback, useMemo, useState } from 'react';
import { useT } from '../../../lib/i18n';
import { ArtOutput } from './ArtOutput';
import { DrawPad, type Stroke, paintStrokes } from './DrawPad';
import { type Layer, bannerCode } from './compose';
import { Choice, LightChoice, SizeChoice } from './controls';
import { ART_SIZES, type ArtSize, CELL, COLUMNS } from './grid';
import type { Movement } from './lights';
import { LOOKS, type Look, type Words, maskCells, paintCells, paintWords } from './raster';
import { useArt } from './useArt';

export interface Finish {
  label: string;
  /** The panel, from top to bottom. */
  back: readonly [string, string];
  frame: string;
  /** The name, from left to right. */
  ink: readonly string[];
}

export const FINISHES: readonly Finish[] = [
  {
    label: 'Frost',
    back: ['#0b2346', '#040b1c'],
    frame: '#5aa9d6',
    ink: ['#ffffff', '#8fe3ff', '#4f9dff'],
  },
  {
    label: 'Molten',
    back: ['#3a0f08', '#120404'],
    frame: '#d9772b',
    ink: ['#fff3c4', '#ffc145', '#ff6a2b'],
  },
  {
    label: 'Amethyst',
    back: ['#2a1050', '#0c0418'],
    frame: '#9a6bff',
    ink: ['#ffd6ff', '#d28bff', '#8f6bff'],
  },
  {
    label: 'Jade',
    back: ['#08302a', '#03100e'],
    frame: '#3fbf94',
    ink: ['#f4ffe0', '#8ff0b0', '#38c99a'],
  },
];

/** Drawn with the device's own font, as plain shapes. */
const EMBLEMS = [
  { id: '', label: 'None' },
  { id: '★', label: '★' },
  { id: '♥', label: '♥' },
  { id: '♛', label: '♛' },
  { id: '⚔', label: '⚔' },
  { id: '☠', label: '☠' },
  { id: '⚓', label: '⚓' },
] as const;

const TAG_LOOK = LOOKS[0] as Look;
/** The share of the width each end keeps for a tag or an emblem. */
const END = 0.13;

/** A name signed in moving light, with a tag or an emblem at each end. */
export function SignaturePanel({ active }: { active: boolean }) {
  const t = useT();
  const [drawn, setDrawn] = useState(false);
  const [strokes, setStrokes] = useState<readonly Stroke[]>([]);
  const [text, setText] = useState('Raven');
  const [look, setLook] = useState<Look>(LOOKS[3] as Look);
  const [tag, setTag] = useState('');
  const [emblem, setEmblem] = useState<(typeof EMBLEMS)[number]['id']>('★');
  const [finish, setFinish] = useState(0);
  const [movement, setMovement] = useState<Movement>('shimmer');
  const [fps, setFps] = useState(4);
  const [size, setSize] = useState<ArtSize>(ART_SIZES[2] as ArtSize);
  const { back, frame, ink } = FINISHES[finish] ?? (FINISHES[0] as Finish);

  const base = useMemo(
    () =>
      paintCells(size.rows, (context, width, height) => {
        const fill = context.createLinearGradient(0, 0, 0, height);
        fill.addColorStop(0, back[0]);
        fill.addColorStop(1, back[1]);
        context.fillStyle = fill;
        context.fillRect(0, 0, width, height);
        // One row in from the edge, on whole cells so that it stays sharp.
        const { width: wide, height: tall } = CELL;
        context.fillStyle = frame;
        context.fillRect(wide * 3, tall, width - wide * 6, tall);
        context.fillRect(wide * 3, height - tall * 2, width - wide * 6, tall);
        context.fillRect(wide * 3, tall, wide * 3, height - tall * 2);
        context.fillRect(width - wide * 6, tall, wide * 3, height - tall * 2);
      }),
    [back, frame, size.rows],
  );

  const make = useCallback(() => {
    const shape = { columns: COLUMNS, rows: size.rows, cell: CELL };
    const ends = [tag.trim() === '' ? emblem : tag, emblem];
    const name: Layer = {
      mask: maskCells(shape, (context, width, height) => {
        if (drawn) {
          paintStrokes(context, width, height, strokes);
          return;
        }
        const room = ends.some((end) => end !== '') ? 1 - END * 2 - 0.08 : 0.88;
        paintWords(context, width, height, { text, look, tall: 0.62, wide: room, x: 0.5, y: 0.5 });
      }),
      colours: ink,
      movement,
      fps,
    };
    const end = (word: string, x: number): Layer => {
      const words: Words = { text: word, look: TAG_LOOK, tall: 0.42, wide: END, x, y: 0.5 };
      return {
        mask: maskCells(shape, (context, width, height) => {
          // Centred in its own end, not in the whole.
          context.translate(x === 0 ? width * 0.045 : width * (1 - END - 0.045), 0);
          paintWords(context, width * END, height, { ...words, wide: 1, x: 0.5 });
        }),
        colours: [frame],
        movement: 'steady',
        fps,
      };
    };
    const layers = drawn ? [name] : [name, end(ends[0] ?? '', 0), end(ends[1] ?? '', 1)];
    return bannerCode(base, size, layers, []);
  }, [base, size, drawn, strokes, text, look, tag, emblem, ink, frame, movement, fps]);
  const art = useArt(make);

  return (
    <div className="text-studio__body text-art">
      <div className="text-studio__panel">
        <Choice
          legend={t('Your mark')}
          onChange={(id) => setDrawn(id === 'draw')}
          options={[
            { id: 'type', label: 'Type it' },
            { id: 'draw', label: 'Draw it' },
          ]}
          value={drawn ? 'draw' : 'type'}
        />
        {drawn ? (
          <DrawPad onChange={setStrokes} rows={size.rows} strokes={strokes} />
        ) : (
          <>
            <label className="text-art__field">
              <span>{t('Name')}</span>
              <input
                maxLength={16}
                onChange={(event) => setText(event.target.value)}
                value={text}
              />
            </label>
            <Choice
              legend={t('Lettering')}
              onChange={(id) => setLook(LOOKS.find((one) => one.id === id) ?? look)}
              options={LOOKS}
              value={look.id}
            />
            <label className="text-art__field">
              <span>{t('Alliance tag')}</span>
              <input maxLength={4} onChange={(event) => setTag(event.target.value)} value={tag} />
            </label>
            <Choice legend={t('Emblem')} onChange={setEmblem} options={EMBLEMS} value={emblem} />
            <p className="subtle">{t('With no tag, the emblem stands at both ends.')}</p>
          </>
        )}
        <Choice
          legend={t('Finish')}
          onChange={setFinish}
          options={FINISHES.map((one, index) => ({
            id: index,
            label: one.label,
            swatch: `linear-gradient(90deg, ${one.ink.join(', ')})`,
          }))}
          value={finish}
        />
        <LightChoice fps={fps} movement={movement} onFps={setFps} onMovement={setMovement} />
        <SizeChoice onChange={setSize} size={size} />
      </div>
      <ArtOutput active={active} art={art} fileName="signature.txt" limit={size.limit} />
    </div>
  );
}
