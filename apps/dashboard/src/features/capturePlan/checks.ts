/** Which steps of a capture plan work, and why the others do not.
 *
 * Spec §5. Reasons come back as data; the screen words them.
 */
import { weekdayOf } from './days';
import { type Camp, type Site, type SiteMap, baseArea, isPlannable } from './sites';

export type Group = 'A' | 'B' | 'C' | 'D';

export interface Step {
  siteId: number;
  day: number;
  takenBy: 'us' | 'ally';
  groups: readonly Group[];
  people: readonly string[];
}

export type Verdict =
  | { level: 'ok' }
  | { level: 'warning'; reason: 'same-day'; siteId: number }
  | { level: 'problem'; reason: 'not-open' | 'pass-closed'; day: number }
  | {
      level: 'problem';
      reason:
        | 'not-thursday'
        | 'no-route'
        | 'first-capture'
        | 'no-link'
        | 'over-limit'
        | 'unknown-site';
    };

export interface CheckInput {
  sites: SiteMap;
  camp: Camp;
  startsAt: string | null;
  steps: readonly Step[];
}

export const OUTPOSTS_PER_DAY = 3;
/** Fortresses and Altars together. Unknown, so not judged until it is set. */
export const FORTRESSES_PER_DAY: number | null = null;

const THURSDAY = 4;
const OK: Verdict = { level: 'ok' };

interface Context {
  input: CheckInput;
  /** Passes every camp may use. A camp pass lists one site, so it links nothing. */
  passes: readonly Site[];
  /** The first day each reachable area can be entered. */
  entry: ReadonlyMap<number, number>;
}

/** Land of the camp by site id, in the order it was taken. */
type Held = Map<number, { day: number; takenBy: Step['takenBy'] }>;

function sharedPasses(sites: SiteMap): Site[] {
  return [...sites.values()].filter(
    (site) => site.kind === 'pass' && site.camp === null && site.near.length === 2,
  );
}

/** The smallest possible "latest pass" over all routes from the base area. */
function entryDays(sites: SiteMap, passes: readonly Site[], camp: Camp): Map<number, number> {
  const entry = new Map([[baseArea(sites, camp), 1]]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const pass of passes) {
      const [a, b] = pass.near.map((id) => sites.get(id)?.area ?? null);
      for (const [from, to] of [
        [a, b],
        [b, a],
      ]) {
        if (from == null || to == null) continue;
        const day = Math.max(entry.get(from) ?? Number.POSITIVE_INFINITY, pass.opens);
        if (day < (entry.get(to) ?? Number.POSITIVE_INFINITY)) {
          entry.set(to, day);
          changed = true;
        }
      }
    }
  }
  return entry;
}

function contextOf(input: CheckInput): Context {
  const passes = sharedPasses(input.sites);
  return { input, passes, entry: entryDays(input.sites, passes, input.camp) };
}

function plannableSite(sites: SiteMap, id: number): Site | null {
  const site = sites.get(id);
  return site && isPlannable(site) ? site : null;
}

/** A pass lets a camp through once it has opened, if it is everybody's or the camp's own. */
export function passOpen(pass: Pick<Site, 'camp' | 'opens'>, camp: Camp, day: number): boolean {
  return pass.opens <= day && (pass.camp === null || pass.camp === camp);
}

/** The sites next to one on a day, open passes included. */
function linksOf({ input, passes }: Context, site: Site, day: number): Set<number> {
  const through = passes
    .filter((pass) => passOpen(pass, input.camp, day) && pass.near.includes(site.id))
    .flatMap((pass) => pass.near);
  const links = new Set([...site.near, ...through]);
  links.delete(site.id);
  return links;
}

/** What stops a site on a day whatever the camp holds. */
function barrier({ input, entry }: Context, site: Site, day: number): Verdict | null {
  if (day < site.opens) return { level: 'problem', reason: 'not-open', day: site.opens };
  if (site.kind === 'altar' && weekdayOf(input.startsAt, day) !== THURSDAY) {
    return { level: 'problem', reason: 'not-thursday' };
  }
  const entered = site.area === null ? undefined : entry.get(site.area);
  if (entered === undefined) return { level: 'problem', reason: 'no-route' };
  if (day < entered) return { level: 'problem', reason: 'pass-closed', day: entered };
  return null;
}

/** Whether our camp can take a site on a day, the daily limits aside. */
function reach(context: Context, site: Site, day: number, held: Held): Verdict {
  const blocked = barrier(context, site, day);
  if (blocked) return blocked;
  const started = [...held.values()].some((land) => land.day < day || land.takenBy === 'us');
  if (!started) {
    const first = site.camp === context.input.camp && site.kind === 'outpost' && site.level === 1;
    return first ? OK : { level: 'problem', reason: 'first-capture' };
  }
  const links = linksOf(context, site, day);
  const linked = [...held].filter(([id]) => links.has(id));
  if (linked.some(([, land]) => land.day < day)) return OK;
  const sameDay = linked[0];
  return sameDay
    ? { level: 'warning', reason: 'same-day', siteId: sameDay[0] }
    : { level: 'problem', reason: 'no-link' };
}

/** Days in order; within a day the allied marks, then ours in list order. */
function inOrder(steps: readonly Step[]): Step[] {
  const rank = (step: Step): number => (step.takenBy === 'ally' ? 0 : 1);
  return [...steps].sort((a, b) => a.day - b.day || rank(a) - rank(b));
}

function walk(context: Context, steps: readonly Step[]) {
  const verdicts = new Map<number, Verdict>();
  const held: Held = new Map();
  const taken = new Map<string, number>();

  /** One of our steps: judged, then counted against its day's limit. */
  const judge = (step: Step, site: Site): Verdict => {
    const verdict = reach(context, site, step.day, held);
    if (verdict.level === 'problem') return verdict;
    const outpost = site.kind === 'outpost';
    const key = `${step.day}:${outpost}`;
    const count = (taken.get(key) ?? 0) + 1;
    taken.set(key, count);
    const limit = outpost ? OUTPOSTS_PER_DAY : FORTRESSES_PER_DAY;
    return limit !== null && count > limit ? { level: 'problem', reason: 'over-limit' } : verdict;
  };

  for (const step of inOrder(steps)) {
    const site = plannableSite(context.input.sites, step.siteId);
    // A site that is not on the map is flagged, whoever takes it. Otherwise an
    // allied mark is trusted: we do not plan the ally's route.
    const verdict: Verdict = !site
      ? { level: 'problem', reason: 'unknown-site' }
      : step.takenBy === 'ally'
        ? OK
        : judge(step, site);
    if (site && verdict.level !== 'problem') {
      held.set(site.id, { day: step.day, takenBy: step.takenBy });
    }
    verdicts.set(step.siteId, verdict);
  }
  return { verdicts, held };
}

/** One verdict per step, by site id. */
export function checkPlan(input: CheckInput): ReadonlyMap<number, Verdict> {
  return walk(contextOf(input), input.steps).verdicts;
}

/** Sites next to what is held before a day and not yet planned by then. */
export function attackableOn(input: CheckInput, day: number): ReadonlySet<number> {
  const context = contextOf(input);
  const { held } = walk(
    context,
    input.steps.filter((step) => step.day < day),
  );
  const planned = new Set(input.steps.filter((step) => step.day <= day).map((step) => step.siteId));
  const open = [...input.sites.values()].filter(
    (site) =>
      isPlannable(site) &&
      !planned.has(site.id) &&
      reach(context, site, day, held).level !== 'problem',
  );
  return new Set(open.map((site) => site.id));
}

/** Our planned steps of a day, whatever their verdict; altars count as fortresses. */
export function dayCounts(
  input: CheckInput,
  day: number,
): { outposts: number; fortresses: number } {
  const kinds = input.steps
    .filter((step) => step.day === day && step.takenBy === 'us')
    .map((step) => plannableSite(input.sites, step.siteId)?.kind);
  return {
    outposts: kinds.filter((kind) => kind === 'outpost').length,
    fortresses: kinds.filter((kind) => kind === 'fortress' || kind === 'altar').length,
  };
}
