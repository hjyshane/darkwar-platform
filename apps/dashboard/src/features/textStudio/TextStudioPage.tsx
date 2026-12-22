// Tools › Text studio: write the game's colour and size codes without typing
// them, see roughly how the game will draw them, and copy the result.
//
// Asked for on 2026-12-21 (z-war.icu comparison, item 6), with a shared shelf
// of saved texts for officers (0416). The editor writes nothing anywhere: the
// code is the text in the box, and the buttons only put tags around what is
// selected in it. Pasting a code from the game shows it, and lists what the
// game would trip over.

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { type Translate, useT } from '../../lib/i18n';
import { useMayView } from '../../lib/useMayView';
import { useActiveAlliance } from '../../lib/useMyAlliances';
import {
  type Snippet,
  deleteSnippet,
  saveNewSnippet,
  snippetsKey,
  updateSnippet,
  useSnippets,
} from './data';
import {
  BASE_SIZE,
  type Line,
  type Problem,
  type Style,
  parseRich,
  repair,
  stripTags,
  wrap,
} from './richText';
import './textStudio.css';

const DRAFT_KEY = 'dw.textStudio.draft';

/** Colours one press away: the game's own notice orange first, then the ones
 * alliance descriptions use most. Anything else through the picker. */
const SWATCHES: readonly string[] = [
  '#ff7e30',
  '#ff4d4d',
  '#ffd34d',
  '#7dff7d',
  '#4dd2ff',
  '#c77dff',
  '#ff8ad8',
  '#ffffff',
];

function swatchName(hex: string, t: Translate): string {
  switch (hex) {
    case '#ff7e30':
      return t('Game orange');
    case '#ff4d4d':
      return t('Red');
    case '#ffd34d':
      return t('Gold');
    case '#7dff7d':
      return t('Green');
    case '#4dd2ff':
      return t('Sky blue');
    case '#c77dff':
      return t('Violet');
    case '#ff8ad8':
      return t('Pink');
    default:
      return t('White');
  }
}

function readDraft(): string {
  try {
    return window.localStorage.getItem(DRAFT_KEY) ?? '';
  } catch {
    return '';
  }
}

function styleCss(style: Style): CSSProperties {
  const decorations = [style.underline ? 'underline' : '', style.strike ? 'line-through' : '']
    .filter(Boolean)
    .join(' ');
  return {
    color: style.color ?? undefined,
    fontSize:
      style.size === null
        ? undefined
        : `${Math.min(4, Math.max(0.3, style.size / BASE_SIZE)).toFixed(3)}em`,
    fontWeight: style.bold ? 700 : undefined,
    fontStyle: style.italic ? 'italic' : undefined,
    textDecoration: decorations === '' ? undefined : decorations,
    fontVariant: style.smallcaps ? 'small-caps' : undefined,
  };
}

function problemText(problem: Problem, t: Translate): string {
  switch (problem.kind) {
    case 'unclosed':
      return t('{tag} is never closed: it runs to the end of the text.', { tag: problem.tag });
    case 'stray-close':
      return t('{tag} closes nothing that is open. The game hides it.', { tag: problem.tag });
    case 'bad-colour':
      return t('{tag}: the game does not read that colour, and shows the tag as text.', {
        tag: problem.tag,
      });
    case 'bad-size':
      return t('{tag}: the game does not read that size, and shows the tag as text.', {
        tag: problem.tag,
      });
    case 'bad-align':
      return t('{tag}: use left, center, right or justified.', { tag: problem.tag });
    default:
      return problem.tag;
  }
}

export function Preview({ lines }: { lines: readonly Line[] }) {
  return (
    <div className="text-studio__preview">
      {lines.map((line, index) => (
        // Lines have no identity of their own; the index is what they are.
        // biome-ignore lint/suspicious/noArrayIndexKey: lines are positional.
        <p className={`text-studio__line text-studio__line--${line.align}`} key={index}>
          {line.runs.length === 0
            ? '\u00a0'
            : line.runs.map((run, at) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: runs are positional.
                <span key={at} style={styleCss(run.style)}>
                  {run.text}
                </span>
              ))}
        </p>
      ))}
    </div>
  );
}

export function TextStudioPage() {
  const t = useT();
  const { active } = useActiveAlliance();
  const [code, setCode] = useState(readDraft);
  const [colour, setColour] = useState('#ff7e30');
  const [size, setSize] = useState('30');
  const [copied, setCopied] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  // The selection to put back once the new code is on screen.
  const [restore, setRestore] = useState<{ start: number; end: number } | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(DRAFT_KEY, code);
    } catch {
      // A browser that refuses storage just forgets the draft on reload.
    }
  }, [code]);

  useLayoutEffect(() => {
    if (restore !== null && box.current !== null) {
      box.current.focus();
      box.current.setSelectionRange(restore.start, restore.end);
      setRestore(null);
    }
  }, [restore]);

  const parsed = useMemo(() => parseRich(code), [code]);
  const fixable = parsed.problems.some(
    (problem) => problem.kind === 'unclosed' || problem.kind === 'stray-close',
  );

  function selection() {
    const el = box.current;
    return el === null
      ? { start: code.length, end: code.length }
      : { start: el.selectionStart, end: el.selectionEnd };
  }

  function apply(open: string, close: string) {
    const { start, end } = selection();
    const next = wrap(code, start, end, open, close);
    setCode(next.code);
    setRestore({ start: next.start, end: next.end });
    setCopied(false);
  }

  function clearCodes() {
    const { start, end } = selection();
    const next = stripTags(code, start, end);
    setCode(next.code);
    setRestore({ start: next.start, end: next.end });
    setCopied(false);
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch {
      // No clipboard (an old browser, or permission refused): select it all
      // so Ctrl+C does the job.
      box.current?.focus();
      box.current?.select();
    }
  }

  const sizeNumber = Number.parseInt(size, 10);
  const sizeOk = Number.isFinite(sizeNumber) && sizeNumber >= 8 && sizeNumber <= 120;

  return (
    <section className="text-studio" aria-labelledby="text-studio-title">
      <header>
        <h2 id="text-studio-title">{t('Text studio')}</h2>
        <p className="subtle">
          {t(
            'Write an alliance description or notice with the game’s colour and size codes. Select some text, press a button, and the code goes around it; paste a code from the game to see it and to find what is wrong with it. Copy the result into the game.',
          )}
        </p>
      </header>

      <div className="text-studio__body">
        <div className="text-studio__editor">
          <div aria-label={t('Formatting')} className="text-studio__toolbar" role="toolbar">
            <button aria-label={t('Bold')} onClick={() => apply('<b>', '</b>')} type="button">
              <b>B</b>
            </button>
            <button aria-label={t('Italic')} onClick={() => apply('<i>', '</i>')} type="button">
              <i>I</i>
            </button>
            <button aria-label={t('Underline')} onClick={() => apply('<u>', '</u>')} type="button">
              <u>U</u>
            </button>
            <button
              aria-label={t('Strike through')}
              onClick={() => apply('<s>', '</s>')}
              type="button"
            >
              <s>S</s>
            </button>
            <span className="text-studio__sep" />
            {(['left', 'center', 'right'] as const).map((side) => (
              <button
                aria-label={
                  side === 'left'
                    ? t('Align left')
                    : side === 'center'
                      ? t('Centre')
                      : t('Align right')
                }
                key={side}
                onClick={() => apply(`<align=${side}>`, '</align>')}
                type="button"
              >
                {side === 'left' ? '⇤' : side === 'center' ? '↔' : '⇥'}
              </button>
            ))}
            <span className="text-studio__sep" />
            <label className="text-studio__size">
              <span>{t('Size')}</span>
              <input
                inputMode="numeric"
                max={120}
                min={8}
                onChange={(event) => setSize(event.target.value)}
                type="number"
                value={size}
              />
            </label>
            <button
              disabled={!sizeOk}
              onClick={() => apply(`<size=${sizeNumber}>`, '</size>')}
              type="button"
            >
              {t('Set size')}
            </button>
            <span className="text-studio__sep" />
            <button onClick={clearCodes} type="button">
              {t('Clear codes')}
            </button>
          </div>
          <div aria-label={t('Colour')} className="text-studio__toolbar" role="toolbar">
            {SWATCHES.map((hex) => (
              <button
                aria-label={t('Colour: {name}', { name: swatchName(hex, t) })}
                className="text-studio__swatch"
                key={hex}
                onClick={() => apply(`<color=${hex}>`, '</color>')}
                style={{ background: hex }}
                title={`${swatchName(hex, t)} ${hex}`}
                type="button"
              />
            ))}
            <label className="text-studio__picker">
              <span className="visually-hidden">{t('Pick a colour')}</span>
              <input
                onChange={(event) => setColour(event.target.value)}
                type="color"
                value={colour}
              />
            </label>
            <button onClick={() => apply(`<color=${colour}>`, '</color>')} type="button">
              {t('Set colour {hex}', { hex: colour })}
            </button>
          </div>

          <textarea
            aria-label={t('Code')}
            className="text-studio__code"
            onChange={(event) => {
              setCode(event.target.value);
              setCopied(false);
            }}
            ref={box}
            rows={10}
            spellCheck={false}
            value={code}
          />
          <div className="text-studio__under">
            <span className="subtle">
              {t('{count} characters with the codes · {visible} shown', {
                count: [...code].length,
                visible: parsed.visible,
              })}
            </span>
            <button disabled={code === ''} onClick={() => void copy()} type="button">
              {copied ? t('Copied') : t('Copy the code')}
            </button>
            <button disabled={code === ''} onClick={() => setCode('')} type="button">
              {t('Clear')}
            </button>
          </div>

          {parsed.problems.length > 0 && (
            <div className="text-studio__problems">
              <ul>
                {parsed.problems.map((problem) => (
                  <li key={`${problem.at}-${problem.tag}`}>{problemText(problem, t)}</li>
                ))}
              </ul>
              {fixable && (
                <button
                  onClick={() => {
                    setCode(repair(code));
                    setCopied(false);
                  }}
                  type="button"
                >
                  {t('Close the open tags and drop the stray ones')}
                </button>
              )}
            </div>
          )}
        </div>

        <div className="text-studio__side">
          <h3>{t('Preview')}</h3>
          <Preview lines={parsed.lines} />
          <p className="subtle">
            {t(
              'Close to the game, not exact: the game’s own font and the width of its box are not reproduced. Size {base} is drawn as this box’s normal size.',
              { base: BASE_SIZE },
            )}
          </p>
          {/* Keyed by the alliance: a text loaded under one alliance must not
              be saved over under another (RLS would match no row, and the
              panel would call that saved). Switching starts the panel afresh. */}
          <SavedTexts
            code={code}
            key={active?.alliance_id ?? 'none'}
            onLoad={(body) => setCode(body)}
          />
        </div>
      </div>
    </section>
  );
}

/** The alliance's saved texts (0416), for `text.snippets` holders. */
function SavedTexts({ code, onLoad }: { code: string; onLoad: (body: string) => void }) {
  const t = useT();
  const mayKeep = useMayView('text.snippets');
  const { active } = useActiveAlliance();
  const allianceId = active?.alliance_id ?? null;
  const queryClient = useQueryClient();
  const snippets = useSnippets(allianceId, mayKeep === true);
  const [filter, setFilter] = useState('');
  const [loaded, setLoaded] = useState<Snippet | null>(null);
  const [name, setName] = useState('');

  const refresh = () => queryClient.invalidateQueries({ queryKey: snippetsKey(allianceId) });
  // Both saves carry what was SENT and record that, not what the boxes hold
  // when the answer comes back: an edit made while the save was in flight is
  // not saved, and "changed" has to keep saying so.
  const saveNew = useMutation({
    mutationFn: (sent: { name: string; body: string }) => saveNewSnippet(sent.name, sent.body),
    onSuccess: (snippetId, sent) => {
      setLoaded({
        snippetId,
        name: sent.name.trim(),
        body: sent.body,
        updatedAt: new Date().toISOString(),
      });
      void refresh();
    },
  });
  const saveChanges = useMutation({
    mutationFn: (sent: { snippet: Snippet; name: string; body: string }) =>
      updateSnippet(sent.snippet.snippetId, sent.name, sent.body),
    onSuccess: (_, sent) => {
      setLoaded({ ...sent.snippet, name: sent.name.trim(), body: sent.body });
      void refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (snippet: Snippet) => deleteSnippet(snippet.snippetId),
    onSuccess: () => {
      setLoaded(null);
      void refresh();
    },
  });

  if (mayKeep !== true) {
    return null;
  }
  const query = filter.trim().toLocaleLowerCase();
  const shown = (snippets.data ?? []).filter(
    (snippet) => query === '' || snippet.name.toLocaleLowerCase().includes(query),
  );
  const changed = loaded !== null && (loaded.body !== code || loaded.name !== name.trim());
  const error = saveNew.error ?? saveChanges.error ?? remove.error;

  function load(snippet: Snippet) {
    const unsaved = code.trim() !== '' && code !== (loaded?.body ?? '');
    if (
      unsaved &&
      !window.confirm(t('Replace the text in the box with “{name}”?', { name: snippet.name }))
    ) {
      return;
    }
    onLoad(snippet.body);
    setLoaded(snippet);
    setName(snippet.name);
  }

  return (
    <section aria-labelledby="text-studio-saved" className="text-studio__saved">
      <h3 id="text-studio-saved">{t('Saved texts')}</h3>
      <p className="subtle">
        {t('Kept for the alliance’s officers. Pressing one puts it in the box.')}
      </p>
      {snippets.isError && <p className="error">{snippets.error.message}</p>}
      {(snippets.data?.length ?? 0) > 5 && (
        <input
          aria-label={t('Find a saved text')}
          onChange={(event) => setFilter(event.target.value)}
          placeholder={t('Find a saved text…')}
          type="search"
          value={filter}
        />
      )}
      {snippets.data !== undefined && snippets.data.length === 0 && (
        <p className="empty">{t('Nothing saved yet.')}</p>
      )}
      <ul className="text-studio__list">
        {shown.map((snippet) => (
          <li key={snippet.snippetId}>
            <button
              aria-pressed={loaded?.snippetId === snippet.snippetId}
              onClick={() => load(snippet)}
              type="button"
            >
              {snippet.name}
            </button>
          </li>
        ))}
      </ul>
      <div className="text-studio__save">
        <label>
          <span>{t('Name')}</span>
          <input maxLength={80} onChange={(event) => setName(event.target.value)} value={name} />
        </label>
        <button
          disabled={name.trim() === '' || code === '' || saveNew.isPending}
          onClick={() => saveNew.mutate({ name, body: code })}
          type="button"
        >
          {t('Save as new')}
        </button>
        {loaded !== null && (
          <>
            <button
              disabled={!changed || name.trim() === '' || saveChanges.isPending}
              onClick={() => saveChanges.mutate({ snippet: loaded, name, body: code })}
              type="button"
            >
              {t('Save changes to “{name}”', { name: loaded.name })}
            </button>
            <button
              disabled={remove.isPending}
              onClick={() => {
                if (window.confirm(t('Delete the saved text “{name}”?', { name: loaded.name }))) {
                  remove.mutate(loaded);
                }
              }}
              type="button"
            >
              {t('Delete')}
            </button>
          </>
        )}
      </div>
      {error !== null && <p className="error">{error.message}</p>}
    </section>
  );
}
