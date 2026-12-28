// Save and open typed plans, on the page they belong to (0465). Deleting is in
// My account, as for Planner plans.

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { rich, useT } from '../../lib/i18n';
import { ACCOUNT_PLANS } from '../../lib/route';
import { useHash } from '../../lib/useHash';
import { useLeaveGuard } from '../../lib/useLeaveGuard';
import {
  MAX_PLAN_NAME,
  PERSONAL_PLANS_KEY,
  type PersonalKind,
  type PersonalPlan,
  PlanSaveError,
  personalPlanIdFromHash,
  savePersonalPlan,
  usePersonalPlans,
} from './personalPlans';
import './personalPlans.css';

export function PlanBar({
  kind,
  body,
  clean,
  onOpen,
  staysOpen,
  placeholder,
}: {
  kind: PersonalKind;
  /** What is on screen, as it would be stored. */
  body: object;
  /** What a stored body is once this page has read it. Same text as `body`
   * for the same plan: Postgres hands jsonb back with its keys reordered. */
  clean: (stored: unknown) => object;
  /** Put a stored plan on screen; null starts an empty one. */
  onOpen: (stored: unknown) => void;
  /** The page's own addresses. Declared outside the component. */
  staysOpen: (hash: string) => boolean;
  placeholder: string;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const plans = usePersonalPlans();
  const mine = (plans.data ?? []).filter((plan) => plan.kind === kind);
  const [planId, setPlanId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const now = JSON.stringify(body);
  const [kept, setKept] = useState(now);
  const [keptName, setKeptName] = useState('');
  const dirty = now !== kept || name.trim() !== keptName.trim();
  const question = t('Your unsaved plan will be lost. Go on?');
  useLeaveGuard(dirty, question, staysOpen);

  const save = useMutation({
    mutationFn: async (asNew: boolean) => {
      const sent = body;
      const saved = await savePersonalPlan({
        planId: asNew ? null : planId,
        kind,
        name,
        body: sent,
      });
      return { saved, sent, sentName: name };
    },
    onSuccess: async ({ saved, sent, sentName }) => {
      setPlanId(saved.planId);
      // A name typed while the save was on its way stays, as an unsaved edit.
      setName((typed) => (typed === sentName ? saved.name : typed));
      setKeptName(saved.name);
      setKept(JSON.stringify(sent));
      await queryClient.invalidateQueries({ queryKey: PERSONAL_PLANS_KEY });
    },
    onError: (error) => {
      // Deleted on another device: the next Save makes a new one.
      if (error instanceof PlanSaveError && error.reason === 'gone') setPlanId(null);
    },
  });

  const open = (plan: PersonalPlan | null) => {
    if (dirty && !window.confirm(question)) return;
    onOpen(plan?.body ?? null);
    setKept(JSON.stringify(clean(plan?.body ?? null)));
    setPlanId(plan?.planId ?? null);
    setName(plan?.name ?? '');
    setKeptName(plan?.name ?? '');
    save.reset();
  };

  // The plan the address names, put on the page once, when it arrives; after
  // that the page is the reader's to change.
  const wanted = personalPlanIdFromHash(useHash());
  const [handled, setHandled] = useState<string | null>(null);
  const asked = wanted !== handled ? mine.find((plan) => plan.planId === wanted) : undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `open` is new every render; the plan asked for is what this waits on
  useEffect(() => {
    if (asked === undefined || save.isPending) return;
    setHandled(asked.planId);
    open(asked);
  }, [asked, save.isPending]);

  const reason = save.error instanceof PlanSaveError ? save.error.reason : 'other';
  const named = name.trim() !== '';
  return (
    <div className="plan-bar">
      {mine.length > 0 && (
        <label>
          {t('Saved plans')}
          <select
            // A save still on its way would name the plan it was for, over
            // the one opened meanwhile.
            disabled={save.isPending}
            onChange={(event) =>
              open(mine.find((plan) => plan.planId === event.target.value) ?? null)
            }
            value={planId ?? ''}
          >
            <option value="">{t('A new plan')}</option>
            {mine.map((plan) => (
              <option key={plan.planId} value={plan.planId}>
                {plan.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (named) save.mutate(false);
        }}
      >
        <label>
          {t('Plan name')}
          <input
            maxLength={MAX_PLAN_NAME}
            onChange={(event) => setName(event.target.value)}
            placeholder={placeholder}
            value={name}
          />
        </label>
        <button className="primary" disabled={!named || save.isPending} type="submit">
          {save.isPending ? t('Saving…') : planId === null ? t('Save plan') : t('Save changes')}
        </button>
        {planId !== null && (
          <button
            disabled={!named || save.isPending}
            onClick={() => save.mutate(true)}
            type="button"
          >
            {t('Save as a new plan')}
          </button>
        )}
      </form>
      {save.isSuccess && !dirty && (
        <output className="subtle">
          {rich(t('Saved. It is under {link}.'), {
            link: <a href={ACCOUNT_PLANS}>{t('My account → Plans')}</a>,
          })}
        </output>
      )}
      {save.isError && (
        <p className="error" role="alert">
          {reason === 'gone'
            ? t('That saved plan is not there any more. Save again to keep this as a new one.')
            : reason === 'full'
              ? t('You have 50 saved plans, the most an account can keep. Delete one first.')
              : t('Could not save: {message}', { message: save.error.message })}
        </p>
      )}
      {plans.isError && (
        <p className="note" role="alert">
          {t('Could not load plans: {message}', { message: plans.error.message })}
        </p>
      )}
      {wanted !== null && wanted !== handled && plans.isSuccess && asked === undefined && (
        <p className="error" role="alert">
          {t('That saved plan is not there any more.')}
        </p>
      )}
      <p className="note">{t('Only you can see a saved plan.')}</p>
    </div>
  );
}
