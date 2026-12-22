// A new plan that starts as a hive rather than as an empty map.
//
// Every way of starting one — a preset, a saved shape, where members stand on
// the map now, a copy of another plan, a file — comes down to the same two
// lists: TILES, as offsets from the anchor, and PEOPLE already standing on
// some of them. Those are put on the map round the anchor, the rest of the
// roster is dealt onto the empty bases if the officer asks, and the whole
// thing is written by the same `save_hive_formation` call the editor uses —
// so nothing here can make a plan the editor could not have made by hand.

import type { Coordinate } from '@dw/ui';
import {
  type AssignOrder,
  type AssignableMember,
  type SizedOffset,
  TILE_COLOURS,
  type TileColour,
  autoAssign,
  canPlace,
  fillOrder,
  firstOverlap,
  isMemberBase,
  offsetKey,
} from '../../lib/hiveFormation';
import type { BoardSlot, LayoutTile, OccupiedTile } from './hiveFormations';
import { type OffsetAssignment, peopleByOffset } from './hiveSafety';
import { FRANKIE_TILE } from './presets';
import { type ShapeTile, stampPlan } from './shapeStamp';

/** A member who comes with the layout, on the tile at (dx, dy). */
export interface DraftPerson {
  dx: number;
  dy: number;
  playerId: string;
  pinned: boolean;
}

export interface PlanDraft {
  tiles: ShapeTile[];
  people: DraftPerson[];
}

export const EMPTY_DRAFT: PlanDraft = { tiles: [], people: [] };

/** What a new plan starts from. */
export type PlanSource = 'preset' | 'template' | 'map' | 'copy' | 'file' | 'empty';

/** Whether creating from these choices reads the roster, and so must wait
 * for it. An unread roster looks exactly like an alliance of nobody: a preset
 * with no count typed would draw 80 bases, nobody would be handed one, the
 * map would find no members, and a copy with its people would drop them all,
 * every one of them quietly. */
/** Whether creating waits for the leave-out list (0413): only when members
 * are dealt onto the draft. Dealing without it would hand tiles to the very
 * players the planners took out of every deal, and nothing on screen would
 * say so -- the list is not "empty" until it has loaded. */
export function needsLeaveOut(choice: { source: PlanSource; deal: boolean }): boolean {
  return choice.source !== 'empty' && choice.deal;
}

export function needsRoster(choice: {
  source: PlanSource;
  /** A base count was typed, so the preset is not sized by the roster. */
  basesTyped: boolean;
  copyPeople: boolean;
  deal: boolean;
}): boolean {
  if (choice.source === 'empty') {
    return false;
  }
  return (
    choice.deal ||
    choice.source === 'map' ||
    (choice.source === 'preset' && !choice.basesTyped) ||
    (choice.source === 'copy' && choice.copyPeople)
  );
}

/** Frankie on the anchor, when the layout has nothing there and he fits.
 *
 * A saved shape or a file may or may not have been drawn round him; a plan
 * without him counts its rings from the anchor tile instead, which is close
 * but not what anybody drew. Never forced through a base. */
export function withFrankie(tiles: readonly ShapeTile[]): ShapeTile[] {
  const covered = tiles.some(
    (tile) => tile.kind === 'structure' && !canPlace([tile], { dx: 0, dy: 0, spanX: 1, spanY: 1 }),
  );
  if (covered || !canPlace(tiles, FRANKIE_TILE)) {
    return [...tiles];
  }
  return [FRANKIE_TILE, ...tiles];
}

/** A saved shape as a new plan: its tiles, round the new anchor. */
export function templateDraft(tiles: readonly LayoutTile[]): PlanDraft {
  return {
    tiles: withFrankie(
      tiles.map((tile) => ({
        dx: tile.dx,
        dy: tile.dy,
        spanX: tile.span_x,
        spanY: tile.span_y,
        kind: tile.kind,
        colour: tile.colour,
        label: tile.label,
      })),
    ),
    people: [],
  };
}

/** Another plan as a new one: its tiles, and its people if asked for.
 *
 * Members who have left are not brought: their tile comes as an empty one. */
export function copyDraft(board: readonly BoardSlot[], withPeople: boolean): PlanDraft {
  const tiles = board.map(
    (slot): ShapeTile => ({
      dx: slot.dx,
      dy: slot.dy,
      spanX: slot.spanX,
      spanY: slot.spanY,
      kind: slot.kind,
      colour: slot.colour,
      label: slot.label,
    }),
  );
  const people = withPeople
    ? board.flatMap((slot): DraftPerson[] =>
        slot.playerId !== null && slot.stillAMember !== false && isMemberBase(slot)
          ? [{ dx: slot.dx, dy: slot.dy, playerId: slot.playerId, pinned: slot.pinned }]
          : [],
      )
    : [];
  return { tiles, people };
}

export interface MapDraft extends PlanDraft {
  /** Members of the alliance found standing in the searched box. */
  found: number;
  /** Sightings left out because an older one overlapped a newer one: one of
   * the two has moved since, and the newer is the better guess. */
  overlapping: number;
  /** The oldest and newest sighting used, for the screen to say how stale. */
  oldest: string | null;
  newest: string | null;
}

/** Where the alliance's members stand now, as a plan with them on it.
 *
 * Each member's newest sighting becomes a base under them, pinned — they are
 * already there, and a fill must not move them. Anybody not in the box is
 * left for the fill or for a hand. Only the roster counts: a base in the box
 * that belongs to somebody else is ground, not a member. */
export function mapDraft(
  sightings: readonly OccupiedTile[],
  members: readonly AssignableMember[],
  anchor: Coordinate,
): MapDraft {
  const roster = new Set(members.map((member) => member.playerId));
  const newestFirst = sightings
    .filter((seen) => seen.playerId !== null && roster.has(seen.playerId))
    .sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
  const placed: (ShapeTile & { playerId: string; capturedAt: string })[] = [];
  const seenPlayers = new Set<string>();
  let overlapping = 0;
  for (const seen of newestFirst) {
    const playerId = seen.playerId as string;
    if (seenPlayers.has(playerId)) {
      continue;
    }
    seenPlayers.add(playerId);
    const tile: ShapeTile = {
      dx: seen.x - anchor.x,
      dy: seen.y - anchor.y,
      spanX: 3,
      spanY: 3,
      kind: 'base',
      colour: null,
      label: '',
    };
    if (!canPlace(placed, tile)) {
      overlapping += 1;
      continue;
    }
    placed.push({ ...tile, playerId, capturedAt: seen.capturedAt });
  }
  const times = placed.map((tile) => tile.capturedAt).sort();
  return {
    tiles: withFrankie(placed.map(({ playerId: _p, capturedAt: _c, ...tile }) => tile)),
    people: placed.map((tile) => ({
      dx: tile.dx,
      dy: tile.dy,
      playerId: tile.playerId,
      pinned: true,
    })),
    found: placed.length,
    overlapping,
    oldest: times[0] ?? null,
    newest: times[times.length - 1] ?? null,
  };
}

export interface PlacedDraft extends PlanDraft {
  /** Tiles left out because they would run off the map round this anchor. */
  offMap: number;
  /** Tiles left out because they overlap another tile of the same layout. */
  clashing: number;
}

/** The draft put down round `anchor`: what fits, and how much did not.
 *
 * People ride with their tile; a person whose tile was left out comes off
 * too, and is dealt again by the fill like anybody else. */
export function placeDraft(draft: PlanDraft, anchor: Coordinate): PlacedDraft {
  const plan = stampPlan(draft.tiles, anchor, anchor, []);
  const tiles = plan
    .filter((tile) => tile.fate === 'placed')
    .map(({ at: _at, fate: _fate, ...tile }) => tile);
  const kept = new Set(tiles.filter(isMemberBase).map(offsetKey));
  return {
    tiles,
    people: draft.people.filter((person) => kept.has(offsetKey(person))),
    offMap: plan.filter((tile) => tile.fate === 'off-map').length,
    clashing: plan.filter((tile) => tile.fate === 'taken').length,
  };
}

/** The people a deal hands tiles to: the roster less the leave-out list
 * (0413) — except anybody the deal keeps where they are, who stays in the
 * pool so their tile (and pin) is honoured rather than dropped as somebody
 * no longer listed. */
export function dealPool(
  members: readonly AssignableMember[],
  leaveOut: ReadonlySet<string>,
  kept: ReadonlySet<string>,
): AssignableMember[] {
  return members.filter((member) => !leaveOut.has(member.playerId) || kept.has(member.playerId));
}

/** Who stands where, keyed by tile: the draft's people, plus — when `order`
 * is given — the rest of the roster dealt onto the empty bases, innermost
 * first. People who came with the draft keep their tile and their pin. */
export function dealDraft(
  placed: PlanDraft,
  members: readonly AssignableMember[],
  order: AssignOrder | null,
  /** Players the deal skips (0413). Somebody the draft already brings keeps
   * their tile; nobody here is handed an empty one or counted as unplaced. */
  leaveOut: ReadonlySet<string> = new Set(),
): {
  placements: Map<string, { playerId: string; pinned: boolean }>;
  unplaced: AssignableMember[];
  emptyBases: number;
} {
  const roster = new Set(members.map((member) => member.playerId));
  const arriving = placed.people.filter((person) => roster.has(person.playerId));
  const placements = new Map(
    arriving.map((person) => [
      offsetKey(person),
      { playerId: person.playerId, pinned: person.pinned },
    ]),
  );
  const bases = fillOrder(placed.tiles).filter(isMemberBase);
  const standing = new Set(arriving.map((person) => person.playerId));
  const pool = dealPool(members, leaveOut, standing);
  if (order === null) {
    return {
      placements,
      unplaced: pool.filter((member) => !standing.has(member.playerId)),
      emptyBases: bases.length - placements.size,
    };
  }
  const slots = bases.map((tile, index) => ({
    slotId: offsetKey(tile),
    ordinal: index + 1,
    dx: tile.dx,
    dy: tile.dy,
  }));
  const held = new Map(arriving.map((person) => [offsetKey(person), person.playerId]));
  const result = autoAssign(slots, pool, { order, pinned: held });
  for (const [slotId, playerId] of result.assignments) {
    if (!placements.has(slotId)) {
      placements.set(slotId, { playerId, pinned: false });
    }
  }
  return { placements, unplaced: result.unplaced, emptyBases: result.empty.length };
}

/** What `save_hive_formation` is sent: the tiles numbered in fill order, and
 * one person entry per tile. */
export function savePayload(
  tiles: readonly ShapeTile[],
  placements: ReadonlyMap<string, { playerId: string; pinned: boolean }>,
): { slots: LayoutTile[]; people: OffsetAssignment[] } {
  const ordered = fillOrder(tiles);
  return {
    slots: ordered.map((tile, index) => ({
      dx: tile.dx,
      dy: tile.dy,
      ordinal: index + 1,
      label: tile.label,
      span_x: tile.spanX,
      span_y: tile.spanY,
      kind: tile.kind,
      colour: tile.colour,
    })),
    people: peopleByOffset(ordered, placements),
  };
}

// --- layout files -----------------------------------------------------------

/** What a layout file says it is, so a stray JSON file is refused by name. */
export const LAYOUT_FORMAT = 'dw-hive-layout';
const LAYOUT_VERSION = 1;
/** The editor's own limit on a tile's label. */
const LABEL_MAX = 40;
/** The most tiles a file may carry. Far above a whole hive with its walls
 * marked; low enough that checking every pair for overlap stays instant. */
export const IMPORT_MAX = 5000;
const SPAN_MAX = 32;
const OFFSET_MAX = 998;

/** A layout as a file: positions, sizes, kinds and labels — never people.
 *
 * Offsets, not coordinates, so the same file goes down round any anchor on
 * any server. A file that named who stood where would be a stale roster the
 * moment it was opened somewhere else. */
export function layoutFile(name: string, tiles: readonly ShapeTile[]): string {
  return JSON.stringify(
    {
      format: LAYOUT_FORMAT,
      version: LAYOUT_VERSION,
      name,
      tiles: fillOrder(tiles).map((tile) => ({
        dx: tile.dx,
        dy: tile.dy,
        spanX: tile.spanX,
        spanY: tile.spanY,
        kind: tile.kind,
        colour: tile.colour,
        label: tile.label,
      })),
    },
    null,
    1,
  );
}

/** Why a file was refused. Codes, so the screen says it in the reader's
 * language. */
export type LayoutFileError = 'not-json' | 'not-a-layout' | 'bad-tile' | 'overlap' | 'too-big';

const isWhole = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

/** A layout file read back, or why not.
 *
 * STRICT, because what it describes is ground eighty people will teleport
 * onto. A tile with a fractional offset or an unknown kind is refused rather
 * than rounded or guessed — the database would refuse it anyway, but only
 * after the plan had been created. */
export function parseLayoutFile(
  text: string,
): { ok: true; name: string; tiles: ShapeTile[] } | { ok: false; error: LayoutFileError } {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: 'not-json' };
  }
  if (
    typeof data !== 'object' ||
    data === null ||
    (data as { format?: unknown }).format !== LAYOUT_FORMAT ||
    (data as { version?: unknown }).version !== LAYOUT_VERSION ||
    !Array.isArray((data as { tiles?: unknown }).tiles)
  ) {
    return { ok: false, error: 'not-a-layout' };
  }
  const raw = (data as { tiles: unknown[] }).tiles;
  if (raw.length > IMPORT_MAX) {
    return { ok: false, error: 'too-big' };
  }
  const tiles: ShapeTile[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) {
      return { ok: false, error: 'bad-tile' };
    }
    const tile = entry as Record<string, unknown>;
    const colour = tile.colour ?? null;
    const label = tile.label ?? '';
    if (
      !isWhole(tile.dx, -OFFSET_MAX, OFFSET_MAX) ||
      !isWhole(tile.dy, -OFFSET_MAX, OFFSET_MAX) ||
      !isWhole(tile.spanX, 1, SPAN_MAX) ||
      !isWhole(tile.spanY, 1, SPAN_MAX) ||
      (tile.kind !== 'base' && tile.kind !== 'structure') ||
      (colour !== null && !TILE_COLOURS.includes(colour as TileColour)) ||
      typeof label !== 'string' ||
      label.length > LABEL_MAX
    ) {
      return { ok: false, error: 'bad-tile' };
    }
    tiles.push({
      dx: tile.dx,
      dy: tile.dy,
      spanX: tile.spanX,
      spanY: tile.spanY,
      kind: tile.kind,
      colour: colour as TileColour | null,
      label,
    });
  }
  if (firstOverlap(tiles as SizedOffset[]) !== null) {
    return { ok: false, error: 'overlap' };
  }
  const name = (data as { name?: unknown }).name;
  return { ok: true, name: typeof name === 'string' ? name.slice(0, 80) : '', tiles };
}
