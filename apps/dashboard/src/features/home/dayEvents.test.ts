import { describe, expect, it } from 'vitest';
import type { Season } from '../../lib/seasons';
import { DEFAULT_CATEGORIES, calendarConfig } from '../calendar/categoryModel';
import type { CalendarEvent } from '../calendar/data';
import { type DaySources, dayEvents, twoDays } from './dayEvents';

const season: Season = {
  id: 4,
  name: 'Season 4',
  startsAt: '2026-11-09T02:00:00Z',
  endsAt: null,
  buildings: [],
};
const event = (over: Partial<CalendarEvent>): CalendarEvent => ({
  server_id: 580,
  activity_id: '1',
  name: 'Zombie dogs',
  category: 'event',
  activity_type: null,
  starts_at: '2026-12-21T02:00:00Z',
  ends_at: '2026-12-24T02:00:00Z',
  need_hq_level: null,
  sub_type: null,
  seen_at: '2026-12-22T00:00:00Z',
  ...over,
});
const none: DaySources = {
  captured: [],
  war: [],
  oniKing: [],
  calendar: [],
  serverId: 580,
  config: calendarConfig(DEFAULT_CATEGORIES, [], 180),
  seasons: [],
  team: null,
};
// Tuesday 2026-12-22, 10:00 server time.
const NOW = new Date('2026-12-22T12:00:00Z');
const TUE = '2026-12-22';
const WED = '2026-12-23';
const titles = (day: string, sources: Partial<DaySources>, now = NOW) =>
  dayEvents(day, { ...none, ...sources }, now).map((e) => e.title);

describe('what Home lists for a day', () => {
  it('turns the day over at server midnight', () => {
    expect(twoDays(new Date('2026-12-22T01:59:00Z'))).toEqual(['2026-12-21', '2026-12-22']);
    expect(twoDays(new Date('2026-12-22T02:00:00Z'))).toEqual(['2026-12-22', '2026-12-23']);
  });

  it('gives the season its bursts, the Tuesday scramble and the trade war', () => {
    const today = dayEvents(TUE, { ...none, seasons: [season] }, NOW);
    expect(today.map((e) => e.title)).toEqual(['Miasma Burst', 'Soulstone Scramble']);
    expect(today[1]).toMatchObject({ times: [], timeUnset: true });
    // 00:15 is long over at 10:00; the 09:15 burst is still inside its hour.
    expect(today[0]?.times).toEqual(['2026-12-22T11:15:00.000Z', '2026-12-22T19:15:00.000Z']);
    const next = dayEvents(WED, { ...none, seasons: [season] }, NOW);
    expect(next.map((e) => e.title)).toEqual(['Miasma Burst', 'Trade Shop · Lv 2']);
    expect(next[0]?.times).toHaveLength(3);
    expect(next[1]?.times).toEqual(['2026-12-23T14:00:00.000Z']);
  });

  const war = (startsAt: string, over = {}) => ({
    id: 'w',
    title: 'Soulstone Scramble',
    startsAt,
    endsAt: null,
    fromGame: true,
    ...over,
  });

  it("shows the alliance war at the alliance's own hour, and drops it once fought", () => {
    const at20 = { seasons: [season], war: [war('2026-12-22T22:00:00Z')] };
    expect(dayEvents(TUE, { ...none, ...at20 }, NOW).filter((e) => e.key === 'war')).toEqual([
      expect.objectContaining({ title: 'Soulstone Scramble', times: ['2026-12-22T22:00:00Z'] }),
    ]);
    expect(titles(TUE, { seasons: [season], war: [war('2026-12-22T04:00:00Z')] })).toEqual([
      'Miasma Burst',
    ]);
    // Not read yet is not "nobody knows the hour".
    expect(titles(TUE, { seasons: [season], war: null })).toEqual(['Miasma Burst']);
  });

  it("lists the war once, at the game's hour over a typed one, in any season", () => {
    const told = war('2026-12-22T22:00:00Z', { title: 'Alliance war' });
    const typed = war('2026-12-22T21:00:00Z', { id: 't', title: 'Scramble', fromGame: false });
    const sources = { captured: [told], war: [typed, told], seasons: [{ ...season, id: 5 }] };
    expect(dayEvents(TUE, { ...none, ...sources }, NOW)).toEqual([
      expect.objectContaining({ title: 'Alliance war', times: ['2026-12-22T22:00:00Z'] }),
    ]);
    expect(titles(TUE, { war: [typed] })).toEqual(['Scramble']);
  });

  it('names MutaBeast every day it runs, with no hour', () => {
    const calendar = [
      event({
        name: 'MutaBeast Hunt',
        starts_at: '2026-12-18T14:00:00Z',
        ends_at: '2026-12-24T01:00:00Z',
      }),
    ];
    for (const day of [TUE, WED]) {
      expect(dayEvents(day, { ...none, calendar }, NOW)).toEqual([
        expect.objectContaining({ title: 'MutaBeast Hunt', times: [], endsAt: null }),
      ]);
    }
    // Its last server day, before and after it closes at 01:00Z.
    expect(titles(WED, { calendar }, new Date('2026-12-24T00:59:00Z'))).toEqual(['MutaBeast Hunt']);
    expect(titles(WED, { calendar }, new Date('2026-12-24T01:00:00Z'))).toEqual([]);
  });

  it('drops them when the season ends, known end or not', () => {
    const after = new Date('2027-01-17T12:00:00Z');
    expect(titles('2027-01-17', { seasons: [season] }, after)).toEqual(['Miasma Burst']);
    expect(titles('2027-01-18', { seasons: [season] }, after)).toEqual([]);
    const ended = { ...season, endsAt: '2026-12-20T02:00:00Z' };
    expect(titles(TUE, { seasons: [ended] })).toEqual([]);
    expect(titles(TUE, { seasons: [{ ...season, id: 5 }] })).toEqual([]);
  });

  it('lists our war on a city at the hour the attack opens, on that day only', () => {
    const captured = [
      {
        id: 'city',
        title: 'City attack: Lv 1 (501, 946)',
        startsAt: '2026-12-23T14:00:00Z',
        endsAt: '2026-12-24T02:00:00Z',
      },
    ];
    expect(titles(TUE, { captured })).toEqual([]);
    expect(dayEvents(WED, { ...none, captured }, NOW)).toEqual([
      expect.objectContaining({
        title: 'City attack: Lv 1 (501, 946)',
        times: ['2026-12-23T14:00:00Z'],
      }),
    ]);
  });

  it("leaves out what is over and the other team's Black Gold", () => {
    const captured = [
      { id: 'a', title: 'Frankie 1', startsAt: '2026-12-22T03:00:00Z', endsAt: null },
      { id: 'b', title: 'Frankie 2', startsAt: '2026-12-22T20:00:00Z', endsAt: null },
      { id: 'c', title: 'Black Gold · Team A', startsAt: '2026-12-22T21:00:00Z', endsAt: null },
      { id: 'd', title: 'Black Gold · Team B', startsAt: '2026-12-22T22:00:00Z', endsAt: null },
    ];
    expect(titles(TUE, { captured, team: 1 })).toEqual(['Frankie 2', 'Black Gold · Team A']);
  });

  it('names a short calendar event every day, a long one on its first and last', () => {
    expect(titles(TUE, { calendar: [event({})] })).toEqual(['Zombie dogs']);
    const last = dayEvents(WED, { ...none, calendar: [event({})] }, NOW);
    expect(last[0]?.endsAt).toBe('2026-12-24T02:00:00Z');
    const long = event({ starts_at: '2026-12-10T02:00:00Z' });
    expect(titles(TUE, { calendar: [long] })).toEqual([]);
    expect(titles(WED, { calendar: [long] })).toEqual(['Zombie dogs']);
  });

  it('leaves out shops, passes, nameless events, other servers and what is listed already', () => {
    const calendar = [
      event({ category: 'premium' }),
      event({ category: 'pass' }),
      event({ name: null }),
      event({ server_id: 581 }),
      event({ name: 'Black Gold Battlefield' }),
      event({ name: 'Bio-Mutant', category: 'major' }),
      event({ name: 'Survival Preparedness', category: 'recurring' }),
      event({ name: 'Tyrant-C Comes', category: 'recurring' }),
      event({ name: 'Tyrant-D Comes', category: 'recurring' }),
      event({ name: 'Tyrant-V Comes', category: 'recurring' }),
      event({ name: 'Killing Spree' }),
      event({ name: 'Good Goodies' }),
      event({ name: 'Customized Equipment' }),
      event({ name: 'Survivor Market', category: 'season' }),
      event({ name: 'Lucky Draw', activity_type: 36 }),
    ];
    expect(titles(TUE, { calendar })).toEqual([]);
  });

  describe('Oni King', () => {
    // Its week runs to Sunday midnight, server time.
    const week = event({
      activity_id: '55520',
      name: 'Oni King Descends',
      starts_at: '2026-12-21T02:00:00Z',
      ends_at: '2026-12-28T02:00:00Z',
    });
    const SUN = '2026-12-27';
    const fight = { startsAt: '2026-12-27T09:00:00Z', endsAt: '2026-12-27T09:30:00Z' };
    const on = (day: string, oniKing: DaySources['oniKing'], now = NOW) =>
      dayEvents(day, { ...none, calendar: [week], oniKing }, now);

    it('is listed at the hour our server picked', () => {
      expect(on(SUN, [fight])).toEqual([
        expect.objectContaining({
          title: 'Oni King Descends',
          times: ['2026-12-27T09:00:00Z'],
          endsAt: null,
        }),
      ]);
      expect(on(SUN, [fight])[0]?.timeUnset).toBeFalsy();
    });

    it('says the hour is not set on its last day, never "all day"', () => {
      expect(on(SUN, [])).toEqual([expect.objectContaining({ times: [], timeUnset: true })]);
      // Two weeks ago's fight says nothing about this one.
      const last = { startsAt: '2026-12-13T04:00:00Z', endsAt: '2026-12-13T04:30:00Z' };
      expect(on(SUN, [last])).toEqual([expect.objectContaining({ times: [], timeUnset: true })]);
    });

    it('takes the newest hour when it was moved', () => {
      const moved = { startsAt: '2026-12-27T20:00:00Z', endsAt: '2026-12-27T20:30:00Z' };
      expect(on(SUN, [moved, fight]).map((e) => e.times)).toEqual([['2026-12-27T20:00:00Z']]);
    });

    it('is not listed on another day, once fought, or before it is read', () => {
      expect(on('2026-12-21', [fight], new Date('2026-12-21T12:00:00Z'))).toEqual([]);
      expect(on('2026-12-21', [], new Date('2026-12-21T12:00:00Z'))).toEqual([]);
      expect(on(SUN, [fight], new Date('2026-12-27T09:31:00Z'))).toEqual([]);
      expect(on(SUN, null)).toEqual([]);
    });
  });

  it.each(['Sunken Treasure', 'Wilderness Fishing', 'Lucky Chest', 'Tech Lucky Chest'])(
    'leaves out %s',
    (name) => {
      const ends = { ends_at: '2026-12-23T01:59:00Z' };
      // The same dates under another name are listed, so the name is the reason.
      expect(titles(TUE, { calendar: [event({ name: 'Some Event', ...ends })] })).toHaveLength(1);
      expect(titles(TUE, { calendar: [event({ name, ...ends })] })).toEqual([]);
    },
  );

  it("leaves out King Scorpion, an earlier season's event still in the calendar", () => {
    const scorpion = event({ name: 'Wrath of King Scorpion', ends_at: '2026-12-23T01:59:00Z' });
    expect(titles(TUE, { calendar: [scorpion] })).toEqual([]);
  });
});
