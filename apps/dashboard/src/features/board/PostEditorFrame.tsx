import { type ReactNode, useId, useState } from 'react';
import { Select } from '../../components/ui/Select';
import { useT } from '../../lib/i18n';
import { type BoardName, categoryName, useCategoryEdits, usePostCategories } from './categories';

/** The page a post is written on, for either board.
 *
 * Two columns: what the post SAYS on the left — title, then body — and how it
 * is FILED on the right: category, pinning, dates, where Discord hears about
 * it. The editor used to be one column of eight fields in which the body was
 * the fourth, under the published post and over its own preview; the writing
 * was the smallest part of the screen that existed for writing. On a phone the
 * right column drops under the left, in the same order.
 *
 * The buttons live in a bar along the bottom that stays on screen, so a long
 * guide can be saved from wherever the writer has scrolled to, and the bar
 * says whether there is anything unsaved.
 */
export function PostEditorFrame({
  heading,
  backHref,
  backLabel,
  state,
  dirty,
  savedAt,
  error,
  main,
  side,
  actions,
  notice,
  sideLocked = false,
  onShortcutSave,
}: {
  heading: string;
  backHref: string;
  backLabel: string;
  /** Whether the post as stored is live. */
  state: 'draft' | 'published';
  dirty: boolean;
  /** When this editor last saved, for "Saved 21:04". */
  savedAt: Date | null;
  error: string | null;
  main: ReactNode;
  side: ReactNode;
  actions: ReactNode;
  /** What the writer has to know before going on, over the form. */
  notice?: ReactNode;
  /** Take no edits to how the post is filed. */
  sideLocked?: boolean;
  /** Ctrl/⌘ S. Saves without changing whether the post is live: a draft stays
   * a draft and a published post keeps its date. Never publishes. */
  onShortcutSave: () => void;
}) {
  const t = useT();

  // Leaving with unsaved words is guarded by the page (useLeaveGuard), which
  // owns the exits that need no question: after a save, after Cancel asked.

  return (
    <main className="post-editor-screen">
      <header className="post-editor-head">
        <a className="post-editor-back" href={backHref}>
          {`← ${backLabel}`}
        </a>
        <h2>{heading}</h2>
        <span className={`badge ${state === 'published' ? 'badge-fresh' : 'badge-missing'}`}>
          {state === 'published' ? t('Published') : t('Draft')}
        </span>
      </header>
      {notice}
      <form
        className="post-editor"
        onKeyDown={(event) => {
          if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
            event.preventDefault();
            onShortcutSave();
          }
        }}
        onSubmit={(event) => event.preventDefault()}
      >
        <div className="post-editor-main">{main}</div>
        <aside className="post-editor-side" inert={sideLocked}>
          {side}
        </aside>
        <div className="post-editor-bar">
          <p aria-live="polite" className="post-editor-status">
            {error !== null ? (
              <span className="error">{error}</span>
            ) : dirty ? (
              t('Unsaved changes')
            ) : savedAt !== null ? (
              t('Saved {time}', {
                time: savedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
              })
            ) : (
              t('No changes yet')
            )}
          </p>
          <div className="post-editor-actions">{actions}</div>
        </div>
      </form>
    </main>
  );
}

/** A block of the right-hand column: a small heading and what it governs. */
export function EditorSide({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="post-editor-block">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

/** Pick the category, or add one without leaving the page.
 *
 * Adding is here as well as on the board's category list because the moment a
 * writer notices the list is missing "Zombie Siege" is the moment they are
 * filing a Zombie Siege guide. Only for somebody who may edit the list; the
 * rest pick from it.
 */
export function CategoryPicker({
  board,
  value,
  onChange,
  mayManage,
}: {
  board: BoardName;
  value: string | null;
  onChange: (next: string | null) => void;
  mayManage: boolean;
}) {
  const t = useT();
  const id = useId();
  const { data: categories, error } = usePostCategories(board);
  const { create } = useCategoryEdits(board);
  const [adding, setAdding] = useState<string | null>(null);
  const list = categories ?? [];
  // A post filed under a category this reader cannot see (it was removed in
  // another tab) keeps its value rather than having it blanked on save.
  const known = value === null || list.some((entry) => entry.id === value);

  const add = () => {
    const label = (adding ?? '').trim();
    if (label === '') return;
    create.mutate(
      { label, after: Math.max(0, ...list.map((entry) => entry.sortOrder)) },
      {
        onSuccess: (made) => {
          onChange(made.id);
          setAdding(null);
        },
      },
    );
  };

  return (
    <div className="field category-picker">
      <label htmlFor={id}>{t('Category')}</label>
      <Select
        id={id}
        onChange={(chosen) => onChange(chosen === '' ? null : chosen)}
        value={value ?? ''}
      >
        <option value="">{t('No category')}</option>
        {list.map((entry) => (
          <option key={entry.id} value={entry.id}>
            {categoryName(entry.label, t)}
          </option>
        ))}
        {!known && value !== null && <option value={value}>{t('(removed category)')}</option>}
      </Select>
      {error && (
        <p className="error" role="alert">
          {error.message}
        </p>
      )}
      {mayManage &&
        (adding === null ? (
          <button className="linklike" onClick={() => setAdding('')} type="button">
            {t('+ New category')}
          </button>
        ) : (
          <div className="category-add">
            <input
              aria-label={t('New category name')}
              maxLength={40}
              onChange={(event) => setAdding(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  add();
                } else if (event.key === 'Escape') {
                  setAdding(null);
                }
              }}
              placeholder={t('e.g. Zombie Siege')}
              value={adding}
            />
            <button disabled={create.isPending || adding.trim() === ''} onClick={add} type="button">
              {t('Add')}
            </button>
            <button className="linklike" onClick={() => setAdding(null)} type="button">
              {t('Cancel')}
            </button>
          </div>
        ))}
      {create.error && (
        <p className="error" role="alert">
          {create.error.message}
        </p>
      )}
    </div>
  );
}
