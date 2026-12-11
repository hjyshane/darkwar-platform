// Where the Trade Shops stand. Not captured from the map: the map sweep keeps
// cities, season buildings, dispatch missions and season sites, and drops
// every other object. The game client says it itself, in its `trade_post`
// table (dumped by `dw-collector game-dump`, 0343; client 1645,22513).
//
// That table has four groups of shops. Group 3 is this season's: it is the
// only one with five, four and three shops for levels 1, 2 and 3, which is
// what the owner counts on every server, and `trade_post_open` opens its
// levels Monday, Wednesday and Friday at 12:00 (minute 720) from week 3 —
// the war as the owner described it. Every server's map is the same, so one
// list serves 580 and 570 alike. `xy` is the shop's centre; size 5, territory
// 17 (`black_land_size`), the numbers basePlacement's TRADE_SHOP uses.
//
// Checked in the game 2026-12-11: the owner confirmed all three level-3
// coordinates below are level-3 shops, so the table's `xy` is the coordinate
// the game shows, not a tile one off as the season sites' are (0315). Levels
// 1 and 2 come from the same table and were not checked one by one.
//
// Numbered in the table's id order (21001, 21002, 21003, 21005, 21007 …):
// the game shows every shop under one name, "Merchant Guild", so the number
// is ours and only the coordinate is the game's.

import type { Cell } from '../basePlacement/placement';
import type { Level } from './tradeShop';

export const SHOPS: Readonly<Record<Level, readonly Cell[]>> = {
  1: [
    { x: 725, y: 617 },
    { x: 537, y: 750 },
    { x: 286, y: 597 },
    { x: 457, y: 250 },
    { x: 768, y: 353 },
  ],
  2: [
    { x: 310, y: 316 },
    { x: 431, y: 645 },
    { x: 671, y: 737 },
    { x: 764, y: 517 },
  ],
  3: [
    { x: 377, y: 436 },
    { x: 635, y: 362 },
    { x: 577, y: 644 },
  ],
};

/** The shop of this level at this centre, 1-based; null for a coordinate that
 * is not one of them (typed by hand, or a shop of another level). */
export function shopNumberAt(level: Level, x: number | null, y: number | null): number | null {
  if (x === null || y === null) return null;
  const i = SHOPS[level].findIndex((s) => s.x === x && s.y === y);
  return i === -1 ? null : i + 1;
}
