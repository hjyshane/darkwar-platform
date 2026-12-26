// The planners' bar: which plan is open, and creating, copying, publishing,
// deleting and restoring one.

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useRef, useState } from 'react';
import { useT } from '../../lib/i18n';
import type { Season } from '../../lib/seasons';
import { useAssignableMembers } from '../hive/hiveFormations';
import {
  type CapturePlan,
  type PlanDetail,
  copyPlan,
  createPlan,
  defaultSeason,
  deletePlan,
  makeLive,
  openSeasons,
  restorePlan,
} from './data';
import { draftFrom } from './draft';
import { campLabel } from './labels';
import { CAMPS, type Camp } from './sites';

export function PlanBar({
  plans,
  plan,
  detail,
  seasons,
  onChoose,
  unsaved,
  latestEdits,
  gone,
  onRemoving,
}: {
  /** Deleted ones included. */
  plans: readonly CapturePlan[];
  /** The plan on screen. */
  plan: CapturePlan | null;
  detail: PlanDetail | null;
  seasons: readonly Season[];
  /** Null goes back to the page's own choice. */
  onChoose: (planId: string | null) => void;
  /** The open plan has edits that are not saved. */
  unsaved: boolean;
  /** As `unsaved`, but current when a write lands. */
  latestEdits: () => { unsaved: boolean; revision: unknown };
  /** The open plan was deleted by somebody else and only its draft is left. */
  gone: boolean;
  /** The plan being deleted here, so the page does not take it for somebody else's. */
  onRemoving: (planId: string | null) => void;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const roster = useAssignableMembers();
  const [name, setName] = useState('');
  const [pickedSeason, setPickedSeason] = useState<number | null>(null);
  const [camp, setCamp] = useState<Camp>(1);
  // The plan a delete was asked for, so choosing another one drops the question.
  const [deleting, setDeleting] = useState<string | null>(null);
  // What was asked for while the open plan had edits that would be lost.
  const [asked, setAsked] = useState<{ planId: string | null; go: () => void } | null>(null);
  const shownId = useRef<string | null>(null);
  shownId.current = plan?.planId ?? null;
  const ask = (go: () => void) => setAsked({ planId: shownId.current, go });
  const leaving = (go: () => void) => (unsaved ? ask(go) : go());
  // Nothing left to lose, or another plan on screen: the question has gone by.
  if (asked !== null && (!unsaved || asked.planId !== shownId.current)) setAsked(null);

  const kept = plans.filter((p) => p.deletedAt === null);
  const deleted = plans.filter((p) => p.deletedAt !== null);

  const now = new Date();
  const offered = defaultSeason(seasons, plans, now);
  // The running or a coming season may be chosen; a finished one may not.
  const choices = offered === null ? [] : openSeasons(seasons, now);
  const seasonId = pickedSeason ?? offered?.id ?? null;

  // After a failed write too: a failed copy may still have made a plan.
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['capturePlan'] });
  // Re-read first: the page pins back a plan that its list does not have yet.
  // `agreed` is the draft as it was when the write was asked for; anything
  // edited since has not been given up, so it is asked about.
  const open = async (planId: string, agreed: unknown) => {
    await refresh();
    const { unsaved: atRisk, revision } = latestEdits();
    if (atRisk && revision !== agreed && planId !== shownId.current) ask(() => onChoose(planId));
    else onChoose(planId);
  };
  const create = useMutation({
    mutationFn: (from: { season: number; agreed: unknown }) =>
      createPlan({
        name: name.trim() || t('Capture plan {number}', { number: kept.length + 1 }),
        seasonId: from.season,
        camp,
      }),
    onSuccess: async (planId, from) => {
      await open(planId, from.agreed);
      setName('');
    },
    onError: refresh,
  });
  const copy = useMutation({
    mutationFn: (from: {
      detail: PlanDetail;
      rosterIds: ReadonlySet<string>;
      name: string;
      agreed: unknown;
    }) =>
      // One departed member would make the save fail.
      copyPlan(
        draftFrom(from.detail.draft, from.rosterIds).draft,
        t('{name} (copy)', { name: from.name }),
      ),
    onSuccess: (planId, from) => open(planId, from.agreed),
    // The refusal may be about somebody who left since the roster was read.
    onError: () => {
      queryClient.invalidateQueries({ queryKey: ['hive', 'members'] });
      return refresh();
    },
  });
  const live = useMutation({ mutationFn: makeLive, onSettled: refresh });
  const remove = useMutation({
    mutationFn: deletePlan,
    // Re-read first: choosing again from the old list would pin the deleted plan.
    onSettled: async (_, error, planId) => {
      await refresh();
      if (!error) {
        // Another plan may have been opened meanwhile, with a question of its own.
        setDeleting((asking) => (asking === planId ? null : asking));
        if (shownId.current === planId) onChoose(null);
      }
      onRemoving(null);
    },
  });
  const restore = useMutation({
    mutationFn: (from: { planId: string; agreed: unknown }) => restorePlan(from.planId),
    onSuccess: (_, from) => open(from.planId, from.agreed),
    onError: refresh,
  });
  // Publishing sends what is saved, not what is on screen.
  const saveFirst = unsaved && !gone && plan !== null && !plan.isLive;
  const saveFirstId = useId();
  const failures = Object.entries({ create, copy, live, remove, restore });
  const opening = create.isPending || copy.isPending || restore.isPending;

  return (
    <>
      {plan !== null && (
        <>
          <div className="hive-picker">
            <label>
              <span>{t('Plan')}</span>
              <select
                disabled={opening}
                onChange={(event) => {
                  const planId = event.target.value;
                  leaving(() => onChoose(planId));
                }}
                value={plan.planId}
              >
                {(gone ? [plan, ...kept] : kept).map((p) => (
                  <option key={p.planId} value={p.planId}>
                    {p.name}
                    {p.isLive ? ` · ${t('live')}` : ''}
                  </option>
                ))}
              </select>
            </label>
            <button
              disabled={gone || detail === null || roster.data === undefined || copy.isPending}
              onClick={() => {
                if (detail === null || roster.data === undefined) return;
                const rosterIds = new Set(roster.data.map((m) => m.playerId));
                leaving(() => {
                  const agreed = latestEdits().revision;
                  copy.mutate({ detail, rosterIds, name: plan.name, agreed });
                });
              }}
              type="button"
            >
              {t('Copy plan')}
            </button>
            <button
              aria-describedby={saveFirst ? saveFirstId : undefined}
              disabled={gone || plan.isLive || unsaved || live.isPending}
              onClick={() => live.mutate(plan.planId)}
              type="button"
            >
              {t('Make live')}
            </button>
            {deleting === plan.planId ? (
              <>
                <span>{t('Delete this plan? It can be restored for 30 days.')}</span>
                {unsaved && <span>{t('Your unsaved edits will be lost.')}</span>}
                <button
                  disabled={remove.isPending}
                  onClick={() => {
                    onRemoving(plan.planId);
                    remove.mutate(plan.planId);
                  }}
                  type="button"
                >
                  {t('Delete')}
                </button>
                <button onClick={() => setDeleting(null)} type="button">
                  {t('Cancel')}
                </button>
              </>
            ) : (
              <button disabled={gone} onClick={() => setDeleting(plan.planId)} type="button">
                {t('Delete plan')}
              </button>
            )}
          </div>
          {saveFirst && (
            <p className="subtle" id={saveFirstId}>
              {t('Save first to make this plan live.')}
            </p>
          )}
          <p className="subtle">
            {plan.isLive
              ? t('Live — members are reading this plan.')
              : t('Draft — members do not see it.')}{' '}
            {t('Last changed by {name}.', { name: plan.editedByName ?? t('someone') })}
          </p>
        </>
      )}

      <div className="hive-picker">
        <label>
          <span>{t('New plan')}</span>
          <input
            onChange={(event) => setName(event.target.value)}
            placeholder={t('Name (optional)')}
            value={name}
          />
        </label>
        <label>
          <span>{t('Season')}</span>
          <select
            disabled={choices.length === 0}
            onChange={(event) => setPickedSeason(Number(event.target.value))}
            value={seasonId ?? ''}
          >
            {choices.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>{t('Camp')}</span>
          <select onChange={(event) => setCamp(Number(event.target.value) as Camp)} value={camp}>
            {CAMPS.map((c) => (
              <option key={c} value={c}>
                {campLabel(c, t)}
              </option>
            ))}
          </select>
        </label>
        <button
          disabled={seasonId === null || create.isPending}
          onClick={() => {
            if (seasonId === null) return;
            leaving(() => create.mutate({ season: seasonId, agreed: latestEdits().revision }));
          }}
          type="button"
        >
          {create.isPending ? t('Creating…') : t('Start a new plan')}
        </button>
      </div>
      {asked !== null && (
        <div className="hive-picker">
          <span>{t('Leave without saving? What you changed here will be lost.')}</span>
          <button
            onClick={() => {
              setAsked(null);
              asked.go();
            }}
            type="button"
          >
            {t('Discard changes')}
          </button>
          <button onClick={() => setAsked(null)} type="button">
            {t('Cancel')}
          </button>
        </div>
      )}
      {offered === null && (
        <p className="note">{t('Add the next season with its start date in Settings first.')}</p>
      )}
      {roster.error && (
        <p className="error">
          {t('Could not load the members: {error}', { error: roster.error.message })}
        </p>
      )}
      {failures.map(([action, { error }]) =>
        error === null ? null : (
          <p className="error" key={action}>
            {error.message}
          </p>
        ),
      )}

      {deleted.length > 0 && (
        <details className="hive-new">
          <summary>{t('Recently deleted ({count})', { count: deleted.length })}</summary>
          <ul className="capture-deleted">
            {deleted.map((p) => (
              <li key={p.planId}>
                {p.name}{' '}
                <button
                  disabled={restore.isPending}
                  onClick={() => {
                    const go = () =>
                      restore.mutate({ planId: p.planId, agreed: latestEdits().revision });
                    // Restoring the open plan keeps its draft.
                    if (p.planId === plan?.planId) go();
                    else leaving(go);
                  }}
                  type="button"
                >
                  {t('Restore')}
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
