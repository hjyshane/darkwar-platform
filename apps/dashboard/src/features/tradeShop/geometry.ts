// Where a Trade Shop war team's bases go (owner, 2026-12-11): the eight-base
// ring that seals the shop's territory, which the Merchant tester already
// knows, and an outer ring "so the other side cannot teleport close".
//
// The outer ring is an inference, not a rule the owner gave (design §2). A 3x3
// base needs three free tiles each way, so a line of bases two tiles apart is
// a wall: sixteen bases five tiles apart at Chebyshev distance 10 leave no
// spot for another base anywhere nearer the shop than that ring. The test pins
// it, and pins that the nearest base the other side can land is 13 out.
//
// Offsets are from the shop's centre, in the game's own coordinates, so a
// spot's place on the map is the shop's coordinate plus the offset.

import { shareCoordinate } from '../../lib/shareCoordinate';
import { type Cell, TRADE_SHOP, ringFor } from '../basePlacement/placement';

export type Ring = 'inner' | 'outer';

export interface Spot extends Cell {
  ring: Ring;
  /** 1-based within its ring: "inner 3", "outer 12". */
  number: number;
}

const INNER: readonly Cell[] = ringFor({ id: 'shop', name: '', x: 0, y: 0, ...TRADE_SHOP }) ?? [];

/** Outer ring, in the order it is filled: a partial ring should still face
 * every side, so the four side midpoints first, the corners next, the eight
 * between last. */
const OUTER: readonly Cell[] = [
  { x: 0, y: -10 },
  { x: 10, y: 0 },
  { x: 0, y: 10 },
  { x: -10, y: 0 },
  { x: -10, y: -10 },
  { x: 10, y: -10 },
  { x: 10, y: 10 },
  { x: -10, y: 10 },
  { x: -5, y: -10 },
  { x: 5, y: -10 },
  { x: 10, y: -5 },
  { x: 10, y: 5 },
  { x: 5, y: 10 },
  { x: -5, y: 10 },
  { x: -10, y: 5 },
  { x: -10, y: -5 },
];

/** Every spot a team fills, in the order auto-build fills them: the sealing
 * ring first (the leader takes its first spot), then the outer ring. */
export const SPOTS: readonly Spot[] = [
  ...INNER.map((c, i) => ({ ...c, ring: 'inner' as const, number: i + 1 })),
  ...OUTER.map((c, i) => ({ ...c, ring: 'outer' as const, number: i + 1 })),
];

export const spotKey = (c: Cell): string => `${c.x},${c.y}`;

export function spotAt(dx: number | null, dy: number | null): Spot | null {
  if (dx === null || dy === null) return null;
  return SPOTS.find((s) => s.x === dx && s.y === dy) ?? null;
}

/** The map square of a spot, or null while the team's shop has no coordinate. */
export function placeOf(
  shop: { shopX: number | null; shopY: number | null },
  dx: number | null,
  dy: number | null,
): Cell | null {
  if (shop.shopX === null || shop.shopY === null || dx === null || dy === null) return null;
  return { x: shop.shopX + dx, y: shop.shopY + dy };
}

/** `#570[X:372 Y:431]` for a spot, the form game chat makes tappable. */
export function spotCoordinate(
  team: { serverId: number; shopX: number | null; shopY: number | null },
  dx: number | null,
  dy: number | null,
): string | null {
  const at = placeOf(team, dx, dy);
  return at === null ? null : shareCoordinate(team.serverId, at);
}
