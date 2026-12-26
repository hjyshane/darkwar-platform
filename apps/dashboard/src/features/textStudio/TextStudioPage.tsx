// Tools › Text studio: write the game's colour and size codes without typing
// them, see roughly how the game will draw them, and copy the result.
//
// Asked for on 2026-12-21 (z-war.icu comparison, item 6), with a shared shelf
// of saved texts for officers (0416). The editor writes nothing anywhere: the
// code is the text in the box, and the buttons only put tags around what is
// selected in it. Pasting a code from the game shows it, and lists what the
// game would trip over.
//
// Fades, effects, letter styles, backgrounds and undo came on 2026-12-25 (from
// a look at atlantisdws.com's generator): StylePanels.tsx, letters.ts,
// background.ts, useHistory.ts.

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type KeyboardEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Tabs } from '../../components/ui/Tabs';
import { type Translate, useT } from '../../lib/i18n';
import { useMayView } from '../../lib/useMayView';
import { useActiveAlliance } from '../../lib/useMyAlliances';
import { Preview } from './Preview';
import { StylePanels } from './StylePanels';
import { BannerPanel } from './art/BannerPanel';
import { NeonPanel } from './art/NeonPanel';
import { PicturePanel } from './art/PicturePanel';
import { SignaturePanel } from './art/SignaturePanel';
import {
  type Background,
  type Chosen,
  type Edit,
  FIRST_DESIGN,
  onBody,
  restyle,
  setBackground,
  splitBackground,
} from './background';
import {
  SNIPPET_MAX,
  type Snippet,
  deleteSnippet,
  saveNewSnippet,
  snippetsKey,
  updateSnippet,
  useSnippets,
} from './data';
import { BASE_SIZE, type Problem, parseRich, repair, stripTags, wrap } from './richText';
import { useHistory } from './useHistory';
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
    case 'bad-number':
      return t('{tag}: the game does not read that number, and shows the tag as text.', {
        tag: problem.tag,
      });
    case 'bad-align':
      return t('{tag}: use left, center, right or justified.', { tag: problem.tag });
    default:
      return problem.tag;
  }
}

type Tool = 'text' | 'picture' | 'neon' | 'banner' | 'signature';

const ART_PANELS = {
  picture: PicturePanel,
  neon: NeonPanel,
  banner: BannerPanel,
  signature: SignaturePanel,
} as const;

/** The studio and its tools. One that has been opened stays mounted, so going
 * to another and back loses nothing. */
export function TextStudioPage() {
  const t = useT();
  const [tool, setTool] = useState<Tool>('text');
  const [opened, setOpened] = useState<ReadonlySet<Tool>>(new Set(['text']));
  return (
    <section className="text-studio" aria-labelledby="text-studio-title">
      <h2 id="text-studio-title">{t('Text studio')}</h2>
      <Tabs
        items={[
          { id: 'text', label: t('Text') },
          { id: 'picture', label: t('Picture') },
          { id: 'neon', label: t('Neon sign') },
          { id: 'banner', label: t('Animated banner') },
          { id: 'signature', label: t('Signature') },
        ]}
        label={t('Tools')}
        onChange={(next: Tool) => {
          setTool(next);
          setOpened(new Set([...opened, next]));
        }}
        value={tool}
      />
      <div hidden={tool !== 'text'}>
        <TextEditor />
      </div>
      {(['picture', 'neon', 'banner', 'signature'] as const)
        .filter((id) => opened.has(id))
        .map((id) => {
          const Panel = ART_PANELS[id];
          return (
            <div hidden={tool !== id} key={id}>
              <Panel active={tool === id} />
            </div>
          );
        })}
    </section>
  );
}

function TextEditor() {
  const t = useT();
  const { active } = useActiveAlliance();
  const history = useHistory(readDraft);
  const code = history.text;
  const [colour, setColour] = useState('#ff7e30');
  const [size, setSize] = useState('30');
  const [copied, setCopied] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  // The selection to put back once the new code is on screen.
  const [restore, setRestore] = useState<{ start: number; end: number; focus: boolean } | null>(
    null,
  );

  useEffect(() => {
    try {
      window.localStorage.setItem(DRAFT_KEY, code);
    } catch {
      // A browser that refuses storage just forgets the draft on reload.
    }
  }, [code]);

  useLayoutEffect(() => {
    if (restore !== null && box.current !== null) {
      if (restore.focus) box.current.focus({ preventScroll: true });
      box.current.setSelectionRange(restore.start, restore.end);
      setRestore(null);
    }
  }, [restore]);

  const [picked, setPicked] = useState<Background>(FIRST_DESIGN);
  const unplaced = history.loose;
  const chosen = useMemo<Chosen>(() => ({ ...picked, unplaced }), [picked, unplaced]);
  const { background, wordless } = useMemo(() => splitBackground(code, chosen), [code, chosen]);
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

  function setCode(text: string) {
    history.set(text);
  }

  function put(next: Edit, focus = true) {
    setCode(next.code);
    setRestore({ start: next.start, end: next.end, focus });
    setCopied(false);
  }

  function apply(open: string, close: string) {
    const { start, end } = selection();
    put(onBody(code, start, end, (body, from, to) => wrap(body, from, to, open, close), chosen));
  }

  function clearCodes() {
    const { start, end } = selection();
    // All of it selected means the background too.
    const all = start === 0 && end === code.length;
    put(
      all
        ? stripTags(splitBackground(code).body, 0, code.length)
        : onBody(code, start, end, stripTags, chosen),
    );
  }

  /** From a drawer. On a phone the box is not focused: that would raise the
   * keyboard over the preview the reader is looking at. The selection is kept
   * either way, so the next press styles the same words. */
  function putStyle(next: Edit) {
    put(next, !window.matchMedia?.('(pointer: coarse)').matches);
  }

  function step(move: () => void) {
    move();
    setCopied(false);
  }

  /** Lines typed inside a background have no ornaments or height yet. They get
   * them on the way out of the box, not key by key: rewriting the text in the
   * middle of a Korean or Chinese syllable would break it off. */
  function tidy() {
    if (background === null) return;
    const { start, end } = selection();
    const next = onBody(
      code,
      start,
      end,
      (body, from, to) => ({ code: body, start: from, end: to }),
      chosen,
    );
    if (next.code === code) return;
    history.amend(next.code);
    setRestore({ start: next.start, end: next.end, focus: false });
  }

  function onKeyDown(event: KeyboardEvent) {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key !== 'z' && !(key === 'y' && event.ctrlKey)) return;
    event.preventDefault();
    step(key === 'y' || event.shiftKey ? history.redo : history.undo);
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
    <>
      <p className="subtle">
        {t(
          'Write an alliance description, a notice or a profile bio with the game’s colour and size codes. Select some text, press a button, and the code goes around it; paste a code from the game to see it and to find what is wrong with it. Copy the result into the game.',
        )}
      </p>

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
            <span className="text-studio__sep" />
            <button disabled={!history.canUndo} onClick={() => step(history.undo)} type="button">
              {t('Undo')}
            </button>
            <button disabled={!history.canRedo} onClick={() => step(history.redo)} type="button">
              {t('Redo')}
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
              history.nudge(event.target.value, 'keys', wordless || unplaced);
              setCopied(false);
            }}
            onBlur={tidy}
            onKeyDown={onKeyDown}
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
                    setCode(
                      onBody(
                        code,
                        0,
                        0,
                        (body) => ({ code: repair(body), start: 0, end: 0 }),
                        chosen,
                      ).code,
                    );
                    setCopied(false);
                  }}
                  type="button"
                >
                  {t('Close the open tags and drop the stray ones')}
                </button>
              )}
            </div>
          )}

          <StylePanels
            background={background}
            insert={(icon) => apply(icon, '')}
            chosen={picked}
            onBackground={(next, dragging) => {
              const { start, end } = selection();
              const styled = setBackground(code, start, end, next);
              setPicked(next ?? background ?? picked);
              if (dragging) {
                // One undo step for the whole drag, and the focus left alone:
                // taking it would shut the picker.
                history.nudge(styled.code, 'picker');
                setRestore({ start: styled.start, end: styled.end, focus: false });
                setCopied(false);
                return;
              }
              putStyle(styled);
            }}
            onChoose={setPicked}
            restyle={(change) => {
              const { start, end } = selection();
              putStyle(restyle(code, start, end, change, chosen));
            }}
          />
        </div>

        <div className="text-studio__side">
          <h3>{t('Preview')}</h3>
          <Preview background={parsed.background} lines={parsed.lines} />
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
    </>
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
  const tooLong = [...code].length > SNIPPET_MAX;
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
      {snippets.isError && (
        <p className="error" role="alert">
          {snippets.error.message}
        </p>
      )}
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
          disabled={name.trim() === '' || code === '' || tooLong || saveNew.isPending}
          onClick={() => saveNew.mutate({ name, body: code })}
          type="button"
        >
          {t('Save as new')}
        </button>
        {loaded !== null && (
          <>
            <button
              disabled={!changed || name.trim() === '' || tooLong || saveChanges.isPending}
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
      {tooLong && (
        <p className="subtle">
          {t('Too long to save here: {max} characters with the codes at most.', {
            max: SNIPPET_MAX,
          })}
        </p>
      )}
      {error !== null && (
        <p className="error" role="alert">
          {error.message}
        </p>
      )}
    </section>
  );
}
