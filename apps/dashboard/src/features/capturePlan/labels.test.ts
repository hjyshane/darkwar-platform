import { describe, expect, it } from 'vitest';
import { english } from '../../lib/i18n/core';
import type { Verdict } from './checks';
import type { Draft } from './draft';
import { campLabel, chatText, siteAt, siteLabel, verdictText } from './labels';
import { SITES, type Site, type SiteKind } from './sites';

const first = (kind: SiteKind, level?: number): Site => {
  const site = [...SITES.values()].find(
    (s) => s.kind === kind && (level === undefined || s.level === level),
  );
  if (!site) throw new Error(`no ${kind}`);
  return site;
};

describe('siteLabel', () => {
  it('names each kind, with the level where the game gives one', () => {
    expect(siteLabel(first('outpost', 2), english)).toBe('Outpost Lv.2');
    expect(siteLabel(first('fortress', 3), english)).toBe('Fortress Lv.3');
    expect(siteLabel(first('altar'), english)).toBe('Judgment Altar');
    expect(siteLabel(first('pass'), english)).toBe('Pass');
    expect(siteLabel(first('temple'), english)).toBe('Temple');
  });

  it('places a site as x:y', () => {
    const site = first('outpost', 2);
    expect(siteAt(site)).toBe(`${site.x}:${site.y}`);
  });
});

describe('verdictText', () => {
  const place = first('outpost', 2);
  const cases: [Verdict, string | null][] = [
    [{ level: 'ok' }, null],
    [{ level: 'problem', reason: 'not-open', day: 10 }, 'Opens on Day 10'],
    [{ level: 'problem', reason: 'not-thursday' }, 'Altars can only be attacked on Thursdays'],
    [{ level: 'problem', reason: 'no-route' }, 'No pass leads our camp there'],
    [{ level: 'problem', reason: 'pass-closed', day: 8 }, 'Pass closed until Day 8'],
    [
      { level: 'problem', reason: 'first-capture' },
      'The first capture must be a Lv.1 outpost in our base',
    ],
    [{ level: 'problem', reason: 'no-link' }, 'Not next to land our camp holds by then'],
    [{ level: 'problem', reason: 'over-limit' }, 'Over the 3 outposts a day'],
    [{ level: 'problem', reason: 'unknown-site' }, 'No longer on the map'],
    [
      { level: 'warning', reason: 'same-day', siteId: place.id },
      `Needs Outpost Lv.2 ${place.x}:${place.y} taken first, same day`,
    ],
  ];

  it.each(cases)('words %o', (verdict, sentence) => {
    expect(verdictText(verdict, SITES, english)).toBe(sentence);
  });
});

describe('campLabel', () => {
  it('says where the camp is', () => {
    expect(campLabel(1, english)).toBe('Camp 1 (top left)');
  });
});

describe('chatText', () => {
  const idAt = (x: number, y: number) => {
    const site = [...SITES.values()].find((s) => s.x === x && s.y === y);
    if (!site) throw new Error(`no site at ${x}:${y}`);
    return site.id;
  };
  const draft: Draft = {
    name: 'Opening',
    seasonId: 5,
    camp: 1,
    steps: [
      { siteId: idAt(26, 926), day: 3, takenBy: 'us', groups: ['D'], people: [] },
      { siteId: idAt(76, 876), day: 3, takenBy: 'ally', groups: [], people: [] },
      { siteId: idAt(102, 902), day: 3, takenBy: 'us', groups: ['A', 'B'], people: ['p1'] },
      { siteId: idAt(76, 926), day: 4, takenBy: 'us', groups: [], people: [] },
    ],
    groupOf: new Map(),
  };
  const nameOf = () => 'Juno';
  const lines = [
    '1. Outpost Lv.2 26:926: Group D',
    '2. Fortress Lv.3 102:902: Group A, Group B, Juno',
  ];

  it('writes a line per step of ours, leaving the allied ones out', () => {
    const text = chatText(draft, 3, SITES, '2027-04-05T02:00:00Z', nameOf, english);
    expect(text).toBe(['Day 3, Wed Apr 7, 12:00 server', ...lines].join('\n'));
  });

  it('gives no date while the season has no start', () => {
    const text = chatText(draft, 3, SITES, null, nameOf, english);
    expect(text).toBe(['Day 3, 12:00 server', ...lines].join('\n'));
  });
});
