// The Kill day radar (0423): the bases of whom 579 and 580 face in the duel.
//
// `kill_day_status` says whom and when and is a few hundred bytes, so it is asked
// often; `kill_day_radar` is a whole server's bases, so it is asked again only
// when the status says the map has been read since (KillDayPage).
//
// Since 0463 the page also works for a server the reader names, once a scan of it has
// been asked for on the kill day: `kill_day_server` is its half of the status.
//
// The list is what the latest scan saw, in an alliance (0424). A marked base comes
// whatever became of it, and shows under Marked alone, where it can be let go.

import type { Coordinate } from '@dw/ui';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { type Atlas, isShielded } from '../map/atlas';

export interface Target {
  homeServerId: number;
  serverId: number;
  homeCode: string | null;
  opponentCode: string | null;
  startsAt: Date;
  endsAt: Date;
  /** The newest sighting on the opponent's map; null when never scanned. */
  seenAt: Date | null;
  /** A scan a member asked for that is not in yet. */
  scanAskedAt: Date | null;
  /** This member is among those who asked, and is told when it is done. */
  scanMine: boolean;
  /** Nobody took that request in time: it may be made again. */
  scanMissed: boolean;
  /** The collector could not read the map: when a scan may be asked for again. */
  scanRetryAt: Date | null;
}

/** A server the reader named, which neither of ours faces (0463). */
export interface OtherTarget extends Target {
  /** Somebody has asked for it since the day began, so its bases are here. */
  asked: boolean;
}

export interface KillDay {
  homeServers: number[];
  targets: Target[];
  /** Whether a collector is there to take a request for a scan (0425). */
  scanOnRequest: boolean;
  /** The servers that may be named; null before 0463. */
  servers: number[] | null;
  /** The running kill day, or the next. */
  startsAt: Date | null;
  endsAt: Date | null;
}

export interface EnemyBase {
  /** Text all the way: past MAX_SAFE_INTEGER, where a number is rounded. */
  gameUid: string;
  /** The map it stands on, which is ours once it has jumped to us. */
  serverId: number;
  at: Coordinate;
  name: string | null;
  level: number | null;
  code: string | null;
  power: number | null;
  seenAt: Date;
  /** What the map tile carries, not the real end (0444): only for `isShielded`. */
  shieldEnd: Date | null;
  /** First seen without the shield it had. */
  openSince: Date | null;
  movedAt: Date | null;
  from: { serverId: number; at: Coordinate } | null;
  marked: boolean;
  /** Null when the player is not on file: nothing to open. */
  playerId: string | null;
  /** The latest scan of the map it stands on saw it. */
  inScan: boolean;
  /** As on the server map (0428). */
  skin: number | null;
  skinEnd: Date | null;
}

/** How many a member may mark (0423's set_kill_day_watch). */
export const MAX_MARKS = 50;

const num = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;
const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value : null;
const epoch = (value: unknown): Date | null => {
  const seconds = num(value);
  return seconds === null ? null : new Date(seconds * 1000);
};
const iso = (value: unknown): Date | null => {
  const at = typeof value === 'string' ? new Date(value) : null;
  return at === null || Number.isNaN(at.getTime()) ? null : at;
};

/** Null for an account the database does not answer. */
export function parseKillDay(json: unknown): KillDay | null {
  if (typeof json !== 'object' || json === null) return null;
  const {
    home_servers: homes,
    targets,
    scan_on_request: onRequest,
    servers,
    starts_at: startsAt,
    ends_at: endsAt,
  } = json as Record<string, unknown>;
  return {
    servers: Array.isArray(servers) ? servers.filter((id) => num(id) !== null) : null,
    startsAt: iso(startsAt),
    endsAt: iso(endsAt),
    scanOnRequest: onRequest === true,
    homeServers: (Array.isArray(homes) ? homes : []).filter((id) => num(id) !== null),
    targets: (Array.isArray(targets) ? targets : []).flatMap((raw) => {
      const row = raw as Record<string, unknown>;
      const homeServerId = num(row.home_server_id);
      const serverId = num(row.server_id);
      const startsAt = iso(row.starts_at);
      const endsAt = iso(row.ends_at);
      if (homeServerId === null || serverId === null || startsAt === null || endsAt === null) {
        return [];
      }
      return [
        {
          homeServerId,
          serverId,
          homeCode: text(row.home_code),
          opponentCode: text(row.opponent_code),
          startsAt,
          endsAt,
          seenAt: iso(row.seen_at),
          ...parseScan(row),
        },
      ];
    }),
  };
}

const parseScan = (row: Record<string, unknown>) => ({
  scanAskedAt: iso(row.scan_asked_at),
  scanMine: row.scan_mine === true,
  scanMissed: row.scan_state === 'missed',
  scanRetryAt: row.scan_state === 'failed' ? iso(row.scan_retry_at) : null,
});

/** Null for a server that may not be named, and while the day's hours are not known. */
export function parseOtherServer(json: unknown, day: KillDay): OtherTarget | null {
  if (typeof json !== 'object' || json === null) return null;
  const row = json as Record<string, unknown>;
  const serverId = num(row.server_id);
  if (serverId === null || day.startsAt === null || day.endsAt === null) return null;
  return {
    homeServerId: 0,
    serverId,
    homeCode: null,
    opponentCode: null,
    startsAt: day.startsAt,
    endsAt: day.endsAt,
    seenAt: iso(row.seen_at),
    asked: row.asked === true,
    ...parseScan(row),
  };
}

/** 0428's array per base; 0424's, without the last two, reads as no skin. One that cannot be placed is dropped, not guessed at. */
export function parseRadar(json: unknown): EnemyBase[] {
  return (Array.isArray(json) ? json : []).flatMap((raw) => {
    if (!Array.isArray(raw)) return [];
    const [uid, server, x, y, name, level, code, power, seen, shield, open, moved] = raw;
    const [fromServer, fromX, fromY, marked, playerId, inScan, skin, skinEnd] = raw.slice(12);
    const gameUid = text(uid);
    const serverId = num(server);
    const at = { x: num(x), y: num(y) };
    const seenAt = epoch(seen);
    if (gameUid === null || serverId === null || seenAt === null) return [];
    if (at.x === null || at.y === null) return [];
    const from = { serverId: num(fromServer), x: num(fromX), y: num(fromY) };
    return [
      {
        gameUid,
        serverId,
        at: { x: at.x, y: at.y },
        name: text(name),
        level: num(level),
        code: text(code),
        power: num(power),
        seenAt,
        shieldEnd: epoch(shield),
        openSince: epoch(open),
        movedAt: epoch(moved),
        from:
          from.serverId === null || from.x === null || from.y === null
            ? null
            : { serverId: from.serverId, at: { x: from.x, y: from.y } },
        marked: marked === true,
        playerId: text(playerId),
        inScan: inScan !== false,
        skin: num(skin),
        skinEnd: epoch(skinEnd),
      },
    ];
  });
}

export type RadarView = 'all' | 'marked' | 'alarm' | 'open' | 'shielded' | 'moved';

/** Is it one the page lists? A base in no alliance is not (the owner, 2026-12-24). */
const isListed = (base: EnemyBase) => base.code !== null && base.inScan;

export function inView(base: EnemyBase, view: RadarView, alarms: readonly string[] = []): boolean {
  if (view === 'marked') return base.marked;
  if (view === 'alarm') return alarms.includes(base.gameUid);
  if (!isListed(base)) return false;
  switch (view) {
    case 'all':
      return true;
    case 'open':
      return !isShielded(base);
    case 'shielded':
      return isShielded(base);
    case 'moved':
      return base.movedAt !== null;
  }
}

/** A base as the table sorts and searches it. */
export interface RadarRow {
  gameUid: string;
  name: string | null;
  code: string | null;
  /** `[TAG] Name`, so a tag typed with its brackets is found too. */
  label: string;
  level: number | null;
  power: number | null;
  /** 1 when it was seen shielded, 0 when not: the open ones sort first. */
  shielded: 0 | 1;
  movedAt: number | null;
  seenAt: number;
  marked: boolean;
  /** In the very alliance ours is matched against. */
  rival: boolean;
  base: EnemyBase;
}

/** Strongest first, which is what is left of the order where a sort ties. */
export function radarRows(
  bases: readonly EnemyBase[],
  {
    view,
    minLevel,
    alliance = null,
    rivals = [],
    alarms = [],
  }: {
    view: RadarView;
    minLevel: number;
    /** One tag, or null for all of them. */
    alliance?: string | null;
    rivals?: readonly string[];
    /** The uids an alarm is set on. */
    alarms?: readonly string[];
  },
): RadarRow[] {
  return bases
    .filter(
      (base) =>
        (base.level ?? 0) >= minLevel &&
        (alliance === null || base.code === alliance) &&
        inView(base, view, alarms),
    )
    .sort((a, b) => (b.power ?? -1) - (a.power ?? -1))
    .map((base) => ({
      gameUid: base.gameUid,
      name: base.name,
      code: base.code,
      label: `${base.code === null ? '' : `[${base.code}] `}${base.name ?? ''}`,
      level: base.level,
      power: base.power,
      shielded: isShielded(base) ? 1 : 0,
      movedAt: base.movedAt?.getTime() ?? null,
      seenAt: base.seenAt.getTime(),
      marked: base.marked,
      rival: base.code !== null && rivals.includes(base.code),
      base,
    }));
}

/** The tags on the list with how many bases each has: whom we face first, then
 * the largest. */
export function allianceOptions(
  bases: readonly EnemyBase[],
  rivals: readonly string[],
): { code: string; count: number; rival: boolean }[] {
  const counts = new Map<string, number>();
  for (const base of bases) {
    if (base.code !== null && isListed(base)) {
      counts.set(base.code, (counts.get(base.code) ?? 0) + 1);
    }
  }
  return [...counts]
    .map(([code, count]) => ({ code, count, rival: rivals.includes(code) }))
    .sort(
      (a, b) =>
        Number(b.rival) - Number(a.rival) || b.count - a.count || a.code.localeCompare(b.code),
    );
}

/** The rows as the server map draws them. A base goes by its place in `rows`: the
 * map keys on a number, and these uids are rounded as one. `rival` is the index
 * of the alliance we face, which the map colours as it does ours on its own page. */
export function radarAtlas(rows: readonly RadarRow[]): { atlas: Atlas; rival: number } {
  const codes = [...new Set(rows.flatMap((row) => (row.code === null ? [] : [row.code])))];
  const alliances = codes.map((code) => {
    const theirs = rows.filter((row) => row.code === code);
    return {
      id: code,
      code,
      name: null,
      bases: theirs.length,
      // The map names the strongest few: the one we face is always among them.
      power: theirs[0]?.rival
        ? Number.MAX_SAFE_INTEGER
        : theirs.reduce((sum, row) => sum + (row.power ?? 0), 0),
    };
  });
  return {
    atlas: {
      alliances,
      bases: rows.map((row, index) => ({
        gameUid: index,
        at: row.base.at,
        hq: row.level,
        power: row.power,
        alliance: row.code === null ? -1 : codes.indexOf(row.code),
        seenAt: row.base.seenAt,
        name: row.name,
        shieldEnd: row.base.shieldEnd,
        skin: row.base.skin,
        skinEnd: row.base.skinEnd,
      })),
    },
    rival: codes.findIndex((code) => rows.some((row) => row.code === code && row.rival)),
  };
}

/** One tab per server of ours: whom it faces, or null while that is unknown. */
export interface Front {
  key: string;
  homeServerId: number;
  target: Target | null;
  /** The tags of the alliances ours are matched against over there. */
  rivals: string[];
}

export function fronts(day: KillDay): Front[] {
  return [...day.homeServers]
    .sort((a, b) => b - a)
    .flatMap((homeServerId): Front[] => {
      const seen = new Set<number>();
      // Two alliances of one server may face the same one: one map, one tab.
      const facing = day.targets.filter((target) => {
        if (target.homeServerId !== homeServerId || seen.has(target.serverId)) return false;
        seen.add(target.serverId);
        return true;
      });
      if (facing.length === 0)
        return [{ key: `${homeServerId}`, homeServerId, target: null, rivals: [] }];
      return facing.map((target) => ({
        key: `${homeServerId}-${target.serverId}`,
        homeServerId,
        target,
        rivals: day.targets.flatMap((other) =>
          other.homeServerId === homeServerId &&
          other.serverId === target.serverId &&
          other.opponentCode !== null
            ? [other.opponentCode]
            : [],
        ),
      }));
    });
}

// ------------------------------------------------------------------ the queries

/** A scan lands within a minute; this is how soon the page notices it. */
const STATUS_MS = 20_000;
/** And how often it asks regardless: a base that jumped to us is not on the
 * opponent's map, so the status does not say it was seen. */
const RADAR_MS = 120_000;

/** "missing": the database part is not applied yet. Null: not for this account. */
export async function fetchKillDay(): Promise<KillDay | 'missing' | null> {
  const { data, error } = await supabase.rpc('kill_day_status');
  // Merged before 0423 was pushed.
  if (error?.code === 'PGRST202') return 'missing';
  if (error) throw new Error(`kill day query failed: ${error.message}`);
  return parseKillDay(data);
}

export function useKillDay() {
  return useQuery({
    queryKey: ['killDay', 'status'],
    queryFn: fetchKillDay,
    refetchInterval: STATUS_MS,
  });
}

/** As often as the status, and only while that server is on the page. */
export function useOtherServer(serverId: number | null) {
  return useQuery({
    queryKey: ['killDay', 'server', serverId],
    enabled: serverId !== null,
    queryFn: async (): Promise<unknown> => {
      const { data, error } = await supabase.rpc('kill_day_server', {
        p_server_id: serverId ?? 0,
      });
      if (error) throw new Error(`kill day server query failed: ${error.message}`);
      return data;
    },
    refetchInterval: STATUS_MS,
  });
}

export const radarKey = (serverId: number) => ['killDay', 'radar', serverId] as const;

export async function fetchRadar(serverId: number): Promise<EnemyBase[]> {
  const { data, error } = await supabase.rpc('kill_day_radar', { p_server_id: serverId });
  if (error) throw new Error(`kill day radar query failed: ${error.message}`);
  return parseRadar(data);
}

export function useRadar(serverId: number) {
  return useQuery({
    queryKey: radarKey(serverId),
    queryFn: () => fetchRadar(serverId),
    refetchInterval: RADAR_MS,
  });
}

export type MarkAnswer = 'on' | 'off' | 'full' | 'not_there';

export async function setMark(gameUid: string, on: boolean): Promise<MarkAnswer> {
  const { data, error } = await supabase.rpc('set_kill_day_watch', {
    p_game_uid: gameUid,
    p_on: on,
  });
  if (error) throw new Error(error.message);
  return data as MarkAnswer;
}

export type ScanAnswer =
  | 'asked'
  | 'waiting'
  | 'fresh'
  | 'off'
  | 'not_there'
  | 'closed'
  | 'failed'
  | 'too_soon'
  | 'busy';

/** Asks the collector to read that server's map now (0425, 0463). `retryAt`: when a
 * refusal ends, where the database knows. */
export async function askForScan(
  serverId: number,
): Promise<{ answer: ScanAnswer; retryAt: Date | null }> {
  const args = { p_server_id: serverId };
  const { data, error } = await supabase.rpc('ask_kill_day_scan', args);
  if (error?.code === 'PGRST202') {
    // Before 0463.
    const old = await supabase.rpc('request_kill_day_scan', args);
    if (old.error) throw new Error(old.error.message);
    return { answer: old.data as ScanAnswer, retryAt: null };
  }
  if (error) throw new Error(error.message);
  const { answer, retry_at: retryAt } = data as { answer: ScanAnswer; retry_at: string | null };
  return { answer, retryAt: iso(retryAt) };
}

const ALARMS_KEY = ['killDay', 'alarms'] as const;

/** The uids of the bases this member has a shield alarm on; null before 0426. */
export async function fetchAlarms(): Promise<string[] | null> {
  const { data, error } = await supabase.rpc('kill_day_alarms');
  if (error?.code === 'PGRST202') return null;
  if (error) throw new Error(error.message);
  return (Array.isArray(data) ? data : []).filter((uid) => typeof uid === 'string');
}

export const useAlarms = () =>
  useQuery({ queryKey: ALARMS_KEY, queryFn: fetchAlarms, refetchInterval: RADAR_MS });

export type AlarmAnswer = 'on' | 'off' | 'no_shield' | 'full' | 'not_there';

/** An alarm for that base being seen without its shield, on any day; it rings once. */
export async function setAlarm(gameUid: string, on: boolean): Promise<AlarmAnswer> {
  const { data, error } = await supabase.rpc('set_kill_day_alarm', {
    p_game_uid: gameUid,
    p_on: on,
    // Before 0444 the database refused a shield that outlasts the kill day without this.
    p_late: true,
  });
  if (error) throw new Error(error.message);
  return data as AlarmAnswer;
}
