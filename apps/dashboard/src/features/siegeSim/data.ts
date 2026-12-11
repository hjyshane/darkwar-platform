// What the siege simulator reads and writes (0383, 0384).
//
// The members it plans with live in ONE row per alliance (siege_sim_data):
// imported once from the analysis of the iPhone journal, then kept right by
// officers. Members' actual siege scores come from the server's board
// (siege_member_scores), so the page can set a prediction beside what
// happened.

import type { Json } from '@dw/shared-types';
import { supabase } from '../../lib/supabase';
import { DEFAULT_PARAMS, type Member, type Params, type Plan, type Squad } from './model';

export interface SimData {
  allianceId: string | null;
  members: Member[];
  params: Params;
  plan: Plan | null;
  source: string | null;
  updatedAt: string | null;
}

const EMPTY: SimData = {
  allianceId: null,
  members: [],
  params: DEFAULT_PARAMS,
  plan: null,
  source: null,
  updatedAt: null,
};

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function num(value: unknown): number | null {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

function parseSquad(value: unknown, memberId: string, index: number): Squad {
  if (!isObject(value)) {
    throw new Error(`member ${memberId}: squad ${index + 1} is not an object`);
  }
  const cp = num(value.cp);
  if (cp === null || cp < 0) {
    throw new Error(`member ${memberId}: squad ${index + 1} has no CP`);
  }
  const squad: Squad = {
    id: typeof value.id === 'string' && value.id !== '' ? value.id : `${memberId}s${index + 1}`,
    cp,
    heroes: strings(value.heroes),
  };
  if (Array.isArray(value.stars)) {
    squad.stars = value.stars.map((s) => num(s));
  }
  if (value.home === true) {
    squad.home = true;
  }
  if (typeof value.source === 'string') {
    squad.source = value.source;
  }
  if (typeof value.seen === 'string') {
    squad.seen = value.seen;
  }
  return squad;
}

/** Members from an import file or the stored row: an array, or an object with
 * `members`. Throws, naming the member, on anything a plan cannot run on. */
export function parseMembers(value: unknown): Member[] {
  const list = isObject(value) ? value.members : value;
  if (!Array.isArray(list)) {
    throw new Error('expected a list of members');
  }
  const seen = new Set<string>();
  // A plan is keyed by squad id across the whole alliance, so two squads with
  // one id would always move together and break the out-at-once cap.
  const seenSquads = new Set<string>();
  return list.map((raw, index) => {
    if (!isObject(raw)) {
      throw new Error(`member ${index + 1} is not an object`);
    }
    const id = typeof raw.id === 'string' && raw.id !== '' ? raw.id : `m${index + 1}`;
    if (seen.has(id)) {
      throw new Error(`member id ${id} appears twice`);
    }
    seen.add(id);
    const name = typeof raw.name === 'string' && raw.name !== '' ? raw.name : id;
    const squads = Array.isArray(raw.squads) ? raw.squads.map((s, k) => parseSquad(s, id, k)) : [];
    for (const squad of squads) {
      if (seenSquads.has(squad.id)) {
        throw new Error(`squad id ${squad.id} appears twice`);
      }
      seenSquads.add(squad.id);
    }
    const member: Member = {
      id,
      name,
      gFull: num(raw.gFull),
      gOut: num(raw.gOut),
      maxOut: num(raw.maxOut) === 4 ? 4 : 3,
      squads,
    };
    const uid = num(raw.gameUid);
    if (uid !== null) {
      member.gameUid = uid;
    }
    if (Array.isArray(raw.garrisonHeroes)) {
      member.garrisonHeroes = strings(raw.garrisonHeroes);
    }
    return member;
  });
}

/** A stored plan, keeping only squads that exist and targets that are members. */
export function parsePlan(value: unknown, members: readonly Member[]): Plan | null {
  if (!isObject(value)) {
    return null;
  }
  const memberIds = new Set(members.map((m) => m.id));
  const squadIds = new Set(members.flatMap((m) => m.squads.map((q) => q.id)));
  const target = (t: unknown) => (typeof t === 'string' && memberIds.has(t) ? t : null);
  const plan: Plan = {};
  for (const [id, entry] of Object.entries(value)) {
    if (squadIds.has(id) && isObject(entry)) {
      plan[id] = { A: target(entry.A), B: target(entry.B) };
    }
  }
  return plan;
}

/** The page's defaults with what an officer changed on top. Only the guard is
 * editable today; the rest is the calibration and ships with the code. */
export function parseParams(value: unknown): Params {
  if (!isObject(value)) {
    return DEFAULT_PARAMS;
  }
  const guard = num(value.guard);
  return guard !== null && guard >= 0 && guard < 1 ? { ...DEFAULT_PARAMS, guard } : DEFAULT_PARAMS;
}

export async function fetchSimData(): Promise<SimData> {
  const { data, error } = await supabase
    .from('siege_sim_data')
    .select('alliance_id, members, params, plan, source, updated_at')
    .maybeSingle();
  if (error) {
    throw new Error(`siege simulator query failed: ${error.message}`);
  }
  if (data === null) {
    return EMPTY;
  }
  const members = parseMembers(data.members);
  return {
    allianceId: data.alliance_id,
    members,
    params: parseParams(data.params),
    plan: parsePlan(data.plan, members),
    source: data.source,
    updatedAt: data.updated_at,
  };
}

export interface SimPatch {
  members?: Member[];
  plan?: Plan | null;
  params?: { guard: number };
  source?: string | null;
}

/** Write the alliance's row; RLS lets only data.enter do it. */
export async function saveSimData(allianceId: string, patch: SimPatch): Promise<void> {
  const row: {
    alliance_id: string;
    members?: Json;
    plan?: Json;
    params?: Json;
    source?: string | null;
  } = { alliance_id: allianceId };
  if (patch.members !== undefined) {
    row.members = patch.members as unknown as Json;
  }
  if (patch.plan !== undefined) {
    row.plan = patch.plan as unknown as Json;
  }
  if (patch.params !== undefined) {
    row.params = patch.params;
  }
  if (patch.source !== undefined) {
    row.source = patch.source;
  }
  const { error } = await supabase
    .from('siege_sim_data')
    .upsert(row, { onConflict: 'alliance_id' });
  if (error) {
    throw new Error(`saving the siege simulator failed: ${error.message}`);
  }
}

export interface SiegeScores {
  heldOn: string | null;
  lastReadAt: string | null;
  /** game uid → score on the board (members not on it are absent). */
  byUid: Map<number, number>;
}

/** Members' scores on the latest siege the board was read for (0383). */
export async function fetchSiegeScores(): Promise<SiegeScores> {
  const { data, error } = await supabase.rpc('siege_member_scores');
  if (error) {
    throw new Error(`siege scores query failed: ${error.message}`);
  }
  const rows = data ?? [];
  const byUid = new Map<number, number>();
  for (const row of rows) {
    if (row.score !== null) {
      byUid.set(Number(row.game_uid), Number(row.score));
    }
  }
  return {
    heldOn: rows[0]?.held_on ?? null,
    lastReadAt: rows[0]?.last_read_at ?? null,
    byUid,
  };
}
