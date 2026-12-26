/** Edits to an unsaved capture plan. Each returns a new draft.
 *
 * A site appears once in a draft, a group once in a step, a person once in a
 * step; `checks.ts` and `save_capture_plan` rely on it.
 */
import type { Group, Step } from './checks';
import { PLAN_DAYS } from './days';
import type { Camp } from './sites';

export interface Draft {
  name: string;
  seasonId: number;
  camp: Camp;
  /** Always sorted by day; order within a day is the capture order. */
  steps: readonly Step[];
  groupOf: ReadonlyMap<string, Group>;
}

/** One element of `p_steps` in `save_capture_plan`. */
export type SavedStep = {
  day: number;
  site_id: number;
  taken_by: Step['takenBy'];
  groups: Group[];
  people: string[];
};

const GROUPS: readonly Group[] = ['A', 'B', 'C', 'D'];

/** A saved plan as loaded, without the players who have left the roster; with
 * nobody to drop, `saved` itself, so what is keyed on its arrays stays valid. */
export function draftFrom<T extends Pick<Draft, 'steps' | 'groupOf'>>(
  saved: T,
  rosterIds: ReadonlySet<string> | null,
): { draft: T; dropped: string[] } {
  const dropped = new Set<string>();
  const stays = (playerId: string): boolean => {
    // An unread or empty roster is unknown, not an alliance with nobody in it.
    if (!rosterIds?.size || rosterIds.has(playerId)) return true;
    dropped.add(playerId);
    return false;
  };
  const steps = saved.steps.map((step) => ({ ...step, people: step.people.filter(stays) }));
  const groupOf = new Map([...saved.groupOf].filter(([playerId]) => stays(playerId)));
  if (dropped.size === 0) return { draft: saved, dropped: [] };
  return { draft: { ...saved, steps, groupOf }, dropped: [...dropped] };
}

/** The steps with one put last in its day. */
function placeLast(steps: readonly Step[], step: Step): Step[] {
  const later = steps.findIndex((other) => other.day > step.day);
  const at = later === -1 ? steps.length : later;
  return [...steps.slice(0, at), step, ...steps.slice(at)];
}

export function removeStep(d: Draft, siteId: number): Draft {
  return { ...d, steps: d.steps.filter((step) => step.siteId !== siteId) };
}

function changeStep(d: Draft, siteId: number, change: (step: Step) => Step): Draft {
  return { ...d, steps: d.steps.map((step) => (step.siteId === siteId ? change(step) : step)) };
}

/** A tap on the map with a day and a brush chosen. */
export function tapSite(d: Draft, siteId: number, day: number, takenBy: Step['takenBy']): Draft {
  const old = d.steps.find((step) => step.siteId === siteId);
  if (old?.day === day && old.takenBy === takenBy) return removeStep(d, siteId);
  // An ally's step has no groups and no people.
  const kept = old && takenBy === 'us' ? old : { groups: [], people: [] };
  const next: Step = { siteId, day, takenBy, groups: kept.groups, people: kept.people };
  if (old?.day === day) return changeStep(d, siteId, () => next);
  return { ...d, steps: placeLast(removeStep(d, siteId).steps, next) };
}

export function shiftDay(d: Draft, siteId: number, by: -1 | 1): Draft {
  const old = d.steps.find((step) => step.siteId === siteId);
  const day = (old?.day ?? 0) + by;
  if (!old || day < 1 || day > PLAN_DAYS) return { ...d };
  return { ...d, steps: placeLast(removeStep(d, siteId).steps, { ...old, day }) };
}

/** Swaps a step with its neighbour in the same day. */
export function moveStep(d: Draft, siteId: number, by: -1 | 1): Draft {
  const from = d.steps.findIndex((step) => step.siteId === siteId);
  const step = d.steps[from];
  const other = d.steps[from + by];
  if (!step || !other || other.day !== step.day) return { ...d };
  const steps = [...d.steps];
  steps[from] = other;
  steps[from + by] = step;
  return { ...d, steps };
}

/** An edit of who goes; an ally's step takes nobody. */
function changeOurs(d: Draft, siteId: number, change: (step: Step) => Partial<Step>): Draft {
  return changeStep(d, siteId, (step) =>
    step.takenBy === 'us' ? { ...step, ...change(step) } : step,
  );
}

export function toggleGroup(d: Draft, siteId: number, group: Group): Draft {
  return changeOurs(d, siteId, ({ groups }) => ({
    groups: GROUPS.filter((g) => groups.includes(g) !== (g === group)),
  }));
}

export function addPerson(d: Draft, siteId: number, playerId: string): Draft {
  return changeOurs(d, siteId, ({ people }) => ({
    people: people.includes(playerId) ? people : [...people, playerId],
  }));
}

export function removePerson(d: Draft, siteId: number, playerId: string): Draft {
  return changeOurs(d, siteId, ({ people }) => ({
    people: people.filter((id) => id !== playerId),
  }));
}

export function setGroup(d: Draft, playerId: string, group: Group | null): Draft {
  const groupOf = new Map(d.groupOf);
  if (group === null) groupOf.delete(playerId);
  else groupOf.set(playerId, group);
  return { ...d, groupOf };
}

/** What a save would change: step order counts, the order of who goes does not. */
function contentOf(d: Draft): string {
  const steps = d.steps.map((step) => [
    step.siteId,
    step.day,
    step.takenBy,
    [...step.groups].sort(),
    [...step.people].sort(),
  ]);
  return JSON.stringify([d.name, d.seasonId, d.camp, steps, [...d.groupOf].sort()]);
}

export function isUnsaved(draft: Draft, saved: Draft): boolean {
  return contentOf(draft) !== contentOf(saved);
}

/** The draft as `save_capture_plan` takes it. */
export function payloadOf(d: Draft): {
  steps: SavedStep[];
  members: { player_id: string; group: Group }[];
} {
  return {
    steps: d.steps.map((step) => ({
      day: step.day,
      site_id: step.siteId,
      taken_by: step.takenBy,
      groups: [...step.groups],
      people: [...step.people],
    })),
    members: [...d.groupOf].map(([player_id, group]) => ({ player_id, group })),
  };
}

/** Our steps a player goes to, through their group or by name. */
export function stepsFor(d: Draft, playerId: string): Step[] {
  const group = d.groupOf.get(playerId);
  return d.steps.filter(
    (step) =>
      step.takenBy === 'us' &&
      ((group !== undefined && step.groups.includes(group)) || step.people.includes(playerId)),
  );
}
