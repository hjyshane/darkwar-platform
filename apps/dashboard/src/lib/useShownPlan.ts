// Which of an alliance's plans an editor shows, for as long as it shows it.
import { useEffect, useState } from 'react';

interface Listed {
  planId: string;
  isLive: boolean;
  deletedAt: string | null;
}

export interface ShownPlan<P extends Listed> {
  /** The plan on screen: the one opened, else the live one, else the first. */
  plan: P | null;
  /** The plans to choose from. */
  kept: P[];
  /** Show this plan. */
  open: (planId: string) => void;
  /** This plan was deleted from here: move on to another. */
  leave: (planId: string) => void;
}

/** The unsaved draft lives in the editor of the plan on screen, so only the
 * person at that screen moves it to another. A plan made live by somebody else
 * does not take its place, and one that somebody else deletes stays, with its
 * `deletedAt` set, to be restored and saved (as `pickFormation` in the hive).
 *
 * `plans` is one list, deleted plans included. */
export function useShownPlan<P extends Listed>(plans: readonly P[]): ShownPlan<P> {
  const [chosen, setChosen] = useState<string | null>(null);
  // The list still has a plan deleted from here until it is read again.
  const [left, setLeft] = useState<string | null>(null);
  if (left !== null && plans.find((p) => p.planId === left)?.deletedAt !== null) {
    setLeft(null);
  }

  const kept = plans.filter((p) => p.deletedAt === null && p.planId !== left);
  const plan =
    plans.find((p) => p.planId === chosen && p.planId !== left) ??
    kept.find((p) => p.isLive) ??
    kept[0] ??
    null;
  const shownId = plan?.planId ?? null;
  useEffect(() => {
    if (shownId !== null && chosen !== shownId) setChosen(shownId);
  }, [chosen, shownId]);

  return {
    plan,
    kept,
    open: setChosen,
    leave: (planId) => {
      setLeft(planId);
      setChosen(null);
    },
  };
}
