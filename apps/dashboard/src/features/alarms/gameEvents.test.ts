import { describe, expect, test } from 'vitest';
import { categoryKey } from './boardLogic';
import { GAME_BOARDS, GAME_EVENTS, boardFor, gameBoardsToRestore, isGameBoard } from './gameEvents';

describe('the game events an officer adds by hand', () => {
  test('are the ones the alliance asked for', () => {
    expect(GAME_EVENTS.map((event) => event.title)).toEqual([
      'Frankie',
      'Black Gold',
      'Kill Day',
      'Arena',
      'Capital Clash',
      'Server Clash',
      'Zombie Siege',
      'Soulstone Scramble',
      'Season event',
    ]);
  });

  test("an alliance's own board key is the one New board would have made", () => {
    for (const event of GAME_EVENTS.filter((e) => !e.board.category.startsWith('game_'))) {
      expect(categoryKey(event.board.label, [])).toBe(event.board.category);
    }
  });

  test('the game boards are the keys 0322, 0344 and the pick trigger use', () => {
    expect(GAME_BOARDS.map((seed) => seed.category)).toEqual([
      'game_zombie_siege',
      'game_bio_mutant',
      'game_black_gold',
      'game_black_gold_signup',
      'game_black_gold_roster',
      'game_alliance_war',
      'game_city_war',
      'game_capital_clash',
    ]);
    // 0325 keys a calendar entry cal:<activity>:<stage>:<start>.
    for (const seed of GAME_BOARDS.filter((s) => s.activityId !== undefined)) {
      expect(seed.sourceKeyPrefix).toBe(`cal:${seed.activityId}:${seed.activityStage}:`);
    }
    // 0344 keys a pick <event_key>:<slot>:<day> on board game_<event_key>.
    for (const seed of GAME_BOARDS.filter((s) => s.activityId === undefined)) {
      expect(`game_${seed.sourceKeyPrefix?.slice(0, -1)}`).toBe(seed.category);
    }
  });
});

describe('boardFor', () => {
  test('finds the board by key, then by name, else none', () => {
    const boards = [
      { category: 'game_black_gold', label: 'BG battles' },
      { category: 'sc', label: ' server clash ' },
    ];
    expect(boardFor({ category: 'game_black_gold', label: 'Black Gold' }, boards)).toBe(
      'game_black_gold',
    );
    expect(boardFor({ category: 'server-clash', label: 'Server Clash' }, boards)).toBe('sc');
    expect(boardFor({ category: 'arena', label: 'Arena' }, boards)).toBeUndefined();
  });
});

const ALL_BUT_BLACK_GOLD = [
  { category: 'game_zombie_siege' },
  { category: 'game_bio_mutant' },
  { category: 'game_black_gold_signup' },
  { category: 'game_black_gold_roster' },
  { category: 'game_alliance_war' },
  { category: 'game_city_war' },
  { category: 'game_capital_clash' },
];

describe('gameBoardsToRestore', () => {
  test('offers a board that is here again while its entries are still off it', () => {
    const offered = gameBoardsToRestore(
      [...ALL_BUT_BLACK_GOLD, { category: 'game_black_gold' }],
      ['black_gold:1:2026-12-13', 'black_gold:2:2026-12-13', 'cal:111001:main:1765'],
    );
    expect(offered).toEqual([
      expect.objectContaining({ missing: false, orphans: 2 }),
      expect.objectContaining({ missing: false, orphans: 1 }),
    ]);
    expect(offered.map((row) => row.seed.category)).toEqual([
      'game_black_gold',
      'game_capital_clash',
    ]);
  });

  test("a time-selection entry is not counted as the roster board's", () => {
    const offered = gameBoardsToRestore(ALL_BUT_BLACK_GOLD, ['cal:80002:signup:1765']);
    expect(offered.map((row) => [row.seed.category, row.orphans])).toEqual([
      ['game_black_gold', 0],
      ['game_black_gold_signup', 1],
    ]);
  });

  test('nothing is offered when every board is here and every entry on one', () => {
    expect(
      gameBoardsToRestore([...ALL_BUT_BLACK_GOLD, { category: 'game_black_gold' }], []),
    ).toEqual([]);
  });

  test('lists the game boards not there, by key alone', () => {
    const missing = gameBoardsToRestore(
      [
        { category: 'game_zombie_siege' },
        { category: 'game_bio_mutant' },
        { category: 'black-gold' },
        { category: 'game_black_gold_signup' },
        { category: 'game_black_gold_roster' },
        { category: 'game_alliance_war' },
        { category: 'game_city_war' },
        { category: 'game_capital_clash' },
      ],
      [],
    );
    // A board an officer named "Black Gold" is not the one the picks file on.
    expect(missing.map((row) => [row.seed.category, row.missing])).toEqual([
      ['game_black_gold', true],
    ]);
    expect(isGameBoard('game_black_gold')).toBe(true);
    expect(isGameBoard('black-gold')).toBe(false);
  });
});
