// The look-around's plans must be what they claim: a thin or broken fixture
// makes a working screen look broken.
import { describe, expect, it } from 'vitest';
import { checkPlan } from '../features/capturePlan/checks';
import type { PlanDetail } from '../features/capturePlan/data';
import { stepsFor } from '../features/capturePlan/draft';
import { SITES } from '../features/capturePlan/sites';
import { CAPTURE_PLAN_FIXTURES, CAPTURE_SEASON } from './capturePlanFixtures';
import { SESSION } from './fixtures';

function detail(planId: string): PlanDetail {
  const found = CAPTURE_PLAN_FIXTURES.find(([key]) => key[2] === planId);
  return found?.[1] as PlanDetail;
}

function problems(planId: string): number[] {
  const { draft } = detail(planId);
  const verdicts = checkPlan({
    sites: SITES,
    camp: draft.camp,
    startsAt: CAPTURE_SEASON.startsAt,
    steps: draft.steps,
  });
  return [...verdicts].filter(([, v]) => v.level === 'problem').map(([siteId]) => siteId);
}

describe('capture plan fixtures', () => {
  it('has a live plan that passes the checks', () => {
    expect(problems('capture-live')).toEqual([]);
  });

  it('has a live plan that fills the screens', () => {
    const { steps } = detail('capture-live').draft;
    expect(steps.length).toBeGreaterThanOrEqual(25);
    expect(steps.filter((s) => s.takenBy === 'ally')).toHaveLength(2);
    expect(new Set(steps.flatMap((s) => s.groups))).toEqual(new Set(['A', 'B', 'C', 'D']));
    expect(steps.some((s) => s.people.length > 0)).toBe(true);
    expect(steps.map((s) => s.day)).toEqual(steps.map((s) => s.day).sort((a, b) => a - b));
  });

  it('gives the signed-in character steps of their own', () => {
    const { draft } = detail('capture-live');
    expect(stepsFor(draft, SESSION.playerId ?? '').length).toBeGreaterThan(3);
  });

  it('has a draft with problems', () => {
    expect(problems('capture-draft').length).toBeGreaterThan(0);
  });
});
