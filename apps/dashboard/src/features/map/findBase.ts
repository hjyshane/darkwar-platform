// One base on any map, and which ground was read lately (0422).
//
// The atlas is one server at a time, so looking for a player meant knowing
// where they were first. `find_bases` answers across every swept map, and
// `recent_map_scans` says how much of a map was read: "not found" on a map
// nobody scanned says nothing about who stands there.

import type { Coordinate } from '@dw/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { supabase } from '../../lib/supabase';
import { useDebounced } from '../../lib/useDebounced';
import { parseCoordinate } from './atlas';

export interface FoundBase {
  gameUid: number;
  serverId: number;
  at: Coordinate;
  name: string | null;
  hq: number | null;
  code: string | null;
  power: number | null;
  seenAt: Date;
  shieldEnd: Date | null;
}

export interface MapScan {
  serverId: number;
  lastScanAt: string;
  /** Of the whole map, 0 to 1. */
  share: number;
  /** Cells read, `row * 40 + column` from (0, 0); null for the other servers. */
  cells: readonly number[] | null;
}

/** 25-tile cells, 40 to a side (0422). */
export const CELLS_PER_SIDE = 40;

/** A phone's capture reaches the site in a minute or two; asking twice a minute
 * is as often as there can be news. */
const POLL_MS = 30_000;
const PAUSE_MS = 250;

/** What the box would ask, or null: too short, or a coordinate, which is a
 * question about the map that is open. The database's own rule (0422): three
 * characters, or two outside ASCII. */
export function askableBase(query: string): string | null {
  const typed = query.trim();
  if (parseCoordinate(typed) !== null) return null;
  const beyondAscii = [...typed].some((char) => (char.codePointAt(0) ?? 0) > 127);
  return typed.length >= (beyondAscii ? 2 : 3) ? typed : null;
}

interface FoundRow {
  game_uid: number;
  map_server_id: number;
  x: number;
  y: number;
  name: string | null;
  hq_level: number | null;
  alliance_code: string | null;
  power: number | null;
  captured_at: string;
  shield_end_at: string | null;
}

export async function findBases(query: string): Promise<FoundBase[]> {
  const { data, error } = await supabase.rpc('find_bases', { p_query: query });
  if (error) throw new Error(`base search failed: ${error.message}`);
  // The generated types call every column non-null; most of these can be null.
  return ((data ?? []) as FoundRow[]).map((row) => ({
    gameUid: row.game_uid,
    serverId: row.map_server_id,
    at: { x: row.x, y: row.y },
    name: row.name,
    hq: row.hq_level,
    code: row.alliance_code,
    power: row.power,
    seenAt: new Date(row.captured_at),
    shieldEnd: row.shield_end_at === null ? null : new Date(row.shield_end_at),
  }));
}

export function useFindBases(query: string) {
  const current = askableBase(query);
  const asked = useDebounced(current, PAUSE_MS);
  const result = useQuery({
    queryKey: ['map', 'find', asked],
    queryFn: () => findBases(asked ?? ''),
    enabled: asked !== null,
    // Somebody scanning while they search sees the base appear.
    refetchInterval: POLL_MS,
  });
  const settled = asked === current && current !== null;
  return {
    asking: current !== null,
    found: settled ? (result.data ?? []) : [],
    searching: current !== null && (!settled || result.isPending),
    failed: settled && result.isError && result.data === undefined,
  };
}

interface ScanRow {
  server_id: number;
  last_scan_at: string;
  cells_seen: number;
  cells_total: number;
  cells: number[] | null;
}

export async function fetchMapScans(serverId: number): Promise<MapScan[]> {
  const { data, error } = await supabase.rpc('recent_map_scans', { p_server_id: serverId });
  if (error) throw new Error(`map scans query failed: ${error.message}`);
  return ((data ?? []) as ScanRow[]).map((row) => ({
    serverId: row.server_id,
    lastScanAt: row.last_scan_at,
    share: row.cells_total > 0 ? row.cells_seen / row.cells_total : 0,
    cells: row.cells,
  }));
}

/** This map's scan of the last day; null when there was none, undefined while
 * that is not known. A newer scan arriving asks for the map again, so the
 * bases it read appear without a reload. */
export function useMapScan(serverId: number): MapScan | null | undefined {
  const client = useQueryClient();
  const { data } = useQuery({
    queryKey: ['map', 'scans', serverId],
    queryFn: () => fetchMapScans(serverId),
    refetchInterval: POLL_MS,
  });
  const scan = data?.find((row) => row.serverId === serverId) ?? null;
  const last = scan?.lastScanAt ?? null;
  const known = useRef<string | null | undefined>(undefined);
  const loaded = data !== undefined;
  useEffect(() => {
    if (!loaded) return;
    if (known.current !== undefined && known.current !== last) {
      void client.invalidateQueries({ queryKey: ['map', 'atlas', serverId] });
    }
    known.current = last;
  }, [client, last, loaded, serverId]);
  return loaded ? scan : undefined;
}

/** The ground NOT read, as one SVG path in cells, y counted down as SVG does.
 * Runs along a row are one rectangle, so a map nobody scanned is 40 shapes. */
export function unreadPath(cells: readonly number[]): string {
  const read = new Set(cells);
  let path = '';
  for (let row = 0; row < CELLS_PER_SIDE; row += 1) {
    let from: number | null = null;
    for (let column = 0; column <= CELLS_PER_SIDE; column += 1) {
      const unread = column < CELLS_PER_SIDE && !read.has(row * CELLS_PER_SIDE + column);
      if (unread && from === null) from = column;
      if (!unread && from !== null) {
        path += `M${from} ${CELLS_PER_SIDE - 1 - row}H${column}v1H${from}z`;
        from = null;
      }
    }
  }
  return path;
}
