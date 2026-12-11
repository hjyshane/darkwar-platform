import { describe, expect, it } from 'vitest';
import { SPOTS } from './geometry';
import {
  type Candidate,
  type Draft,
  type Tier,
  autoBuild,
  coveredDates,
  isUnsaved,
  levelOf,
  moveSeat,
  payloadOf,
  problemsOf,
  removeTeam,
  setLeader,
  setSpot,
  tierOf,
  upcomingWars,
  usualTeams,
  warDatesOf,
} from './tradeShop';

function member(name: string, over: Partial<Candidate> = {}): Candidate {
  return {
    playerId: `p-${name}`,
    gameUid: 1,
    name,
    memberRank: 2,
    hqLevel: 50,
    power: 100,
    arenaPower: 100,
    arenaSeenAt: '2026-12-01T00:00:00+00:00',
    joinedAt: '2026-11-01T00:00:00+00:00',
    daysSeen: 20,
    windowDates: [],
    ...over,
  };
}

describe('the war calendar', () => {
  it('Monday is level 1, Wednesday 2, Friday 3, the rest no war', () => {
    // 2026-12-14 is a Monday.
    expect(
      ['2026-12-14', '2026-12-16', '2026-12-18', '2026-12-15', '2026-12-20'].map(levelOf),
    ).toEqual([1, 2, 3, null, null]);
  });

  it('lists the coming wars from today on, today included', () => {
    expect(upcomingWars('2026-12-11', 4)).toEqual([
      { date: '2026-12-11', level: 3 },
      { date: '2026-12-14', level: 1 },
      { date: '2026-12-16', level: 2 },
      { date: '2026-12-18', level: 3 },
    ]);
    expect(warDatesOf(1, '2026-12-11', 2)).toEqual(['2026-12-14', '2026-12-21']);
  });
});

describe('who is usually online at the war hour', () => {
  // Ten members; 12-04 (Fri) and 12-07 (Mon) watched for most of them, 12-05
  // (Sat) for three: only the first two count.
  const watched = ['2026-12-04', '2026-12-07'];
  const crowd = Array.from({ length: 7 }, (_, i) => member(`m${i}`, { windowDates: watched }));
  const all = [
    ...crowd,
    member('a', { windowDates: ['2026-12-04', '2026-12-05'] }),
    member('b', { windowDates: ['2026-12-05'] }),
    member('c', { windowDates: ['2026-12-05'] }),
  ];

  it('counts a date only when at least 40% of members were seen on it', () => {
    expect(coveredDates(all)).toEqual(watched);
  });

  it('tiers by the share of watched dates and of watched war days', () => {
    const covered = coveredDates(all);
    const tier = (c: Candidate): Tier => tierOf(c, covered);
    expect(tier(crowd[0] as Candidate)).toBe('always');
    expect(tier(all[7] as Candidate)).toBe('often'); // one of two, a war day
    expect(tier(member('x', { windowDates: ['2026-12-05', '2026-12-06'] }))).toBe('sometimes');
    expect(tier(member('y'))).toBe('rarely');
  });

  it('says unknown, not rarely, when there is nothing to judge by', () => {
    const covered = coveredDates(all);
    // Never seen in the game at any hour.
    expect(tierOf(member('z', { daysSeen: 0 }), covered)).toBe('unknown');
    // Even when newly joined: no record is no record.
    expect(
      tierOf(member('z', { daysSeen: 0, joinedAt: '2026-12-06T10:00:00+00:00' }), covered),
    ).toBe('unknown');
    // No watched day at all: missing the hour was never seen, so it is unknown.
    expect(tierOf(member('w'), [])).toBe('unknown');
    expect(tierOf(member('w', { windowDates: ['2026-12-05'] }), [])).toBe('unknown');
    expect(tierOf(member('w', { windowDates: ['2026-12-05', '2026-12-06'] }), [])).toBe(
      'sometimes',
    );
  });

  it('calls somebody who joined after the first watched date new', () => {
    const covered = coveredDates(all);
    expect(
      tierOf(member('n', { joinedAt: '2026-12-06T10:00:00+00:00', daysSeen: 3 }), covered),
    ).toBe('new');
    // Seen a lot since: judged on the record, not as new.
    expect(
      tierOf(
        member('n', { joinedAt: '2026-12-06T10:00:00+00:00', daysSeen: 9, windowDates: watched }),
        covered,
      ),
    ).toBe('always');
  });
});

describe('auto-build', () => {
  const always = (name: string, arena: number, hq = 50) =>
    member(name, { arenaPower: arena, hqLevel: hq });
  const people = [
    always('Top', 3000, 55),
    always('Second', 2400, 55),
    always('Weak i5', 500, 55),
    always('Weakest i5', 400, 55),
    always('Strong', 1500),
    always('Mid', 900),
    always('Low', 300),
    always('Lower', 200),
    member('Often i5', { arenaPower: 1900, hqLevel: 55 }),
    member('Rarely', { arenaPower: 5000 }),
  ];
  const tiers = new Map<string, Tier>(
    people.map((c) => [
      c.playerId,
      c.name === 'Often i5' ? 'often' : c.name === 'Rarely' ? 'rarely' : 'always',
    ]),
  );
  const teams = [
    { serverId: 570, label: '', shopX: null, shopY: null },
    { serverId: 580, label: '', shopX: null, shopY: null },
    { serverId: 580, label: '', shopX: null, shopY: null },
  ];
  const name = (id: string) => people.find((c) => c.playerId === id)?.name;

  it('leads the expedition with the strongest i5 and home with the weakest', () => {
    const seats = autoBuild({
      teams,
      homeServer: 580,
      candidates: people,
      tiers,
      absent: new Set(),
    });
    const leaders = [0, 1, 2].map((t) =>
      name(seats.find((s) => s.team === t && s.isLeader)?.playerId ?? ''),
    );
    expect(leaders).toEqual(['Top', 'Weak i5', 'Weakest i5']);
    // Second, a strong i5 left over, goes on the expedition as a member.
    expect(seats.find((s) => name(s.playerId) === 'Second')?.team).toBe(0);
  });

  it('sends the strongest to the expedition and leaves out the rarely there', () => {
    const seats = autoBuild({
      teams,
      homeServer: 580,
      candidates: people,
      tiers,
      absent: new Set(),
    });
    expect(seats.some((s) => name(s.playerId) === 'Rarely')).toBe(false);
    // Nine people over three teams: the expedition's share is three.
    expect(seats.filter((s) => s.team === 0).map((s) => name(s.playerId))).toEqual([
      'Top',
      'Second',
      'Often i5',
    ]);
    expect(seats.filter((s) => s.team !== 0).every((s) => s.team === 1 || s.team === 2)).toBe(true);
  });

  it('leaves out whoever said they cannot come', () => {
    const seats = autoBuild({
      teams,
      homeServer: 580,
      candidates: people,
      tiers,
      absent: new Set(['p-Top']),
    });
    expect(seats.some((s) => s.playerId === 'p-Top')).toBe(false);
    expect(name(seats.find((s) => s.team === 0 && s.isLeader)?.playerId ?? '')).toBe('Second');
  });

  it('puts the leader on the first ring spot and nobody on the same spot', () => {
    const seats = autoBuild({
      teams,
      homeServer: 580,
      candidates: people,
      tiers,
      absent: new Set(),
    });
    for (const team of [0, 1, 2]) {
      const mine = seats.filter((s) => s.team === team);
      const leader = mine.find((s) => s.isLeader);
      expect(leader).toMatchObject({ dx: SPOTS[0]?.x, dy: SPOTS[0]?.y });
      const keys = mine.map((s) => `${s.dx},${s.dy}`);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });

  it('stands people by once every spot is taken', () => {
    const many = Array.from({ length: 30 }, (_, i) => always(`p${i}`, 1000 - i, i === 0 ? 55 : 50));
    const seats = autoBuild({
      teams: [{ serverId: 580, label: '', shopX: null, shopY: null }],
      homeServer: 580,
      candidates: many,
      tiers: new Map(many.map((c) => [c.playerId, 'always' as Tier])),
      absent: new Set(),
    });
    expect(seats).toHaveLength(30);
    expect(seats.filter((s) => s.dx === null)).toHaveLength(30 - SPOTS.length);
  });

  it('starts from the usual teams: expedition first', () => {
    expect(usualTeams(1, 580).map((t) => t.serverId)).toEqual([570, 570, 570, 580, 580, 580, 580]);
    expect(usualTeams(3, 580)).toHaveLength(3);
  });
});

describe('editing the draft', () => {
  const base: Draft = {
    teams: [
      { serverId: 570, label: '', shopX: 377, shopY: 436 },
      { serverId: 580, label: '', shopX: null, shopY: null },
    ],
    seats: [
      { playerId: 'a', team: 0, isLeader: true, dx: -5, dy: -5 },
      { playerId: 'b', team: 0, isLeader: false, dx: 0, dy: -6 },
      { playerId: 'c', team: 1, isLeader: true, dx: -5, dy: -5 },
    ],
  };

  it('moves somebody to the first free spot of another team, without the lead', () => {
    const next = moveSeat(base, 'a', 1);
    expect(next.seats.find((s) => s.playerId === 'a')).toEqual({
      playerId: 'a',
      team: 1,
      isLeader: false,
      dx: 0,
      dy: -6,
    });
  });

  it('swaps spots when the one chosen is taken', () => {
    const next = setSpot(base, 'b', SPOTS[0] ?? null);
    expect(next.seats.find((s) => s.playerId === 'b')).toMatchObject({ dx: -5, dy: -5 });
    expect(next.seats.find((s) => s.playerId === 'a')).toMatchObject({ dx: 0, dy: -6 });
  });

  it('keeps one leader per team', () => {
    const next = setLeader(base, 'b', true);
    expect(next.seats.filter((s) => s.team === 0 && s.isLeader).map((s) => s.playerId)).toEqual([
      'b',
    ]);
    expect(next.seats.find((s) => s.playerId === 'c')?.isLeader).toBe(true);
  });

  it('removing a team takes its people and moves the later teams up', () => {
    const next = removeTeam(base, 0);
    expect(next.teams).toHaveLength(1);
    expect(next.seats).toEqual([{ playerId: 'c', team: 0, isLeader: true, dx: -5, dy: -5 }]);
  });

  it('saves leaders first, then by spot, whatever order the draft holds them in', () => {
    const shuffled: Draft = { ...base, seats: [...base.seats].reverse() };
    expect(payloadOf(shuffled).assignments.map((a) => a.player_id)).toEqual(['a', 'b', 'c']);
    expect(isUnsaved(shuffled, base)).toBe(false);
    expect(isUnsaved(setLeader(base, 'b', true), base)).toBe(true);
  });

  it('says before saving that half a shop coordinate will be refused', () => {
    expect(problemsOf(base)).toEqual([]);
    expect(
      problemsOf({ ...base, teams: [{ serverId: 580, label: '', shopX: 1, shopY: null }] }),
    ).toEqual(['half-shop']);
  });
});
