// Reading and writing a hive formation.
//
// EVERY WRITE THAT TOUCHES MORE THAN ONE TILE GOES THROUGH AN RPC, and that
// is not a style preference. The tables refuse two bases that share ground
// (0165), and a formation being edited passes through states that break that
// rule on the way to a valid one: shifting a shape one tile east overlaps
// every slot it replaces, and swapping two members is invalid halfway round
// in either order. Through PostgREST those are separate transactions, so
// there is no order of calls that works. 0167's two functions do the whole
// formation at once, and this file never reaches past them.
//
// SINCE 0330 EVERY CHANGE AFTER CREATION IS A FUNCTION CALL, single fields
// included. Moving the anchor, making a plan live and deleting one used to go
// straight at the table; now each locks the plan row and checks that nobody
// else got there first, and the browser no longer holds the table rights that
// would let it go around that. Creating a plan is the one direct write left.

import type { Coordinate } from '@dw/ui';
import { useQuery } from '@tanstack/react-query';
import type {
  AssignableMember,
  AssignableSlot,
  TileColour,
  TileKind,
} from '../../lib/hiveFormation';
import { shareCoordinate } from '../../lib/shareCoordinate';
import { supabase } from '../../lib/supabase';
import { KEEP_DELETED_DAYS, type OffsetAssignment, toWriteError } from './hiveSafety';

/** Names the writes that open another plan when they land, in place of the one
 * being edited: until then its editor takes no edits, which would be lost. */
export const OPENS_A_PLAN = ['hive', 'opens-a-plan'];

export interface Formation {
  formationId: string;
  name: string;
  serverId: number;
  anchorX: number;
  anchorY: number;
  note: string;
  isActive: boolean;
  updatedAt: string;
  /** Moves with every saved change to the shape or the people (0330). A save
   * names the version its draft was built from and is refused if this has
   * moved on. */
  version: number;
  /** Who last changed the shape, the people or the anchor, and when. Null
   * name: an account with neither a character nor a display name. */
  editedAt: string;
  editedByName: string | null;
  /** Null unless the plan is in "Recently deleted". */
  deletedAt: string | null;
  deletedByName: string | null;
}

const FORMATION_COLUMNS =
  'formation_id, name, server_id, anchor_x, anchor_y, note, is_active, updated_at, version, edited_at, edited_by_name, deleted_at, deleted_by_name';

function toFormation(row: {
  formation_id: string;
  name: string;
  server_id: number;
  anchor_x: number;
  anchor_y: number;
  note: string;
  is_active: boolean;
  updated_at: string;
  version: number;
  edited_at: string;
  edited_by_name: string | null;
  deleted_at: string | null;
  deleted_by_name: string | null;
}): Formation {
  return {
    formationId: row.formation_id,
    name: row.name,
    serverId: row.server_id,
    anchorX: row.anchor_x,
    anchorY: row.anchor_y,
    note: row.note,
    isActive: row.is_active,
    updatedAt: row.updated_at,
    version: row.version,
    editedAt: row.edited_at,
    editedByName: row.edited_by_name,
    deletedAt: row.deleted_at,
    deletedByName: row.deleted_by_name,
  };
}

/** One tile of a formation, with the member standing on it. */
export interface BoardSlot extends AssignableSlot {
  label: string;
  /** Tiles east-west and north-south. A base is 3x3; Frankie is 4x3; a marker
   * is 1x1. Since 0169 the size is on the row rather than assumed. */
  spanX: number;
  spanY: number;
  /** Ground or a person. A structure never carries a member. */
  kind: TileKind;
  colour: TileColour | null;
  /** The instruction: where this member teleports to. */
  x: number;
  y: number;
  playerId: string | null;
  playerName: string | null;
  hqLevel: number | null;
  power: number | null;
  /** Settled: the next auto-fill leaves this member where they are.
   *
   * On the row rather than in the browser (0174), so it survives a reload and
   * the other officers planning the same move can see it. Always false on an
   * empty tile — a pin protects a placement, and there is none. */
  pinned: boolean;
  /** False when the assigned member is off the newest roster. Null when the
   * tile is empty — nobody has left, because nobody was sent. */
  stillAMember: boolean | null;
  assignedAt: string | null;
  /** Who was on this tile before they left the alliance, for the screen to
   * say so. The tile itself reads as empty — see `vacateDeparted`. */
  departedName: string | null;
  /** The version of the plan this row was read from (0330), which is what
   * the editor's draft is "built from". */
  formationVersion: number | null;
}

/** A member who has left gives their tile up, as far as every screen is
 * concerned.
 *
 * THE TILE READS AS EMPTY THE MOMENT THE ROSTER SAYS THEY ARE GONE, rather
 * than holding them until an officer notices. Held, the tile was a "?" in the
 * editor — they are not in the member list any more, so there is no name to
 * put there — that Fill would not touch, because it looked taken.
 *
 * Emptied here, on the way in, and not only in the editor: the members' map,
 * the tile count and the copied list all read the same board, and a tile the
 * editor treats as free must not tell everybody else that somebody is coming.
 *
 * The row keeps the old member until the next save of the assignments, which
 * writes the empty tile back. If they rejoin first, the roster says so and
 * they are simply back where they were.
 */
export function vacateDeparted(slot: BoardSlot): BoardSlot {
  if (slot.stillAMember !== false) {
    return slot;
  }
  return {
    ...slot,
    playerId: null,
    playerName: null,
    hqLevel: null,
    power: null,
    pinned: false,
    stillAMember: null,
    departedName: slot.playerName ?? '?',
  };
}

/** The formation as a list to hand out: one line per member, who and where.
 *
 * WRITTEN FOR THE PERSON READING IT, not for the officer who drew it. It is
 * pasted into alliance chat, where `#580[X:n Y:n]` becomes a coordinate the
 * reader can tap (without the `#server` it stays plain text), and where
 * everybody is scanning it for one line — their own. So:
 *
 * - by name, because that is what the reader is looking for. The board's own
 *   order is by tile, which is the right order for checking that the middle
 *   went to the right people and the wrong one for finding yourself in eighty
 *   lines.
 * - empty tiles left out. A tile with nobody on it has nobody to tell, and on
 *   a half-planned hive they were most of the list.
 *
 * The ordinal and the label went with them: the ordinal numbers a tile nobody
 * outside the editor counts, and the label is the catalogue name copied onto
 * the slot, so it said "Member base" on every line.
 */
export function handoutList(board: readonly BoardSlot[], serverId: number): string {
  return board
    .filter((slot) => slot.playerName !== null)
    .sort((a, b) => (a.playerName ?? '').localeCompare(b.playerName ?? ''))
    .map((slot) => `${slot.playerName} ${shareCoordinate(serverId, { x: slot.x, y: slot.y })}`)
    .join('\n');
}

export interface OccupiedTile {
  gameUid: number;
  playerId: string | null;
  name: string | null;
  x: number;
  y: number;
  hqLevel: number | null;
  capturedAt: string;
}

/** A refusal is an answer, not a crash — the same rule the rest of the app
 * follows. A reader the policy turns away gets an empty screen with its own
 * explanation rather than an error page about a status code. */
function emptyOnRefusal(code: string | undefined): boolean {
  return code === '42501';
}

/** The plans, live ones first.
 *
 * `withDeleted` adds the plans deleted in the last 30 days — the officers'
 * restore list — to the SAME response (0330's policy shows them to officers
 * only). One response rather than two queries, so that a plan somebody else
 * just deleted moves from one list to the other at once instead of briefly
 * being in neither; see `pickFormation`. Everybody else — members, the map —
 * asks without, and never sees a deleted plan. */
export async function fetchFormations(
  serverId: number | null,
  withDeleted = false,
): Promise<Formation[]> {
  let request = supabase.from('hive_formations').select(FORMATION_COLUMNS);
  if (withDeleted) {
    const since = new Date(Date.now() - KEEP_DELETED_DAYS * 24 * 60 * 60_000).toISOString();
    request = request.or(`deleted_at.is.null,deleted_at.gt.${since}`);
  } else {
    request = request.is('deleted_at', null);
  }
  // Live plans first: the one being executed is the one somebody opening
  // this screen almost always came for. Deleted ones last, newest first.
  let ordered = request
    .order('deleted_at', { ascending: false, nullsFirst: true })
    .order('is_active', { ascending: false })
    .order('updated_at', { ascending: false });
  if (serverId !== null) {
    ordered = ordered.eq('server_id', serverId);
  }
  const { data, error } = await ordered.limit(100);
  if (error) {
    if (emptyOnRefusal(error.code)) {
      return [];
    }
    throw new Error(`formation query failed: ${error.message}`);
  }
  return (data ?? []).map(toFormation);
}

/** What PostgREST will hand back in one response, whatever a query asks for. */
const PAGE_ROWS = 1000;

/** Every row of a query, one PostgREST page at a time.
 *
 * A formation's tiles are one row each and a sweep can put down thousands, so
 * a single request — capped at 1,000 and silent about it — would return a
 * board that looks complete and is missing its tail. `page` must order by
 * something unique, or rows can repeat or vanish across the page boundary.
 */
export async function everyPage<T>(
  page: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: { code: string; message: string } | null }>,
): Promise<{ data: T[]; error: { code: string; message: string } | null }> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_ROWS) {
    const { data, error } = await page(from, from + PAGE_ROWS - 1);
    if (error) {
      return { data: rows, error };
    }
    rows.push(...(data ?? []));
    if ((data ?? []).length < PAGE_ROWS) {
      return { data: rows, error: null };
    }
  }
}

export function useFormations(serverId: number | null, withDeleted = false) {
  return useQuery({
    queryKey: withDeleted
      ? ['hive', 'formations', serverId, 'with-deleted']
      : ['hive', 'formations', serverId],
    queryFn: () => fetchFormations(serverId, withDeleted),
    staleTime: 60_000,
  });
}

/** The formation as a list of instructions.
 *
 * ONE ROW PER TILE, WHICH IS ONE ROW PER PERSON. 0166 folds the member into
 * the slot server-side for the reason this repo has hit twice: PostgREST caps
 * a response at 1,000 rows and ignores a bigger limit, so a row-per-detail
 * shape drops whole entities in silence rather than truncating visibly.
 */
export async function fetchBoard(formationId: string): Promise<BoardSlot[]> {
  // Ordinals are not unique — a sweep and a hand-placed tile can share one —
  // so slot_id breaks the tie that paging needs broken.
  const { data, error } = await everyPage((from, to) =>
    supabase
      .from('hive_formation_board')
      .select(
        'slot_id, ordinal, label, dx, dy, x, y, span_x, span_y, kind, colour, pinned, player_id, player_name, hq_level, power, still_a_member, assigned_at, formation_version',
      )
      .eq('formation_id', formationId)
      .order('ordinal')
      .order('slot_id')
      .range(from, to),
  );
  if (error) {
    if (emptyOnRefusal(error.code)) {
      return [];
    }
    throw new Error(`formation board query failed: ${error.message}`);
  }
  const slots: BoardSlot[] = [];
  for (const row of data ?? []) {
    // A view's columns are all nullable to the type generator no matter what
    // the query guarantees. Dropped rather than coerced: a slot without a
    // coordinate is not a place, and a zero here would be a tile at 0,0 that
    // somebody could be told to teleport to.
    if (
      row.slot_id === null ||
      row.dx === null ||
      row.dy === null ||
      row.x === null ||
      row.y === null
    ) {
      continue;
    }
    slots.push(
      vacateDeparted({
        slotId: row.slot_id,
        ordinal: row.ordinal ?? 0,
        label: row.label ?? '',
        spanX: row.span_x ?? 3,
        spanY: row.span_y ?? 3,
        kind: row.kind === 'structure' ? 'structure' : 'base',
        colour: (row.colour ?? null) as TileColour | null,
        dx: row.dx,
        dy: row.dy,
        x: row.x,
        y: row.y,
        playerId: row.player_id,
        playerName: row.player_name,
        hqLevel: row.hq_level,
        power: row.power === null ? null : Number(row.power),
        pinned: row.pinned === true,
        stillAMember: row.still_a_member,
        assignedAt: row.assigned_at,
        departedName: null,
        formationVersion: row.formation_version,
      }),
    );
  }
  return slots;
}

/** `frozen`: keep the board last read and do not fetch again. For a plan
 * deleted while it was on screen — the board view leaves deleted plans out,
 * so a refetch would come back empty and take the officer's draft with it. */
export function useBoard(formationId: string | null, frozen = false) {
  return useQuery({
    queryKey: ['hive', 'board', formationId],
    queryFn: () => fetchBoard(formationId as string),
    enabled: formationId !== null && !frozen,
    staleTime: 30_000,
  });
}

/** The people who can be sent somewhere.
 *
 * FROM `member_roster`, which joins through the roster view rather than
 * through `players.current_alliance_id`. That column is a last-known alliance
 * that nothing ever clears, so a picker built on it would offer every
 * departure since the beginning as somebody to assign a tile to.
 */
export async function fetchAssignableMembers(): Promise<AssignableMember[]> {
  const { data, error } = await supabase
    .from('member_roster')
    .select('player_id, current_name, power, hq_level, member_rank')
    .order('power', { ascending: false, nullsFirst: false })
    .limit(500);
  if (error) {
    if (emptyOnRefusal(error.code)) {
      return [];
    }
    throw new Error(`roster query failed: ${error.message}`);
  }
  const members: AssignableMember[] = [];
  for (const row of data ?? []) {
    if (row.player_id === null) {
      continue;
    }
    members.push({
      playerId: row.player_id,
      name: row.current_name,
      power: row.power === null ? null : Number(row.power),
      hqLevel: row.hq_level,
      memberRank: row.member_rank,
    });
  }
  return members;
}

export function useAssignableMembers() {
  return useQuery({
    queryKey: ['hive', 'members'],
    queryFn: fetchAssignableMembers,
    staleTime: 5 * 60_000,
  });
}

/** The players this alliance's automatic deals skip (0413): a second
 * account, a farm, somebody away. Only the deals read it — "Fill the empty
 * tiles", "Re-deal", the new plan's deal. Picking one of them for a tile by
 * hand still works, and somebody already standing on a tile keeps it.
 *
 * Planners only: a member is refused, which reads as an empty list. */
export async function fetchLeaveOut(): Promise<Set<string>> {
  const { data, error } = await supabase.from('hive_leave_out').select('player_id').limit(1000);
  if (error) {
    if (emptyOnRefusal(error.code)) {
      return new Set();
    }
    throw new Error(`leave-out list query failed: ${error.message}`);
  }
  return new Set((data ?? []).map((row) => row.player_id));
}

export function useLeaveOut() {
  return useQuery({
    queryKey: ['hive', 'leaveOut'],
    queryFn: fetchLeaveOut,
    staleTime: 5 * 60_000,
  });
}

/** Put a player on the list, or take them off it. */
export async function setLeftOut(playerId: string, leftOut: boolean): Promise<void> {
  const { error } = leftOut
    ? await supabase.from('hive_leave_out').insert({ player_id: playerId })
    : await supabase.from('hive_leave_out').delete().eq('player_id', playerId);
  // Already on the list is what was asked for: another planner got there first.
  if (error && !(leftOut && error.code === '23505')) {
    throw new Error(error.message);
  }
}

/** Bases already standing on the ground a formation is being drawn over.
 *
 * ADVISORY, NEVER A REFUSAL. A sighting is where a base WAS when the
 * collector last passed; the map tab's own warning applies here unchanged. A
 * tile that looks taken may be free, and a tile that looks free may not be —
 * so this shades the grid and says how old it is, and never stops a placement.
 * Refusing on stale evidence would be worse than the problem: it would block
 * ground that is genuinely empty.
 */
export async function fetchOccupiedTiles(
  serverId: number,
  box: { xMin: number; xMax: number; yMin: number; yMax: number },
): Promise<OccupiedTile[]> {
  const { data, error } = await supabase.rpc('world_cities_in_box', {
    p_server_id: serverId,
    p_x_min: box.xMin,
    p_x_max: box.xMax,
    p_y_min: box.yMin,
    p_y_max: box.yMax,
  });
  if (error) {
    if (emptyOnRefusal(error.code)) {
      return [];
    }
    throw new Error(`occupied tile query failed: ${error.message}`);
  }
  return (data ?? []).map((row) => ({
    gameUid: Number(row.game_uid),
    playerId: row.player_id,
    name: row.name,
    x: row.x,
    y: row.y,
    hqLevel: row.hq_level,
    capturedAt: row.captured_at,
  }));
}

export function useOccupiedTiles(
  serverId: number | null,
  box: { xMin: number; xMax: number; yMin: number; yMax: number } | null,
) {
  return useQuery({
    queryKey: ['hive', 'occupied', serverId, box?.xMin, box?.xMax, box?.yMin, box?.yMax],
    queryFn: () => fetchOccupiedTiles(serverId as number, box as NonNullable<typeof box>),
    enabled: serverId !== null && box !== null,
    staleTime: 60_000,
  });
}

export interface LayoutSummary {
  slots: number;
  added: number;
  changed: number;
  removed: number;
  /** Members whose tile was deleted by this save. The number an officer has
   * to be told rather than discover on the next read. */
  unassigned: number;
}

export interface LayoutTile {
  dx: number;
  dy: number;
  ordinal: number;
  label: string;
  span_x: number;
  span_y: number;
  kind: TileKind;
  colour: TileColour | null;
}

export interface FormationSaveResult extends LayoutSummary {
  /** The plan's version after this save: the editor's draft is built from it
   * now, so the refresh that follows is not mistaken for somebody else's. */
  version: number;
  editedAt: string;
  editedByName: string | null;
  assigned: number;
  /** Members who stood on a tile this save erased and stand nowhere now. */
  lost: number;
}

/** Save the shape, the people, or both, in ONE call (0330).
 *
 * `version` is the version the draft was built from; a save made from an
 * older one is refused with a `StaleSaveError` and writes nothing. `slots`
 * null keeps the shape; `people` null keeps the people. People are named by
 * offset, because a moved tile gets a new id. */
export async function saveFormation(
  formationId: string,
  version: number,
  slots: readonly LayoutTile[] | null,
  people: readonly OffsetAssignment[] | null,
): Promise<FormationSaveResult> {
  const { data, error } = await supabase.rpc('save_hive_formation', {
    p_formation_id: formationId,
    p_version: version,
    p_slots: slots as unknown as never,
    p_assignments: people as unknown as never,
  });
  if (error) {
    throw toWriteError(error);
  }
  const result = (data ?? {}) as Partial<
    Omit<FormationSaveResult, 'editedAt' | 'editedByName'> & {
      edited_at: string;
      edited_by_name: string | null;
    }
  >;
  return {
    version: result.version ?? version + 1,
    editedAt: result.edited_at ?? new Date().toISOString(),
    editedByName: result.edited_by_name ?? null,
    slots: result.slots ?? 0,
    added: result.added ?? 0,
    changed: result.changed ?? 0,
    removed: result.removed ?? 0,
    unassigned: result.unassigned ?? 0,
    assigned: result.assigned ?? 0,
    lost: result.lost ?? 0,
  };
}

export async function createFormation(input: {
  name: string;
  serverId: number;
  anchorX: number;
  anchorY: number;
}): Promise<string> {
  const { data, error } = await supabase
    .from('hive_formations')
    .insert({
      name: input.name,
      server_id: input.serverId,
      anchor_x: input.anchorX,
      anchor_y: input.anchorY,
    })
    .select('formation_id')
    .single();
  if (error) {
    throw new Error(error.message);
  }
  return data.formation_id;
}

/** Move the whole formation. Checked against `from`, the anchor this officer
 * last saw: if somebody else moved it since, the move is refused with a
 * `StaleSaveError` of kind `anchor`. Not checked against the version — a save
 * never carries the anchor, so an anchor move makes nobody's draft stale. */
export async function moveFormation(
  formationId: string,
  from: Coordinate,
  to: Coordinate,
): Promise<void> {
  const { error } = await supabase.rpc('move_hive_formation', {
    p_formation_id: formationId,
    p_from_x: from.x,
    p_from_y: from.y,
    p_to_x: to.x,
    p_to_y: to.y,
  });
  if (error) {
    throw toWriteError(error);
  }
}

/** Put the anchor on `to` and leave every tile where it stands: each offset
 * moves the other way (0339). Checked against the anchor AND the version this
 * officer opened — unlike a move, it rewrites every offset, so it makes any
 * draft built on the old ones stale. Answers with the plan's new version. */
export async function reanchorFormation(
  formationId: string,
  version: number,
  from: Coordinate,
  to: Coordinate,
): Promise<{ version: number }> {
  const { data, error } = await supabase.rpc('reanchor_hive_formation', {
    p_formation_id: formationId,
    p_version: version,
    p_from_x: from.x,
    p_from_y: from.y,
    p_to_x: to.x,
    p_to_y: to.y,
  });
  if (error) {
    throw toWriteError(error);
  }
  const answer = data as { version?: unknown } | null;
  return { version: typeof answer?.version === 'number' ? answer.version : version + 1 };
}

/** Into "Recently deleted" for 30 days. Not version-checked: it can be
 * undone. A deleted plan stops being live. */
export async function deleteFormation(formationId: string): Promise<void> {
  const { error } = await supabase.rpc('delete_hive_formation', {
    p_formation_id: formationId,
  });
  if (error) {
    throw toWriteError(error);
  }
}

/** Back from "Recently deleted", not live, at a new version. */
export async function restoreFormation(formationId: string): Promise<void> {
  const { error } = await supabase.rpc('restore_hive_formation', {
    p_formation_id: formationId,
  });
  if (error) {
    throw toWriteError(error);
  }
}

/** Only one formation per server may be live. 0330 does the stand-down and
 * the raise in one call: the two requests this used to be could leave the
 * alliance with no live plan when the second was refused. */
export async function makeActive(formationId: string): Promise<void> {
  const { error } = await supabase.rpc('make_hive_formation_live', {
    p_formation_id: formationId,
  });
  if (error) {
    throw toWriteError(error);
  }
}

/** A reusable shape for the editor's brush: a name and a size, nothing else.
 *
 * NO POSITION AND NO SERVER — 0171 says why at length. The short version is
 * that a catalogue entry is a fact about the game ('an alliance HQ is 3x3'),
 * while where this alliance's HQ stands is a fact about one formation on one
 * map, and that lives in the slots table with every other placed tile.
 */
export interface MapFeature {
  featureId: string;
  name: string;
  spanX: number;
  spanY: number;
  kind: TileKind;
  colour: TileColour | null;
  note: string;
  sortOrder: number;
}

export async function fetchMapFeatures(): Promise<MapFeature[]> {
  const { data, error } = await supabase
    .from('hive_map_features')
    .select('feature_id, name, span_x, span_y, kind, colour, note, sort_order')
    .order('sort_order')
    .order('name')
    .limit(200);
  if (error) {
    if (emptyOnRefusal(error.code)) {
      return [];
    }
    throw new Error(`map feature query failed: ${error.message}`);
  }
  return (data ?? []).map((row) => ({
    featureId: row.feature_id,
    name: row.name,
    spanX: row.span_x,
    spanY: row.span_y,
    kind: row.kind === 'structure' ? 'structure' : 'base',
    colour: (row.colour ?? null) as TileColour | null,
    note: row.note,
    sortOrder: row.sort_order,
  }));
}

export function useMapFeatures() {
  return useQuery({
    queryKey: ['hive', 'features'],
    queryFn: fetchMapFeatures,
    // A list of building sizes changes when somebody adds a building, which
    // is roughly never. The realtime topic is what makes an addition appear;
    // this only decides how long after a reload it is trusted.
    staleTime: 10 * 60_000,
  });
}

/** One row, not a batch. Unlike a layout there is no halfway state to
 * protect: naming a shape cannot make any other row invalid, so this goes
 * straight at the table rather than through an RPC. */
export async function createMapFeature(input: {
  name: string;
  spanX: number;
  spanY: number;
  kind: TileKind;
  colour: TileColour | null;
  note?: string;
}): Promise<void> {
  const { error } = await supabase.from('hive_map_features').insert({
    name: input.name,
    span_x: input.spanX,
    span_y: input.spanY,
    kind: input.kind,
    colour: input.colour,
    note: input.note ?? '',
  });
  if (error) {
    // 0171's unique index is on lower(btrim(name)), so the same building
    // entered twice with different capitalisation lands here. The database's
    // own message names an index nobody outside this file has heard of.
    throw new Error(
      error.code === '23505'
        ? `There is already something called "${input.name}" in the list.`
        : error.message,
    );
  }
}

export async function deleteMapFeature(featureId: string): Promise<void> {
  const { error } = await supabase.from('hive_map_features').delete().eq('feature_id', featureId);
  if (error) {
    throw new Error(error.message);
  }
}

/** A saved shape: offsets with no anchor, no server and nobody on them.
 *
 * APPLYING ONE IS A DRAFT EDIT, NOT A WRITE. A template has no anchor, so
 * whether its tiles fit the map is a question only the formation it lands on
 * can answer (0172). Loading it into the draft is what lets the officer see
 * where it falls, move the anchor if it hangs off the edge, and only then
 * save through the same layout call every other edit goes through.
 */
export interface FormationTemplate {
  templateId: string;
  name: string;
  note: string;
  tiles: number;
  bases: number;
  structures: number;
  updatedAt: string | null;
}

export async function fetchTemplates(): Promise<FormationTemplate[]> {
  const { data, error } = await supabase
    .from('hive_formation_template_list')
    // ONE ROW PER TEMPLATE. The counts are folded in server-side, so the
    // number of rows here is the number of shapes — a join to the tiles
    // would put a big shape over PostgREST's cap and drop a whole template.
    .select('template_id, name, note, tiles, bases, structures, updated_at')
    .order('name')
    .limit(200);
  if (error) {
    if (emptyOnRefusal(error.code)) {
      return [];
    }
    throw new Error(`saved shape query failed: ${error.message}`);
  }
  const templates: FormationTemplate[] = [];
  for (const row of data ?? []) {
    // A view's columns are all nullable to the type generator. A shape with
    // no id is not a shape anybody can load.
    if (row.template_id === null) {
      continue;
    }
    templates.push({
      templateId: row.template_id,
      name: row.name ?? '',
      note: row.note ?? '',
      tiles: row.tiles ?? 0,
      bases: row.bases ?? 0,
      structures: row.structures ?? 0,
      updatedAt: row.updated_at,
    });
  }
  return templates;
}

export function useTemplates() {
  return useQuery({
    queryKey: ['hive', 'templates'],
    queryFn: fetchTemplates,
    staleTime: 5 * 60_000,
  });
}

/** The tiles of one saved shape, in the same form the editor drafts in. */
export async function fetchTemplateTiles(templateId: string): Promise<LayoutTile[]> {
  // 0172's exclusion constraint means no two tiles of a shape share an
  // offset, so dy, dx is the tiebreak paging needs under a non-unique ordinal.
  const { data, error } = await everyPage((from, to) =>
    supabase
      .from('hive_formation_template_slots')
      .select('dx, dy, span_x, span_y, kind, colour, label, ordinal')
      .eq('template_id', templateId)
      .order('ordinal')
      .order('dy')
      .order('dx')
      .range(from, to),
  );
  if (error) {
    throw new Error(`saved shape query failed: ${error.message}`);
  }
  return (data ?? []).map((row) => ({
    dx: row.dx,
    dy: row.dy,
    span_x: row.span_x,
    span_y: row.span_y,
    kind: row.kind === 'structure' ? 'structure' : 'base',
    colour: (row.colour ?? null) as TileColour | null,
    label: row.label,
    ordinal: row.ordinal,
  }));
}

/** Store a drawn shape under a name, replacing whatever was under it.
 *
 * Through the RPC for the reason every multi-tile write is: the exclusion
 * constraint makes the halfway states of a rewrite invalid, so the unit of
 * writing is the whole shape in one transaction. */
export async function saveTemplate(
  name: string,
  note: string,
  tiles: readonly LayoutTile[],
): Promise<string> {
  const { data, error } = await supabase.rpc('save_hive_formation_template', {
    p_name: name,
    p_note: note,
    p_slots: tiles as unknown as never,
  });
  if (error) {
    throw new Error(error.message);
  }
  return data as string;
}

export async function deleteTemplate(templateId: string): Promise<void> {
  const { error } = await supabase
    .from('hive_formation_templates')
    .delete()
    .eq('template_id', templateId);
  if (error) {
    throw new Error(error.message);
  }
}
