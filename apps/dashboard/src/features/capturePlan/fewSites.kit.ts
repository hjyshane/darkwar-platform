// A small part of the season map, for tests of what surrounds it. The whole one
// draws some 400 buttons on every render, and each look for a button by its name
// reads them all, which took tests to the time limit on a busy machine.
// CaptureMap.test.tsx and sites.test.ts cover the whole map.
import type { SiteRow } from './sites';

/** A Fortress far from every camp's base. */
export const FAR_FORTRESS = 1012;

/** The sites the camps start on, which the page needs for any camp, and one
 * more to reach too far for. */
export function fewSites(json: unknown) {
  const { default: whole } = json as { default: { sites: SiteRow[] } };
  const sites = whole.sites.filter(([id, , , , , , camp]) => camp !== 0 || id === FAR_FORTRESS);
  return { default: { ...whole, sites } };
}
