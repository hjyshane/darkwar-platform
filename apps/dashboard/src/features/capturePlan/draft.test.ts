import { describe, expect, it } from 'vitest';
import type { Group, Step } from './checks';
import {
  type Draft,
  addPerson,
  draftFrom,
  isUnsaved,
  moveStep,
  payloadOf,
  removePerson,
  removeStep,
  setGroup,
  shiftDay,
  stepsFor,
  tapSite,
  toggleGroup,
} from './draft';

function step(siteId: number, day: number, over: Partial<Step> = {}): Step {
  return { siteId, day, takenBy: 'us', groups: [], people: [], ...over };
}

function freeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

/** Frozen, so an edit that writes into its input throws. A Map cannot be frozen. */
function draft(steps: Step[] = [], groups: [string, Group][] = []): Draft {
  return freeze({ name: 'Plan', seasonId: 4, camp: 1, steps, groupOf: new Map(groups) });
}

/** `10@2` is site 10 on day 2. */
function order(d: Draft): string[] {
  return d.steps.map((s) => `${s.siteId}@${s.day}`);
}

describe('tapSite', () => {
  it('adds to the end of the day, keeping the days sorted', () => {
    const before = draft([step(1, 1), step(2, 3)]);
    const after = tapSite(before, 9, 1, 'us');
    expect(order(after)).toEqual(['1@1', '9@1', '2@3']);
    expect(after.steps[1]).toEqual(step(9, 1));
    expect(order(before)).toEqual(['1@1', '2@3']);
  });

  it('removes the step on the same tap again', () => {
    const before = draft([step(1, 1), step(2, 1)]);
    expect(order(tapSite(before, 1, 1, 'us'))).toEqual(['2@1']);
  });

  it('moves a step tapped on another day there, last, with its groups and people', () => {
    const moved = step(1, 1, { groups: ['A'], people: ['p1'] });
    const after = tapSite(draft([moved, step(2, 2), step(3, 4)]), 1, 2, 'us');
    expect(order(after)).toEqual(['2@2', '1@2', '3@4']);
    expect(after.steps[1]).toEqual({ ...moved, day: 2 });
  });

  it('changes who takes it on the other brush, in place', () => {
    const before = draft([step(1, 1, { takenBy: 'ally' }), step(2, 1)]);
    const after = tapSite(before, 1, 1, 'us');
    expect(order(after)).toEqual(['1@1', '2@1']);
    expect(after.steps[0]).toEqual(step(1, 1));
  });

  it('clears groups and people when the step turns allied', () => {
    const before = draft([step(1, 1, { groups: ['A'], people: ['p1'] })]);
    expect(tapSite(before, 1, 1, 'ally').steps).toEqual([step(1, 1, { takenBy: 'ally' })]);
  });

  it('moves and changes who takes it when both differ', () => {
    const before = draft([step(1, 1, { groups: ['A'], people: ['p1'] }), step(2, 2)]);
    const after = tapSite(before, 1, 2, 'ally');
    expect(order(after)).toEqual(['2@2', '1@2']);
    expect(after.steps[1]).toEqual(step(1, 2, { takenBy: 'ally' }));
  });
});

describe('removeStep', () => {
  it('removes the site and ignores one that is not there', () => {
    const before = draft([step(1, 1), step(2, 1)]);
    expect(order(removeStep(before, 1))).toEqual(['2@1']);
    expect(removeStep(before, 9)).toEqual(before);
  });
});

describe('shiftDay', () => {
  it('moves the step a day, last there', () => {
    const before = draft([step(1, 1), step(2, 2), step(3, 3)]);
    expect(order(shiftDay(before, 1, 1))).toEqual(['2@2', '1@2', '3@3']);
    expect(order(shiftDay(before, 3, -1))).toEqual(['1@1', '2@2', '3@2']);
  });

  it('stops at day 1 and day 63, keeping the order', () => {
    const before = draft([step(1, 1), step(2, 1), step(3, 63), step(4, 63)]);
    expect(shiftDay(before, 1, -1)).toEqual(before);
    expect(shiftDay(before, 3, 1)).toEqual(before);
  });

  it('ignores a site that is not in the draft', () => {
    const before = draft([step(1, 1)]);
    expect(shiftDay(before, 9, 1)).toEqual(before);
  });
});

describe('moveStep', () => {
  const before = draft([step(1, 1), step(2, 2), step(3, 2), step(4, 3)]);

  it('swaps with its neighbour in the day', () => {
    expect(order(moveStep(before, 3, -1))).toEqual(['1@1', '3@2', '2@2', '4@3']);
    expect(order(moveStep(before, 2, 1))).toEqual(['1@1', '3@2', '2@2', '4@3']);
  });

  it('does nothing at either end of the day or for an unknown site', () => {
    expect(moveStep(before, 2, -1)).toEqual(before);
    expect(moveStep(before, 3, 1)).toEqual(before);
    expect(moveStep(before, 1, -1)).toEqual(before);
    expect(moveStep(before, 4, 1)).toEqual(before);
    expect(moveStep(before, 9, 1)).toEqual(before);
  });
});

describe('groups and people of a step', () => {
  it('toggles a group, kept in A to D order', () => {
    const before = draft([step(1, 1, { groups: ['C'] })]);
    const added = toggleGroup(before, 1, 'A');
    expect(added.steps[0]?.groups).toEqual(['A', 'C']);
    expect(toggleGroup(added, 1, 'C').steps[0]?.groups).toEqual(['A']);
  });

  it('adds a person once and removes them', () => {
    const once = addPerson(draft([step(1, 1)]), 1, 'p1');
    expect(addPerson(once, 1, 'p1').steps[0]?.people).toEqual(['p1']);
    expect(removePerson(freeze(once), 1, 'p1').steps[0]?.people).toEqual([]);
  });

  it('leaves an allied step alone', () => {
    const before = draft([step(1, 1, { takenBy: 'ally' })]);
    expect(toggleGroup(before, 1, 'A')).toEqual(before);
    expect(addPerson(before, 1, 'p1')).toEqual(before);
    expect(removePerson(before, 1, 'p1')).toEqual(before);
  });

  it('ignores a site that is not in the draft', () => {
    const before = draft([step(1, 1)]);
    expect(toggleGroup(before, 9, 'A')).toEqual(before);
    expect(addPerson(before, 9, 'p1')).toEqual(before);
    expect(removePerson(before, 9, 'p1')).toEqual(before);
  });
});

describe('setGroup', () => {
  it('places, replaces and removes a member, leaving the input map', () => {
    const before = draft();
    const placed = setGroup(before, 'p1', 'A');
    const replaced = setGroup(placed, 'p1', 'B');
    expect([...replaced.groupOf]).toEqual([['p1', 'B']]);
    expect([...setGroup(replaced, 'p1', null).groupOf]).toEqual([]);
    expect([...placed.groupOf]).toEqual([['p1', 'A']]);
    expect([...before.groupOf]).toEqual([]);
  });
});

describe('draftFrom', () => {
  const saved = draft(
    [step(1, 1, { people: ['p9', 'p1'] }), step(2, 2, { people: ['p9'] })],
    [
      ['p9', 'A'],
      ['p1', 'B'],
      ['p8', 'C'],
    ],
  );

  it('drops players off the roster, reporting each once', () => {
    const { draft: loaded, dropped } = draftFrom(saved, new Set(['p1']));
    expect(dropped).toEqual(['p9', 'p8']);
    expect(loaded.steps.map((s) => s.people)).toEqual([['p1'], []]);
    expect([...loaded.groupOf]).toEqual([['p1', 'B']]);
    expect(saved.groupOf.size).toBe(3);
  });

  it.each([null, new Set<string>()])('drops nobody on an unknown roster (%o)', (roster) => {
    const { draft: loaded, dropped } = draftFrom(saved, roster);
    expect(dropped).toEqual([]);
    expect(loaded).toEqual(saved);
  });
});

describe('isUnsaved', () => {
  const saved = draft(
    [step(1, 1, { groups: ['A', 'B'], people: ['p1', 'p2'] }), step(2, 1)],
    [
      ['p1', 'A'],
      ['p2', 'B'],
    ],
  );

  it('is false after adding and removing the same site', () => {
    expect(isUnsaved(tapSite(tapSite(saved, 9, 1, 'us'), 9, 1, 'us'), saved)).toBe(false);
  });

  it('ignores the order of groups, people and the group map', () => {
    const same = draft(
      [step(1, 1, { groups: ['B', 'A'], people: ['p2', 'p1'] }), step(2, 1)],
      [
        ['p2', 'B'],
        ['p1', 'A'],
      ],
    );
    expect(isUnsaved(same, saved)).toBe(false);
  });

  it('is true when only the order within a day changed', () => {
    expect(isUnsaved(moveStep(saved, 2, -1), saved)).toBe(true);
  });

  it.each<[string, Draft]>([
    ['name', { ...saved, name: 'Other' }],
    ['season', { ...saved, seasonId: 5 }],
    ['camp', { ...saved, camp: 2 }],
    ['who takes a step', tapSite(saved, 2, 1, 'ally')],
    ['the day of a step', shiftDay(saved, 2, 1)],
    ['the groups of a step', toggleGroup(saved, 2, 'A')],
    ['the people of a step', addPerson(saved, 2, 'p1')],
    ['the group of a member', setGroup(saved, 'p1', 'C')],
  ])('is true when %s changed', (_what, changed) => {
    expect(isUnsaved(changed, saved)).toBe(true);
  });
});

describe('payloadOf', () => {
  it('writes the shape the save reads, in list order', () => {
    const d = draft(
      [step(5, 1, { groups: ['A'], people: ['p1'] }), step(3, 1), step(4, 2, { takenBy: 'ally' })],
      [['p1', 'A']],
    );
    expect(payloadOf(d)).toEqual({
      steps: [
        { day: 1, site_id: 5, taken_by: 'us', groups: ['A'], people: ['p1'] },
        { day: 1, site_id: 3, taken_by: 'us', groups: [], people: [] },
        { day: 2, site_id: 4, taken_by: 'ally', groups: [], people: [] },
      ],
      members: [{ player_id: 'p1', group: 'A' }],
    });
  });
});

describe('stepsFor', () => {
  const d = draft(
    [
      step(1, 1, { groups: ['A'], people: ['p1'] }),
      step(2, 1, { people: ['p1'] }),
      step(3, 2, { groups: ['B'] }),
      step(4, 2, { takenBy: 'ally' }),
      step(5, 3, { groups: ['A'] }),
    ],
    [['p1', 'A']],
  );

  it('returns the steps of their group or naming them, each once', () => {
    expect(stepsFor(d, 'p1').map((s) => s.siteId)).toEqual([1, 2, 5]);
  });

  it('returns nothing for a member with no group who is not named', () => {
    expect(stepsFor(d, 'p2')).toEqual([]);
  });
});
