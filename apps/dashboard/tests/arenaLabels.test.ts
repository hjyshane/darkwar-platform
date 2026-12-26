import { describe, expect, test } from 'vitest';
import {
  compositionLabel,
  gearLabel,
  heroStarLabel,
  weaponLabel,
} from '../src/features/arena/labels';
import { type LineupHero, composition, gearRankLabel, weaponRankLabel } from '../src/lib/troops';

// The arena's labels are the translated twins of the ones in lib/troops.ts.
// In English the two must say the same thing, or a hero reads differently on
// two screens.

const hero = (over: Partial<LineupHero>): LineupHero => ({
  slot: 1,
  hero_id: 1,
  troop_class: 1,
  hero_level: 1,
  level_synced: false,
  star: 1,
  stage: null,
  hero_power: 1,
  weapon_level: null,
  skills: [],
  equipment: [],
  ...over,
});

describe('arena labels in English', () => {
  test('a weapon reads as it does in lib/troops, at every level', () => {
    for (const level of [null, ...Array.from({ length: 80 }, (_, index) => index)]) {
      expect(weaponLabel(level)).toBe(weaponRankLabel(level));
    }
  });

  test('gear reads as it does in lib/troops, below and past the cap', () => {
    for (const level of [null, 0, 1, 70, 99, 100]) {
      for (const promote of [null, ...Array.from({ length: 40 }, (_, index) => index)]) {
        expect(gearLabel(level, promote)).toBe(gearRankLabel(level, promote));
      }
    }
  });

  test('a composition reads as it does in lib/troops, ties and unknown classes included', () => {
    for (const classes of [[], [1, 2, 3], [2, 2, 1, 3, 2], [9, 1, 9, 1]]) {
      const heroes = classes.map((troop_class) => hero({ troop_class }));
      expect(compositionLabel(heroes)).toBe(composition(heroes));
    }
  });

  test('a star shows its step only while there is one to climb', () => {
    expect(heroStarLabel(hero({ star: null }))).toBeNull();
    expect(heroStarLabel(hero({ star: 3, stage: 2 }))).toMatch(/^\d+★ step 2$/);
    expect(heroStarLabel(hero({ star: 3, stage: null }))).toMatch(/^\d+★$/);
  });
});
