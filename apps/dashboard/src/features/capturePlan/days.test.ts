import { describe, expect, it } from 'vitest';
import { PLAN_DAYS, dayOn, launchAt, weekOf, weekdayOf } from './days';

const S = '2027-04-05T02:00:00Z';

describe('the days of a capture plan', () => {
  it('launches at 12:00 server time, 14:00 UTC', () => {
    expect(launchAt(S, 1)?.toISOString()).toBe('2027-04-05T14:00:00.000Z');
    expect(launchAt(S, 39)?.toISOString()).toBe('2027-05-13T14:00:00.000Z');
    expect(weekdayOf(S, 39)).toBe(4);
  });

  it('counts weeks in sevens', () => {
    expect([1, 7, 8, PLAN_DAYS].map(weekOf)).toEqual([1, 1, 2, 9]);
  });

  it('takes Day 1 as a Monday when the start is unknown', () => {
    expect(launchAt(null, 3)).toBeNull();
    expect(weekdayOf(null, 4)).toBe(4);
    expect(weekdayOf(null, 7)).toBe(0);
  });

  it('follows the weekday of the season start', () => {
    expect(weekdayOf('2027-04-06T02:00:00Z', 1)).toBe(2);
  });

  it('says which day of the plan today is, held within it', () => {
    expect(dayOn(S, new Date('2027-03-01T00:00:00Z'))).toBe(1);
    expect(dayOn(S, new Date('2027-04-06T01:59:59Z'))).toBe(1);
    expect(dayOn(S, new Date('2027-04-06T02:00:00Z'))).toBe(2);
    expect(dayOn(S, new Date('2028-01-01T00:00:00Z'))).toBe(63);
    expect(dayOn(null, new Date('2028-01-01T00:00:00Z'))).toBe(1);
  });
});
