// The reader's typed siege and merchant plans, as My account lists them beside
// Planner plans: a link that opens each on its page, and Delete behind a second
// click.

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useDateFormat } from '../../lib/dates';
import { rich, useT } from '../../lib/i18n';
import {
  PERSONAL_PLANS_KEY,
  type PersonalKind,
  deletePersonalPlan,
  personalPlanHash,
  usePersonalPlans,
} from './personalPlans';

const DATE_FORMAT = { dateStyle: 'medium', timeZone: 'UTC' } as const;

export function SavedPersonalPlans() {
  const t = useT();
  const plans = usePersonalPlans();
  return (
    <>
      <h3>{t('Siege calculator and Merchant builder')}</h3>
      {plans.isPending && <p className="empty loading">{t('Loading…')}</p>}
      {plans.isError && (
        <p className="error" role="alert">
          {t('Could not load plans: {message}', { message: plans.error.message })}
        </p>
      )}
      {plans.data?.length === 0 && (
        <p className="empty">
          {rich(
            t(
              'No saved plan yet. Type your own numbers in the {siege} or your own team in the {merchant}.',
            ),
            {
              siege: <a href="#/siege-sim">{t('Siege simulator')}</a>,
              merchant: <a href="#/merchant-builder">{t('Merchant builder')}</a>,
            },
          )}
        </p>
      )}
      {plans.data !== undefined && plans.data.length > 0 && <List plans={plans.data} />}
    </>
  );
}

function List({ plans }: { plans: NonNullable<ReturnType<typeof usePersonalPlans>['data']> }) {
  const t = useT();
  const day = useDateFormat(DATE_FORMAT);
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState<string | null>(null);
  const remove = useMutation({
    mutationFn: deletePersonalPlan,
    onSuccess: async () => {
      setAsking(null);
      await queryClient.invalidateQueries({ queryKey: PERSONAL_PLANS_KEY });
    },
  });
  const pageOf = (kind: PersonalKind) => (kind === 'siege' ? t('Siege') : t('Merchant builder'));
  return (
    <ul className="board-list saved-plans">
      {plans.map((plan) => (
        <li key={plan.planId}>
          <a href={personalPlanHash(plan.kind, plan.planId)}>{plan.name}</a>
          <div className="post-meta">
            <span className="post-tag">{pageOf(plan.kind)}</span>
            {plan.accountName !== '' && <span className="post-tag">{plan.accountName}</span>}
            <time dateTime={plan.updatedAt}>
              {t('saved {date}', { date: day.format(new Date(plan.updatedAt)) })}
            </time>
          </div>
          <div className="row saved-plan-actions">
            {asking === plan.planId ? (
              <>
                <button
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(plan.planId)}
                  type="button"
                >
                  {remove.isPending ? t('Deleting…') : t('Yes, delete it')}
                </button>
                <button onClick={() => setAsking(null)} type="button">
                  {t('Keep it')}
                </button>
              </>
            ) : (
              <button
                aria-label={t('Delete {name}', { name: plan.name })}
                onClick={() => setAsking(plan.planId)}
                type="button"
              >
                {t('Delete')}
              </button>
            )}
          </div>
          {remove.isError && asking === plan.planId && (
            <p className="error" role="alert">
              {t('Could not delete it: {message}', { message: remove.error.message })}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}
