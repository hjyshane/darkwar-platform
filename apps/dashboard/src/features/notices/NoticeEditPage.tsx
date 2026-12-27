import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useState } from 'react';
import { ChannelField } from '../../components/ChannelField';
import { MarkupEditor, TitleField } from '../../components/MarkupEditor';
import { Select } from '../../components/ui/Select';
import { useT } from '../../lib/i18n';
import { noticeEditHash, noticeHash } from '../../lib/route';
import { supabase } from '../../lib/supabase';
import { replaceHash } from '../../lib/useHash';
import { useLeaveGuard } from '../../lib/useLeaveGuard';
import { useSession } from '../../lib/useSession';
import { CategoryPicker, EditorSide, PostEditorFrame } from '../board/PostEditorFrame';
import { PostHomeNotice, usePostHome } from '../board/PostHome';
import { PushPostField } from '../messages/PushPostField';
import { pushPost } from '../messages/data';

/** Writing a notice, on its own page (`#/notices/new`, `#/notices/<id>/edit`).
 *
 * The guide editor's frame, for the same reason: the notice being edited is
 * not drawn above its own form. Writing is admin-only — that is RLS on
 * `announcements`, not this file.
 */
export interface NoticeDraft {
  announcement_id?: string;
  /** Empty means the channel set for notices in settings (0127, 0133). */
  channels: string[];
  title: string;
  body: string;
  starts_at: string;
  ends_at: string;
  pinned: boolean;
  visibility: 'public' | 'member';
  /** A `post_categories` row on the notices list (0382), or null. */
  category_id: string | null;
  /** Carried so re-saving a posted notice keeps its original date rather than
   * moving it to today, jumping it up the board and re-announcing it. Null is
   * a draft. */
  published_at: string | null;
}

export const EMPTY_NOTICE: NoticeDraft = {
  title: '',
  channels: [],
  body: '',
  starts_at: '',
  ends_at: '',
  pinned: false,
  visibility: 'member',
  category_id: null,
  published_at: null,
};

/** `datetime-local` gives no zone, and the column is timestamptz. Read as UTC
 * rather than as the admin's own clock: a notice about a 02:00 UTC reset typed by
 * someone in Seoul must not land nine hours out. */
export function toIso(local: string): string | null {
  return local.trim() === '' ? null : new Date(`${local}:00Z`).toISOString();
}

export function toLocal(iso: string | null): string {
  return iso === null ? '' : iso.slice(0, 16);
}

/** Save or create, and say which notice it was. */
export function useSaveNotice() {
  const t = useT();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      draft,
      publish,
      allianceId,
    }: {
      draft: NoticeDraft;
      publish: boolean;
      /** Where a new post goes (usePostHome); null leaves it to the database. */
      allianceId: string | null;
    }) => {
      const row = {
        title: draft.title.trim(),
        body: draft.body,
        starts_at: toIso(draft.starts_at),
        ends_at: toIso(draft.ends_at),
        pinned: draft.pinned,
        visibility: draft.visibility,
        category_id: draft.category_id,
        channels: draft.channels.length === 0 ? null : draft.channels,
        // Kept, not restamped, when a posted notice is edited: a new timestamp
        // would jump it back up the board and give the notifier a new outbox
        // key, which is a second post to everybody over a corrected typo.
        published_at: publish ? (draft.published_at ?? new Date().toISOString()) : null,
      };
      // created_by is stamped by a trigger and never sent from here (0034).
      if (draft.announcement_id === undefined) {
        const { data, error } = await supabase
          .from('announcements')
          // Named, not left to the header of the moment: the database refuses a
          // row for an alliance other than the one on screen (0194).
          .insert({ ...row, alliance_id: allianceId ?? undefined })
          .select('announcement_id')
          .single();
        if (error) {
          throw new Error(error.message);
        }
        return { ...draft, announcement_id: data.announcement_id, published_at: row.published_at };
      }
      const { data, error } = await supabase
        .from('announcements')
        .update(row)
        .eq('announcement_id', draft.announcement_id)
        .select('announcement_id')
        .maybeSingle();
      if (error) {
        throw new Error(error.message);
      }
      // Zero rows changed is not an error: see useSaveGuide.
      if (data === null) {
        throw new Error(
          t(
            'Not saved: this post was deleted, or it belongs to an alliance you are not viewing. Your text is still here.',
          ),
        );
      }
      return { ...draft, published_at: row.published_at };
    },
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: ['board', 'announcements'] });
      void queryClient.invalidateQueries({ queryKey: ['post', 'announcements'] });
      void queryClient.invalidateQueries({ queryKey: ['announcements'] });
      queryClient.setQueryData(['notice-editable', saved.announcement_id], saved);
    },
  });
}

function useEditableNotice(noticeId: string | null, enabled: boolean) {
  return useQuery({
    queryKey: ['notice-editable', noticeId],
    enabled: enabled && noticeId !== null,
    // Never trust a cached copy to be what is stored: see the sync below.
    refetchOnMount: 'always',
    queryFn: async (): Promise<NoticeDraft | null> => {
      const { data, error } = await supabase
        .from('announcements')
        .select(
          'announcement_id, title, body, starts_at, ends_at, pinned, visibility, category_id, published_at, channels',
        )
        .eq('announcement_id', noticeId ?? '')
        .maybeSingle();
      if (error) {
        throw new Error(error.message);
      }
      if (data === null) {
        return null;
      }
      return {
        announcement_id: data.announcement_id,
        title: data.title,
        body: data.body,
        starts_at: toLocal(data.starts_at),
        ends_at: toLocal(data.ends_at),
        pinned: data.pinned,
        visibility: data.visibility === 'public' ? 'public' : 'member',
        category_id: data.category_id,
        // Carried so editing an unrelated field does not blank the routing.
        channels: data.channels ?? [],
        published_at: data.published_at,
      };
    },
  });
}

/** Equal as values. Key order differs between a loaded row and a saved draft,
 * so plain JSON.stringify would call two identical drafts different. */
const same = (a: NoticeDraft, b: NoticeDraft) =>
  JSON.stringify(a, Object.keys(a).sort()) === JSON.stringify(b, Object.keys(b).sort());

export function NoticeEditPage({ noticeId }: { noticeId: string | null }) {
  const t = useT();
  const formId = useId();
  const { data: session } = useSession();
  const isAdmin = session?.role === 'admin';
  const stored = useEditableNotice(noticeId, isAdmin);
  const save = useSaveNotice();
  const [draft, setDraft] = useState<NoticeDraft | null>(noticeId === null ? EMPTY_NOTICE : null);
  const [base, setBase] = useState<NoticeDraft | null>(noticeId === null ? EMPTY_NOTICE : null);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  // Asked for afresh each time: a tick is about this save, not about the post.
  const [push, setPush] = useState(false);
  const [pushError, setPushError] = useState<string | null>(null);

  // The draft follows the stored notice while nothing has been typed: opening the
  // editor shows the cached copy at once, and the fresh read that always
  // follows (refetchOnMount) replaces it — so a move, pin or archive made from
  // the list since is what gets saved back, not undone (Codex on #738). Once
  // something is typed the draft is the writer's, and a refetch never touches it.
  useEffect(() => {
    const fresh = stored.data;
    if (fresh == null) return;
    if (draft === null || (base !== null && same(draft, base) && !same(fresh, base))) {
      setDraft(fresh);
      setBase(fresh);
    }
  }, [draft, base, stored.data]);

  const dirty = draft !== null && base !== null && !same(draft, base);
  const settle = useLeaveGuard(
    dirty,
    t('Leave without saving? What you changed here will be lost.'),
  );
  const home = usePostHome(draft !== null && draft.announcement_id === undefined, dirty);

  if (session === undefined) {
    return (
      <main>
        <p className="empty loading">{t('Loading…')}</p>
      </main>
    );
  }
  if (!isAdmin) {
    return (
      <main>
        <p className="empty">{t('Posting a notice needs an admin.')}</p>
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
  const canSave = !save.isPending && draft.title.trim() !== '' && home.viewing === null;

  const commit = (publish: boolean, then: 'stay' | 'read') => {
    setPushError(null);
    save.mutate(
      { draft, publish, allianceId: home.allianceId },
      {
        onSuccess: async (saved) => {
          setDraft(saved);
          setBase(saved);
          setSavedAt(new Date());
          if (saved.announcement_id === undefined) return;
          let next = then;
          if (push && publish && then === 'read') {
            // The post is up either way; staying here is how the writer sees
            // that the push is what failed, and can try it again.
            try {
              await pushPost('notices', saved.announcement_id);
              setPush(false);
            } catch (e) {
              setPushError(t('Saved, but not pushed: {error}', { error: (e as Error).message }));
              next = 'stay';
            }
          }
          // Saved, so these moves need no question.
          if (next === 'read') {
            settle(noticeHash(saved.announcement_id));
            window.location.hash = noticeHash(saved.announcement_id);
          } else if (draft.announcement_id === undefined) {
            settle(noticeEditHash(saved.announcement_id));
            replaceHash(noticeEditHash(saved.announcement_id));
          }
        },
      },
    );
  };

  const leave =
    draft.announcement_id === undefined ? '#/notices' : noticeHash(draft.announcement_id);
  const cancel = () => {
    if (!dirty || window.confirm(t('Leave without saving? What you changed here will be lost.'))) {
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
          {/* Posting is a separate ACT from saving: posting is what reaches
              Discord, and a notice typed in two sittings must not announce
              itself twice or announce half of itself. */}
          {live ? (
            <>
              <button disabled={save.isPending} onClick={() => commit(false, 'stay')} type="button">
                {t('Unpublish')}
              </button>
              <button
                className="primary"
                disabled={!canSave}
                onClick={() => commit(true, 'read')}
                type="button"
              >
                {save.isPending ? t('Saving…') : t('Save changes')}
              </button>
            </>
          ) : (
            <>
              <button disabled={!canSave} onClick={() => commit(false, 'stay')} type="button">
                {save.isPending ? t('Saving…') : t('Save draft')}
              </button>
              <button
                className="primary"
                disabled={!canSave}
                onClick={() => commit(true, 'read')}
                title={t('On the board, and posted to Discord')}
                type="button"
              >
                {t('Post notice')}
              </button>
            </>
          )}
        </>
      }
      backHref={leave}
      backLabel={draft.announcement_id === undefined ? t('All notices') : t('Back to the notice')}
      dirty={dirty}
      error={save.error?.message ?? pushError}
      heading={draft.announcement_id === undefined ? t('New notice') : t('Editing')}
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
            {/* The same editor as guides, so the toolbar means the same thing on
                both boards and the body renders through the same safe subset. */}
            <MarkupEditor
              id={`${formId}-body`}
              onChange={(body) => setDraft({ ...draft, body })}
              rows={14}
              value={draft.body}
            />
          </div>
        </>
      }
      notice={
        <PostHomeNotice
          home={home}
          onMove={() => {
            home.moveHere();
            setDraft({ ...draft, category_id: null, channels: [] });
          }}
        />
      }
      onShortcutSave={() => canSave && commit(live, 'stay')}
      savedAt={savedAt}
      side={
        <>
          <EditorSide title={t('Filing')}>
            <CategoryPicker
              board="notices"
              mayManage={isAdmin}
              onChange={(category_id) => setDraft({ ...draft, category_id })}
              value={draft.category_id}
            />
            <div className="field">
              <label htmlFor={`${formId}-vis`}>{t('Who sees it')}</label>
              <Select
                id={`${formId}-vis`}
                onChange={(chosen) =>
                  setDraft({ ...draft, visibility: chosen as NoticeDraft['visibility'] })
                }
                value={draft.visibility}
              >
                <option value="member">{t('Alliance only')}</option>
                <option value="public">{t('Anyone')}</option>
              </Select>
            </div>
            <div className="field-checks">
              <label>
                <input
                  checked={draft.pinned}
                  onChange={(event) => setDraft({ ...draft, pinned: event.target.checked })}
                  type="checkbox"
                />
                {t('Pin it — pinned notices are the only ones the landing screen shows')}
              </label>
            </div>
          </EditorSide>
          {/* Both dates are optional. A notice with neither is a standing one,
              which is the common case and should not require picking a date. */}
          <EditorSide title={t('When')}>
            <div className="field">
              <label htmlFor={`${formId}-from`}>{t('From (UTC)')}</label>
              <input
                id={`${formId}-from`}
                onChange={(event) => setDraft({ ...draft, starts_at: event.target.value })}
                type="datetime-local"
                value={draft.starts_at}
              />
            </div>
            <div className="field">
              <label htmlFor={`${formId}-to`}>{t('To (UTC)')}</label>
              <input
                id={`${formId}-to`}
                onChange={(event) => setDraft({ ...draft, ends_at: event.target.value })}
                type="datetime-local"
                value={draft.ends_at}
              />
            </div>
            <p className="subtle">
              {t(
                'Leave the dates empty for a standing notice. Times are UTC, the same clock the game week resets on.',
              )}
            </p>
          </EditorSide>
          <EditorSide title={t('Discord')}>
            <ChannelField
              fallbackLabel={t('Default for notices')}
              id={`${formId}-channel`}
              onChange={(channels) => setDraft({ ...draft, channels })}
              value={draft.channels}
            />
          </EditorSide>
          <PushPostField onChange={setPush} value={push} />
          {!live && (
            <p className="subtle">
              {t(
                'A draft is visible only to people who may post a notice. Posting puts it on the board and in Discord.',
              )}
            </p>
          )}
        </>
      }
      // Its lists are those of the alliance on screen.
      sideLocked={home.viewing !== null}
      state={live ? 'published' : 'draft'}
    />
  );
}
