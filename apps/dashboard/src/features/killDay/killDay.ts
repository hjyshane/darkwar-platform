// The Kill day radar (0423): the bases of whom 579 and 580 face in the duel.
//
// `kill_day_status` says whom and when and is a few hundred bytes, so it is asked
// often; `kill_day_radar` is a whole server's bases, so it is asked again only
// when the status says the map has been read since (KillDayPage).

import type { Coordinate } from '@dw/ui';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';

export interface Target {
  homeServerId: number;
  serverId: number;
  homeCode: string | null;
  opponentCode: string | null;
  startsAt: Date;
  endsAt: Date;
  /** The newest sighting on the opponent's map; null when never scanned. */
  seenAt: Date | null;
}

export interface KillDay {
  homeServers: number[];
  targets: Target[];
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
  shieldEnd: Date | null;
  /** First seen without the shield it had. */
  openSince: Date | null;
  movedAt: Date | null;
  from: { serverId: number; at: Coordinate } | null;
  marked: boolean;
}

/** `open`: seen without a shield. `due`: its shield has run out since it was
 * seen, so it should be open unless it was renewed. */
export type ShieldState = 'open' | 'due' | 'shielded';

export const SOON_MS = 60 * 60_000;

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
  const { home_servers: homes, targets } = json as { home_servers?: unknown; targets?: unknown };
  return {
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
        },
      ];
    }),
  };
}

/** 0423's array per base. One that cannot be placed is dropped, not guessed at. */
export function parseRadar(json: unknown): EnemyBase[] {
  return (Array.isArray(json) ? json : []).flatMap((raw) => {
    if (!Array.isArray(raw)) return [];
    const [uid, server, x, y, name, level, code, power, seen, shield, open, moved] = raw;
    const [fromServer, fromX, fromY, marked] = raw.slice(12);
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
      },
    ];
  });
}

export function shieldState(base: Pick<EnemyBase, 'shieldEnd' | 'seenAt'>, now: Date): ShieldState {
  const end = base.shieldEnd?.getTime() ?? null;
  if (end === null || end <= base.seenAt.getTime()) return 'open';
  return end <= now.getTime() ? 'due' : 'shielded';
}

export type RadarView = 'all' | 'marked' | 'open' | 'soon' | 'shielded' | 'moved';

export function inView(base: EnemyBase, view: RadarView, now: Date): boolean {
  const state = shieldState(base, now);
  switch (view) {
    case 'all':
      return true;
    case 'marked':
      return base.marked;
    case 'open':
      return state !== 'shielded';
    case 'soon':
      return state === 'shielded' && (base.shieldEnd?.getTime() ?? 0) - now.getTime() <= SOON_MS;
    case 'shielded':
      return state === 'shielded';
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
  /** When it opens: 0 for a base that is open already. */
  opensAt: number;
  movedAt: number | null;
  seenAt: number;
  marked: boolean;
  base: EnemyBase;
}

/** Strongest first, which is what is left of the order where a sort ties. */
export function radarRows(
  bases: readonly EnemyBase[],
  { view, minLevel, now }: { view: RadarView; minLevel: number; now: Date },
): RadarRow[] {
  return bases
    .filter((base) => (base.level ?? 0) >= minLevel && inView(base, view, now))
    .sort((a, b) => (b.power ?? -1) - (a.power ?? -1))
    .map((base) => ({
      gameUid: base.gameUid,
      name: base.name,
      code: base.code,
      label: `${base.code === null ? '' : `[${base.code}] `}${base.name ?? ''}`,
      level: base.level,
      power: base.power,
      opensAt: shieldState(base, now) === 'open' ? 0 : (base.shieldEnd?.getTime() ?? 0),
      movedAt: base.movedAt?.getTime() ?? null,
      seenAt: base.seenAt.getTime(),
      marked: base.marked,
      base,
    }));
}

/** One tab per server of ours: whom it faces, or null while that is unknown. */
export interface Front {
  key: string;
  homeServerId: number;
  target: Target | null;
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
      if (facing.length === 0) return [{ key: `${homeServerId}`, homeServerId, target: null }];
      return facing.map((target) => ({
        key: `${homeServerId}-${target.serverId}`,
        homeServerId,
        target,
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
