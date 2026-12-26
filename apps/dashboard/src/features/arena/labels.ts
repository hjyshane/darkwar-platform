// What a lineup says in words, in the reader's language. The figures come from
// lib/troops.ts, whose own label functions are English; in English these say
// exactly the same.
//
// `t(troopClassName(…))` and its like pass a name through: the known ones are in
// the catalogues (keys.ts), and one the game adds later stays English.

import { type Translate, english } from '../../lib/i18n/core';
import {
  type LineupHero,
  gearRank,
  starsShown,
  troopClassName,
  weaponRank,
} from '../../lib/troops';

/** `4★ step 2`, or `4★` at a star with no step to climb. Null with no reading. */
export function heroStarLabel(hero: LineupHero, t: Translate = english): string | null {
  const star = starsShown(hero.star);
  if (star === null) return null;
  return hero.stage === null ? `${star}★` : t('{star}★ step {step}', { star, step: hero.stage });
}

/** `4★ step 2`, or `5★ awaken 1 step 2` past the cap. Null with no weapon. */
export function weaponLabel(level: number | null, t: Translate = english): string | null {
  const rank = weaponRank(level);
  if (rank === null) return null;
  const { star, step, awakening } = rank;
  return awakening === null
    ? t('{star}★ step {step}', { star, step })
    : t('{star}★ awaken {awakening} step {step}', { star, awakening, step });
}

/** `Lv 100 awaken 3 step 1`, or `Lv 70` for a piece still levelling. */
export function gearLabel(
  level: number | null,
  promote: number | null,
  t: Translate = english,
): string {
  if (level === null) return '—';
  const rank = gearRank(level, promote);
  return rank === null
    ? t('Lv {level}', { level })
    : t('Lv 100 awaken {awakening} step {step}', { awakening: rank.awakening, step: rank.step });
}

/** `3 Shooter · 1 Fighter · 1 Rider`, most common first. */
export function compositionLabel(heroes: readonly LineupHero[], t: Translate = english): string {
  const counts = new Map<string, number>();
  for (const hero of heroes) {
    const name = troopClassName(hero.troop_class);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .map(([name, count]) => `${count} ${t(name)}`)
    .join(' · ');
}
