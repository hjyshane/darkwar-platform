import { useEffect, useId, useRef, useState } from 'react';
import { MarkupEditor, TitleField } from '../../components/MarkupEditor';
import { useT } from '../../lib/i18n';
import { serverGuideEditHash, serverGuideHash } from '../../lib/route';
import { replaceHash } from '../../lib/useHash';
import { useLeaveGuard } from '../../lib/useLeaveGuard';
import { useSession } from '../../lib/useSession';
import { EditorSide, PostEditorFrame } from '../board/PostEditorFrame';
import {
  EMPTY_SERVER_GUIDE,
  type ServerGuideDraft,
  type ServerGuideRow,
  mayWriteServerGuide,
  useSaveServerGuide,
  useServerGuide,
} from './data';

const same = (a: ServerGuideDraft, b: ServerGuideDraft) =>
  a.id === b.id &&
  a.title === b.title &&
  a.body === b.body &&
  a.pinned === b.pinned &&
  a.published_at === b.published_at;

const draftOf = (row: ServerGuideRow): ServerGuideDraft => ({
  id: row.server_guide_id,
  title: row.title,
  body: row.body,
  pinned: row.pinned,
  published_at: row.published_at,
});

/** Writing a server guide: the boards' editor, less what belongs to an
 * alliance. No category list, no Discord rooms, no push. */
export function ServerGuideEdit({ guideId }: { guideId: string | null }) {
  const t = useT();
  const formId = useId();
  const { data: session } = useSession();
  const mayWrite = mayWriteServerGuide(session?.role);
  const stored = useServerGuide(guideId, mayWrite);
  const save = useSaveServerGuide();

  const blank = guideId === null ? EMPTY_SERVER_GUIDE : null;
  const [draft, setDraft] = useState<ServerGuideDraft | null>(blank);
  // What was last loaded or saved: the difference is "unsaved changes".
  const [base, setBase] = useState<ServerGuideDraft | null>(blank);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  // What is on screen now, for a save that finishes after more was typed.
  const latest = useRef(draft);
  latest.current = draft;

  // Another guide's address starts afresh, or a blank `/new` would still hold
  // the last guide and save over it. Not when the address changed because this
  // draft was just given one: that keeps the cursor and "saved" where they are
  // (which a `key` would not).
  const [openId, setOpenId] = useState(guideId);
  const justSaved = useRef<string | null>(null);
  if (openId !== guideId) {
    setOpenId(guideId);
    if (guideId === null || guideId !== justSaved.current) {
      setDraft(blank);
      setBase(blank);
      setSavedAt(null);
    }
  }

  // The draft follows the stored guide until something is typed; after that a
  // refetch never touches it (as GuideEditPage).
  useEffect(() => {
    if (stored.data == null) return;
    const fresh = draftOf(stored.data);
    if (draft === null || (base !== null && same(draft, base) && !same(fresh, base))) {
      setDraft(fresh);
      setBase(fresh);
    }
  }, [draft, base, stored.data]);

  const dirty = draft !== null && base !== null && !same(draft, base);
  const question = t('Leave without saving? What you changed here will be lost.');
  const settle = useLeaveGuard(dirty, question);

  if (session === undefined) {
    return (
      <main>
        <p className="empty loading">{t('Loading…')}</p>
      </main>
    );
  }
  if (!mayWrite) {
    return (
      <main>
        <p className="empty">{t('The server guide is written by officers.')}</p>
      </main>
    );
  }
  if (draft === null || base === null) {
    return (
      <main>
        {stored.error ? (
          <p className="error" role="alert">
            {stored.error.message}
          </p>
        ) : stored.data === null ? (
          <p className="empty">{t('Nothing here with that address.')}</p>
        ) : (
          <p className="empty loading">{t('Loading…')}</p>
        )}
      </main>
    );
  }

  const live = base.published_at !== null;
  const canSave = !save.isPending && draft.title.trim() !== '';
  const leave = draft.id === undefined ? '#/server-guide' : serverGuideHash(draft.id);

  /** Save, then stay (a draft being worked on) or go and read it. */
  const commit = (publish: boolean, then: 'stay' | 'read') =>
    save.mutate(
      { draft, publish },
      {
        onSuccess: (row) => {
          const saved = { ...draftOf(row), id: row.server_guide_id };
          justSaved.current = saved.id;
          // Words typed while it was saving are kept, and still unsaved: so
          // the editor stays open for them rather than going to the guide.
          const typedSince = latest.current !== null && !same(latest.current, draft);
          setDraft((now) =>
            now === null || same(now, draft)
              ? saved
              : { ...now, id: saved.id, published_at: saved.published_at },
          );
          setBase(saved);
          setSavedAt(new Date());
          // Saved, so these moves need no question.
          if (then === 'read' && !typedSince) {
            settle(serverGuideHash(saved.id));
            window.location.hash = serverGuideHash(saved.id);
          } else if (draft.id === undefined) {
            // Replaced, not pushed: Back leaves the editor, not a blank one.
            settle(serverGuideEditHash(saved.id));
            replaceHash(serverGuideEditHash(saved.id));
          }
        },
      },
    );

  const cancel = () => {
    if (!dirty || window.confirm(question)) {
      settle(leave);
      window.location.hash = leave;
    }
  };

  return (
    <PostEditorFrame
      actions={
        <>
          <button className="linklike" onClick={cancel} type="button">
            {t('Cancel')}
          </button>
          {live ? (
            <button disabled={!canSave} onClick={() => commit(false, 'stay')} type="button">
              {t('Unpublish')}
            </button>
          ) : (
            <button disabled={!canSave} onClick={() => commit(false, 'stay')} type="button">
              {save.isPending ? t('Saving…') : t('Save draft')}
            </button>
          )}
          <button
            className="primary"
            disabled={!canSave}
            onClick={() => commit(true, 'read')}
            type="button"
          >
            {live ? t('Save changes') : t('Publish')}
          </button>
        </>
      }
      backHref={leave}
      backLabel={draft.id === undefined ? t('Server guide') : t('Back to the guide')}
      dirty={dirty}
      error={save.error?.message ?? null}
      heading={draft.id === undefined ? t('New guide') : t('Editing')}
      main={
        <>
          <div className="field">
            <label className="visually-hidden" htmlFor={`${formId}-title`}>
              {t('Title')}
            </label>
            <TitleField
              id={`${formId}-title`}
              onChange={(title) => setDraft({ ...draft, title })}
              placeholder={t('Title')}
              value={draft.title}
            />
          </div>
          <div className="field">
            <label className="visually-hidden" htmlFor={`${formId}-body`}>
              {t('Body')}
            </label>
            <MarkupEditor
              id={`${formId}-body`}
              onChange={(body) => setDraft({ ...draft, body })}
              rows={18}
              value={draft.body}
            />
          </div>
        </>
      }
      onShortcutSave={() => canSave && commit(live, 'stay')}
      savedAt={savedAt}
      side={
        <EditorSide title={t('Server guide')}>
          <p className="subtle">
            {t(
              'Once published, everybody with an account here can read this, players outside our alliances included. Drafts are for officers only.',
            )}
          </p>
          <div className="field-checks">
            <label>
              <input
                checked={draft.pinned}
                onChange={(event) => setDraft({ ...draft, pinned: event.target.checked })}
                type="checkbox"
              />
              {t('Pin to the top of the list')}
            </label>
          </div>
        </EditorSide>
      }
      state={live ? 'published' : 'draft'}
    />
  );
}
