import type { AlarmBoard } from './alarmLogic';

/** The game's own events, as the alliance talks about them, and the board each
 * one's alarms live on.
 *
 * WHY A LIST HERE. The game calendar (0208) is mostly shops, packs and passes,
 * and the events members actually schedule around are either not on it
 * (Server Clash, Kill Day, Arena) or reach the alarms some other way (Zombie
 * Siege, Frankie and the Black Gold battles are the alliance's PICKS, 0249).
 * Owner, 2026-12-10: "the event list shows store events; we need the real
 * game events". So adding an entry by hand starts from this list.
 *
 * THE GAME BOARDS ARE FIXED KEYS. 0249/0326 file picks on `game_<event_key>`
 * and 0325 files calendar windows on the boards that follow an activity; 0322
 * and 0344 seed the latter. A board made again under the same key and
 * activity is the same board to them, which is what makes a deleted one
 * restorable (`GAME_BOARDS`).
 */

/** A board as it is first made: what `schedule_categories` needs beyond the
 *  column defaults. */
export interface BoardSeed {
  category: string;
  label: string;
  kind: AlarmBoard['kind'];
  /** Window boards count down to the close, not the start (0322's seed). */
  startReminders?: number[];
  activityId?: string;
  activityStage?: 'main' | 'signup' | 'roster';
  /** How the game files this board's entries: `source_key LIKE` this, on
   *  entries it left without a board when it was deleted. */
  sourceKeyPrefix?: string;
}

/** The boards the game fills, in the order a restore lists them. Keys, labels
 *  and activities are 0322/0344's seed and 0344's pick trigger. */
export const GAME_BOARDS: readonly BoardSeed[] = [
  {
    category: 'game_zombie_siege',
    label: 'Zombie Siege',
    kind: 'point',
    sourceKeyPrefix: 'zombie_siege:',
  },
  { category: 'game_bio_mutant', label: 'Frankie', kind: 'point', sourceKeyPrefix: 'bio_mutant:' },
  {
    category: 'game_black_gold',
    label: 'Black Gold',
    kind: 'point',
    sourceKeyPrefix: 'black_gold:',
  },
  {
    category: 'game_black_gold_signup',
    label: 'Black Gold time selection',
    kind: 'window',
    startReminders: [],
    activityId: '80002',
    activityStage: 'signup',
    sourceKeyPrefix: 'cal:80002:signup:',
  },
  {
    category: 'game_black_gold_roster',
    label: 'Black Gold roster selection',
    kind: 'window',
    startReminders: [],
    activityId: '80002',
    activityStage: 'roster',
    sourceKeyPrefix: 'cal:80002:roster:',
  },
  {
    category: 'game_alliance_war',
    label: 'Alliance war',
    kind: 'point',
    sourceKeyPrefix: 'alliance_war:',
  },
  // Our declarations of war on a city, one entry per city (0421).
  { category: 'game_city_war', label: 'City attack', kind: 'point', sourceKeyPrefix: 'city_war:' },
  {
    category: 'game_capital_clash',
    label: 'Capital Clash',
    kind: 'point',
    activityId: '111001',
    activityStage: 'main',
    sourceKeyPrefix: 'cal:111001:main:',
  },
];

const gameBoard = (category: string): BoardSeed => {
  const seed = GAME_BOARDS.find((board) => board.category === category);
  if (seed === undefined) {
    throw new Error(`No game board ${category}`);
  }
  return seed;
};

/** The season's alliance war, whatever that season calls it: the game files its
 * hour here (0420). */
export const WAR_BOARD = 'game_alliance_war';

/** One event in the add form's list. */
export interface GameEventChoice {
  key: string;
  /** The entry's title until the officer changes it. */
  title: string;
  /** The board its alarms go on; made when the alliance has none. */
  board: BoardSeed;
}

/** The events an officer adds by hand, most-asked first. Kill Day, Arena and
 * Server Clash have no reading the alarms can follow yet, so their boards are
 * the alliance's own: `categoryKey` would derive the same key from the label,
 * so a board somebody already made under that name is found, not doubled. */
export const GAME_EVENTS: readonly GameEventChoice[] = [
  { key: 'frankie', title: 'Frankie', board: gameBoard('game_bio_mutant') },
  { key: 'black_gold', title: 'Black Gold', board: gameBoard('game_black_gold') },
  {
    key: 'kill_day',
    title: 'Kill Day',
    board: { category: 'kill-day', label: 'Kill Day', kind: 'point' },
  },
  { key: 'arena', title: 'Arena', board: { category: 'arena', label: 'Arena', kind: 'point' } },
  { key: 'capital_clash', title: 'Capital Clash', board: gameBoard('game_capital_clash') },
  {
    key: 'server_clash',
    title: 'Server Clash',
    board: { category: 'server-clash', label: 'Server Clash', kind: 'point' },
  },
  { key: 'zombie_siege', title: 'Zombie Siege', board: gameBoard('game_zombie_siege') },
  {
    // The game fills this board in (0420). By hand it is for a week in which
    // no collector has logged in; Home shows either (useWarTimes).
    key: 'soulstone',
    title: 'Soulstone Scramble',
    board: gameBoard(WAR_BOARD),
  },
  {
    key: 'season',
    title: 'Season event',
    board: { category: 'season-event', label: 'Season event', kind: 'point' },
  },
];

/** The alliance's board for a seed: same key, else same name (an officer may
 *  have made "Server Clash" before this list existed). Undefined: none yet. */
export function boardFor(
  seed: Pick<BoardSeed, 'category' | 'label'>,
  boards: readonly Pick<AlarmBoard, 'category' | 'label'>[],
): string | undefined {
  const label = seed.label.trim().toLowerCase();
  return (
    boards.find((board) => board.category === seed.category) ??
    boards.find((board) => board.label.trim().toLowerCase() === label)
  )?.category;
}

/** A game board Restore is offered for. */
export interface GameBoardToRestore {
  seed: BoardSeed;
  /** The board is gone: deleted, or "stopped watching". */
  missing: boolean;
  /** Listed game entries of this board that have no board. */
  orphans: number;
}

/** The game boards to offer Restore for: each one this alliance no longer
 * has, and each one it has again whose entries are still without it.
 *
 * THE SECOND KIND IS NOT RARE. The pick trigger (0344) makes a deleted pick
 * board again on its next reading but never puts its entries back on it, so
 * by the time an officer looks, Black Gold may be on the list with its
 * entries still off it (codex review on #737). Boards are matched by key
 * alone — one an officer named "Black Gold" is not the one the picks file on;
 * entries by `sourceKeyPrefix`, the key the game files them under. */
export function gameBoardsToRestore(
  boards: readonly Pick<AlarmBoard, 'category'>[],
  orphanKeys: readonly string[],
): GameBoardToRestore[] {
  const have = new Set(boards.map((board) => board.category));
  return GAME_BOARDS.flatMap((seed) => {
    const prefix = seed.sourceKeyPrefix;
    const orphans =
      prefix === undefined ? 0 : orphanKeys.filter((key) => key.startsWith(prefix)).length;
    const missing = !have.has(seed.category);
    return missing || orphans > 0 ? [{ seed, missing, orphans }] : [];
  });
}

/** Whether removing this board can be undone with Restore. */
export function isGameBoard(category: string): boolean {
  return GAME_BOARDS.some((seed) => seed.category === category);
}
