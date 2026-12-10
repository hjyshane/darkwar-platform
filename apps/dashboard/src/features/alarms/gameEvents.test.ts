import { describe, expect, test } from 'vitest';
import { categoryKey } from './boardLogic';
import { GAME_BOARDS, GAME_EVENTS, boardFor, isGameBoard, missingGameBoards } from './gameEvents';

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

describe('missingGameBoards', () => {
  test('lists the game boards not there, by key alone', () => {
    const missing = missingGameBoards([
      { category: 'game_zombie_siege' },
      { category: 'game_bio_mutant' },
      { category: 'black-gold' },
      { category: 'game_black_gold_signup' },
      { category: 'game_black_gold_roster' },
      { category: 'game_capital_clash' },
    ]);
    // A board an officer named "Black Gold" is not the one the picks file on.
    expect(missing.map((seed) => seed.category)).toEqual(['game_black_gold']);
    expect(isGameBoard('game_black_gold')).toBe(true);
    expect(isGameBoard('black-gold')).toBe(false);
  });
});
