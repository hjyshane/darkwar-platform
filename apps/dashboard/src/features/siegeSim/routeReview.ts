import {
  type Evaluation,
  type Member,
  PHASES,
  type Phase,
  type Plan,
  type PlanEntry,
  type Squad,
} from './model';

export interface RouteIssue {
  owner: Member;
  squad: Squad;
  index: number;
  missing: Phase[];
  lateSeconds: number | null;
  changed: boolean;
  focus: Phase;
}

function hasPosition(member: Member | undefined) {
  return member?.pos != null && Number.isSafeInteger(member.pos) && member.pos > 0;
}

function recall(entry: PlanEntry | undefined) {
  return entry?.A || entry?.B ? (entry.recall ?? null) : null;
}

/** Inspect the plan once, outside the optimizer's hot loop. Count one route
 * per squad and distinct destination, even if it stays for both phases.
 * The comparison keeps assigned squads in place except for unverifiable
 * deployments, which stay home in the affected phases. */
export function reviewRoutes(
  members: readonly Member[],
  plan: Plan,
  evaluation: Evaluation,
  saved: Plan | null = null,
) {
  const byId = new Map(members.map((m) => [m.id, m]));
  const knownPlan: Plan = {};
  const issues = new Map<string, RouteIssue>();
  const changed = new Set<string>();
  let missingRoutes = 0;
  let lateCount = 0;
  for (const owner of members) {
    owner.squads.forEach((squad, index) => {
      const entry = plan[squad.id];
      const previous = saved?.[squad.id];
      const changedPhase = PHASES.find(
        (phase) => (entry?.[phase] ?? null) !== (previous?.[phase] ?? null),
      );
      const modified = changedPhase !== undefined || recall(entry) !== recall(previous);
      if (modified) changed.add(squad.id);
      const missing: Phase[] = [];
      const destinations = new Set<string>();
      if (entry) {
        const known = { ...entry };
        for (const phase of PHASES) {
          const target = entry[phase];
          if (!target) continue;
          const city = byId.get(target);
          if (target === owner.id || city?.gFull == null) continue;
          if (!hasPosition(owner) || !hasPosition(city)) {
            missing.push(phase);
            destinations.add(target);
            known[phase] = null;
          }
        }
        knownPlan[squad.id] = known;
      }
      missingRoutes += destinations.size;
      // A switch may use both a return and an outbound leg. Do not give a
      // precise travel time when either leg silently used distance zero.
      const late = evaluation.members[owner.id]?.switches[squad.id]?.late ?? 0;
      const lateSeconds = missing.length === 0 && late > 0 ? late : null;
      if (lateSeconds !== null) lateCount++;
      if (missing.length > 0 || lateSeconds !== null || modified) {
        issues.set(squad.id, {
          owner,
          squad,
          index,
          missing,
          lateSeconds,
          changed: modified,
          focus: missing[0] ?? (lateSeconds !== null ? 'B' : (changedPhase ?? 'A')),
        });
      }
    });
  }
  return { issues, knownPlan, missingRoutes, lateCount, changed };
}

export type RouteReview = ReturnType<typeof reviewRoutes>;
