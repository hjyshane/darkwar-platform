import { useState } from 'react';
import { useT } from '../../lib/i18n';
import type { BoardConfig } from './board';
import { type BoardName, categoryName, useCategoryEdits, usePostCategories } from './categories';

/** The board's category list, kept on the board.
 *
 * On the board rather than in Settings because the people who keep it are the
 * people who write here — officers, for guides — and Settings is the admin's.
 * A row per category: rename in place, move up or down, remove. Removing files
 * its posts as uncategorised (0382's ON DELETE SET NULL); it never deletes a
 * post, and the confirm says so.
 */
export function CategoryManager({
  board,
  config,
  onClose,
}: {
  board: BoardName;
  config: BoardConfig;
  onClose: () => void;
}) {
  const t = useT();
  const { data: categories, error } = usePostCategories(board);
  const { create, rename, reorder, remove } = useCategoryEdits(board);
  const [adding, setAdding] = useState('');
  const list = categories ?? [];
  const failure = create.error ?? rename.error ?? reorder.error ?? remove.error ?? error;

  const move = (index: number, by: -1 | 1) => {
    const ids = list.map((entry) => entry.id);
    const [id] = ids.splice(index, 1);
    if (id === undefined) return;
    ids.splice(index + by, 0, id);
    reorder.mutate(ids);
  };
  const add = () => {
    const label = adding.trim();
    if (label === '') return;
    create.mutate(
      { label, after: Math.max(0, ...list.map((entry) => entry.sortOrder)) },
      { onSuccess: () => setAdding('') },
    );
  };

  return (
    <section
      aria-label={config.table === 'guides' ? t('Guide categories') : t('Notice categories')}
      className="category-manager"
    >
      <div className="category-manager-head">
        <p className="subtle">
          {t(
            'Writers pick from this list. Renaming changes the chip on every post filed under it; removing one leaves its posts without a category.',
          )}
        </p>
        <button className="linklike" onClick={onClose} type="button">
          {t('Close')}
        </button>
      </div>
      {list.length === 0 ? (
        <p className="empty">{t('No categories yet. Add the first below.')}</p>
      ) : (
        <ol className="category-rows">
          {list.map((entry, index) => (
            <CategoryRow
              busy={rename.isPending || reorder.isPending || remove.isPending}
              first={index === 0}
              key={entry.id}
              label={entry.label}
              last={index === list.length - 1}
              onDown={() => move(index, 1)}
              onRemove={() => {
                if (
                  window.confirm(
                    t(
                      'Remove “{label}”? Posts filed under it stay, without a category. Nothing is deleted.',
                      { label: categoryName(entry.label, t) },
                    ),
                  )
                ) {
                  remove.mutate(entry.id);
                }
              }}
              onRename={(label) => rename.mutate({ id: entry.id, label })}
              onUp={() => move(index, -1)}
            />
          ))}
        </ol>
      )}
      <div className="category-add">
        <input
          aria-label={t('New category name')}
          maxLength={40}
          onChange={(event) => setAdding(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              add();
            }
          }}
          placeholder={t('e.g. Zombie Siege')}
          value={adding}
        />
        <button disabled={create.isPending || adding.trim() === ''} onClick={add} type="button">
          {t('Add')}
        </button>
      </div>
      {failure && (
        <p className="error" role="alert">
          {failure.message}
        </p>
      )}
    </section>
  );
}

/** One category: its name as an input that saves when left, and its moves.
 *
 * Saved on blur or Enter rather than with a Save button per row: a list of
 * eight inputs with eight Save buttons is a form nobody can tell the state of.
 * Escape puts the old name back.
 */
function CategoryRow({
  label,
  first,
  last,
  busy,
  onRename,
  onUp,
  onDown,
  onRemove,
}: {
  label: string;
  first: boolean;
  last: boolean;
  busy: boolean;
  onRename: (label: string) => void;
  onUp: () => void;
  onDown: () => void;
  onRemove: () => void;
}) {
  const t = useT();
  const [text, setText] = useState(label);
  const commit = () => {
    const next = text.trim();
    if (next === '') {
      setText(label);
    } else if (next !== label) {
      onRename(next);
    }
  };
  return (
    <li className="category-row">
      <input
        aria-label={t('Name of “{label}”', { label })}
        maxLength={40}
        onBlur={commit}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commit();
          } else if (event.key === 'Escape') {
            setText(label);
          }
        }}
        value={text}
      />
      <div className="category-row-tools">
        <button
          aria-label={t('Move “{label}” up', { label })}
          disabled={first || busy}
          onClick={onUp}
          title={t('Move up')}
          type="button"
        >
          ↑
        </button>
        <button
          aria-label={t('Move “{label}” down', { label })}
          disabled={last || busy}
          onClick={onDown}
          title={t('Move down')}
          type="button"
        >
          ↓
        </button>
        <button className="linklike" disabled={busy} onClick={onRemove} type="button">
          {t('Remove')}
        </button>
      </div>
    </li>
  );
}
