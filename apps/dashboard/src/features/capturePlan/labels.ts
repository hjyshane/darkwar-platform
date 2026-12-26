// The words for what the capture plan stores as numbers.

import type { Translate } from '../../lib/i18n';
import type { Step, Verdict } from './checks';
import { launchAt } from './days';
import type { Draft } from './draft';
import type { Camp, Site, SiteMap } from './sites';

/** A camp by number and where its base is on the season map. */
export function campLabel(camp: Camp, t: Translate): string {
  const labels: Record<Camp, string> = {
    1: t('Camp 1 (top left)'),
    2: t('Camp 2 (top middle)'),
    3: t('Camp 3 (right upper)'),
    4: t('Camp 4 (right lower)'),
    5: t('Camp 5 (bottom right)'),
    6: t('Camp 6 (bottom middle)'),
    7: t('Camp 7 (left lower)'),
    8: t('Camp 8 (left upper)'),
  };
  return labels[camp];
}

/** What a site is, such as "Outpost Lv.2". */
export function siteLabel(site: Site, t: Translate): string {
  const { level } = site;
  switch (site.kind) {
    case 'outpost':
      return t('Outpost Lv.{level}', { level });
    case 'fortress':
      return t('Fortress Lv.{level}', { level });
    case 'altar':
      return t('Judgment Altar');
    case 'pass':
      return t('Pass');
    case 'temple':
      return t('Temple');
  }
}

/** Where a site is, as the game writes a coordinate. */
export function siteAt(site: Site): string {
  return `${site.x}:${site.y}`;
}

/** A site by what and where, such as "Outpost Lv.2 26:926". */
export function placeLabel(site: Site | undefined, t: Translate): string {
  return site ? `${siteLabel(site, t)} ${siteAt(site)}` : t('No longer on the map');
}

const WEEKDAY = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' });
const MONTH_DAY = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});

/** "Wed" and "Apr 7" for a plan day; null while the season has no start. */
export function dayDate(
  startsAt: string | null,
  day: number,
): { weekday: string; date: string } | null {
  const at = launchAt(startsAt, day);
  return at && { weekday: WEEKDAY.format(at), date: MONTH_DAY.format(at) };
}

/** "Day 3, Wed Apr 7", or "Day 3" while the season has no start. */
export function dayTitle(startsAt: string | null, day: number, t: Translate): string {
  const on = dayDate(startsAt, day);
  const title = t('Day {day}', { day });
  return on ? `${title}, ${on.weekday} ${on.date}` : title;
}

/** Who a step of ours is for: its groups, then the people named on it. */
export function goingTo(step: Step, nameOf: (playerId: string) => string, t: Translate): string[] {
  return [...step.groups.map((group) => t('Group {group}', { group })), ...step.people.map(nameOf)];
}

/** A day's steps of ours as lines for the game's chat. */
export function chatText(
  draft: Draft,
  day: number,
  sites: SiteMap,
  startsAt: string | null,
  nameOf: (playerId: string) => string,
  t: Translate,
): string {
  const lines = draft.steps
    .filter((step) => step.day === day && step.takenBy === 'us')
    .map((step, at) => {
      const who = goingTo(step, nameOf, t).join(', ') || t('Nobody yet');
      return `${at + 1}. ${placeLabel(sites.get(step.siteId), t)}: ${who}`;
    });
  return [`${dayTitle(startsAt, day, t)}, ${t('12:00 server')}`, ...lines].join('\n');
}

/** The sentence for a verdict; null when there is nothing to say. */
export function verdictText(v: Verdict, sites: SiteMap, t: Translate): string | null {
  if (v.level === 'ok') return null;
  switch (v.reason) {
    case 'same-day': {
      const site = sites.get(v.siteId);
      const place = site ? placeLabel(site, t) : String(v.siteId);
      return t('Needs {place} taken first, same day', { place });
    }
    case 'not-open':
      return t('Opens on Day {day}', { day: v.day });
    case 'pass-closed':
      return t('Pass closed until Day {day}', { day: v.day });
    case 'not-thursday':
      return t('Altars can only be attacked on Thursdays');
    case 'no-route':
      return t('No pass leads our camp there');
    case 'first-capture':
      return t('The first capture must be a Lv.1 outpost in our base');
    case 'no-link':
      return t('Not next to land our camp holds by then');
    case 'over-limit':
      return t('Over the 3 outposts a day');
    case 'unknown-site':
      return t('No longer on the map');
  }
}
