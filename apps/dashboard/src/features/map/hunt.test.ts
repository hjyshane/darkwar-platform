import { describe, expect, it } from 'vitest';
import {
  GOLD_FRAGMENT_ITEM,
  MISSION_FRESH_HOURS,
  type Mission,
  NO_FILTER,
  TRUCK_STATION_STOP_MS,
  type Truck,
  type TruckFilter,
  countByGold,
  countByServer,
  currentLeg,
  filterTrucks,
  goldFragmentsIn,
  goldTier,
  huntStrip,
  isWorthPlundering,
  isWorthTaking,
  legsAhead,
  lootsLeft,
  missionFromRow,
  missionLine,
  missionShare,
  pointToCoordinate,
  routePath,
  sortMissions,
  sortTrucks,
  stealsLeft,
  timeLeft,
  truckFromRow,
  truckHeading,
  truckPosition,
  truckShare,
  truckSpot,
  withRoute,
} from './hunt';

const NOW = new Date('2026-10-09T12:00:00Z');
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

function truck(over: Partial<Truck> = {}): Truck {
  return {
    truckUuid: '1',
    serverId: 580,
    ownerName: 'Hauler',
    allianceAbbr: 'EXMP',
    quality: 5,
    goldFragments: 1,
    robTimes: 0,
    arriveAt: at(90),
    leg: null,
    route: null,
    path: [],
    origin: null,
    positionSeenAt: null,
    cargoSeenAt: NOW,
    ...over,
  };
}

describe('pointToCoordinate', () => {
  it('unpacks the game point the way the collector does: row first, column one-based', () => {
    expect(pointToCoordinate(393447)).toEqual({ x: 446, y: 393 });
    expect(pointToCoordinate(1001)).toEqual({ x: 0, y: 1 });
  });
});

describe('isWorthTaking', () => {
  it('wants an orange truck carrying a gold fragment that is still on the road', () => {
    expect(isWorthTaking(truck(), NOW)).toBe(true);
    expect(isWorthTaking(truck({ quality: 4 }), NOW)).toBe(true);
  });

  it('turns down a truck without a gold fragment, however good it is', () => {
    expect(isWorthTaking(truck({ goldFragments: 0 }), NOW)).toBe(false);
  });

  it('wants every truck with one gold fragment or more', () => {
    for (const gold of [1, 2, 3, 4]) {
      expect(isWorthTaking(truck({ goldFragments: gold }), NOW)).toBe(true);
    }
  });

  it('turns down a low-quality truck even if it somehow carries one', () => {
    expect(isWorthTaking(truck({ quality: 3 }), NOW)).toBe(false);
  });

  it('turns down a truck that has arrived, or has been looted twice', () => {
    expect(isWorthTaking(truck({ arriveAt: at(-1) }), NOW)).toBe(false);
    expect(isWorthTaking(truck({ robTimes: 2 }), NOW)).toBe(false);
  });
});

describe('lootsLeft', () => {
  it('counts down from two and treats an unread count as untouched', () => {
    expect(lootsLeft({ robTimes: 0 })).toBe(2);
    expect(lootsLeft({ robTimes: 1 })).toBe(1);
    expect(lootsLeft({ robTimes: 5 })).toBe(0);
    expect(lootsLeft({ robTimes: null })).toBe(2);
  });
});

describe('truckPosition', () => {
  const leg = {
    from: { x: 100, y: 100 },
    to: { x: 200, y: 300 },
    startAt: at(-5),
    endAt: at(5),
  };

  it('is halfway along the leg halfway through it', () => {
    expect(truckPosition({ leg }, NOW)).toEqual({ at: { x: 150, y: 200 }, live: true });
  });

  it('is at the end of the leg once it is over, and says it is no longer live', () => {
    expect(truckPosition({ leg }, at(30))).toEqual({ at: { x: 200, y: 300 }, live: false });
  });

  it('is at the start before the leg begins', () => {
    expect(truckPosition({ leg }, at(-60))?.at).toEqual({ x: 100, y: 100 });
  });

  it('has no position without a leg', () => {
    expect(truckPosition({ leg: null }, NOW)).toBeNull();
  });
});

describe('timeLeft', () => {
  it('words minutes and hours, and says when it is gone', () => {
    expect(timeLeft(at(72), NOW)).toBe('1h 12m');
    expect(timeLeft(at(125), NOW)).toBe('2h 05m');
    expect(timeLeft(at(9), NOW)).toBe('9m');
    expect(timeLeft(new Date(NOW.getTime() + 20_000), NOW)).toBe('under a minute');
    expect(timeLeft(at(-1), NOW)).toBe('gone');
  });
});

describe('rows from the views', () => {
  const row = {
    truck_uuid: '777',
    server_id: 580,
    owner_name: 'Hauler',
    alliance_abbr: 'EXMP',
    quality: 5,
    goods: [{ id: GOLD_FRAGMENT_ITEM, num: 1 }],
    rob_times: 1,
    arrive_at: '2026-10-09T13:30:00Z',
    start_pos: 393447,
    target_pos: 485422,
    segment_start_at: '2026-10-09T11:55:00Z',
    segment_end_at: '2026-10-09T12:05:00Z',
    position_seen_at: '2026-10-09T11:56:00Z',
    cargo_seen_at: '2026-10-09T11:50:00Z',
    origin_pos: 706119,
    stations: [43, 56, 60],
    station_index: 1,
    leg_start_at: '2026-10-09T11:58:00Z',
  };

  it('builds a truck with its leg', () => {
    const built = truckFromRow(row);

    expect(built?.leg?.from).toEqual({ x: 446, y: 393 });
    expect(built?.leg?.to).toEqual({ x: 421, y: 485 });
    expect(built?.goldFragments).toBe(1);
  });

  it('counts no gold when the cargo was never read', () => {
    expect(truckFromRow({ ...row, goods: null })?.goldFragments).toBe(0);
  });

  it('builds a truck without a position when the march was never seen', () => {
    const built = truckFromRow({ ...row, start_pos: null, segment_end_at: null });

    expect(built).not.toBeNull();
    expect(built?.leg).toBeNull();
  });

  it('drops a row that lacks what the rules need', () => {
    expect(truckFromRow({ ...row, quality: null })).toBeNull();
    expect(truckFromRow({ ...row, arrive_at: null })).toBeNull();
  });

  it('builds a mission and drops one with no place or no end', () => {
    const mission = {
      mission_uuid: 'm1',
      server_id: 580,
      x: 446,
      y: 393,
      owner_name: 'Owner',
      alliance_abbr: 'EXMP',
      orange_books: 6,
      steal_max: 3,
      plunderers: 1,
      ends_at: '2026-10-09T11:00:00Z',
      last_seen_at: '2026-10-09T11:50:00Z',
    };

    expect(missionFromRow(mission)).toMatchObject({
      orangeBooks: 6,
      stealMax: 3,
      plunderers: 1,
      lastSeenAt: at(-10),
    });
    expect(missionFromRow({ ...mission, x: null })).toBeNull();
    expect(missionFromRow({ ...mission, ends_at: null })).toBeNull();
  });

  it('keeps an unknown plunderer count, books and sighting as unknown', () => {
    const built = missionFromRow({
      mission_uuid: 'm1',
      server_id: 580,
      x: 446,
      y: 393,
      owner_name: null,
      alliance_abbr: null,
      orange_books: null,
      steal_max: null,
      plunderers: null,
      ends_at: '2026-10-09T11:00:00Z',
      last_seen_at: null,
    });
    expect(built).toMatchObject({
      orangeBooks: 0,
      stealMax: null,
      plunderers: null,
      lastSeenAt: null,
    });
  });
});

describe('missions worth plundering (0400)', () => {
  function mission(over: Partial<Mission> = {}): Mission {
    return {
      missionUuid: 'm1',
      serverId: 580,
      at: { x: 446, y: 393 },
      ownerName: 'Owner',
      allianceAbbr: 'EXMP',
      orangeBooks: 6,
      stealMax: 3,
      plunderers: 0,
      endsAt: at(-30),
      lastSeenAt: at(-5),
      ...over,
    };
  }

  it('takes a finished mission that pays books and has steals left', () => {
    expect(isWorthPlundering(mission(), NOW)).toBe(true);
    expect(isWorthPlundering(mission({ plunderers: 2 }), NOW)).toBe(true);
  });

  it('takes one the minute its timer runs out', () => {
    expect(isWorthPlundering(mission({ endsAt: NOW }), NOW)).toBe(true);
  });

  it('leaves a running mission: nobody can plunder it yet', () => {
    expect(isWorthPlundering(mission({ endsAt: at(1) }), NOW)).toBe(false);
  });

  it('leaves one plundered as often as it can be', () => {
    expect(isWorthPlundering(mission({ plunderers: 3 }), NOW)).toBe(false);
    expect(isWorthPlundering(mission({ plunderers: 4 }), NOW)).toBe(false);
  });

  it('leaves one that pays no books', () => {
    expect(isWorthPlundering(mission({ orangeBooks: 0 }), NOW)).toBe(false);
  });

  it('leaves one last seen more than six hours ago: its owner has likely collected it', () => {
    expect(MISSION_FRESH_HOURS).toBe(6);
    expect(isWorthPlundering(mission({ lastSeenAt: at(-6 * 60) }), NOW)).toBe(true);
    expect(isWorthPlundering(mission({ lastSeenAt: at(-6 * 60 - 1) }), NOW)).toBe(false);
    expect(isWorthPlundering(mission({ lastSeenAt: at(-22 * 60) }), NOW)).toBe(false);
  });

  it('leaves one with no sighting time: it is not known to be fresh', () => {
    expect(isWorthPlundering(mission({ lastSeenAt: null }), NOW)).toBe(false);
  });

  it('takes one whose plunderers or limit are unknown', () => {
    expect(isWorthPlundering(mission({ plunderers: null }), NOW)).toBe(true);
    expect(isWorthPlundering(mission({ stealMax: null, plunderers: 5 }), NOW)).toBe(true);
  });

  it('counts the steals left, never below none', () => {
    expect(stealsLeft(mission({ plunderers: 1 }))).toBe(2);
    expect(stealsLeft(mission({ plunderers: null }))).toBe(3);
    expect(stealsLeft(mission({ plunderers: 7 }))).toBe(0);
    expect(stealsLeft(mission({ stealMax: null }))).toBeNull();
  });

  it('lists the freshest sighting first, an unseen one last', () => {
    const order = sortMissions([
      mission({ missionUuid: 'old', lastSeenAt: at(-120) }),
      mission({ missionUuid: 'unseen', lastSeenAt: null }),
      mission({ missionUuid: 'fresh', lastSeenAt: at(-2) }),
    ]).map((m) => m.missionUuid);
    expect(order).toEqual(['fresh', 'old', 'unseen']);
  });

  it('says what a steal pays, how many are left and how old the sighting is', () => {
    expect(missionLine(mission({ plunderers: 1 }), NOW)).toBe(
      '#580[X:446 Y:393] · 6 Orange Skill Books per steal · 2 loots left · Last seen 5m ago',
    );
    expect(missionLine(mission({ plunderers: 2, lastSeenAt: null }), NOW)).toBe(
      '#580[X:446 Y:393] · 6 Orange Skill Books per steal · 1 loot left',
    );
    expect(missionLine(mission({ stealMax: null }), NOW)).toBe(
      '#580[X:446 Y:393] · 6 Orange Skill Books per steal · Last seen 5m ago',
    );
  });
});

describe('huntStrip', () => {
  it('counts what is there and says how many could be placed', () => {
    const cells = huntStrip({ serverId: 580, trucks: 3, placed: 1, missions: 1 });

    expect(cells.map((c) => c.value)).toEqual(['580', '3 trucks', '1 mission']);
    expect(cells[1]?.note).toBe('1 placed on the map');
  });

  it('is blank rather than zero while loading', () => {
    const cells = huntStrip({ serverId: 580, trucks: null, placed: 0, missions: null });

    expect(cells[1]?.value).toBeNull();
    expect(cells[2]?.value).toBeNull();
  });
});

describe('filter, sort and server counts', () => {
  const a = truck({
    truckUuid: 'a',
    serverId: 581,
    goldFragments: 1,
    robTimes: 0,
    arriveAt: at(30),
  });
  const b = truck({
    truckUuid: 'b',
    serverId: 583,
    goldFragments: 3,
    robTimes: 1,
    arriveAt: at(90),
  });
  const c = truck({
    truckUuid: 'c',
    serverId: 581,
    goldFragments: 2,
    robTimes: 0,
    arriveAt: at(60),
  });
  const all = [a, b, c];

  it('filters by server, loots left and gold fragments together', () => {
    const ids = (f: Partial<TruckFilter>) =>
      filterTrucks(all, { ...NO_FILTER, ...f }).map((t) => t.truckUuid);

    expect(ids({})).toEqual(['a', 'b', 'c']);
    expect(ids({ serverId: 581 })).toEqual(['a', 'c']);
    expect(ids({ minLoots: 2 })).toEqual(['a', 'c']);
    expect(ids({ minGold: 1 })).toEqual(['a', 'b', 'c']);
    expect(ids({ minGold: 2 })).toEqual(['b', 'c']);
    expect(ids({ minGold: 3 })).toEqual(['b']);
    expect(ids({ minGold: 4 })).toEqual([]);
    expect(ids({ serverId: 581, minGold: 2 })).toEqual(['c']);
  });

  it('sorts by gold, by loots left, or by arrival, with arrival breaking ties', () => {
    const ids = (by: 'time' | 'gold' | 'loots') => sortTrucks(all, by).map((t) => t.truckUuid);

    expect(ids('time')).toEqual(['a', 'c', 'b']);
    expect(ids('gold')).toEqual(['b', 'c', 'a']);
    expect(ids('loots')).toEqual(['a', 'c', 'b']);
  });

  it('counts trucks and gold per server, and trucks at each gold step', () => {
    expect(countByServer(all)).toEqual([
      { serverId: 581, trucks: 2, gold: 3 },
      { serverId: 583, trucks: 1, gold: 3 },
    ]);
    expect(countByGold([...all, truck({ truckUuid: 'd', goldFragments: 6 })])).toEqual({
      2: 3,
      3: 2,
      4: 1,
    });
  });

  it('draws a position when there is a leg, the origin when there is only that, else nothing', () => {
    const leg = { from: { x: 1, y: 1 }, to: { x: 3, y: 3 }, startAt: at(-5), endAt: at(5) };
    const origin = { x: 9, y: 9 };

    expect(truckSpot({ leg, origin }, NOW)).toEqual({
      at: { x: 2, y: 2 },
      live: true,
      origin: false,
    });
    expect(truckSpot({ leg: null, origin }, NOW)).toEqual({
      at: origin,
      live: false,
      origin: true,
    });
    expect(truckSpot({ leg: null, origin: null }, NOW)).toBeNull();
  });
});

describe('routePath and withRoute', () => {
  // 43 -> 56 is 100 x 200 tiles: 223.6 tiles, 894.4 s at a quarter of a tile a
  // second. 56 -> 60 is 300 tiles: 1,200 s.
  const stations = new Map([
    [43, { x: 100, y: 100 }],
    [56, { x: 200, y: 300 }],
    [60, { x: 500, y: 300 }],
  ]);
  const route = { stations: [43, 56, 60], index: 1, startAt: at(-3) };
  const legTime = (dx: number, dy: number) => (Math.hypot(dx, dy) / 0.25) * 1000;

  it('lays out every leg from the one it was read on: distance at 0.25 tiles/s, a 7.4 s stop between', () => {
    const path = routePath(route, null, stations);

    expect(path.map((leg) => [leg.from, leg.to])).toEqual([
      [stations.get(43), stations.get(56)],
      [stations.get(56), stations.get(60)],
    ]);
    const first = path[0];
    const second = path[1];
    expect(first?.endAt.getTime()).toBeCloseTo(at(-3).getTime() + legTime(100, 200), 0);
    expect(second?.startAt.getTime()).toBe((first?.endAt.getTime() ?? 0) + TRUCK_STATION_STOP_MS);
    expect(second?.endAt.getTime()).toBeCloseTo(
      (second?.startAt.getTime() ?? 0) + legTime(300, 0),
      0,
    );
  });

  it("starts the first leg at the truck's origin", () => {
    const path = routePath({ ...route, index: 0 }, { x: 100, y: 50 }, stations);

    expect(path[0]?.from).toEqual({ x: 100, y: 50 });
    expect(path[0]?.to).toEqual(stations.get(43));
    expect(path).toHaveLength(3);
    expect(routePath({ ...route, index: 0 }, null, stations)).toEqual([]);
  });

  it('stops at the first station the table does not have', () => {
    const gap = new Map([...stations].filter(([no]) => no !== 60));

    expect(routePath(route, null, gap)).toHaveLength(1);
    expect(routePath({ ...route, index: 2 }, null, gap)).toEqual([]);
  });

  it("matches three real legs the game timed, from the first one's start alone", () => {
    // Map sweep of 2026-12-11: legs 15-17 of one truck, the game's own times.
    const real = new Map([
      [82, { x: 135, y: 941 }],
      [85, { x: 265, y: 947 }],
      [75, { x: 304, y: 833 }],
      [71, { x: 409, y: 780 }],
    ]);
    const path = routePath(
      { stations: [82, 85, 75, 71], index: 1, startAt: new Date(1797002359063) },
      null,
      real,
    );
    const game = [
      [1797002359063, 1797002879616],
      [1797002887017, 1797003368963],
      [1797003376363, 1797003846835],
    ];

    path.forEach((leg, i) => {
      expect(Math.abs(leg.startAt.getTime() - (game[i]?.[0] ?? 0))).toBeLessThanOrEqual(2);
      expect(Math.abs(leg.endAt.getTime() - (game[i]?.[1] ?? 0))).toBeLessThanOrEqual(2);
    });
  });

  it('keeps a truck moving past the leg it was read on', () => {
    const placed = withRoute(truck({ route }), stations);
    const firstEnd = placed.path[0]?.endAt.getTime() ?? 0;
    const secondStart = placed.path[1]?.startAt.getTime() ?? 0;
    const secondEnd = placed.path[1]?.endAt.getTime() ?? 0;

    // At the station during the stop, live.
    expect(truckPosition(placed, new Date(firstEnd + 1000))).toEqual({
      at: { x: 200, y: 300 },
      live: true,
    });
    // Halfway along the second leg.
    expect(truckPosition(placed, new Date((secondStart + secondEnd) / 2))).toEqual({
      at: { x: 350, y: 300 },
      live: true,
    });
    // At the last station once the route is done, no longer live.
    expect(truckPosition(placed, new Date(secondEnd + 60_000))).toEqual({
      at: { x: 500, y: 300 },
      live: false,
    });
    expect(currentLeg(placed, new Date(firstEnd + 1000))?.to).toEqual({ x: 500, y: 300 });
    expect(legsAhead(placed, new Date(firstEnd + 1000))).toHaveLength(1);
  });

  it('keeps a march leg as the road when there is no route, and adds one that ends later', () => {
    const leg = { from: { x: 1, y: 1 }, to: { x: 2, y: 2 }, startAt: at(-1), endAt: at(1) };

    expect(withRoute(truck({ leg }), stations).path).toEqual([leg]);
    const late = {
      from: { x: 500, y: 300 },
      to: { x: 600, y: 300 },
      startAt: at(60),
      endAt: at(67),
    };
    const both = withRoute(truck({ route, leg: late }), stations);
    expect(both.path).toHaveLength(3);
    expect(both.path[2]).toBe(late);
    // A march leg the route already covers is not added twice.
    expect(withRoute(truck({ route, leg }), stations).path).toHaveLength(2);
  });

  it('gives no road without a route, a march, or the stations', () => {
    expect(withRoute(truck(), stations).path).toEqual([]);
    expect(withRoute(truck({ route }), new Map()).path).toEqual([]);
    expect(truckPosition(withRoute(truck(), stations), NOW)).toBeNull();
  });

  it('reads the route off a view row', () => {
    const row = {
      truck_uuid: '1',
      server_id: 583,
      owner_name: null,
      alliance_abbr: null,
      quality: 5,
      goods: null,
      rob_times: 0,
      arrive_at: '2026-10-09T13:30:00Z',
      start_pos: null,
      target_pos: null,
      segment_start_at: null,
      segment_end_at: null,
      position_seen_at: null,
      cargo_seen_at: '2026-10-09T11:50:00Z',
      origin_pos: 706119,
      stations: [43, 56],
      station_index: 1,
      leg_start_at: '2026-10-09T11:58:00Z',
    };

    expect(truckFromRow(row)?.route?.stations).toEqual([43, 56]);
    expect(truckFromRow(row)?.route?.startAt).toEqual(new Date('2026-10-09T11:58:00Z'));
    expect(truckFromRow({ ...row, stations: null })?.route).toBeNull();
    expect(truckFromRow({ ...row, stations: ['x'] })?.route).toBeNull();
    expect(truckFromRow({ ...row, station_index: null })?.route).toBeNull();
    expect(truckFromRow({ ...row, leg_start_at: null })?.route).toBeNull();
  });
});

describe('gold fragments', () => {
  const gold = (num: unknown) => ({ id: GOLD_FRAGMENT_ITEM, num });
  const other = { id: '252004', num: 50 };

  it('counts 0, 1, 2, 3 and 4 gold fragments in a cargo list', () => {
    expect(goldFragmentsIn([other])).toBe(0);
    expect(goldFragmentsIn([gold(1), other])).toBe(1);
    expect(goldFragmentsIn([gold(2)])).toBe(2);
    expect(goldFragmentsIn([gold(1), other, gold(2)])).toBe(3);
    expect(goldFragmentsIn([gold(4)])).toBe(4);
  });

  it('does not count the other hero fragments as gold', () => {
    expect(goldFragmentsIn([{ id: '210318', num: 2 }, { id: '210319', num: 1 }, other])).toBe(0);
  });

  it('counts nothing for missing or malformed cargo', () => {
    expect(goldFragmentsIn(null)).toBe(0);
    expect(goldFragmentsIn(undefined)).toBe(0);
    expect(goldFragmentsIn({ id: GOLD_FRAGMENT_ITEM, num: 1 })).toBe(0);
    expect(goldFragmentsIn([null, 'x', gold(null), gold('2'), gold(-1), { num: 3 }])).toBe(0);
    // The id as the collector stores it is text; a number id still counts.
    expect(goldFragmentsIn([{ id: 210454, num: 1 }])).toBe(1);
  });

  it('marks 2, 3 and 4 or more apart, and nothing below 1', () => {
    expect([0, 1, 2, 3, 4, 7].map(goldTier)).toEqual([0, 1, 2, 3, 4, 4]);
    expect(goldTier(-1)).toBe(0);
  });

  it('turns down a purple or orange truck carrying only other hero fragments', () => {
    const row = {
      truck_uuid: '9',
      server_id: 580,
      owner_name: null,
      alliance_abbr: null,
      quality: 4,
      goods: [{ id: '210319', num: 1 }, other],
      rob_times: 0,
      arrive_at: at(60).toISOString(),
      start_pos: null,
      target_pos: null,
      segment_start_at: null,
      segment_end_at: null,
      position_seen_at: null,
      cargo_seen_at: NOW.toISOString(),
      origin_pos: null,
      stations: null,
      station_index: null,
      leg_start_at: null,
    };
    const built = truckFromRow(row);

    expect(built?.goldFragments).toBe(0);
    expect(built !== null && isWorthTaking(built, NOW)).toBe(false);
  });
});

describe('truckHeading', () => {
  const leg = (dx: number, dy: number) => ({
    from: { x: 500, y: 500 },
    to: { x: 500 + dx, y: 500 + dy },
  });

  it('numbers the eight headings clockwise from up the screen', () => {
    expect(truckHeading(leg(0, -10))).toBe(0);
    expect(truckHeading(leg(10, -10))).toBe(1);
    expect(truckHeading(leg(10, 0))).toBe(2);
    expect(truckHeading(leg(10, 10))).toBe(3);
    expect(truckHeading(leg(0, 10))).toBe(4);
    expect(truckHeading(leg(-10, 10))).toBe(5);
    expect(truckHeading(leg(-10, 0))).toBe(6);
    expect(truckHeading(leg(-10, -10))).toBe(7);
  });

  it('faces the viewer with no leg or no movement', () => {
    expect(truckHeading(null)).toBe(4);
    expect(truckHeading(leg(0, 0))).toBe(4);
  });
});

describe('what a plunder click copies', () => {
  it('copies a truck on its OWN server, wherever the map is', () => {
    const leg = { from: { x: 100, y: 200 }, to: { x: 200, y: 200 }, startAt: at(-5), endAt: at(5) };
    expect(truckShare(truck({ serverId: 566, leg }), NOW)).toBe('#566[X:150 Y:200]');
  });

  it('copies where a truck set off from when no march gave a leg', () => {
    expect(truckShare(truck({ serverId: 571, origin: { x: 7, y: 9 } }), NOW)).toBe('#571[X:7 Y:9]');
  });

  it('copies nothing for a truck nothing places', () => {
    expect(truckShare(truck(), NOW)).toBeNull();
  });

  it('copies a mission on the map it stands on', () => {
    expect(missionShare({ serverId: 583, at: { x: 446, y: 393 } })).toBe('#583[X:446 Y:393]');
  });
});
