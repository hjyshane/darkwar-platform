import { describe, expect, it, vi } from 'vitest';
import {
  type ActivityRow,
  type JudgedMember,
  NO_FILTER,
  RULES,
  type Reason,
  type Standing,
  activityWindow,
  countByStanding,
  eventShare,
  facetCounts,
  fetchActivity,
  filterMembers,
  isFiltered,
  judge,
  judgeAll,
  namesOf,
  rankKeysOf,
  toggled,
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

  it('takes an unticked Frankie as absent but an unknown Capital Clash as nothing', () => {
    const row = participation('a', {
      black_gold_listed: 0,
      black_gold_played: 0,
      typed_events: {
        frankie: { held: 3, attended: 1, missed: 0, score: null },
        capital_clash: { held: 2, attended: 1, missed: 0, score: null },
      },
    });
    // Frankie: 1 of 3 (two blanks are absences). Capital Clash: 1 of 1 (one ?N).
    expect(eventShare(row)).toEqual({ done: 2, of: 4 });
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

  it('keeps a daily player who skips events active, not low', () => {
    const skipper = participation('a', {
      black_gold_listed: 0,
      black_gold_played: 0,
      typed_events: { frankie: { held: 3, attended: 0, missed: 0, score: null } },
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
  ): JudgedMember {
    return {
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
  const roster = [
    member('Ace', 5, 'core'),
    member('Bea', 4, 'core'),
    member('Cid', 4, 'active', ['events']),
    member('Dee', 3, 'low', ['play', 'duel']),
    member('Eve', 4, 'dormant', ['play', 'online']),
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

  it('orders ranks R5 first and the unranked last', () => {
    expect(rankKeysOf(roster)).toEqual(['R5', 'R4', 'R3', 'none']);
  });

  it('toggles a choice in and out', () => {
    expect(toggled(['R4'], 'R5')).toEqual(['R4', 'R5']);
    expect(toggled(['R4', 'R5'], 'R4')).toEqual(['R5']);
  });
});
