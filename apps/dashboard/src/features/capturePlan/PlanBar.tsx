// The planners' bar: which plan is open, and creating, copying, publishing,
// deleting and restoring one.

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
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
}: {
  /** Deleted ones included. */
  plans: readonly CapturePlan[];
  /** The plan on screen. */
  plan: CapturePlan | null;
  detail: PlanDetail | null;
  seasons: readonly Season[];
  /** Null goes back to the page's own choice. */
  onChoose: (planId: string | null) => void;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const roster = useAssignableMembers();
  const [name, setName] = useState('');
  const [pickedSeason, setPickedSeason] = useState<number | null>(null);
  const [camp, setCamp] = useState<Camp>(1);
  // The plan a delete was asked for, so choosing another one drops the question.
  const [deleting, setDeleting] = useState<string | null>(null);

  const kept = plans.filter((p) => p.deletedAt === null);
  const deleted = plans.filter((p) => p.deletedAt !== null);

  const now = new Date();
  const offered = defaultSeason(seasons, plans, now);
  // The running or a coming season may be chosen; a finished one may not.
  const choices =
    offered === null
      ? []
      : seasons.filter(
          (s) => s.startsAt !== null && (s.endsAt === null || Date.parse(s.endsAt) > now.getTime()),
        );
  const seasonId = pickedSeason ?? offered?.id ?? null;

  // After a failed write too: a failed copy may still have made a plan.
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['capturePlan'] });
  // Re-read first: the page pins back a plan that its list does not have yet.
  const open = async (planId: string) => {
    await refresh();
    onChoose(planId);
  };
  const create = useMutation({
    mutationFn: (season: number) =>
      createPlan({
        name: name.trim() || t('Capture plan {number}', { number: kept.length + 1 }),
        seasonId: season,
        camp,
      }),
    onSuccess: async (planId) => {
      await open(planId);
      setName('');
    },
    onError: refresh,
  });
  const copy = useMutation({
    mutationFn: (from: { detail: PlanDetail; rosterIds: ReadonlySet<string>; name: string }) =>
      // One departed member would make the save fail.
      copyPlan(
        draftFrom(from.detail.draft, from.rosterIds).draft,
        t('{name} (copy)', { name: from.name }),
      ),
    onSuccess: open,
    onError: refresh,
  });
  const live = useMutation({ mutationFn: makeLive, onSettled: refresh });
  const remove = useMutation({
    mutationFn: deletePlan,
    // Re-read first: choosing again from the old list would pin the deleted plan.
    onSettled: async (_, error) => {
      await refresh();
      if (error) return;
      setDeleting(null);
      onChoose(null);
    },
  });
  const restore = useMutation({
    mutationFn: restorePlan,
    onSuccess: (_, planId) => open(planId),
    onError: refresh,
  });
  const failures = Object.entries({ create, copy, live, remove, restore });

  return (
    <>
      {plan !== null && (
        <>
          <div className="hive-picker">
            <label>
              <span>{t('Plan')}</span>
              <select onChange={(event) => onChoose(event.target.value)} value={plan.planId}>
                {kept.map((p) => (
                  <option key={p.planId} value={p.planId}>
                    {p.name}
                    {p.isLive ? ` · ${t('live')}` : ''}
                  </option>
                ))}
              </select>
            </label>
            <button
              disabled={detail === null || roster.data === undefined || copy.isPending}
              onClick={() => {
                if (detail === null || roster.data === undefined) return;
                const rosterIds = new Set(roster.data.map((m) => m.playerId));
                copy.mutate({ detail, rosterIds, name: plan.name });
              }}
              type="button"
            >
              {t('Copy plan')}
            </button>
            <button
              disabled={plan.isLive || live.isPending}
              onClick={() => live.mutate(plan.planId)}
              type="button"
            >
              {t('Make live')}
            </button>
            {deleting === plan.planId ? (
              <>
                <span>{t('Delete this plan? It can be restored for 30 days.')}</span>
                <button
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(plan.planId)}
                  type="button"
                >
                  {t('Delete')}
                </button>
                <button onClick={() => setDeleting(null)} type="button">
                  {t('Cancel')}
                </button>
              </>
            ) : (
              <button onClick={() => setDeleting(plan.planId)} type="button">
                {t('Delete plan')}
              </button>
            )}
          </div>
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
            if (seasonId !== null) create.mutate(seasonId);
          }}
          type="button"
        >
          {create.isPending ? t('Creating…') : t('Start a new plan')}
        </button>
      </div>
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
                  onClick={() => restore.mutate(p.planId)}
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
