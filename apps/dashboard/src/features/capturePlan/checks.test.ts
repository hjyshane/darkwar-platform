import { describe, expect, it } from 'vitest';
import {
  type CheckInput,
  type Step,
  type Verdict,
  attackableOn,
  checkPlan,
  dayCounts,
} from './checks';
import { CAMPS, type Camp, SITES, type SiteRow, buildSites, isPlannable } from './sites';

const S = '2027-04-05T02:00:00Z';
const ALTAR = 787;

const step = (takenBy: Step['takenBy'], siteId: number, day: number): Step => ({
  siteId,
  day,
  takenBy,
  groups: [],
  people: [],
});
const us = (siteId: number, day: number): Step => step('us', siteId, day);
const ally = (siteId: number, day: number): Step => step('ally', siteId, day);

const plan = (steps: readonly Step[], over: Partial<CheckInput> = {}): CheckInput => ({
  sites: SITES,
  camp: 1,
  startsAt: S,
  steps,
  ...over,
});

const ok: Verdict = { level: 'ok' };
const warning = (siteId: number): Verdict => ({ level: 'warning', reason: 'same-day', siteId });
const closed = (reason: 'not-open' | 'pass-closed', day: number): Verdict => ({
  level: 'problem',
  reason,
  day,
});
const problem = (
  reason: 'not-thursday' | 'no-route' | 'first-capture' | 'no-link' | 'over-limit' | 'unknown-site',
): Verdict => ({ level: 'problem', reason });

const altarNeighbour = SITES.get(ALTAR)?.near.find((id) => {
  const site = SITES.get(id);
  return site !== undefined && isPlannable(site);
}) as number;

const firstOutpostOf = (camp: Camp): number =>
  [...SITES.values()].find((s) => s.camp === camp && s.kind === 'outpost' && s.level === 1)
    ?.id as number;

describe.each([
  ['with a season start', S],
  ['with the start unknown', null],
])('checking a plan %s', (_name, startsAt) => {
  const verdicts = (steps: readonly Step[]) => checkPlan(plan(steps, { startsAt }));

  it.each<[string, Step[], [number, Verdict][]]>([
    ['the first capture', [us(1046, 1)], [[1046, ok]]],
    ['a Lv.2 outpost cannot be first', [us(1026, 1)], [[1026, problem('first-capture')]]],
    ['next to yesterday', [us(1046, 1), us(1026, 2)], [[1026, ok]]],
    ['next to the same day', [us(1046, 1), us(1026, 1)], [[1026, warning(1046)]]],
    ['not next to anything', [us(1046, 1), us(1030, 2)], [[1030, problem('no-link')]]],
    [
      'a failed step is not held',
      [us(1046, 1), us(1030, 2), us(1031, 3)],
      [[1031, problem('no-link')]],
    ],
    [
      'a lone allied mark links and starts the camp',
      [ally(1030, 2), us(1031, 3)],
      [
        [1030, ok],
        [1031, ok],
      ],
    ],
    [
      'an allied mark of the same day does not start the camp',
      [ally(1030, 3), us(1031, 3)],
      [[1031, problem('first-capture')]],
    ],
    [
      'an allied mark of the same day links, with a warning',
      [us(1046, 1), ally(1030, 3), us(1031, 3)],
      [[1031, warning(1030)]],
    ],
    ['a fortress before it opens', [us(1046, 1), us(1014, 2)], [[1014, closed('not-open', 3)]]],
    ['behind a closed pass', [ally(997, 1), us(976, 7)], [[976, closed('pass-closed', 8)]]],
    ['through the pass once open', [ally(997, 1), us(976, 8)], [[976, ok]]],
    ['next to an allied altar', [ally(ALTAR, 38), us(altarNeighbour, 40)], [[altarNeighbour, ok]]],
    ['an altar before it opens', [us(ALTAR, 38)], [[ALTAR, closed('not-open', 39)]]],
    ['an altar on a Friday', [us(ALTAR, 40)], [[ALTAR, problem('not-thursday')]]],
    ['an altar on a Thursday', [ally(altarNeighbour, 45), us(ALTAR, 46)], [[ALTAR, ok]]],
    [
      'a fourth outpost in a day',
      [us(1046, 1), us(1047, 1), us(1048, 1), us(1049, 1)],
      [
        [1046, ok],
        [1047, warning(1046)],
        [1048, warning(1047)],
        [1049, problem('over-limit')],
      ],
    ],
    [
      'a site that is not on the map',
      [us(999999, 1), us(1046, 1)],
      [
        [999999, problem('unknown-site')],
        [1046, ok],
      ],
    ],
    [
      'an allied mark on a site that is not on the map',
      [ally(999999, 1)],
      [[999999, problem('unknown-site')]],
    ],
    ['an allied mark on a pass', [ally(1076, 1)], [[1076, problem('unknown-site')]]],
    [
      'an unknown allied mark does not start the camp',
      [ally(999999, 1), us(1026, 2)],
      [[1026, problem('first-capture')]],
    ],
  ])('%s', (_case, steps, expected) => {
    const result = verdicts(steps);
    for (const [siteId, verdict] of expected) expect(result.get(siteId)).toEqual(verdict);
  });

  it.each(CAMPS)('starts camp %i in its own base only', (camp) => {
    const own = firstOutpostOf(camp);
    const next = firstOutpostOf(CAMPS[camp % CAMPS.length] as Camp);
    const check = (siteId: number) =>
      checkPlan(plan([us(siteId, 1)], { camp, startsAt })).get(siteId);
    expect(check(own)).toEqual(ok);
    expect(check(next)).toEqual(closed('pass-closed', camp % 2 === 1 ? 23 : 16));
  });
});

describe('checking a plan', () => {
  it('runs the days in order, whatever order the list has', () => {
    const result = checkPlan(plan([us(1026, 2), us(1046, 1)]));
    expect(result.get(1026)).toEqual(ok);
  });

  it('refuses an area no pass leads to', () => {
    const rows: SiteRow[] = [
      [1, 0, 0, 'outpost', 1, 1, 1, []],
      [2, 100, 100, 'outpost', 2, 1, 0, []],
    ];
    const result = checkPlan(plan([us(1, 1), us(2, 2)], { sites: buildSites(rows) }));
    expect(result.get(2)).toEqual(problem('no-route'));
  });

  it('does not judge how many fortresses a day has', () => {
    const fortresses = [...SITES.values()].filter((s) => s.kind === 'fortress').slice(0, 4);
    const marks = new Set(
      fortresses.map((s) =>
        s.near.find((id) => {
          const next = SITES.get(id);
          return next?.kind === 'outpost';
        }),
      ),
    );
    const steps = fortresses.map((s) => us(s.id, 60));
    const result = checkPlan(plan([...[...marks].map((id) => ally(id as number, 59)), ...steps]));
    expect(fortresses).toHaveLength(4);
    expect(steps.map((s) => result.get(s.siteId))).toEqual([ok, ok, ok, ok]);
  });

  it('counts our planned steps of a day, failed ones too', () => {
    const input = plan([us(1030, 3), us(1014, 3), us(ALTAR, 3), ally(1046, 3), us(1046, 4)]);
    expect(dayCounts(input, 3)).toEqual({ outposts: 1, fortresses: 2 });
  });
});

describe('what can be attacked on a day', () => {
  it('is the six Lv.1 outposts of the base before anything is held', () => {
    const open = [...attackableOn(plan([]), 1)].map((id) => SITES.get(id));
    expect(open).toHaveLength(6);
    expect(open.every((s) => s?.camp === 1 && s.kind === 'outpost' && s.level === 1)).toBe(true);
  });

  it('grows from land held before the day and leaves out what is planned', () => {
    const open = attackableOn(plan([us(1046, 1), us(1047, 2), us(1025, 3)]), 2);
    expect(open).toContain(1026);
    expect(open).toContain(1025);
    expect(open).not.toContain(1046);
    expect(open).not.toContain(1047);
    expect(open).not.toContain(1048);
  });

  it('ignores the daily limit', () => {
    const steps = [us(1046, 1), us(1047, 2), us(1048, 2), us(1049, 2)];
    expect(attackableOn(plan(steps), 2)).toContain(1026);
  });
});
