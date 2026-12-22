// What the siege simulator reads and writes (0383, 0385).
//
// The members it plans with live in ONE row per alliance (siege_sim_data):
// imported once from the analysis of the iPhone journal, then kept right by
// officers. Members' actual siege scores come from the server's board
// (siege_member_scores), so the page can set a prediction beside what
// happened. Since 0390 each member may also put in their own siege squads
// (siege_sim_own_squads), which the page lays over the saved row for them.

import type { Json } from '@dw/shared-types';
import { supabase } from '../../lib/supabase';
import {
  DEFAULT_PARAMS,
  DEFAULT_WAVES,
  type Member,
  type Params,
  type Plan,
  type Squad,
  type Wave,
} from './model';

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
  const speed = num(value.speed);
  if (speed !== null && speed > 0) {
    squad.speed = speed;
  }
  if (typeof value.speedSeen === 'string') {
    squad.speedSeen = value.speedSeen;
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
    if (typeof raw.garrisonSource === 'string') {
      member.garrisonSource = raw.garrisonSource;
    }
    if (typeof raw.garrisonSeen === 'string') {
      member.garrisonSeen = raw.garrisonSeen;
    }
    if (typeof raw.maxOutSource === 'string') {
      member.maxOutSource = raw.maxOutSource;
    }
    if (typeof raw.fourAtOnce === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.fourAtOnce)) {
      member.fourAtOnce = raw.fourAtOnce;
    }
    const pos = num(raw.pos);
    if (pos !== null && Number.isInteger(pos) && pos > 0) {
      member.pos = pos;
    }
    if (typeof raw.posSeen === 'string') {
      member.posSeen = raw.posSeen;
    }
    const pace = num(raw.pace);
    if (pace !== null && pace > 0) {
      member.pace = pace;
    }
    const speed = num(raw.speed);
    if (speed !== null && speed > 0) {
      member.speed = speed;
    }
    const team = num(raw.team);
    if (team !== null && Number.isInteger(team) && team > 0) {
      member.team = team;
    }
    return member;
  });
}

/** A stored plan. Given members, it keeps only squads that exist and
 * targets that are members; without them it keeps every well-formed entry,
 * for a caller that knows more squads than the saved members (0390: a
 * member's own squads are not in the saved row, and their assignments must
 * survive the reload that follows a save). */
export function parsePlan(value: unknown, members?: readonly Member[]): Plan | null {
  if (!isObject(value)) {
    return null;
  }
  const memberIds = members ? new Set(members.map((m) => m.id)) : null;
  const squadIds = members ? new Set(members.flatMap((m) => m.squads.map((q) => q.id))) : null;
  const target = (t: unknown) =>
    typeof t === 'string' && (memberIds === null || memberIds.has(t)) ? t : null;
  const plan: Plan = {};
  for (const [id, entry] of Object.entries(value)) {
    if ((squadIds === null || squadIds.has(id)) && isObject(entry)) {
      const recall = num(entry.recall);
      plan[id] = {
        A: target(entry.A),
        B: target(entry.B),
        ...(recall !== null && recall > 0 && recall < 1 ? { recall } : {}),
      };
    }
  }
  return plan;
}

/** The model values an officer may load (a refit after a siege) on top of
 * the page's defaults. Each is checked on its own: a bad one falls back to
 * the default and the rest still apply. */
export const MODEL_KEYS = [
  'basePoints',
  'failDamageShare',
  'pointsPerUnit',
  'maxReinforcements',
  'waveSeconds',
  'beatenBelow',
  'beatenAt',
  'beatenSpeed',
  'homeBoost',
  'defaultSpeed',
  'resendDelay',
  'outShare',
] as const;

function pair(value: unknown, fallback: { a: number; b: number }): { a: number; b: number } {
  if (!isObject(value)) {
    return fallback;
  }
  const a = num(value.a);
  const b = num(value.b);
  return a !== null && b !== null ? { a, b } : fallback;
}

function parseWaves(value: unknown): Wave[] | null {
  if (!Array.isArray(value) || value.length !== DEFAULT_WAVES.length) {
    return null;
  }
  const waves: Wave[] = [];
  for (const [index, raw] of value.entries()) {
    if (!isObject(raw)) {
      return null;
    }
    const wave = {
      level: index + 1,
      zombies: num(raw.zombies),
      units: num(raw.units),
      zombieCp: num(raw.zombieCp),
      ownPoints: num(raw.ownPoints),
    };
    if (
      wave.zombies === null ||
      wave.units === null ||
      wave.zombieCp === null ||
      wave.ownPoints === null ||
      !(wave.zombieCp > 0)
    ) {
      return null;
    }
    waves.push(wave as Wave);
  }
  return waves;
}

/** The stored params: the defaults with the guard and any model values an
 * officer loaded. */
export function parseParams(value: unknown): Params {
  if (!isObject(value)) {
    return DEFAULT_PARAMS;
  }
  const params: Params = { ...DEFAULT_PARAMS };
  const guard = num(value.guard);
  if (guard !== null && guard >= 0 && guard < 1) {
    params.guard = guard;
  }
  for (const key of MODEL_KEYS) {
    const n = num(value[key]);
    if (n !== null && n > 0 && (key !== 'maxReinforcements' || Number.isInteger(n))) {
      params[key] = n;
    }
  }
  // Shares are fractions.
  for (const key of ['outShare', 'failDamageShare', 'beatenBelow'] as const) {
    if (params[key] > 1) {
      params[key] = DEFAULT_PARAMS[key];
    }
  }
  params.clear = pair(value.clear, DEFAULT_PARAMS.clear);
  params.squadCp = pair(value.squadCp, DEFAULT_PARAMS.squadCp);
  params.wear = pair(value.wear, DEFAULT_PARAMS.wear);
  params.battle = pair(value.battle, DEFAULT_PARAMS.battle);
  params.waves = parseWaves(value.waves) ?? DEFAULT_PARAMS.waves;
  return params;
}

/** What to store for these params: the guard, and every model value that
 * differs from the defaults (so a refit survives a plan being saved). */
export function paramsPatch(params: Params): Record<string, Json> {
  const patch: Record<string, Json> = { guard: params.guard };
  for (const key of MODEL_KEYS) {
    if (params[key] !== DEFAULT_PARAMS[key]) {
      patch[key] = params[key];
    }
  }
  for (const key of ['clear', 'squadCp', 'wear', 'battle'] as const) {
    if (params[key].a !== DEFAULT_PARAMS[key].a || params[key].b !== DEFAULT_PARAMS[key].b) {
      patch[key] = { ...params[key] };
    }
  }
  if (params.waves !== DEFAULT_PARAMS.waves) {
    patch.waves = params.waves.map((w) => ({ ...w }));
  }
  return patch;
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
    // Not filtered by these members: the page prunes it once members' own
    // squads are laid over them, which these do not have.
    plan: parsePlan(data.plan),
    source: data.source,
    updatedAt: data.updated_at,
  };
}

export interface SimPatch {
  members?: Member[];
  plan?: Plan | null;
  params?: Record<string, Json>;
  source?: string | null;
}

/** Members as the alliance's row stores them. Every member reads that row,
 * so a pass on record (from player_month_cards, which only officers may
 * read) stays out, and so does the mark of a member's own squads, which are
 * laid over the row, not saved in it. The page puts both back from the game
 * read and the own squads each visit. */
export function membersForSave(members: readonly Member[]): Member[] {
  return members.map(({ passUntil: _pass, own: _own, ...member }) => member);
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
    row.members = membersForSave(patch.members) as unknown as Json;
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

/** A hero in a lineup the game showed. */
export interface GameHero {
  hero_id: number;
  star: number | null;
  /** The hero's own power. In rally lineups since 0386, in the arena deck
   * since 0417; absent where the read does not carry it. */
  power?: number;
}

export interface GameLineup {
  heroes: GameHero[];
  units: number | null;
  troop_factor: number | null;
  seen_at: string;
}

/** One current member as the game has shown them (0386). */
export interface GameMember {
  gameUid: number;
  name: string;
  cityPos: number | null;
  joinPace: number | null;
  joinLegs: number;
  /** The most marches seen out at once, a lower bound (0390). */
  maxAtOnce: number | null;
  /** The newest moment four were out: a monthly pass then. */
  fourAtOnceAt: string | null;
  /** The last pass expiry the game showed (2026-10 and before; officers only). */
  passUntil: string | null;
  garrison: { power: number; seenAt: string; heroes: GameHero[] } | null;
  lineups: GameLineup[];
  /** When the city was inferred from a rally (0386). */
  citySeenAt?: string | null;
  /** Where and how fast they walk (0394); absent before it is deployed. */
  walks?: GameWalks;
}

/** A leg of one of their own marches (0394). */
export interface GameLeg {
  formation: string | null;
  speed: number;
  fromPos: number | null;
  toPos: number | null;
  seenAt: string;
}

/** siege_member_walks (0394): the city's newest map sighting, their newest
 * legs, and the heroes each squad slot was seen with. */
export interface GameWalks {
  city: { pos: number; seenAt: string } | null;
  legs: GameLeg[];
  formations: { formation: string; heroes: GameHero[] }[];
}

function parseWalks(row: { city: unknown; legs: unknown; formations: unknown }): GameWalks {
  const city = isObject(row.city) ? row.city : null;
  const pos = city ? num(city.pos) : null;
  const text = (v: unknown) => (typeof v === 'string' ? v : null);
  return {
    city:
      city !== null && pos !== null && pos > 0 ? { pos, seenAt: text(city.seen_at) ?? '' } : null,
    legs: (Array.isArray(row.legs) ? row.legs : []).flatMap((l) => {
      const speed = isObject(l) ? num(l.speed) : null;
      return !isObject(l) || speed === null || !(speed > 0)
        ? []
        : [
            {
              formation: text(l.formation),
              speed,
              fromPos: num(l.from_pos),
              toPos: num(l.to_pos),
              seenAt: text(l.seen_at) ?? '',
            },
          ];
    }),
    formations: (Array.isArray(row.formations) ? row.formations : []).flatMap((f) => {
      const formation = isObject(f) ? text(f.formation) : null;
      return !isObject(f) || formation === null
        ? []
        : [{ formation, heroes: gameHeroes(f.heroes) }];
    }),
  };
}

/** The walks by game uid. A database without 0394 yet (a release reaches
 * the site before `db push`) gives none, and the simulator walks at the
 * default speed rather than failing. */
async function fetchWalks(): Promise<Map<number, GameWalks>> {
  const { data, error } = await supabase.rpc('siege_member_walks');
  if (error) {
    if (error.code === 'PGRST202' || error.code === '42883') {
      return new Map();
    }
    throw new Error(`walks query failed: ${error.message}`);
  }
  return new Map((data ?? []).map((row) => [Number(row.game_uid), parseWalks(row)]));
}

function gameHeroes(value: unknown): GameHero[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((h) => {
    const id = isObject(h) ? num(h.hero_id) : null;
    if (id === null || !isObject(h)) {
      return [];
    }
    const power = num(h.power);
    return [{ hero_id: id, star: num(h.star), ...(power !== null && power > 0 ? { power } : {}) }];
  });
}

/** The members' rally lineups, cities, paces and arena decks. */
export async function fetchGameMembers(): Promise<GameMember[]> {
  const [{ data, error }, walks] = await Promise.all([
    supabase.rpc('siege_member_lineups'),
    fetchWalks(),
  ]);
  if (error) {
    throw new Error(`game data query failed: ${error.message}`);
  }
  return (data ?? []).map((row) => {
    const walk = walks.get(Number(row.game_uid));
    const garrison = isObject(row.garrison) ? row.garrison : null;
    const power = garrison ? num(garrison.power) : null;
    return {
      gameUid: row.game_uid,
      name: row.current_name,
      cityPos: row.city_pos ?? null,
      citySeenAt: row.city_seen_at ?? null,
      ...(walk !== undefined ? { walks: walk } : {}),
      joinPace: row.join_pace ?? null,
      joinLegs: row.join_legs ?? 0,
      maxAtOnce: row.max_at_once ?? null,
      fourAtOnceAt: row.four_at_once_at ?? null,
      passUntil: row.pass_until ?? null,
      garrison:
        garrison !== null && power !== null && power > 0
          ? {
              power,
              seenAt: typeof garrison.seen_at === 'string' ? garrison.seen_at : '',
              heroes: gameHeroes(garrison.heroes),
            }
          : null,
      lineups: (Array.isArray(row.lineups) ? row.lineups : []).flatMap((l) =>
        isObject(l)
          ? [
              {
                heroes: gameHeroes(l.heroes),
                units: num(l.units),
                troop_factor: num(l.troop_factor),
                seen_at: typeof l.seen_at === 'string' ? l.seen_at : '',
              },
            ]
          : [],
      ),
    };
  });
}

/** A member's own siege squads (0390): what they may say about themselves,
 * laid over what officers saved for them. */
export interface OwnEntry {
  playerId: string;
  gameUid: number;
  updatedAt: string;
  gFull: number | null;
  gOut: number | null;
  maxOut: 3 | 4;
  garrisonHeroes: string[];
  squads: Squad[];
}

/** The stored shape of an own entry, read back; throws on a broken one. */
export function parseOwnEntry(
  value: unknown,
  memberId: string,
): Pick<OwnEntry, 'gFull' | 'gOut' | 'maxOut' | 'garrisonHeroes' | 'squads'> {
  if (!isObject(value)) {
    throw new Error(`member ${memberId}: their own squads are not an object`);
  }
  const squads = Array.isArray(value.squads) ? value.squads : [];
  return {
    gFull: num(value.gFull),
    gOut: num(value.gOut),
    maxOut: num(value.maxOut) === 4 ? 4 : 3,
    garrisonHeroes: strings(value.garrisonHeroes),
    squads: squads.map((q, i) => parseSquad(q, memberId, i)),
  };
}

/** What a member's own entry stores: their garrison, cap and squads. */
export function ownEntryOf(member: Member): Json {
  return {
    gFull: member.gFull,
    gOut: member.gOut,
    maxOut: member.maxOut,
    garrisonHeroes: member.garrisonHeroes ?? [],
    squads: member.squads.map((q) => ({
      id: q.id,
      cp: q.cp,
      heroes: q.heroes,
      ...(q.home ? { home: true } : {}),
    })),
  } as unknown as Json;
}

/** Every own entry in the alliance being viewed (RLS scopes it). A broken
 * entry is skipped: one member's mistake does not take the page down. */
export async function fetchOwnSquads(): Promise<OwnEntry[]> {
  const { data, error } = await supabase
    .from('siege_sim_own_squads')
    .select('player_id, entry, updated_at, players(game_uid)');
  if (error) {
    throw new Error(`own squads query failed: ${error.message}`);
  }
  return (data ?? []).flatMap((row) => {
    const gameUid = row.players?.game_uid;
    if (gameUid === undefined || gameUid === null) {
      return [];
    }
    try {
      return [
        {
          playerId: row.player_id,
          gameUid: Number(gameUid),
          updatedAt: row.updated_at,
          ...parseOwnEntry(row.entry, row.player_id),
        },
      ];
    } catch {
      return [];
    }
  });
}

/** Write your own squads; RLS lets only your own character's through. */
export async function saveOwnSquads(
  allianceId: string,
  playerId: string,
  member: Member,
): Promise<void> {
  const { error } = await supabase
    .from('siege_sim_own_squads')
    .upsert(
      { alliance_id: allianceId, player_id: playerId, entry: ownEntryOf(member) },
      { onConflict: 'alliance_id,player_id' },
    );
  if (error) {
    throw new Error(`saving your squads failed: ${error.message}`);
  }
}

/** Take your own squads out: officers' saved ones apply to you again. */
export async function deleteOwnSquads(allianceId: string, playerId: string): Promise<void> {
  const { error } = await supabase
    .from('siege_sim_own_squads')
    .delete()
    .eq('alliance_id', allianceId)
    .eq('player_id', playerId);
  if (error) {
    throw new Error(`removing your squads failed: ${error.message}`);
  }
}

/** A character the signed-in account is (user_players, 0193). */
export interface MyPlayer {
  playerId: string;
  gameUid: number;
  name: string;
}

/** The signed-in account's characters. RLS shows managers everyone's, so
 * the account is named, not assumed. */
export async function fetchMyPlayers(userId: string): Promise<MyPlayer[]> {
  const { data, error } = await supabase
    .from('user_players')
    .select('player_id, players(game_uid, current_name)')
    .eq('user_id', userId);
  if (error) {
    throw new Error(`your characters query failed: ${error.message}`);
  }
  return (data ?? []).flatMap((row) =>
    row.players
      ? [
          {
            playerId: row.player_id,
            gameUid: Number(row.players.game_uid),
            name: row.players.current_name ?? '',
          },
        ]
      : [],
  );
}
