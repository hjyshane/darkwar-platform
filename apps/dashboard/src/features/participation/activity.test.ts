import { describe, expect, it, vi } from 'vitest';
import {
  type ActivityRow,
  type ClashFit,
  type ClashHours,
  type JudgedMember,
  NO_FILTER,
  type OnlineHoursRow,
  RULES,
  type Reason,
  type Share,
  type SoulStoneKey,
  type Standing,
  activityWindow,
  clashHours,
  clashOftenDays,
  countByStanding,
  eventShare,
  facetCounts,
  fetchActivity,
  fetchOnlineHours,
  filterMembers,
  hoursFit,
  isFiltered,
  judge,
  judgeAll,
  namesOf,
  oftenByStart,
  rankKeysOf,
  soulStoneKey,
  soulStoneShare,
  toggled,
  warHourMask,
} from './activity';
import type { ParticipationRow } from './data';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('../../lib/supabase', () => ({ supabase: { rpc } }));

const AS_OF = new Date('2026-12-10T16:00:00Z');
const hoursAgo = (hours: number) => new Date(AS_OF.getTime() - hours * 3_600_000).toISOString();

function activity(name: string, over: Partial<ActivityRow> = {}): ActivityRow {
  return {
    player_id: `id-${name}`,
    current_name: name,
    game_uid: 1,
    member_rank: 2,
    days_seen: 15,
    steps: 14,
    steps_moved: 14,
    steps_played: 14,
    steps_online: 14,
    steps_presence_known: 14,
    power_rose: 10,
    power_fell: 4,
    power_first: 100_000_000,
    power_last: 120_000_000,
    largest_fall: 5_000_000,
    kills_gained: 10_000,
    last_online_at: hoursAgo(3),
    ...over,
  };
}

function participation(name: string, over: Partial<ParticipationRow> = {}): ParticipationRow {
  return {
    player_id: `id-${name}`,
    current_name: name,
    game_uid: 1,
    member_rank: 2,
    duel_days_read: 13,
    duel_days_on_board: 13,
    duel_days_scored: 13,
    duel_weeks_read: 2,
    duel_weeks_on_board: 2,
    duel_weeks_scored: 2,
    duel_total: 1000,
    donation_days_read: 8,
    donation_days_on_board: 8,
    donation_days_scored: 8,
    donation_weeks_read: 2,
    donation_weeks_on_board: 2,
    donation_weeks_scored: 2,
    donation_total: 500,
    black_gold_listed: 1,
    black_gold_played: 1,
    black_gold_starter_missed: 0,
    black_gold_substitute_missed: 0,
    season_levels_gained: 40,
    watchtower_level: 50,
    watchtower_gained: 0,
    typed_events: { frankie: { held: 3, attended: 3, missed: 0, score: null } },
    duel_days_over: null,
    donation_days_over: null,
    ...over,
  };
}

describe('eventShare', () => {
  it('counts Black Gold battles a member was expected at, and each typed event', () => {
    expect(eventShare(participation('a'))).toEqual({ done: 4, of: 4 });
  });

  it('leaves unknown days out of both Frankie and Capital Clash', () => {
    const row = participation('a', {
      black_gold_listed: 0,
      black_gold_played: 0,
      typed_events: {
        frankie: { held: 3, attended: 1, missed: 0, score: null },
        capital_clash: { held: 2, attended: 1, missed: 0, score: null },
      },
    });
    expect(eventShare(row)).toEqual({ done: 2, of: 2 });
  });

  it('does not expect a substitute who was not needed', () => {
    const row = participation('a', {
      black_gold_listed: 2,
      black_gold_played: 1,
      black_gold_substitute_missed: 1,
      typed_events: {},
    });
    expect(eventShare(row)).toEqual({ done: 1, of: 1 });
  });

  it('is nothing of nothing without a participation row', () => {
    expect(eventShare(undefined)).toEqual({ done: 0, of: 0 });
  });
});

describe('judge', () => {
  it('makes a member who plays daily, does the duel and turns up core', () => {
    const judged = judge(activity('a'), participation('a'), AS_OF);
    expect(judged.standing).toBe('core');
    expect(judged.reasons).toEqual([]);
    expect(judged.play).toEqual({ done: 14, of: 14 });
    expect(judged.duel).toEqual({ done: 13, of: 13 });
    expect(judged.events).toEqual({ done: 4, of: 4 });
    expect(judged.hoursOffline).toBeCloseTo(3);
  });

  it('counts power falling as play, as long as the member was online for it', () => {
    const fighter = activity('a', {
      power_rose: 4,
      power_fell: 10,
      power_last: 60_000_000,
      largest_fall: 30_000_000,
    });
    expect(judge(fighter, participation('a'), AS_OF).standing).toBe('core');
  });

  it('calls a member dormant whose power moved only while they stayed offline', () => {
    // Mệnh30 in production: down 165 million over the fortnight, last login 26 days earlier.
    const hit = activity('a', {
      steps_moved: 2,
      steps_played: 0,
      steps_online: 0,
      power_fell: 2,
      last_online_at: hoursAgo(638),
    });
    expect(judge(hit, participation('a', { duel_days_scored: 2 }), AS_OF)).toMatchObject({
      standing: 'dormant',
      reasons: ['play', 'online'],
    });
  });

  it('calls a member dormant after a week offline, however their power moved', () => {
    const gone = activity('a', { last_online_at: hoursAgo(RULES.onlineDormantHours) });
    expect(judge(gone, participation('a'), AS_OF)).toMatchObject({
      standing: 'dormant',
      reasons: ['online'],
    });
  });

  it('calls a member dormant who played under a third of the steps', () => {
    const rare = activity('a', { steps_played: 3 });
    expect(judge(rare, participation('a'), AS_OF)).toMatchObject({
      standing: 'dormant',
      reasons: ['play'],
    });
  });

  it('says why a member is low: play, last online and the duel each on their own', () => {
    expect(judge(activity('a', { steps_played: 6 }), participation('a'), AS_OF)).toMatchObject({
      standing: 'low',
      reasons: ['play'],
    });
    expect(
      judge(activity('a', { last_online_at: hoursAgo(80) }), participation('a'), AS_OF),
    ).toMatchObject({ standing: 'low', reasons: ['online'] });
    expect(judge(activity('a'), participation('a', { duel_days_scored: 4 }), AS_OF)).toMatchObject({
      standing: 'low',
      reasons: ['duel'],
    });
  });

  it.each([
    [4, 3, 0, { done: 3, of: 3 }],
    [3, 1, 1, { done: 1, of: 2 }],
    [3, 0, 0, null],
  ] as const)(
    'excludes incomplete Frankie days from the core threshold (%i/%i/%i)',
    (held, attended, missed, events) => {
      const row = participation('a', {
        black_gold_listed: 0,
        black_gold_played: 0,
        typed_events: { frankie: { held, attended, missed, score: null } },
      });
      expect(judge(activity('a'), row, AS_OF)).toMatchObject({ standing: 'core', events });
    },
  );

  it('keeps a daily player who skips events active, not low', () => {
    const skipper = participation('a', {
      black_gold_listed: 0,
      black_gold_played: 0,
      typed_events: { frankie: { held: 3, attended: 0, missed: 3, score: null } },
    });
    expect(judge(activity('a'), skipper, AS_OF)).toMatchObject({
      standing: 'active',
      reasons: ['events'],
    });
  });

  it('holds core at 11 of 13 duel days and drops it at 10', () => {
    expect(judge(activity('a'), participation('a', { duel_days_scored: 11 }), AS_OF).standing).toBe(
      'core',
    );
    expect(judge(activity('a'), participation('a', { duel_days_scored: 10 }), AS_OF)).toMatchObject(
      { standing: 'active', reasons: ['duel'] },
    );
  });

  it('does not judge the duel or events when there was too little of them', () => {
    const quiet = participation('a', {
      duel_days_read: 2,
      duel_days_scored: 0,
      black_gold_listed: 0,
      black_gold_played: 0,
      typed_events: { frankie: { held: 1, attended: 0, missed: 0, score: null } },
    });
    const judged = judge(activity('a'), quiet, AS_OF);
    expect(judged.duel).toBeNull();
    expect(judged.events).toBeNull();
    expect(judged.standing).toBe('core');
  });

  it('does not hold an unknown last login against anybody', () => {
    const redacted = activity('a', { last_online_at: null, steps_presence_known: 0 });
    expect(judge(redacted, participation('a'), AS_OF)).toMatchObject({
      standing: 'core',
      hoursOffline: null,
    });
  });

  it('leaves a member seen on too few days unjudged', () => {
    const fresh = activity('a', { days_seen: 3, steps: 2, steps_played: 2 });
    expect(judge(fresh, participation('a'), AS_OF).standing).toBe('unknown');
  });

  it('judges a member with no participation row on play and presence alone', () => {
    expect(judge(activity('a'), undefined, AS_OF)).toMatchObject({
      standing: 'core',
      duel: null,
      events: null,
    });
  });
});

describe('judgeAll', () => {
  it('joins by player and counts each standing', () => {
    const members = judgeAll(
      [activity('a'), activity('b', { steps_played: 0 }), activity('c', { steps: 1 })],
      [participation('a'), participation('b')],
      AS_OF,
    );
    expect(members.map((member) => member.judged.standing)).toEqual(['core', 'dormant', 'unknown']);
    expect(members[2]?.participation).toBeUndefined();
    expect(countByStanding(members)).toEqual({
      core: 1,
      active: 0,
      low: 0,
      dormant: 1,
      unknown: 1,
    });
  });
});

describe('namesOf', () => {
  it('joins names for pasting, falling back to the game id', () => {
    const members = judgeAll(
      [activity('Ace'), activity('x', { current_name: null, game_uid: 9 })],
      [],
      AS_OF,
    );
    expect(namesOf(members)).toBe('Ace, 9');
  });
});

describe('activityWindow', () => {
  it('ends events at the start of today', () => {
    expect(activityWindow(AS_OF, 14)).toEqual({
      from: '2026-11-26T02:00:00.000Z',
      eventsTo: '2026-12-10T02:00:00.000Z',
    });
  });

  it('puts the hour before the reset in the day before', () => {
    expect(activityWindow(new Date('2026-12-10T01:30:00Z'), 7)).toMatchObject({
      from: '2026-12-02T02:00:00.000Z',
      eventsTo: '2026-12-09T02:00:00.000Z',
    });
  });
});

describe('fetchActivity', () => {
  // The page keeps one clock for its whole life. A refresh must still ask up
  // to the moment it runs, or no sweep after the page opened ever shows.
  it('asks up to the moment of each call, and says which', async () => {
    rpc.mockResolvedValue({ data: [activity('Ace')], error: null });
    const times = ['2026-12-10T16:00:00.000Z', '2026-12-10T18:30:00.000Z'];
    const first = await fetchActivity(
      '2026-11-26T02:00:00.000Z',
      () => new Date(times[0] as string),
    );
    const second = await fetchActivity(
      '2026-11-26T02:00:00.000Z',
      () => new Date(times[1] as string),
    );
    expect(rpc.mock.calls.map((call) => call[1])).toEqual([
      { p_from: '2026-11-26T02:00:00.000Z', p_to: times[0] },
      { p_from: '2026-11-26T02:00:00.000Z', p_to: times[1] },
    ]);
    expect([first.asOf, second.asOf]).toEqual(times);
    expect(second.rows).toHaveLength(1);
  });

  it('throws what the database said', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'not allowed' } });
    await expect(fetchActivity('2026-11-26T02:00:00.000Z')).rejects.toThrow(
      'activity query failed: not allowed',
    );
  });
});

describe('filtering', () => {
  // Built by hand rather than judged, so each case says exactly what it is.
  function member(
    name: string,
    rank: number | null,
    standing: Standing,
    reasons: Reason[] = [],
    extra: { clash?: ClashHours | null; soulStone?: Share | null; war?: ClashHours | null } = {},
  ): JudgedMember {
    return {
      clash: extra.clash ?? null,
      soulStone: extra.soulStone ?? null,
      war: extra.war ?? null,
      activity: activity(name, { member_rank: rank, game_uid: name.charCodeAt(0) * 1000 + 7 }),
      participation: undefined,
      judged: {
        standing,
        reasons,
        play: { done: 14, of: 14 },
        duel: null,
        events: null,
        hoursOffline: 3,
      },
    };
  }
  const fit = (f: ClashFit): ClashHours => ({ days: 0, of: 14, seen: 0, fit: f });
  const roster = [
    member('Ace', 5, 'core', [], {
      clash: fit('often'),
      soulStone: { done: 1, of: 1 },
      war: fit('often'),
    }),
    member('Bea', 4, 'core', [], { clash: fit('often'), soulStone: { done: 0, of: 1 } }),
    member('Cid', 4, 'active', ['events'], { clash: fit('sometimes'), war: fit('never') }),
    member('Dee', 3, 'low', ['play', 'duel'], {
      clash: fit('never'),
      soulStone: { done: 0, of: 1 },
    }),
    member('Eve', 4, 'dormant', ['play', 'online'], { clash: fit('none') }),
    // Hours not read: counts as not seen online.
    member('Fox', null, 'unknown'),
  ];
  const names = (members: JudgedMember[]) => members.map((m) => m.activity.current_name);

  it('shows everyone with nothing chosen', () => {
    expect(filterMembers(roster, NO_FILTER)).toHaveLength(6);
    expect(isFiltered(NO_FILTER)).toBe(false);
  });

  it('reads choices in one group as alternatives', () => {
    const filter = { ...NO_FILTER, standings: ['low', 'dormant'] as Standing[] };
    expect(names(filterMembers(roster, filter))).toEqual(['Dee', 'Eve']);
  });

  it('needs every group to hold at once', () => {
    const filter = { ...NO_FILTER, ranks: ['R4'], standings: ['core', 'dormant'] as Standing[] };
    expect(names(filterMembers(roster, filter))).toEqual(['Bea', 'Eve']);
  });

  it('keeps a member whose reasons include any chosen one', () => {
    const filter = { ...NO_FILTER, reasons: ['online', 'events'] as Reason[] };
    expect(names(filterMembers(roster, filter))).toEqual(['Cid', 'Eve']);
  });

  it('filters the unranked as a rank of their own', () => {
    expect(names(filterMembers(roster, { ...NO_FILTER, ranks: ['none'] }))).toEqual(['Fox']);
  });

  it('searches the name, any case, and the game id', () => {
    expect(names(filterMembers(roster, { ...NO_FILTER, query: ' be ' }))).toEqual(['Bea']);
    // Fox's game_uid is 70007 ('F' is 70); nobody's name contains it.
    expect(names(filterMembers(roster, { ...NO_FILTER, query: '70007' }))).toEqual(['Fox']);
    expect(isFiltered({ ...NO_FILTER, query: '  ' })).toBe(false);
  });

  it('counts each chip under the other groups, not its own', () => {
    const filter = { ...NO_FILTER, ranks: ['R4'], standings: ['core'] as Standing[] };
    const counts = facetCounts(roster, filter);
    // Standings: the R4s by standing — choosing core does not zero the others.
    expect(counts.standings).toEqual({ core: 1, active: 1, low: 0, dormant: 1, unknown: 0 });
    // Ranks: the core members by rank — choosing R4 does not zero R5.
    expect(counts.ranks).toEqual({ R5: 1, R4: 1 });
    // Reasons: the core R4s, who have none.
    expect(counts.reasons).toEqual({ play: 0, online: 0, duel: 0, events: 0 });
  });

  it('narrows by Capital Clash hours, unread hours counting as not seen', () => {
    const filter = { ...NO_FILTER, clash: ['sometimes', 'never'] as ClashFit[] };
    expect(names(filterMembers(roster, filter))).toEqual(['Cid', 'Dee']);
    const none = { ...NO_FILTER, clash: ['none'] as ClashFit[] };
    expect(names(filterMembers(roster, none))).toEqual(['Eve', 'Fox']);
    expect(isFiltered(filter)).toBe(true);
  });

  it('narrows by the Soul Stone war, with no war a choice of its own', () => {
    const missed = { ...NO_FILTER, soulStone: ['missed'] as SoulStoneKey[] };
    expect(names(filterMembers(roster, missed))).toEqual(['Bea', 'Dee']);
    const both = { ...missed, clash: ['often'] as ClashFit[] };
    expect(names(filterMembers(roster, both))).toEqual(['Bea']);
    expect(facetCounts(roster, both).soulStone).toEqual({ fought: 1, missed: 1, none: 0 });
    expect(facetCounts(roster, both).clash).toEqual({
      often: 1,
      sometimes: 0,
      never: 1,
      none: 0,
    });
  });

  it('narrows by the Soul Stone war hours, no start or no hours counting as not seen', () => {
    const often = { ...NO_FILTER, war: ['often'] as ClashFit[] };
    expect(names(filterMembers(roster, often))).toEqual(['Ace']);
    expect(isFiltered(often)).toBe(true);
    const none = { ...NO_FILTER, war: ['none'] as ClashFit[] };
    expect(names(filterMembers(roster, none))).toEqual(['Bea', 'Dee', 'Eve', 'Fox']);
    expect(facetCounts(roster, NO_FILTER).war).toEqual({
      often: 1,
      sometimes: 0,
      never: 1,
      none: 4,
    });
    // The other groups narrow the war's counts, not the other way round.
    const core = { ...NO_FILTER, standings: ['core'] as Standing[] };
    expect(facetCounts(roster, core).war).toEqual({ often: 1, sometimes: 0, never: 0, none: 1 });
  });

  it('orders ranks R5 first and the unranked last', () => {
    expect(rankKeysOf(roster)).toEqual(['R5', 'R4', 'R3', 'none']);
  });

  it('toggles a choice in and out', () => {
    expect(toggled(['R4'], 'R5')).toEqual(['R4', 'R5']);
    expect(toggled(['R4', 'R5'], 'R4')).toEqual(['R5']);
  });
});

describe('Capital Clash hours', () => {
  const bit = (...hours: number[]) => hours.reduce((mask, hour) => mask | (1 << hour), 0);

  it('counts the days seen in the clash hours, 13:00 to 16:00 UTC', () => {
    expect(RULES.clashHoursUtc).toEqual([13, 14, 15]);
    const hours = {
      '2026-12-01': bit(13),
      '2026-12-02': bit(15, 22),
      // 12:59 and 16:00 are outside it.
      '2026-12-03': bit(12, 16),
      '2026-12-04': bit(2),
    };
    expect(clashHours(hours, 14)).toEqual({ days: 2, of: 14, seen: 4, fit: 'sometimes' });
  });

  it('is often from three days a fortnight, scaled to the range', () => {
    expect([clashOftenDays(7), clashOftenDays(14), clashOftenDays(28)]).toEqual([2, 3, 6]);
    const three = { a: bit(14), b: bit(14), c: bit(14) };
    expect(clashHours(three, 14).fit).toBe('often');
    expect(clashHours(three, 28).fit).toBe('sometimes');
  });

  it('tells never there from never seen at all', () => {
    expect(clashHours({ a: bit(3), b: bit(4) }, 14).fit).toBe('never');
    expect(clashHours({}, 14)).toEqual({ days: 0, of: 14, seen: 0, fit: 'none' });
    expect(clashHours(undefined, 14).fit).toBe('none');
  });

  it('joins the hours by player, and leaves them unknown when none were read', () => {
    const rows = [activity('Ana'), activity('Bo')];
    const read = judgeAll(rows, [], AS_OF, [{ player_id: 'id-Ana', hours: { a: bit(14) } }], 7);
    expect(read.map((m) => m.clash?.fit)).toEqual(['sometimes', 'none']);
    expect(judgeAll(rows, [], AS_OF).map((m) => m.clash)).toEqual([null, null]);
  });

  it('asks for whole game days and throws what the database said', async () => {
    rpc.mockReset();
    rpc.mockResolvedValue({ data: [{ player_id: 'p', hours: {} }], error: null });
    await expect(fetchOnlineHours('2026-11-26T02:00:00Z', '2026-12-10T02:00:00Z')).resolves.toEqual(
      [{ player_id: 'p', hours: {} }],
    );
    expect(rpc).toHaveBeenCalledWith('member_online_hours', {
      p_from: '2026-11-26T02:00:00Z',
      p_to: '2026-12-10T02:00:00Z',
    });
    rpc.mockResolvedValue({ data: null, error: { message: 'not allowed' } });
    await expect(fetchOnlineHours('a', 'b')).rejects.toThrow('hours query failed: not allowed');
  });
});

describe('Soul Stone war hours', () => {
  const bit = (...hours: number[]) => hours.reduce((mask, hour) => mask | (1 << hour), 0);

  it('takes the hour before the start, the battle and the hour after', () => {
    expect(RULES.warHoursAround).toEqual([-1, 0, 1]);
    expect(warHourMask(4)).toBe(bit(3, 4, 5));
    expect(warHourMask(13)).toBe(bit(12, 13, 14));
  });

  it('wraps round midnight', () => {
    expect(warHourMask(0)).toBe(bit(23, 0, 1));
    expect(warHourMask(23)).toBe(bit(22, 23, 0));
  });

  it('counts the days seen around the start, like the clash', () => {
    const hours = {
      '2026-12-01': bit(3),
      '2026-12-02': bit(5, 14),
      // 02:59 and 06:00 are outside a 04:00 war.
      '2026-12-03': bit(2, 6),
      '2026-12-04': bit(4),
    };
    expect(hoursFit(hours, 14, warHourMask(4))).toEqual({
      days: 3,
      of: 14,
      seen: 4,
      fit: 'often',
    });
    expect(hoursFit(hours, 14, warHourMask(13)).fit).toBe('sometimes');
    expect(hoursFit(hours, 14, warHourMask(22)).fit).toBe('never');
  });

  it('judges each member at the start given, and not at all without one', () => {
    const rows = [activity('Ana'), activity('Bo')];
    const hours: OnlineHoursRow[] = [
      { player_id: 'id-Ana', hours: { a: bit(4), b: bit(3), c: bit(5) } },
      { player_id: 'id-Bo', hours: { a: bit(13) } },
    ];
    const at4 = judgeAll(rows, [], AS_OF, hours, 14, 4);
    expect(at4.map((m) => m.war?.fit)).toEqual(['often', 'never']);
    const at13 = judgeAll(rows, [], AS_OF, hours, 14, 13);
    expect(at13.map((m) => m.war?.fit)).toEqual(['never', 'sometimes']);
    // The clash does not move with the war's start.
    expect(at4.map((m) => m.clash)).toEqual(at13.map((m) => m.clash));
    expect(judgeAll(rows, [], AS_OF, hours, 14).map((m) => m.war)).toEqual([null, null]);
    expect(judgeAll(rows, [], AS_OF, null, 14, 4).map((m) => m.war)).toEqual([null, null]);
  });

  it('counts the members often online around each start', () => {
    const hours: OnlineHoursRow[] = [
      { player_id: 'a', hours: { x: bit(4), y: bit(4), z: bit(4) } },
      { player_id: 'b', hours: { x: bit(3, 13), y: bit(5, 13), z: bit(4, 14) } },
      { player_id: 'c', hours: {} },
    ];
    expect(oftenByStart(hours, 14, [4, 13, 22])).toEqual(
      new Map([
        [4, 2],
        [13, 1],
        [22, 0],
      ]),
    );
  });
});

describe('Soul Stone war', () => {
  const tally = (held: number, attended: number, missed: number) => ({
    typed_events: { furnace_fury: { held, attended, missed, score: null } },
  });

  it('is the wars fought of those held, from Furnace Fury', () => {
    expect(soulStoneShare(participation('Ana', tally(2, 1, 1)))).toEqual({ done: 1, of: 2 });
    expect(soulStoneKey({ done: 1, of: 2 })).toBe('fought');
    expect(soulStoneKey({ done: 0, of: 2 })).toBe('missed');
  });

  it('is no war when none was held, or none was known', () => {
    expect(soulStoneShare(participation('Ana'))).toBeNull();
    expect(soulStoneShare(participation('Ana', tally(1, 0, 0)))).toBeNull();
    expect(soulStoneShare(undefined)).toBeNull();
    expect(soulStoneKey(null)).toBe('none');
  });
});
