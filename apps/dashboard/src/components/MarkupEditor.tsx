import {
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { rich, useT } from '../lib/i18n';
import {
  type Applied,
  type MarkupAction,
  type Selection,
  applyColour,
  applyMarkup,
  cycleImageSize,
  insertImage,
  insertText,
} from '../lib/markupActions';
import { COLOUR_NAMES, type ColourName } from '../lib/richText';
import { ALLOWED_TYPES, uploadPostImage } from '../lib/uploadImage';
import { EmojiPalette } from './EmojiPalette';
import { RichText, RichTitle } from './RichText';
import { Tabs } from './ui/Tabs';

/** A textarea with buttons, so nobody has to know the markup.
 *
 * The buttons are the point. Members write these guides, and telling somebody
 * that `**` means bold is telling them to learn a notation before they can share
 * what they know. The markup stays visible in the box — this is not a
 * what-you-see-is-what-you-get editor, and pretending otherwise would hide the
 * one thing that gets published.
 *
 * WHY THE SELECTION IS RESTORED BY HAND. Writing `value` back to a controlled
 * textarea puts the caret at the end, so every button press would send the cursor
 * to the bottom of the guide. The offsets come back from `applyMarkup` and are
 * set after the DOM has the new value — pressing bold twice in a row has to keep
 * working, which it does not if the caret moves.
 *
 * The preview uses the same component that renders the published guide. A preview
 * drawn by different code is a preview that can lie.
 *
 * WRITE, PREVIEW, OR BOTH. The preview used to sit under the box at all times,
 * so a long guide was on screen twice and the page scrolled past one copy to
 * reach the other — and on the post's own page, three times, with the published
 * body above. It is a view the writer chooses now: the box, the rendered post,
 * or (on a screen wide enough) the two side by side.
 */
/** The toolbar, in groups. The dividers are the point: nine unlabelled buttons
 * in one row read as a wall, and the writer has to check every one. Grouped by
 * what they do to the text — emphasis, then structure — a reader finds bold
 * without reading the rest. */
export const GROUPS: { action: MarkupAction; label: string; title: string }[][] = [
  [
    { action: 'bold', label: 'B', title: 'Bold' },
    { action: 'italic', label: 'I', title: 'Italic' },
    { action: 'code', label: '</>', title: 'Code' },
    { action: 'link', label: '🔗', title: 'Link' },
  ],
  [
    { action: 'heading2', label: 'H2', title: 'Heading' },
    { action: 'heading3', label: 'H3', title: 'Sub-heading' },
    { action: 'bullet', label: '•', title: 'Bullet list' },
    { action: 'indent', label: '→', title: 'Indent — makes a sub-bullet' },
    { action: 'outdent', label: '←', title: 'Outdent' },
  ],
];

/** What each colour is FOR, said in the tooltip.
 *
 * A row of swatches with no names is a guessing game, and the names are what
 * end up in the body text anyway (`[text]{red}`), so the writer may as well
 * learn them from the button they pressed.
 */
export const COLOUR_TITLES: Record<ColourName, string> = {
  red: 'Red — urgent',
  orange: 'Orange — careful',
  green: 'Green — done, good',
  blue: 'Blue — informational',
  purple: 'Purple',
  grey: 'Grey — an aside',
  mark: 'Highlight',
};

/** The keys that press a button, for the writer who would rather not leave the
 * keyboard. The three every editor has, and no more: a shortcut nobody knows
 * about is a key that does something surprising. */
const SHORTCUTS: Record<string, MarkupAction> = { b: 'bold', i: 'italic', k: 'link' };

/** The colours, behind one button.
 *
 * They were seven swatches always on screen, twice — once over the title and
 * once over the body — which made the colour row the widest thing in the
 * editor for the button pressed least. One "A" now opens them; each still says
 * what it is for, and still shows the colour it gives.
 */
function ColourMenu({ onPick }: { onPick: (colour: ColourName) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  // Closed by a click anywhere else, or Escape, as every menu is. Listening
  // only while open, so a closed menu costs nothing.
  useEffect(() => {
    if (!open) return;
    const click = (event: MouseEvent) => {
      if (box.current !== null && !box.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const key = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', click);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', click);
      document.removeEventListener('keydown', key);
    };
  }, [open]);

  return (
    <div className="colour-menu" ref={box}>
      <button
        aria-expanded={open}
        className="colour-menu-button"
        onClick={() => setOpen(!open)}
        title={t('Colour')}
        type="button"
      >
        <span aria-hidden="true" className="colour-menu-glyph">
          A
        </span>
        <span className="visually-hidden">{t('Colour')}</span>
      </button>
      {open && (
        <fieldset aria-label={t('Colour')} className="colour-grid">
          {COLOUR_NAMES.map((colour) => (
            <button
              aria-label={t(COLOUR_TITLES[colour])}
              className={`colour-swatch ink-${colour}`}
              key={colour}
              onClick={() => {
                onPick(colour);
                setOpen(false);
              }}
              title={t(COLOUR_TITLES[colour])}
              type="button"
            >
              A
            </button>
          ))}
        </fieldset>
      )}
    </div>
  );
}

/** Run a pure edit against a field's selection and put the caret back.
 *
 * Writing `value` to a controlled field moves the caret to the end, so every
 * button would send the cursor to the bottom. The offsets come back from the
 * edit and are restored after React has written the value. */
function useEdit<E extends HTMLInputElement | HTMLTextAreaElement>(
  ref: RefObject<E | null>,
  value: string,
  onChange: (next: string) => void,
) {
  return (change: (body: string, at: Selection) => Applied): void => {
    const box = ref.current;
    const at =
      box === null
        ? { start: value.length, end: value.length }
        : { start: box.selectionStart ?? value.length, end: box.selectionEnd ?? value.length };
    const applied = change(value, at);
    onChange(applied.body);
    requestAnimationFrame(() => {
      box?.focus();
      box?.setSelectionRange(applied.selection.start, applied.selection.end);
    });
  };
}

/** The title, with the emphasis the body already had.
 *
 * A title is one line, so it gets the inline half of the subset and nothing
 * else — bold, italic, colour, emoji. The same `applyMarkup` runs on it,
 * because a second implementation of "wrap the selection" is a second thing to
 * get wrong.
 *
 * The buttons sit INSIDE the field's frame, at its end, rather than on a
 * toolbar of their own above it: a title with a second toolbar read as a second
 * editor, and the page had two of everything.
 *
 * The preview is the rendered title at the size it will appear. A writer
 * picking a colour for a heading is choosing how it will LOOK, and markers in
 * a text box do not answer that.
 */
export function TitleField({
  id,
  value,
  onChange,
  placeholder,
}: {
  id: string;
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
}) {
  const t = useT();
  const ref = useRef<HTMLInputElement>(null);
  const edit = useEdit(ref, value, onChange);

  return (
    <div className="title-field">
      <div className="title-frame">
        <input
          id={id}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            const action = shortcut(event);
            if (action === 'bold' || action === 'italic') {
              event.preventDefault();
              edit((body, at) => applyMarkup(body, at, action));
            }
          }}
          placeholder={placeholder}
          ref={ref}
          value={value}
        />
        <div className="title-tools">
          <button
            onClick={() => edit((body, at) => applyMarkup(body, at, 'bold'))}
            title={t('Bold')}
            type="button"
          >
            <strong>B</strong>
          </button>
          <button
            onClick={() => edit((body, at) => applyMarkup(body, at, 'italic'))}
            title={t('Italic')}
            type="button"
          >
            <em>I</em>
          </button>
          <ColourMenu onPick={(colour) => edit((body, at) => applyColour(body, at, colour))} />
          <EmojiPalette onPick={(emoji) => edit((body, at) => insertText(body, at, emoji))} />
        </div>
      </div>
      {/* Only once there is something to preview, and only when it carries
          markup — echoing a plain title back at the writer is noise. */}
      {/\*\*|\*|\]\{/.test(value) && (
        <p className="title-preview">
          <RichTitle title={value} />
        </p>
      )}
    </div>
  );
}

/** The button a Ctrl/⌘ chord stands for, or null. */
function shortcut(event: KeyboardEvent): MarkupAction | null {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) {
    return null;
  }
  return SHORTCUTS[event.key.toLowerCase()] ?? null;
}

export type EditorView = 'write' | 'preview' | 'split';

export function MarkupEditor({
  id,
  value,
  onChange,
  rows = 14,
}: {
  id: string;
  value: string;
  onChange: (next: string) => void;
  rows?: number;
}) {
  const t = useT();
  const ref = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [view, setView] = useState<EditorView>('write');
  const edit = useEdit(ref, value, onChange);

  // The box grows with what is in it, up to a cap the stylesheet sets, so a
  // long guide is not read through a 14-line slot with its own scrollbar
  // inside a page with another. Measured before paint so it does not flicker.
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measured when the text or the view changes, which is what changes its height.
  useLayoutEffect(() => {
    const box = ref.current;
    if (box === null) return;
    box.style.height = 'auto';
    box.style.height = `${box.scrollHeight + 2}px`;
  }, [value, view]);

  /** Upload the chosen file and drop the markup in at the caret.
   *
   * The file input is hidden behind a button because a bare `<input type="file">`
   * cannot be styled and reads as an afterthought beside the other controls. It is
   * still a real input, so the keyboard and a screen reader reach it through the
   * label.
   */
  async function upload(file: File): Promise<void> {
    setUploadError(null);
    setUploading(true);
    try {
      const url = await uploadPostImage(file);
      edit((body, at) => insertImage(body, at, url));
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : t('Upload failed.'));
    } finally {
      setUploading(false);
      // Cleared so choosing the SAME file again fires `change` a second time —
      // otherwise a failed upload cannot be retried without picking something else
      // first.
      if (fileRef.current !== null) {
        fileRef.current.value = '';
      }
    }
  }

  const press = (action: MarkupAction) => edit((body, at) => applyMarkup(body, at, action));
  // Said only once the post has a picture in it — at the point it matters,
  // rather than as a standing paragraph under every empty editor.
  const hasPicture = /!\[[^\]]*\]\(/.test(value);

  return (
    <div className={`markup-editor markup-view-${view}`}>
      {/* Not a `toolbar` role: that one expects arrow-key navigation between the
          buttons, and implementing half of it is worse than plain buttons a
          reader can Tab through. */}
      <div className="markup-toolbar">
        {/* Disabled as one while the preview is showing: every button here
            acts on the text box, and the text box is not on screen. */}
        <fieldset className="markup-tools" disabled={view === 'preview'}>
          {GROUPS.map((group) => (
            <div className="markup-group" key={group[0]?.action}>
              {group.map((button) => (
                <button
                  key={button.action}
                  onClick={() => press(button.action)}
                  title={t(button.title)}
                  type="button"
                >
                  {button.label}
                </button>
              ))}
            </div>
          ))}
          <div className="markup-group">
            <ColourMenu onPick={(colour) => edit((body, at) => applyColour(body, at, colour))} />
            <EmojiPalette onPick={(emoji) => edit((body, at) => insertText(body, at, emoji))} />
          </div>
          <div className="markup-group">
            <button
              disabled={uploading}
              onClick={() => fileRef.current?.click()}
              title={t('Add a picture — PNG, JPEG, WebP or GIF, up to 5MB')}
              type="button"
            >
              {uploading ? `⏳ ${t('Uploading…')}` : `🖼 ${t('Image')}`}
            </button>
            {/* Size is the author's call, not only the reader's. A map or a
                comparison table is unreadable at thumbnail size, and asking every
                reader to press it is asking 94 people to do what the writer could
                decide once. One button that cycles rather than three that do not:
                most posts never touch this, and it wraps. */}
            <button
              onClick={() => edit(cycleImageSize)}
              title={t('Size of the picture the caret is on — normal, wide, small')}
              type="button"
            >
              ↔
            </button>
          </div>
          <input
            accept={ALLOWED_TYPES.join(',')}
            aria-label={t('Choose a picture to upload')}
            className="visually-hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file !== undefined) {
                void upload(file);
              }
            }}
            ref={fileRef}
            type="file"
          />
        </fieldset>
        <Tabs
          activation="auto"
          className="markup-views"
          items={[
            { id: 'write', label: t('Write') },
            { id: 'preview', label: t('Preview') },
            { id: 'split', label: t('Side by side'), className: 'markup-view-split-tab' },
          ]}
          label={t('Editor view')}
          onChange={setView}
          value={view}
        />
      </div>
      <div className="markup-panes">
        <textarea
          hidden={view === 'preview'}
          id={id}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            const action = shortcut(event);
            if (action !== null) {
              event.preventDefault();
              press(action);
            }
          }}
          ref={ref}
          rows={rows}
          value={value}
        />
        {view !== 'write' && (
          <div className="markup-preview">
            {value.trim() === '' ? (
              <p className="empty">{t('Nothing to preview yet.')}</p>
            ) : (
              <RichText body={value} />
            )}
          </div>
        )}
      </div>
      {uploadError !== null && (
        <p className="error" role="alert">
          {uploadError}
        </p>
      )}
      {/* Said at the point of upload rather than in a runbook nobody writing a
          guide will read. It said "pictures are public" until 0083 closed the
          bucket — a claim to 94 people about where their screenshots end up has to
          track what the schema actually does. */}
      {hasPicture && (
        <p className="subtle">
          {rich(
            t(
              '{lead} They are not public: a link copied out of the page stops working within the hour. When a guide is published, the picture is uploaded to the Discord channel as a file — so anybody in that channel can see and re-share it.',
            ),
            { lead: <strong>{t('Pictures are alliance-only.')}</strong> },
          )}
        </p>
      )}
      <details className="markup-help">
        <summary>{t('Formatting help')}</summary>
        <ul>
          <li>{t('Ctrl+B bold, Ctrl+I italic, Ctrl+K link — ⌘ on a Mac.')}</li>
          <li>{t('Select text first, then press a button; press it again to take it off.')}</li>
          <li>
            {t(
              'Emoji work as they are. Nothing is rendered as HTML, so a tag you type shows as a tag.',
            )}
          </li>
        </ul>
      </details>
    </div>
  );
}
