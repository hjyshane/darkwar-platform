import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useState } from 'react';
import { ChannelField } from '../../components/ChannelField';
import { MarkupEditor, TitleField } from '../../components/MarkupEditor';
import { useT } from '../../lib/i18n';
import { isAllowed, usePermissions } from '../../lib/permissions';
import { guideEditHash, guideHash } from '../../lib/route';
import { supabase } from '../../lib/supabase';
import { replaceHash } from '../../lib/useHash';
import { useLeaveGuard } from '../../lib/useLeaveGuard';
import { useSession } from '../../lib/useSession';
import { CategoryPicker, EditorSide, PostEditorFrame } from '../board/PostEditorFrame';
import { PostHomeNotice, usePostHome } from '../board/PostHome';
import { PushPostField } from '../messages/PushPostField';
import { pushPost } from '../messages/data';

/** Writing a guide, on its own page (`#/guides/new`, `#/guides/<id>/edit`).
 *
 * It used to open under the board, or under the published guide on the guide's
 * own page — so editing showed the guide, then the form, then the form's
 * preview: three copies of the same words on one screen. The editor has the
 * screen to itself now, and the post page is for reading.
 */
export interface Draft {
  guide_id?: string;
  /** Empty means the channel set for guides in settings (0127, 0133). */
  channels: string[];
  title: string;
  body: string;
  /** A `post_categories` row (0382), or null for none. */
  category_id: string | null;
  pinned: boolean;
  /** Carried so re-saving a published guide keeps its original date rather than
   * moving it to today and jumping it back up the board. Null is a draft. */
  published_at: string | null;
}

export const EMPTY_GUIDE: Draft = {
  title: '',
  channels: [],
  body: '',
  category_id: null,
  pinned: false,
  published_at: null,
};

/** Save or create, and say which guide it was. `publish` decides whether the
 * stored version is live; a guide already live keeps its date (0078). */
export function useSaveGuide() {
  const t = useT();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      draft,
      publish,
      allianceId,
    }: {
      draft: Draft;
      publish: boolean;
      /** Where a new post goes (usePostHome); null leaves it to the database. */
      allianceId: string | null;
    }) => {
      const row = {
        title: draft.title.trim(),
        body: draft.body,
        category_id: draft.category_id,
        pinned: draft.pinned,
        channels: draft.channels.length === 0 ? null : draft.channels,
        published_at: publish ? (draft.published_at ?? new Date().toISOString()) : null,
      };
      if (draft.guide_id === undefined) {
        const { data, error } = await supabase
          .from('guides')
          // Named, not left to the header of the moment: the database refuses a
          // row for an alliance other than the one on screen (0194).
          .insert({ ...row, alliance_id: allianceId ?? undefined })
          .select('guide_id')
          .single();
        if (error) {
          throw new Error(error.message);
        }
        return { ...draft, guide_id: data.guide_id, published_at: row.published_at };
      }
      const { data, error } = await supabase
        .from('guides')
        .update(row)
        .eq('guide_id', draft.guide_id)
        .select('guide_id')
        .maybeSingle();
      if (error) {
        throw new Error(error.message);
      }
      // A row the caller cannot see (0194), or one deleted since, is no error:
      // it is zero rows changed, and the words would be stored nowhere.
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
      void queryClient.invalidateQueries({ queryKey: ['board', 'guides'] });
      void queryClient.invalidateQueries({ queryKey: ['post', 'guides'] });
      void queryClient.invalidateQueries({ queryKey: ['overview-guides'] });
      queryClient.setQueryData(['guide-editable', saved.guide_id], saved);
    },
  });
}

/** The stored guide, as a draft to edit. */
function useEditableGuide(guideId: string | null, enabled: boolean) {
  return useQuery({
    queryKey: ['guide-editable', guideId],
    enabled: enabled && guideId !== null,
    // Never trust a cached copy to be what is stored: see the sync below.
    refetchOnMount: 'always',
    queryFn: async (): Promise<Draft | null> => {
      const { data, error } = await supabase
        .from('guides')
        .select('guide_id, title, body, category_id, pinned, published_at, channels')
        .eq('guide_id', guideId ?? '')
        .maybeSingle();
      if (error) {
        throw new Error(error.message);
      }
      if (data === null) {
        return null;
      }
      return {
        guide_id: data.guide_id,
        title: data.title,
        body: data.body,
        category_id: data.category_id,
        pinned: data.pinned,
        // Carried so editing an unrelated field does not blank the routing.
        channels: data.channels ?? [],
        published_at: data.published_at,
      };
    },
  });
}

/** Equal as values. Key order differs between a loaded row and a saved draft,
 * so plain JSON.stringify would call two identical drafts different. */
const same = (a: Draft, b: Draft) =>
  JSON.stringify(a, Object.keys(a).sort()) === JSON.stringify(b, Object.keys(b).sort());

export function GuideEditPage({ guideId }: { guideId: string | null }) {
  const t = useT();
  const formId = useId();
  const { data: session } = useSession();
  const { data: permissions } = usePermissions();
  const mayWrite = isAllowed(permissions?.grants, session?.role, 'guide.write');
  const mayEdit = isAllowed(permissions?.grants, session?.role, 'guide.edit');
  const stored = useEditableGuide(guideId, mayEdit);
  const save = useSaveGuide();

  // The draft being typed, and the version last loaded or saved — the
  // difference between them is "unsaved changes".
  const [draft, setDraft] = useState<Draft | null>(guideId === null ? EMPTY_GUIDE : null);
  const [base, setBase] = useState<Draft | null>(guideId === null ? EMPTY_GUIDE : null);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  // Asked for afresh each time: a tick is about this save, not about the post.
  const [push, setPush] = useState(false);
  const [pushError, setPushError] = useState<string | null>(null);

  // The draft follows the stored guide while nothing has been typed: opening the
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
  const home = usePostHome(draft !== null && draft.guide_id === undefined, dirty);

  // Undecided until both have loaded: refusing first and then opening the
  // editor a beat later reads as having loaded wrong.
  if (session === undefined || permissions === undefined) {
    return (
      <main>
        <p className="empty loading">{t('Loading…')}</p>
      </main>
    );
  }
  if (!(guideId === null ? mayWrite : mayEdit)) {
    return (
      <main>
        <p className="empty">{t('Writing guides needs the guide capability. An officer can.')}</p>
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

  /** Save, then either stay (a draft being worked on) or go and read it. */
  const commit = (publish: boolean, then: 'stay' | 'read') => {
    setPushError(null);
    save.mutate(
      { draft, publish, allianceId: home.allianceId },
      {
        onSuccess: async (saved) => {
          setDraft(saved);
          setBase(saved);
          setSavedAt(new Date());
          if (saved.guide_id === undefined) return;
          let next = then;
          if (push && publish && then === 'read') {
            // The post is up either way; staying here is how the writer sees
            // that the push is what failed, and can try it again.
            try {
              await pushPost('guides', saved.guide_id);
              setPush(false);
            } catch (e) {
              setPushError(t('Saved, but not pushed: {error}', { error: (e as Error).message }));
              next = 'stay';
            }
          }
          // Saved, so these moves need no question.
          if (next === 'read') {
            settle(guideHash(saved.guide_id));
            window.location.hash = guideHash(saved.guide_id);
          } else if (draft.guide_id === undefined) {
            // A new guide now has an address of its own. Replaced, not pushed:
            // Back from here should leave the editor, not reopen a blank one.
            settle(guideEditHash(saved.guide_id));
            replaceHash(guideEditHash(saved.guide_id));
          }
        },
      },
    );
  };

  const leave = draft.guide_id === undefined ? '#/guides' : guideHash(draft.guide_id);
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
          {/* Publishing is a separate ACT from saving, because publishing is
              what posts to Discord: a guide written over two evenings must not
              announce itself twice, or announce half of itself. The button
              says which of the two you are doing. */}
          {live ? (
            <>
              {/* Back to a draft. Not a delete — the guide keeps its address and
                  its text, and stops being on the board. Discord keeps whatever
                  it was already told; nothing here can unsay that. */}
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
                title={t('Visible to the alliance, and posted to Discord')}
                type="button"
              >
                {t('Publish')}
              </button>
            </>
          )}
        </>
      }
      backHref={leave}
      backLabel={draft.guide_id === undefined ? t('All guides') : t('Back to the guide')}
      dirty={dirty}
      error={save.error?.message ?? pushError}
      heading={draft.guide_id === undefined ? t('New guide') : t('Editing')}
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
              board="guides"
              mayManage={mayEdit}
              onChange={(category_id) => setDraft({ ...draft, category_id })}
              value={draft.category_id}
            />
            <div className="field-checks">
              <label>
                <input
                  checked={draft.pinned}
                  onChange={(event) => setDraft({ ...draft, pinned: event.target.checked })}
                  type="checkbox"
                />
                {t('Pin to the top of every page')}
              </label>
            </div>
          </EditorSide>
          <EditorSide title={t('Discord')}>
            <ChannelField
              fallbackLabel={t('Default for guides')}
              id={`${formId}-channel`}
              onChange={(channels) => setDraft({ ...draft, channels })}
              value={draft.channels}
            />
          </EditorSide>
          <PushPostField onChange={setPush} value={push} />
          {!live && (
            <p className="subtle">
              {t(
                'A draft is visible only to people who may write guides. Publishing posts it to Discord.',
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
