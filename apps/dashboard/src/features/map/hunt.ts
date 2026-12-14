// Trucks worth taking and dispatch missions worth plundering (0254, 0400).
//
// Two layers on the map, both for the same reason: they are the things an
// alliance wants to hit that the game does not point out. Pure functions here
// (what counts, where a truck is, how long is left) so the rules can be checked
// without a screen; the two queries sit at the bottom.

import type { Coordinate } from '@dw/ui';
import { useQuery } from '@tanstack/react-query';
import { formatAge } from '../../lib/freshness';
import { type Translate, english } from '../../lib/i18n/core';
import { shareCoordinate } from '../../lib/shareCoordinate';
import { supabase } from '../../lib/supabase';
import type { StripCell } from './strip';

/** The game's truck quality: 1 grey, 2 green, 3 blue, 4 purple, 5 orange.
 *
 * "Gold tier or above" has no truck of its own — the scale stops at orange —
 * so the cut is purple. It does not change the answer today: hero fragments
 * were only ever seen on quality 4 and 5 trucks, 3,004 cargo readings, so the
 * cargo test below already implies it. Named anyway, so the rule is stated
 * once and a change in the game shows up as one edit.
 */
export const TRUCK_MIN_QUALITY = 4;

/** A truck can be looted twice. */
export const TRUCK_MAX_LOOTS = 2;

/** Gold in aps_dispatch_tasks.color: 2 blue, 3 purple, 4 gold. */
export const MISSION_GOLD_COLOR = 4;

/** A finished mission is listed only while it was seen this recently. It
 * stands only until its owner collects it, and the map shows no collect time:
 * on 2026-12-14, 22 of 580's 28 listed missions were last seen 7 to 22 hours
 * earlier, and the operator chose to hide anything older than this. */
export const MISSION_FRESH_HOURS = 6;

/** The Orange Skill Book's item id: what a gold mission pays, and its pin. */
export const ORANGE_SKILL_BOOK = '230101';

export const QUALITY_NAMES: Record<number, string> = {
  1: 'Grey',
  2: 'Green',
  3: 'Blue',
  4: 'Purple',
  5: 'Orange',
};

export interface Truck {
  truckUuid: string;
  serverId: number;
  ownerName: string | null;
  allianceAbbr: string | null;
  quality: number;
  heroFragments: number;
  /** Loots already taken from it. */
  robTimes: number | null;
  /** When the whole trip ends. */
  arriveAt: Date;
  leg: TruckLeg | null;
  /** The route and current leg from the interception list, which names stations
   * by number; `withRouteLeg` turns it into a `leg` once the stations are known. */
  route: TruckRoute | null;
  /** Where the interception list says it set off from. Not where it is. */
  origin: Coordinate | null;
  positionSeenAt: Date | null;
  cargoSeenAt: Date | null;
}

export interface TruckRoute {
  stations: number[];
  /** The station it is heading for; the leg starts at the one before. */
  index: number;
  startAt: Date;
  endAt: Date;
}

export interface TruckLeg {
  from: Coordinate;
  to: Coordinate;
  startAt: Date;
  endAt: Date;
}

export interface Mission {
  missionUuid: string;
  serverId: number;
  at: Coordinate;
  ownerName: string | null;
  allianceAbbr: string | null;
  orangeBooks: number;
  stealMax: number | null;
  /** Players the tile lists as having plundered it (f101.f7, 0400). Null when
   * the tile did not decode: unknown, not none. */
  plunderers: number | null;
  /** When its timer runs out. A mission is plundered after this, not before. */
  endsAt: Date;
  /** The newest sighting of it, or the newest pan that named it (0400). A
   * finished mission waits only until its owner collects it. */
  lastSeenAt: Date | null;
}

/** `y * 1000 + x + 1`, the game's point id — the same unpacking the collector uses. */
export function pointToCoordinate(point: number): Coordinate {
  return { x: (point % 1000) - 1, y: Math.floor(point / 1000) };
}

/** A truck that is worth a march: top quality, carrying a hero fragment, still
 * on the road. */
export function isWorthTaking(truck: Truck, now: Date): boolean {
  return (
    truck.quality >= TRUCK_MIN_QUALITY &&
    truck.heroFragments > 0 &&
    truck.arriveAt.getTime() > now.getTime() &&
    lootsLeft(truck) > 0
  );
}

export function lootsLeft(truck: Pick<Truck, 'robTimes'>): number {
  // Unknown counts as untouched: the list is the only place it is read, and it
  // always carries it, so null means "not yet seen" rather than "taken".
  return Math.max(0, TRUCK_MAX_LOOTS - (truck.robTimes ?? 0));
}

/** When the loot count was last read: the newer of the list and the march,
 * since the view takes it from whichever came last. A truck looted since then
 * still shows the old count, so the row says how old the count is. */
export function lootsSeenAt(truck: Pick<Truck, 'positionSeenAt' | 'cargoSeenAt'>): Date | null {
  const { positionSeenAt: a, cargoSeenAt: b } = truck;
  if (a === null || b === null) return a ?? b;
  return a > b ? a : b;
}

export interface TruckPosition {
  at: Coordinate;
  /** True while the leg the position came from is still being walked. After it
   * ends the truck has moved on to a leg we did not see, and this is only the
   * last place it was known to be. */
  live: boolean;
}

/** Where a truck is: straight along the leg it was last seen on. */
export function truckPosition(truck: Pick<Truck, 'leg'>, now: Date): TruckPosition | null {
  const leg = truck.leg;
  if (leg === null) return null;
  const span = leg.endAt.getTime() - leg.startAt.getTime();
  const gone = now.getTime() - leg.startAt.getTime();
  if (span <= 0 || gone >= span) return { at: leg.to, live: false };
  const t = Math.max(0, gone / span);
  return {
    at: {
      x: Math.round(leg.from.x + (leg.to.x - leg.from.x) * t),
      y: Math.round(leg.from.y + (leg.to.y - leg.from.y) * t),
    },
    live: true,
  };
}

/** Which of the client's eight truck pictures faces the way a truck is going:
 * 0 up the screen, then each 45 degrees clockwise (2 right, 4 down, 6 left).
 * A truck with no leg faces the viewer. */
export function truckHeading(leg: Pick<TruckLeg, 'from' | 'to'> | null): number {
  if (leg === null) return 4;
  const dx = leg.to.x - leg.from.x;
  const dy = leg.to.y - leg.from.y;
  if (dx === 0 && dy === 0) return 4;
  const turns = Math.atan2(dx, -dy) / (Math.PI / 4);
  return ((Math.round(turns) % 8) + 8) % 8;
}

export interface TruckSpot extends TruckPosition {
  /** True when this is only where the truck set off from. */
  origin: boolean;
}

/** What to draw for a truck: its position when a march gave one, otherwise
 * where the list says it left from, otherwise nothing. */
export function truckSpot(truck: Pick<Truck, 'leg' | 'origin'>, now: Date): TruckSpot | null {
  const position = truckPosition(truck, now);
  if (position !== null) return { ...position, origin: false };
  if (truck.origin !== null) return { at: truck.origin, live: false, origin: true };
  return null;
}

export type TruckSort = 'time' | 'shards' | 'loots';

export interface TruckFilter {
  /** Null: every server. */
  serverId: number | null;
  /** At least this many loots left (1 or 2). 0: no minimum. */
  minLoots: number;
  /** At least this many hero fragments. 0: no minimum. */
  minShards: number;
}

export const NO_FILTER: TruckFilter = { serverId: null, minLoots: 0, minShards: 0 };

export function filterTrucks(trucks: readonly Truck[], filter: TruckFilter): Truck[] {
  return trucks.filter(
    (truck) =>
      (filter.serverId === null || truck.serverId === filter.serverId) &&
      lootsLeft(truck) >= filter.minLoots &&
      truck.heroFragments >= filter.minShards,
  );
}

/** Most shards first, most loots left first, or soonest to arrive first; ties
 * fall back to the arrival time so the order never shuffles between refreshes. */
export function sortTrucks(trucks: readonly Truck[], by: TruckSort): Truck[] {
  const arrival = (a: Truck, b: Truck) => a.arriveAt.getTime() - b.arriveAt.getTime();
  const key = (truck: Truck) =>
    by === 'shards' ? truck.heroFragments : by === 'loots' ? lootsLeft(truck) : 0;
  return [...trucks].sort((a, b) => key(b) - key(a) || arrival(a, b));
}

export interface ServerCount {
  serverId: number;
  trucks: number;
  shards: number;
}

/** How many trucks, and how many hero fragments in them, each server has. */
export function countByServer(trucks: readonly Truck[]): ServerCount[] {
  const found = new Map<number, ServerCount>();
  for (const truck of trucks) {
    const entry = found.get(truck.serverId) ?? { serverId: truck.serverId, trucks: 0, shards: 0 };
    entry.trucks += 1;
    entry.shards += truck.heroFragments;
    found.set(truck.serverId, entry);
  }
  return [...found.values()].sort((a, b) => a.serverId - b.serverId);
}

/** "1h 12m", "9m", "under a minute"; "gone" once it has passed. */
export function timeLeft(until: Date, now: Date, t: Translate = english): string {
  const minutes = Math.floor((until.getTime() - now.getTime()) / 60_000);
  if (minutes < 0) return t('gone');
  if (minutes < 1) return t('under a minute');
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${String(minutes % 60).padStart(2, '0')}m`;
}

/** Steals a mission has left: the catalogue's limit less the players its tile
 * lists. Null when the catalogue gives no limit. An unreadable list counts as
 * untouched, the way a truck's unread loot count does. */
export function stealsLeft(mission: Pick<Mission, 'stealMax' | 'plunderers'>): number | null {
  if (mission.stealMax === null) return null;
  return Math.max(0, mission.stealMax - (mission.plunderers ?? 0));
}

/** A mission worth a march: it pays Orange Skill Books, its timer has run out,
 * it has steals left, and it was seen in the last MISSION_FRESH_HOURS. A
 * mission is plundered AFTER it finishes - it stays on the map until its owner
 * collects it - and a running one cannot be touched: in the committed viewport
 * fixture none of the 17 running missions lists a plunderer, 4 of the 21
 * finished ones do (0400). The query already asks for books; the rule says it
 * again, as isWorthTaking does for trucks. A mission with no sighting time is
 * not known to be fresh, so it is left out. */
export function isWorthPlundering(
  mission: Pick<Mission, 'orangeBooks' | 'endsAt' | 'stealMax' | 'plunderers' | 'lastSeenAt'>,
  now: Date,
): boolean {
  return (
    mission.orangeBooks > 0 &&
    mission.endsAt.getTime() <= now.getTime() &&
    stealsLeft(mission) !== 0 &&
    mission.lastSeenAt !== null &&
    now.getTime() - mission.lastSeenAt.getTime() <= MISSION_FRESH_HOURS * 3_600_000
  );
}

/** The freshest sighting first: a finished mission is gone once its owner
 * collects it, so the newest reading is the likeliest still to be there. */
export function sortMissions(missions: readonly Mission[]): Mission[] {
  const seen = (mission: Mission) => mission.lastSeenAt?.getTime() ?? 0;
  return [...missions].sort(
    (a, b) =>
      seen(b) - seen(a) ||
      a.endsAt.getTime() - b.endsAt.getTime() ||
      a.missionUuid.localeCompare(b.missionUuid),
  );
}

/** What clicking a truck copies: `#566[X:512 Y:300]`, on the TRUCK's server,
 * so a truck listed while another map is open still pastes as a place on its
 * own ground. Null when nothing says where it is. */
export function truckShare(
  truck: Pick<Truck, 'serverId' | 'leg' | 'origin'>,
  now: Date,
): string | null {
  const spot = truckSpot(truck, now);
  return spot === null ? null : shareCoordinate(truck.serverId, spot.at);
}

/** What clicking a plunder mission copies, on the map it stands on (0334). The
 * tile's own coordinate: unlike a treasure site's, it has not been checked
 * against a link the game shared. */
export function missionShare(mission: Pick<Mission, 'serverId' | 'at'>): string {
  return shareCoordinate(mission.serverId, mission.at);
}

/** A plunderable mission's row in the Missions list: where, what a steal pays,
 * how many steals are left, and how old the sighting is - the last because a
 * finished mission is gone the moment its owner collects it. */
export function missionLine(mission: Mission, now: Date, t: Translate = english): string {
  const left = stealsLeft(mission);
  return [
    missionShare(mission),
    t('{count} Orange Skill Books per steal', { count: mission.orangeBooks }),
    left === null
      ? null
      : left === 1
        ? t('{count} loot left', { count: left })
        : t('{count} loots left', { count: left }),
    mission.lastSeenAt === null
      ? null
      : t('Last seen {ago}', { ago: formatAge(mission.lastSeenAt.toISOString(), now, t) }),
  ]
    .filter((part): part is string => part !== null)
    .join(' · ');
}

export interface HuntStripInput {
  serverId: number;
  trucks: number | null;
  /** How many of those the map could place. */
  placed: number;
  missions: number | null;
}

export function huntStrip(input: HuntStripInput): StripCell[] {
  const count = (n: number | null, one: string, many: string) =>
    n === null ? null : `${n} ${n === 1 ? one : many}`;
  return [
    { label: 'Server', value: String(input.serverId) },
    {
      label: 'Trucks',
      value: count(input.trucks, 'truck', 'trucks'),
      note:
        input.trucks === null || input.trucks === 0
          ? 'purple or orange, carrying a hero fragment'
          : `${input.placed} placed on the map`,
    },
    {
      label: 'Plunder',
      value: count(input.missions, 'mission', 'missions'),
      note: 'gold, paying Orange Skill Books',
    },
  ];
}

type TruckRow = {
  truck_uuid: string | null;
  server_id: number | null;
  owner_name: string | null;
  alliance_abbr: string | null;
  quality: number | null;
  hero_fragments: number | null;
  rob_times: number | null;
  arrive_at: string | null;
  start_pos: number | null;
  target_pos: number | null;
  segment_start_at: string | null;
  segment_end_at: string | null;
  position_seen_at: string | null;
  cargo_seen_at: string | null;
  origin_pos: number | null;
  stations: unknown;
  station_index: number | null;
  leg_start_at: string | null;
  leg_end_at: string | null;
};

const date = (value: string | null): Date | null => (value === null ? null : new Date(value));

function routeFromRow(row: TruckRow): TruckRoute | null {
  const startAt = date(row.leg_start_at);
  const endAt = date(row.leg_end_at);
  if (
    !Array.isArray(row.stations) ||
    !row.stations.every((n) => typeof n === 'number') ||
    row.station_index === null ||
    startAt === null ||
    endAt === null
  ) {
    return null;
  }
  return { stations: row.stations as number[], index: row.station_index, startAt, endAt };
}

/** A truck whose road was never pushed gets one from its route: the leg to
 * `stations[index]` starts at `stations[index - 1]`. Left alone when a march
 * already gave a leg, or when either station is not in the table. */
export function withRouteLeg(truck: Truck, stations: ReadonlyMap<number, Coordinate>): Truck {
  const route = truck.route;
  if (truck.leg !== null || route === null || route.index < 1) return truck;
  const fromNo = route.stations[route.index - 1];
  const toNo = route.stations[route.index];
  const from = fromNo === undefined ? undefined : stations.get(fromNo);
  const to = toNo === undefined ? undefined : stations.get(toNo);
  if (from === undefined || to === undefined) return truck;
  return { ...truck, leg: { from, to, startAt: route.startAt, endAt: route.endAt } };
}

/** A row is dropped, not guessed at, when it lacks what the rules need. */
export function truckFromRow(row: TruckRow): Truck | null {
  const arriveAt = date(row.arrive_at);
  if (
    row.truck_uuid === null ||
    row.server_id === null ||
    row.quality === null ||
    arriveAt === null
  ) {
    return null;
  }
  const startAt = date(row.segment_start_at);
  const endAt = date(row.segment_end_at);
  const leg: TruckLeg | null =
    row.start_pos !== null && row.target_pos !== null && startAt !== null && endAt !== null
      ? {
          from: pointToCoordinate(row.start_pos),
          to: pointToCoordinate(row.target_pos),
          startAt,
          endAt,
        }
      : null;
  return {
    truckUuid: row.truck_uuid,
    serverId: row.server_id,
    ownerName: row.owner_name,
    allianceAbbr: row.alliance_abbr,
    quality: row.quality,
    heroFragments: row.hero_fragments ?? 0,
    robTimes: row.rob_times,
    arriveAt,
    leg,
    route: routeFromRow(row),
    origin: row.origin_pos === null ? null : pointToCoordinate(row.origin_pos),
    positionSeenAt: date(row.position_seen_at),
    cargoSeenAt: date(row.cargo_seen_at),
  };
}

type MissionRow = {
  mission_uuid: string | null;
  server_id: number | null;
  x: number | null;
  y: number | null;
  owner_name: string | null;
  alliance_abbr: string | null;
  orange_books: number | null;
  steal_max: number | null;
  plunderers: number | null;
  ends_at: string | null;
  last_seen_at: string | null;
};

export function missionFromRow(row: MissionRow): Mission | null {
  const endsAt = date(row.ends_at);
  if (
    row.mission_uuid === null ||
    row.server_id === null ||
    row.x === null ||
    row.y === null ||
    endsAt === null
  ) {
    return null;
  }
  return {
    missionUuid: row.mission_uuid,
    serverId: row.server_id,
    at: { x: row.x, y: row.y },
    ownerName: row.owner_name,
    allianceAbbr: row.alliance_abbr,
    orangeBooks: row.orange_books ?? 0,
    stealMax: row.steal_max,
    plunderers: row.plunderers,
    endsAt,
    lastSeenAt: date(row.last_seen_at),
  };
}

const REFRESH_MS = 60_000;

/** Every server's trucks. The interception list covers the whole group, and the
 * trucks worth taking are mostly on other servers than the one being looked at. */
export async function fetchTrucks(): Promise<Truck[]> {
  const { data, error } = await supabase
    .from('world_trucks_latest')
    .select(
      'truck_uuid, server_id, owner_name, alliance_abbr, quality, hero_fragments, rob_times, arrive_at, start_pos, target_pos, segment_start_at, segment_end_at, position_seen_at, cargo_seen_at, origin_pos, stations, station_index, leg_start_at, leg_end_at',
    )
    .gte('quality', TRUCK_MIN_QUALITY)
    .gt('hero_fragments', 0)
    .order('arrive_at', { ascending: true });
  if (error) {
    if (error.code === '42501') return [];
    throw new Error(`trucks query failed: ${error.message}`);
  }
  const trucks: Truck[] = [];
  for (const row of data ?? []) {
    const truck = truckFromRow(row);
    if (truck !== null) trucks.push(truck);
  }
  return trucks;
}

/** Every gold mission paying books that still stands on this server, running
 * or finished. Running ones are fetched too so a mission turns plunderable on
 * screen the minute its timer ends, not at the next refresh; the screen shows
 * only what `isWorthPlundering` passes. */
export async function fetchMissions(serverId: number): Promise<Mission[]> {
  const { data, error } = await supabase
    .from('dispatch_missions_live')
    .select(
      'mission_uuid, server_id, x, y, owner_name, alliance_abbr, orange_books, steal_max, plunderers, ends_at, last_seen_at',
    )
    .eq('server_id', serverId)
    .eq('color', MISSION_GOLD_COLOR)
    .gt('orange_books', 0)
    .order('ends_at', { ascending: true });
  if (error) {
    if (error.code === '42501') return [];
    throw new Error(`missions query failed: ${error.message}`);
  }
  const missions: Mission[] = [];
  for (const row of data ?? []) {
    const mission = missionFromRow(row);
    if (mission !== null) missions.push(mission);
  }
  return missions;
}

export async function fetchStations(): Promise<Map<number, Coordinate>> {
  const { data, error } = await supabase.from('game_train_stations').select('station_no, x, y');
  if (error) {
    if (error.code === '42501') return new Map();
    throw new Error(`stations query failed: ${error.message}`);
  }
  return new Map((data ?? []).map((row) => [row.station_no, { x: row.x, y: row.y }]));
}

export function useStations() {
  return useQuery({
    queryKey: ['map', 'stations'],
    queryFn: fetchStations,
    // Stations do not move; a new one only appears when the table is refilled.
    staleTime: 60 * 60_000,
  });
}

export function useTrucks() {
  return useQuery({
    queryKey: ['map', 'trucks'],
    queryFn: fetchTrucks,
    staleTime: REFRESH_MS / 2,
    refetchInterval: REFRESH_MS,
  });
}

export function useMissions(serverId: number | null) {
  return useQuery({
    queryKey: ['map', 'missions', serverId],
    queryFn: () => fetchMissions(serverId as number),
    enabled: serverId !== null,
    staleTime: REFRESH_MS / 2,
    refetchInterval: REFRESH_MS,
  });
}
