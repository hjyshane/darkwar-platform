// The Text studio's preview: the parsed code drawn close to how the game
// draws it. Sizes, raises and letter spacing are the game's units over
// BASE_SIZE, so they scale with the box.

import type { CSSProperties } from 'react';
import { useT } from '../../lib/i18n';
import { ICONS } from './icons';
import { lettersOf } from './letters';
import { BASE_SIZE, type Line, type Run, type Style } from './richText';

function styleCss(style: Style): CSSProperties {
  const decorations = [style.underline ? 'underline' : '', style.strike ? 'line-through' : '']
    .filter(Boolean)
    .join(' ');
  const scale =
    style.size === null ? 1 : Math.min(4, Math.max(0.3, Math.abs(style.size) / BASE_SIZE));
  // An em here is this run's own size; the game's units are not.
  const em = (units: number) => `${(units / BASE_SIZE / scale).toFixed(3)}em`;
  return {
    color: style.color ?? undefined,
    background: style.mark ?? undefined,
    fontSize: style.size === null ? undefined : `${scale.toFixed(3)}em`,
    fontWeight: style.bold ? 700 : undefined,
    fontStyle: style.italic ? 'italic' : undefined,
    textDecoration: decorations === '' ? undefined : decorations,
    fontVariant: style.smallcaps ? 'small-caps' : undefined,
    letterSpacing: style.cspace === null ? undefined : em(style.cspace),
    verticalAlign: style.voffset ? em(style.voffset) : undefined,
    // The game turns anticlockwise, CSS clockwise.
    ...(style.rotate ? { display: 'inline-block', transform: `rotate(${-style.rotate}deg)` } : {}),
  };
}

/** The runs cut so that each turned letter is a run of its own (the game
 * turns letters, not words), grouped into words and the gaps between them:
 * turned letters are boxes, and a line would otherwise break inside a word. */
function wordsOf(runs: readonly Run[]): Run[][] {
  const words: Run[][] = [];
  let gap = true;
  for (const run of runs) {
    const parts = run.sprite === undefined ? run.text.split(/(\s+)/).filter(Boolean) : [''];
    for (const text of parts) {
      const space = text !== '' && text.trim() === '';
      const cut: Run[] =
        run.style.rotate && !space && text !== ''
          ? lettersOf(text).map((letter) => ({ text: letter, style: run.style }))
          : [{ ...run, text }];
      const word = words[words.length - 1];
      if (space || gap || word === undefined) {
        words.push(cut);
      } else {
        word.push(...cut);
      }
      gap = space;
    }
  }
  return words;
}

function RunSpan({ run }: { run: Run }) {
  const t = useT();
  if (run.sprite === undefined) {
    return <span style={styleCss(run.style)}>{run.text}</span>;
  }
  const icon = ICONS.find((one) => one.index === run.sprite);
  const name = icon === undefined ? t('Game icon {n}', { n: run.sprite }) : t(icon.label);
  return (
    <span aria-label={name} role="img" style={styleCss(run.style)} title={name}>
      {icon?.stand ?? '▣'}
    </span>
  );
}

function LineRuns({ runs }: { runs: readonly Run[] }) {
  if (!runs.some((run) => run.style.rotate)) {
    return runs.map((run, at) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: runs are positional.
      <RunSpan key={at} run={run} />
    ));
  }
  return wordsOf(runs).map((word, at) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: words are positional.
    <span className={word[0]?.text.trim() === '' ? undefined : 'text-studio__word'} key={at}>
      {word.map((run, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: runs are positional.
        <RunSpan key={i} run={run} />
      ))}
    </span>
  ));
}

interface PreviewProps {
  lines: readonly Line[];
  background: string | null;
}

export function Preview({ lines, background }: PreviewProps) {
  return (
    <div
      className="text-studio__preview"
      style={background === null ? undefined : { backgroundColor: background }}
    >
      {lines.map((line, index) => (
        // Lines have no identity of their own; the index is what they are.
        // biome-ignore lint/suspicious/noArrayIndexKey: lines are positional.
        <p className={`text-studio__line text-studio__line--${line.align}`} key={index}>
          {line.runs.length === 0 ? '\u00a0' : <LineRuns runs={line.runs} />}
        </p>
      ))}
    </div>
  );
}
